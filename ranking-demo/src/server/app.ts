import express, { type Request, type Response } from "express";
import cors from "cors";
import path from "node:path";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import type { CameoRecommendationEngine } from "../services/recommendation/engine.js";
import type { InteractionType } from "../types/index.js";
import { computeCombinedPreferenceVector } from "../services/recommendation/reciprocal-affinity.js";
import { computeCategoryAffinities } from "../services/embeddings.js";

function resolveUserId(req: Request): string {
  const headerUser = req.header("x-cameo-user-id");
  const queryUser = typeof req.query.userId === "string" ? req.query.userId : undefined;
  return (headerUser || queryUser || "maya_chen").trim();
}

/**
 * Lightweight reverse proxy to forward `/auth/*` and `/fastapi/*` to FastAPI in production
 * when VITE_API_BASE_URL is unset (same-site deployment). Never serves SPA index.html for OAuth/API routes.
 */
function proxyToFastApi(req: Request, res: Response, targetOrigin: string, stripFastApiPrefix: boolean) {
  let targetUrl: URL;
  try {
    const upstreamPath = stripFastApiPrefix
      ? req.originalUrl.replace(/^\/fastapi/, "") || "/"
      : req.originalUrl;
    targetUrl = new URL(upstreamPath, targetOrigin);
  } catch {
    res.status(502).json({ error: "Invalid FASTAPI_TARGET configuration." });
    return;
  }

  const client = targetUrl.protocol === "https:" ? https : http;
  const headers: Record<string, string | string[] | undefined> = {
    ...req.headers,
    host: targetUrl.host,
  };

  const proxyReq = client.request(
    targetUrl,
    {
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.status(proxyRes.statusCode ?? 502);
      for (const [key, value] of Object.entries(proxyRes.headers)) {
        if (value !== undefined) {
          res.setHeader(key, value);
        }
      }
      proxyRes.pipe(res);
    }
  );

  proxyReq.on("error", () => {
    if (!res.headersSent) {
      res.status(502).json({
        error: `FastAPI upstream unreachable at ${targetOrigin}. Configure VITE_FASTAPI_TARGET or VITE_API_BASE_URL.`,
      });
    }
  });

  if (req.body && Object.keys(req.body).length > 0 && req.method !== "GET" && req.method !== "HEAD") {
    const payload = JSON.stringify(req.body);
    proxyReq.setHeader("Content-Length", Buffer.byteLength(payload));
    proxyReq.write(payload);
  }
  proxyReq.end();
}

export function createApp(
  engine: CameoRecommendationEngine,
  options: {
    enableDebugPanel?: boolean;
    serveStaticClient?: boolean;
    fastApiTarget?: string;
  } = {}
) {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const enableDebugPanel =
    options.enableDebugPanel ?? process.env.CAMEO_ENABLE_DEBUG_PANEL !== "false";
  const fastApiTarget =
    options.fastApiTarget ??
    process.env.VITE_FASTAPI_TARGET ??
    process.env.FASTAPI_URL ??
    "http://127.0.0.1:8000";

  // Health & demo accounts listing
  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({
      status: "ok",
      embeddingModel: engine.embeddings.textModelVersion,
      debugPanelEnabled: enableDebugPanel,
    });
  });

  // Canonical creative roles & styles catalog (compatible with chantalzhang/cameo /catalog)
  app.get("/api/catalog", (_req: Request, res: Response) => {
    res.json({
      roles: [
        { slug: "filmmaker", label: "Filmmaker / videographer" },
        { slug: "photographer", label: "Photographer" },
        { slug: "fashion_designer", label: "Fashion designer" },
        { slug: "fashion_creator_stylist", label: "Fashion creator / stylist" },
        { slug: "model", label: "Model" },
        { slug: "motion_design", label: "Motion designer" },
        { slug: "music_production", label: "Music producer" },
        { slug: "sound_design", label: "Sound designer" },
        { slug: "animation", label: "Animator" },
        { slug: "graphic_design", label: "Graphic designer" },
        { slug: "creative_coding", label: "Creative coder" },
      ],
      styles: [
        { slug: "minimal", label: "Minimal" },
        { slug: "editorial", label: "Editorial / high-fashion" },
        { slug: "experimental", label: "Experimental / avant-garde" },
        { slug: "streetwear", label: "Streetwear" },
        { slug: "vintage", label: "Vintage / retro" },
        { slug: "monochrome", label: "Monochrome" },
        { slug: "atmospheric", label: "Atmospheric" },
        { slug: "architectural", label: "Architectural" },
      ],
    });
  });

  app.get("/api/creators", (_req: Request, res: Response) => {
    const creators = engine.creators.listAllCreators().map((c) => ({
      creatorId: c.creatorId,
      username: c.username,
      displayName: c.displayName,
      bio: c.bio,
      location: c.location,
      ageCohort: c.ageCohort,
      creativeDisciplines: c.creativeDisciplines,
      creativeStyles: c.creativeStyles,
      offeredCapabilities: c.offeredCapabilities,
      desiredCapabilities: c.desiredCapabilities,
      desiredProjectFormats: c.desiredProjectFormats,
      collaborationIntentText: c.collaborationIntentText,
      interactionCount: c.interactionCount,
      openToCollaboration: c.openToCollaboration,
      discoveryOptedIn: c.discoveryOptedIn,
    }));
    res.json({ creators });
  });

  // GET /api/feed
  app.get("/api/feed", (req: Request, res: Response) => {
    try {
      const userId = resolveUserId(req);
      const limit = req.query.limit ? Number(req.query.limit) : 10;
      const cursor = typeof req.query.cursor === "string" ? req.query.cursor : undefined;
      const excludeRaw =
        typeof req.query.excludeCreatorIds === "string"
          ? req.query.excludeCreatorIds
          : "";
      const excludeCreatorIds = excludeRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const feed = engine.getFeed({
        userId,
        limit,
        cursor,
        excludeCreatorIds,
      });
      res.json(feed);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // POST /api/interactions
  app.post("/api/interactions", (req: Request, res: Response) => {
    try {
      const userId = resolveUserId(req);
      const { targetCreatorId, videoId, interactionType, interactionId, metadata } =
        req.body as {
          targetCreatorId?: string;
          videoId?: string;
          interactionType?: InteractionType;
          interactionId?: string;
          metadata?: Record<string, unknown>;
        };

      if (!targetCreatorId || !interactionType) {
        res.status(400).json({
          error: "targetCreatorId and interactionType are required",
        });
        return;
      }

      const result = engine.recordInteraction({
        userId,
        targetCreatorId,
        videoId,
        interactionType,
        interactionId,
        metadata,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // POST /api/likes
  app.post("/api/likes", (req: Request, res: Response) => {
    try {
      const userId = resolveUserId(req);
      const { videoId, interactionId } = req.body as {
        videoId?: string;
        interactionId?: string;
      };
      if (!videoId) {
        res.status(400).json({ error: "videoId is required" });
        return;
      }

      const result = engine.handleCameoLike({
        userId,
        videoId,
        interactionId,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // DELETE /api/likes/:creatorId
  app.delete("/api/likes/:creatorId", (req: Request, res: Response) => {
    try {
      const userId = resolveUserId(req);
      const creatorId = String(req.params.creatorId);
      const result = engine.withdrawCameoLike(userId, creatorId);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // GET /api/preferences
  app.get("/api/preferences", (req: Request, res: Response) => {
    try {
      const userId = resolveUserId(req);
      const creator = engine.creators.getCreatorById(userId);
      if (!creator) {
        res.status(404).json({ error: "Creator not found" });
        return;
      }

      const combined = computeCombinedPreferenceVector(creator, engine.config);
      res.json({
        creatorId: creator.creatorId,
        username: creator.username,
        displayName: creator.displayName,
        bio: creator.bio,
        creativeDisciplines: creator.creativeDisciplines,
        creativeStyles: creator.creativeStyles,
        offeredCapabilities: creator.offeredCapabilities,
        desiredCapabilities: creator.desiredCapabilities,
        desiredProjectFormats: creator.desiredProjectFormats,
        collaborationIntentText: creator.collaborationIntentText,
        openToCollaboration: creator.openToCollaboration,
        discoveryOptedIn: creator.discoveryOptedIn,
        interactionCount: creator.interactionCount,
        feedRevision: engine.creators.getFeedRevision(userId),
        identityEmbedding: creator.identityEmbedding,
        combinedPreferenceEmbedding: combined,
        shortTermPreferenceEmbedding: creator.shortTermPreferenceEmbedding,
        longTermPreferenceEmbedding: creator.longTermPreferenceEmbedding,
        categoryAffinities: {
          identity: computeCategoryAffinities(creator.identityEmbedding, engine.embeddings),
          combined: computeCategoryAffinities(combined, engine.embeddings),
        },
        directAcquaintances: engine.socialGraph.getDirectAcquaintances(userId),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // PATCH /api/preferences
  app.patch("/api/preferences", (req: Request, res: Response) => {
    try {
      const userId = resolveUserId(req);
      const updated = engine.creators.updateCollaborationPreferences(userId, req.body);
      res.json({
        creatorId: updated.creatorId,
        desiredCapabilities: updated.desiredCapabilities,
        desiredProjectFormats: updated.desiredProjectFormats,
        collaborationIntentText: updated.collaborationIntentText,
        openToCollaboration: updated.openToCollaboration,
        discoveryOptedIn: updated.discoveryOptedIn,
        feedRevision: engine.creators.getFeedRevision(userId),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // POST /api/preferences/reset
  app.post("/api/preferences/reset", (req: Request, res: Response) => {
    try {
      const userId = resolveUserId(req);
      const feedRevision = engine.preferenceLearning.resetLearnedPreferences(userId);
      res.json({ reset: true, feedRevision });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // GET /api/cameos
  app.get("/api/cameos", (req: Request, res: Response) => {
    try {
      const userId = resolveUserId(req);
      const cameos = engine.matching.getCameosForCreator(userId);
      res.json({ cameos });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // POST /api/cameos/:id/introduction
  app.post("/api/cameos/:id/introduction", (req: Request, res: Response) => {
    try {
      const userId = resolveUserId(req);
      const cameoId = String(req.params.id);
      const note = typeof req.body?.note === "string" ? req.body.note : "";
      const updated = engine.matching.requestIntroduction(cameoId, userId, note);

      engine.recordInteraction({
        userId,
        targetCreatorId: updated.partner.creatorId,
        videoId: updated.myLikedVideo.id,
        interactionType: "introduction_requested",
        metadata: { cameoId },
      });

      res.json({ cameo: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // GET /api/recommendations/:creatorId/explanation
  app.get("/api/recommendations/:creatorId/explanation", (req: Request, res: Response) => {
    try {
      const userId = resolveUserId(req);
      const targetCreatorId = String(req.params.creatorId);
      const detail = engine.getExplanationForCreator(userId, targetCreatorId);
      if (!detail) {
        res.status(404).json({ error: "Creator not currently in eligible recommendations" });
        return;
      }
      res.json({
        creatorId: detail.creatorId,
        reason: detail.reason,
        discoveryType: detail.discoveryType,
        introduction: detail.introductionPath,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // GET /api/internal/recommendation-debug
  app.get("/api/internal/recommendation-debug", (req: Request, res: Response) => {
    if (!enableDebugPanel) {
      res.status(403).json({ error: "CAMEO Intelligence debug panel is disabled" });
      return;
    }
    try {
      const userId = resolveUserId(req);
      const snapshot = engine.getDebugSnapshot(userId);
      res.json(snapshot);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Forward /auth/* and /fastapi/* to FastAPI upstream so OAuth & FastAPI calls never fall through to SPA HTML
  app.use("/auth", (req: Request, res: Response) => {
    proxyToFastApi(req, res, fastApiTarget, false);
  });
  app.use("/fastapi", (req: Request, res: Response) => {
    proxyToFastApi(req, res, fastApiTarget, true);
  });

  // Optionally serve built Vite client in production
  if (options.serveStaticClient) {
    const clientDist = path.resolve(process.cwd(), "dist", "client");
    if (fs.existsSync(clientDist)) {
      app.use(express.static(clientDist));
      app.get("/{*path}", (_req, res) => {
        res.sendFile(path.join(clientDist, "index.html"));
      });
    }
  }

  return app;
}
