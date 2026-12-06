import type { VideoPost, VideoProvider } from "../../types/index.js";
import { extractHashtagsFromText } from "./tiktok.js";

/**
 * Official Instagram Graph / oEmbed adapter.
 * - Never downloads or rehosts Reels video files.
 * - Does not assume Instagram embeds expose playback events, autoplay, or seeking controls.
 * - Gracefully handles missing duration/dimensions (Instagram Basic/Graph API often omits them).
 */
export interface InstagramRawMediaPayload {
  id: string;
  permalink?: string;
  embed_url?: string;
  thumbnail_url?: string;
  caption?: string;
  timestamp?: string; // ISO-8601
  // Often absent in Instagram Graph API responses for Reels:
  duration?: number;
  width?: number;
  height?: number;
  creative_tags?: string[];
  playback_available?: boolean;
  analysis_authorized?: boolean;
  visual_analysis_authorized?: boolean;
}

export class InstagramProvider implements VideoProvider {
  public readonly platform = "instagram" as const;
  public readonly supportsAutoplay = false;
  public readonly supportsPlaybackEvents = false;
  public readonly supportsSeeking = false;

  getPlaybackReference(post: VideoPost): string {
    if (post.embedUrl) {
      return post.embedUrl;
    }
    const base = post.permalink.replace(/\/$/, "");
    return `${base}/embed/captioned/`;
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
    const payload = raw as unknown as InstagramRawMediaPayload;
    if (!payload.id) {
      throw new Error("Instagram payload missing required external media id");
    }

    const caption =
      typeof payload.caption === "string" && payload.caption.trim()
        ? payload.caption.trim()
        : undefined;

    const hashtags = extractHashtagsFromText(caption);
    const permalink =
      payload.permalink ||
      `https://www.instagram.com/reel/${encodeURIComponent(payload.id)}/`;
    const embedUrl =
      payload.embed_url || `${permalink.replace(/\/$/, "")}/embed/captioned/`;

    return {
      id: `ig_${payload.id}`,
      creatorId,
      platform: "instagram",
      externalId: String(payload.id),
      permalink,
      embedUrl,
      thumbnailUrl: payload.thumbnail_url || undefined,
      caption,
      hashtags,
      publishedAt:
        typeof payload.timestamp === "string" ? payload.timestamp : undefined,
      // Explicitly preserve undefined when Instagram omits duration or dimensions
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
