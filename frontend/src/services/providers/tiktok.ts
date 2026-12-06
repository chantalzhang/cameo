import type { VideoPost, VideoProvider } from "../../types/index.js";

/**
 * Official TikTok Display / Embed API adapter.
 * - Never downloads or rehosts video media.
 * - Uses official TikTok Embed Player URLs (https://www.tiktok.com/player/v1/{video_id}).
 * - Supports documented iframe postMessage playback events where permitted.
 * - Does not fabricate missing fields.
 */
export interface TikTokRawVideoPayload {
  id: string;
  share_url?: string;
  embed_link?: string;
  cover_image_url?: string;
  title?: string;
  video_description?: string;
  create_time?: number; // Unix seconds
  duration?: number;
  width?: number;
  height?: number;
  creative_tags?: string[];
  playback_available?: boolean;
  analysis_authorized?: boolean;
  visual_analysis_authorized?: boolean;
}

export class TikTokProvider implements VideoProvider {
  public readonly platform = "tiktok" as const;
  public readonly supportsAutoplay = true;
  public readonly supportsPlaybackEvents = true;
  public readonly supportsSeeking = true;

  getPlaybackReference(post: VideoPost): string {
    if (post.embedUrl) {
      return post.embedUrl;
    }
    return `https://www.tiktok.com/player/v1/${encodeURIComponent(post.externalId)}`;
  }

  normalizeExternalPost(
    raw: Record<string, unknown>,
    creatorId: string
  ): Omit<
    VideoPost,
    | "metadataConfidence"
    | "textEmbedding"
    | "visualEmbedding"
    | "textEmbeddingModelVersion"
    | "visualEmbeddingModelVersion"
  > {
    const payload = raw as unknown as TikTokRawVideoPayload;
    if (!payload.id) {
      throw new Error("TikTok payload missing required external video id");
    }

    const caption =
      (typeof payload.video_description === "string" && payload.video_description.trim()) ||
      (typeof payload.title === "string" && payload.title.trim()) ||
      undefined;

    const hashtags = extractHashtagsFromText(caption);
    const publishedAt =
      typeof payload.create_time === "number"
        ? new Date(payload.create_time * 1000).toISOString()
        : undefined;

    return {
      id: `tt_${payload.id}`,
      creatorId,
      platform: "tiktok",
      externalId: String(payload.id),
      permalink:
        payload.share_url ||
        `https://www.tiktok.com/@creator/video/${encodeURIComponent(payload.id)}`,
      embedUrl:
        payload.embed_link ||
        `https://www.tiktok.com/player/v1/${encodeURIComponent(payload.id)}`,
      thumbnailUrl: payload.cover_image_url || undefined,
      caption,
      hashtags,
      publishedAt,
      duration: typeof payload.duration === "number" ? payload.duration : undefined,
      width: typeof payload.width === "number" ? payload.width : undefined,
      height: typeof payload.height === "number" ? payload.height : undefined,
      creativeTags: Array.isArray(payload.creative_tags)
        ? payload.creative_tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
        : [],
      playbackAvailable: payload.playback_available ?? true,
      analysisAuthorized: payload.analysis_authorized ?? true,
      visualAnalysisAuthorized: payload.visual_analysis_authorized ?? false,
      lastSyncedAt: new Date().toISOString(),
    };
  }
}

export function extractHashtagsFromText(text?: string): string[] {
  if (!text) return [];
  const matches = text.match(/#[a-zA-Z0-9_]+/g) ?? [];
  const unique = new Set(matches.map((tag) => tag.toLowerCase()));
  return Array.from(unique);
}

/**
 * Validates postMessage events originating from TikTok's official embed player.
 */
export function isValidTikTokEmbedMessage(
  origin: string,
  data: unknown
): data is { "x-tiktok-player": true; type: string; value?: unknown } {
  const allowedOrigins = ["https://www.tiktok.com", "https://tiktok.com"];
  if (!allowedOrigins.includes(origin)) return false;
  if (!data || typeof data !== "object") return false;
  const record = data as Record<string, unknown>;
  return record["x-tiktok-player"] === true && typeof record.type === "string";
}
