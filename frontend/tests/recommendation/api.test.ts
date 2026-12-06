import { describe, expect, it, beforeEach, afterEach } from "vitest";
import type { Server } from "node:http";
import { createDatabase, type CameoDatabase } from "../../src/db/database.js";
import { createEmbeddingService } from "../../src/services/embeddings.js";
import { CameoRecommendationEngine } from "../../src/services/recommendation/engine.js";
import { seedDemoFixtures } from "../../src/fixtures/demo-seed.js";
import { createApp } from "../../src/server/app.js";

describe("CAMEO HTTP API end-to-end", () => {
  let database: CameoDatabase;
  let server: Server;
  let baseUrl: string;

  beforeEach(async () => {
    database = createDatabase(":memory:");
    const engine = new CameoRecommendationEngine(database, createEmbeddingService());
    seedDemoFixtures(engine);
    const app = createApp(engine, { enableDebugPanel: true });

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 3001;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    database.close();
  });

  it("executes the full 12-step hackathon demonstration flow over HTTP", async () => {
    // 1. Cold-start feed for Maya Chen (Filmmaker)
    const feedRes = await fetch(`${baseUrl}/api/feed`, {
      headers: { "x-cameo-user-id": "maya_chen" },
    });
    expect(feedRes.status).toBe(200);
    const feed = (await feedRes.json()) as {
      items: Array<{ creatorId: string; post: { id: string }; reason: string }>;
      feedRevision: string;
    };
    expect(feed.items.length).toBeGreaterThanOrEqual(7);
    expect(feed.feedRevision).toBeTruthy();

    // 2. Inspect CAMEO Intelligence debug snapshot
    const debugRes = await fetch(`${baseUrl}/api/internal/recommendation-debug`, {
      headers: { "x-cameo-user-id": "maya_chen" },
    });
    expect(debugRes.status).toBe(200);
    const debugBefore = (await debugRes.json()) as {
      rankedCandidates: Array<{ creatorId: string }>;
      excludedCandidates: Array<{ creatorId: string; reasons: string[] }>;
    };
    expect(debugBefore.excludedCandidates.some((e) => e.creatorId === "stranger_vfx")).toBe(true);

    // 3. Maya likes Kai Sato's motion design video
    const likeRes = await fetch(`${baseUrl}/api/likes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-cameo-user-id": "maya_chen",
      },
      body: JSON.stringify({ videoId: "tt_7410002001" }),
    });
    expect(likeRes.status).toBe(201);
    const likeData = (await likeRes.json()) as {
      liked: boolean;
      match: unknown;
      reciprocalExposureGranted: boolean;
    };
    expect(likeData.liked).toBe(true);
    expect(likeData.match).toBeNull();
    expect(likeData.reciprocalExposureGranted).toBe(true);

    // 4. Switch to Kai Sato and verify Maya receives bounded reciprocal exposure boost
    const kaiDebugRes = await fetch(`${baseUrl}/api/internal/recommendation-debug`, {
      headers: { "x-cameo-user-id": "kai_motion" },
    });
    const kaiDebug = (await kaiDebugRes.json()) as {
      rankedCandidates: Array<{ creatorId: string; reciprocalExposureBoost: number }>;
    };
    const mayaInKai = kaiDebug.rankedCandidates.find((c) => c.creatorId === "maya_chen")!;
    expect(mayaInKai.reciprocalExposureBoost).toBeGreaterThan(0);
    expect(mayaInKai.reciprocalExposureBoost).toBeLessThanOrEqual(0.05);

    // 5. Kai reciprocates by liking Maya's 35mm film video -> unique Cameo created!
    const recipRes = await fetch(`${baseUrl}/api/likes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-cameo-user-id": "kai_motion",
      },
      body: JSON.stringify({ videoId: "tt_7410001001" }),
    });
    expect(recipRes.status).toBe(201);
    const recipData = (await recipRes.json()) as {
      match: { id: string; mutualAcquaintance: { creatorId: string } } | null;
    };
    expect(recipData.match).not.toBeNull();
    expect(recipData.match!.mutualAcquaintance.creatorId).toBe("jamie_lin");

    // 6. Request introduction through Jamie Lin
    const introRes = await fetch(
      `${baseUrl}/api/cameos/${recipData.match!.id}/introduction`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-cameo-user-id": "maya_chen",
        },
        body: JSON.stringify({
          note: "Jamie, would love an intro to Kai for our 35mm short film title sequence!",
        }),
      }
    );
    expect(introRes.status).toBe(200);
    const introData = (await introRes.json()) as {
      cameo: { introductionStatus: string };
    };
    expect(introData.cameo.introductionStatus).toBe("intro_requested");

    // 7. Reset preferences endpoint
    const resetRes = await fetch(`${baseUrl}/api/preferences/reset`, {
      method: "POST",
      headers: { "x-cameo-user-id": "maya_chen" },
    });
    expect(resetRes.status).toBe(200);
  });

  it("keeps /api/feed functional when debug panel is disabled (403)", async () => {
    const db2 = createDatabase(":memory:");
    const eng2 = new CameoRecommendationEngine(db2, createEmbeddingService());
    seedDemoFixtures(eng2);
    const appDisabled = createApp(eng2, { enableDebugPanel: false });

    const srv = await new Promise<Server>((resolve) => {
      const s = appDisabled.listen(0, () => resolve(s));
    });
    const addr = srv.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const url = `http://127.0.0.1:${port}`;

    try {
      const [feedRes, debugRes] = await Promise.all([
        fetch(`${url}/api/feed`, { headers: { "x-cameo-user-id": "maya_chen" } }),
        fetch(`${url}/api/internal/recommendation-debug`, {
          headers: { "x-cameo-user-id": "maya_chen" },
        }),
      ]);
      expect(feedRes.status).toBe(200);
      expect(debugRes.status).toBe(403);
      const feedData = (await feedRes.json()) as { items: unknown[] };
      expect(feedData.items.length).toBeGreaterThan(0);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
      db2.close();
    }
  });

  it("proxies /auth/instagram/start and /auth/instagram/callback to FastAPI without returning SPA HTML or breaking cookie path", async () => {
    const http = await import("node:http");

    // Stub FastAPI OAuth server mimicking backend/instagram.py cookie scope `path=/auth/instagram`
    const stubFastApi = http.createServer((req, res) => {
      if (req.url?.startsWith("/auth/instagram/start")) {
        res.writeHead(302, {
          Location: "https://www.instagram.com/oauth/authorize?state=abc123",
          "Set-Cookie": "cameo_oauth_state=abc123; Path=/auth/instagram; HttpOnly; SameSite=Lax",
        });
        res.end();
        return;
      }
      if (req.url?.startsWith("/auth/instagram/callback")) {
        const cookieHeader = req.headers.cookie || "";
        if (!cookieHeader.includes("cameo_oauth_state=abc123")) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ detail: "Invalid sign-in state." }));
          return;
        }
        res.writeHead(303, { Location: "/" });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => stubFastApi.listen(0, () => resolve()));
    const stubAddr = stubFastApi.address();
    const stubPort = typeof stubAddr === "object" && stubAddr ? stubAddr.port : 0;

    const db3 = createDatabase(":memory:");
    const eng3 = new CameoRecommendationEngine(db3, createEmbeddingService());
    const prodApp = createApp(eng3, {
      serveStaticClient: true,
      fastApiTarget: `http://127.0.0.1:${stubPort}`,
    });

    const prodSrv = await new Promise<Server>((resolve) => {
      const s = prodApp.listen(0, () => resolve(s));
    });
    const prodAddr = prodSrv.address();
    const prodPort = typeof prodAddr === "object" && prodAddr ? prodAddr.port : 0;
    const prodUrl = `http://127.0.0.1:${prodPort}`;

    try {
      const startRes = await fetch(`${prodUrl}/auth/instagram/start`, {
        redirect: "manual",
      });
      expect(startRes.status).toBe(302);
      const setCookie = startRes.headers.get("set-cookie") || "";
      expect(setCookie).toContain("Path=/auth/instagram");
      expect(setCookie).not.toContain("/fastapi/auth/instagram");

      // Documented callback /auth/instagram/callback matches Path=/auth/instagram
      const cbRes = await fetch(
        `${prodUrl}/auth/instagram/callback?state=abc123&code=ok`,
        {
          redirect: "manual",
          headers: { Cookie: "cameo_oauth_state=abc123" },
        }
      );
      expect(cbRes.status).toBe(303);
    } finally {
      await new Promise<void>((resolve) => prodSrv.close(() => resolve()));
      await new Promise<void>((resolve) => stubFastApi.close(() => resolve()));
      db3.close();
    }
  });
});
