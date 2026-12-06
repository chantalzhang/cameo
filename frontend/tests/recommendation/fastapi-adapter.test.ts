import { describe, expect, it } from "vitest";
import {
  deriveEmbedUrl,
  normalizeFastApiFeedResponse,
  normalizeFastApiPostToRecommendation,
  type FastApiFeedPost,
} from "../../src/client/api/fastapi-adapter.js";

describe("FastAPI (chantalzhang/cameo) wire adapter", () => {
  const sampleRow: FastApiFeedPost = {
    id: "C9abc123XYZ",
    platform: "instagram",
    url: "https://www.instagram.com/reel/C9abc123XYZ/",
    caption: "",
    hashtags: ["#editorial", "#monochrome"],
    mentions: ["@studio"],
    tagged_users: [],
    coauthors: [],
    published_at: "2026-12-01T12:00:00Z",
    duration_seconds: 26.5,
    transcript: "Shot this monochrome editorial sequence on 16mm in Soho.",
    creator: {
      username: "clara.atelier",
      name: "Clara Morel",
      profile_url: "https://www.instagram.com/clara.atelier/",
      bio: "Sculptural fashion designer.",
      website: "https://clara.example",
      category: "Fashion Designer",
      member_id: "11111111-2222-3333-4444-555555555555",
    },
  };

  it("normalizes flat FastAPI /feed rows including transcript fallback and derived embedUrl", () => {
    const rec = normalizeFastApiPostToRecommendation(sampleRow, "fastapi_0_1");
    expect(rec.creatorId).toBe("11111111-2222-3333-4444-555555555555");
    expect(rec.post.permalink).toBe(sampleRow.url);
    expect(rec.post.embedUrl).toBe("https://www.instagram.com/reel/C9abc123XYZ/embed/captioned/");
    expect(rec.post.duration).toBe(26.5);
    expect(rec.post.caption).toContain("Shot this monochrome editorial sequence");
    expect(rec.creator.displayName).toBe("Clara Morel");
    expect(rec.creator.identityEmbedding.length).toBe(32);
  });

  it("handles public imported creators with null member_id cleanly", () => {
    const publicRow: FastApiFeedPost = {
      ...sampleRow,
      duration_seconds: null,
      creator: { ...sampleRow.creator, member_id: null },
    };
    const res = normalizeFastApiFeedResponse([publicRow], 0, 20);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].creatorId).toBe("ig_creator_clara.atelier");
    expect(res.items[0].post.duration).toBeUndefined();
    expect(res.nextCursor).toBeNull();
  });

  it("derives official TikTok and Instagram embed URLs", () => {
    expect(deriveEmbedUrl("tiktok", "https://www.tiktok.com/@u/video/123", "123")).toBe(
      "https://www.tiktok.com/player/v1/123"
    );
    expect(deriveEmbedUrl("instagram", "https://www.instagram.com/reel/XYZ/", "XYZ")).toBe(
      "https://www.instagram.com/reel/XYZ/embed/captioned/"
    );
  });
});
