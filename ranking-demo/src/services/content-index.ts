import type { CameoDatabase } from "../db/database.js";
import type { CreatorProfile, Platform, VideoPost, VideoProvider } from "../types/index.js";
import type { EmbeddingService } from "./embeddings.js";
import { TikTokProvider } from "./providers/tiktok.js";
import { InstagramProvider } from "./providers/instagram.js";
import { clamp01, isZeroVector, weightedBlend } from "./recommendation/vector-math.js";

/**
 * Generic social media hashtags excluded from meaningful creative categorization (Section 7).
 */
export const GENERIC_HASHTAGS = new Set([
  "#fyp",
  "#foryou",
  "#foryoupage",
  "#viral",
  "#trending",
  "#reels",
  "#reelsinstagram",
  "#explore",
  "#explorepage",
  "#tiktok",
  "#instagood",
  "#video",
  "#lol",
  "#lmao",
  "#mood",
  "#daily",
  "#newpost",
  "#watch",
  "#follow",
  "#like",
]);

const CREATIVE_KEYWORD_HINTS = [
  "film", "cinema", "cinematography", "35mm", "16mm", "lens", "lighting", "camera",
  "motion", "mograph", "vfx", "kinetic", "typography", "3d", "blender", "houdini", "c4d",
  "animation", "stopmotion", "cel", "frame", "music", "synth", "score", "sound", "foley",
  "ambient", "beat", "photo", "portrait", "editorial", "analog", "fashion", "garment",
  "styling", "runway", "graphic", "poster", "identity", "print", "shader", "generative",
  "touchdesigner", "interactive", "installation", "documentary", "storytelling", "color",
  "grading", "edit", "montage", "brutalist", "minimalist", "architectural", "experimental",
];

export function filterMeaningfulHashtags(hashtags: string[]): string[] {
  return hashtags
    .map((h) => (h.startsWith("#") ? h.toLowerCase() : `#${h.toLowerCase()}`))
    .filter((h) => h.length > 2 && !GENERIC_HASHTAGS.has(h));
}

/**
 * Computes metadata confidence in [0, 1] (Section 7).
 * Considers:
 * - Caption informativeness (excluding generic filler)
 * - Number of meaningful creative hashtags/descriptors
 * - Creator-confirmed creative tags
 * - Availability of authorized visual analysis
 * - Consistency between caption/hashtags and creator tags
 */
export function computeMetadataConfidence(input: {
  caption?: string;
  hashtags: string[];
  creativeTags: string[];
  hasVisualEmbedding: boolean;
  analysisAuthorized: boolean;
}): number {
  if (!input.analysisAuthorized) return 0;

  const meaningfulHashtags = filterMeaningfulHashtags(input.hashtags);
  const rawCaption = (input.caption ?? "")
    .replace(/#[a-zA-Z0-9_]+/g, " ")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const captionWords = rawCaption
    .toLowerCase()
    .split(" ")
    .filter((w) => w.length > 2 && !["another", "one", "lol", "just", "this", "that", "here", "new", "post", "vid", "video", "the", "and", "for", "with"].includes(w));

  const creativeMatches = captionWords.filter((w) =>
    CREATIVE_KEYWORD_HINTS.some((hint) => w.includes(hint) || hint.includes(w))
  );

  // 1. Caption informativeness (0..0.38)
  const captionLengthScore = Math.min(1, captionWords.length / 10);
  const captionDomainScore = Math.min(1, creativeMatches.length / 3);
  const captionScore = 0.38 * (0.45 * captionLengthScore + 0.55 * captionDomainScore);

  // 2. Meaningful hashtags (0..0.22)
  const hashtagScore = 0.22 * Math.min(1, meaningfulHashtags.length / 4);

  // 3. Creator-confirmed creative tags (0..0.25)
  const confirmedTagsScore = 0.25 * Math.min(1, input.creativeTags.length / 3);

  // 4. Optional authorized visual analysis (0..0.08)
  const visualScore = input.hasVisualEmbedding ? 0.08 : 0;

  // 5. Cross-source consistency bonus (0..0.07)
  let consistencyScore = 0;
  if (input.creativeTags.length > 0 && (meaningfulHashtags.length > 0 || captionWords.length > 2)) {
    const textBlob = `${rawCaption.toLowerCase()} ${meaningfulHashtags.join(" ")}`;
    const overlapping = input.creativeTags.filter((tag) =>
      tag
        .toLowerCase()
        .split(/\s+/)
        .some((part) => part.length > 3 && textBlob.includes(part))
    );
    consistencyScore = overlapping.length > 0 ? 0.07 : 0.02;
  }

  return Number(
    clamp01(
      captionScore + hashtagScore + confirmedTagsScore + visualScore + consistencyScore
    ).toFixed(4)
  );
}

/**
 * Computes the effective video embedding with creator-level fallback when metadata is weak (Section 7).
 * Only combines compatible embeddings (same model version and dimensions).
 */
export function computeEffectiveVideoEmbedding(
  post: VideoPost,
  creator: CreatorProfile
): number[] {
  const creatorFallback = creator.identityEmbedding;
  if (
    !post.analysisAuthorized ||
    !post.textEmbedding ||
    isZeroVector(post.textEmbedding) ||
    post.textEmbeddingModelVersion !== creator.embeddingModelVersion ||
    post.textEmbedding.length !== creatorFallback.length
  ) {
    return creatorFallback;
  }

  const conf = clamp01(post.metadataConfidence);
  if (conf <= 0.02) {
    return creatorFallback;
  }

  return weightedBlend([
    { vector: post.textEmbedding, weight: conf },
    { vector: creatorFallback, weight: 1 - conf },
  ]);
}

export class ContentIndexService {
  private readonly providers: Record<Platform, VideoProvider>;

  constructor(
    private readonly database: CameoDatabase,
    private readonly embeddings: EmbeddingService
  ) {
    this.providers = {
      tiktok: new TikTokProvider(),
      instagram: new InstagramProvider(),
    };
  }

  getProvider(platform: Platform): VideoProvider {
    return this.providers[platform];
  }

  /**
   * Normalizes and indexes a video post from either TikTok or Instagram,
   * computes metadataConfidence, and caches authorized embeddings.
   */
  indexExternalPost(
    platform: Platform,
    creatorId: string,
    rawPayload: Record<string, unknown>,
    optionalVisualDescriptor?: string
  ): VideoPost {
    const provider = this.providers[platform];
    const normalized = provider.normalizeExternalPost(rawPayload, creatorId);

    const meaningfulHashtags = filterMeaningfulHashtags(normalized.hashtags);
    const captionForEmbedding = (normalized.caption ?? "")
      .replace(/#[a-zA-Z0-9_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    let textEmbedding: number[] | undefined;
    let textModelVersion: string | undefined;
    let textDimensions: number | undefined;

    if (normalized.analysisAuthorized) {
      const combinedText = [
        captionForEmbedding,
        meaningfulHashtags.map((h) => h.slice(1)).join(" "),
        normalized.creativeTags.join(" "),
      ]
        .filter(Boolean)
        .join(" ")
        .trim();

      if (combinedText.length > 0) {
        const res = this.embeddings.embedTextSync(combinedText);
        if (!isZeroVector(res.vector)) {
          textEmbedding = res.vector;
          textModelVersion = res.modelVersion;
          textDimensions = res.dimensions;
        }
      }
    }

    let visualEmbedding: number[] | undefined;
    let visualModelVersion: string | undefined;
    let visualDimensions: number | undefined;
    if (
      normalized.analysisAuthorized &&
      normalized.visualAnalysisAuthorized &&
      normalized.thumbnailUrl &&
      optionalVisualDescriptor
    ) {
      const vis = this.embeddings.embedVisualThumbnail(optionalVisualDescriptor);
      if (!isZeroVector(vis.vector)) {
        visualEmbedding = vis.vector;
        visualModelVersion = vis.modelVersion;
        visualDimensions = vis.dimensions;
      }
    }

    const metadataConfidence = computeMetadataConfidence({
      caption: normalized.caption,
      hashtags: normalized.hashtags,
      creativeTags: normalized.creativeTags,
      hasVisualEmbedding: Boolean(visualEmbedding),
      analysisAuthorized: normalized.analysisAuthorized,
    });

    const post: VideoPost = {
      ...normalized,
      metadataConfidence,
      textEmbedding,
      textEmbeddingModelVersion: textModelVersion,
      visualEmbedding,
      visualEmbeddingModelVersion: visualModelVersion,
    };

    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO video_posts (
            id, creator_id, platform, external_id, permalink, embed_url, thumbnail_url,
            caption, hashtags_json, published_at, duration, width, height, creative_tags_json,
            metadata_confidence, playback_available, analysis_authorized, visual_analysis_authorized, last_synced_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            permalink = excluded.permalink,
            embed_url = excluded.embed_url,
            thumbnail_url = excluded.thumbnail_url,
            caption = excluded.caption,
            hashtags_json = excluded.hashtags_json,
            published_at = excluded.published_at,
            duration = excluded.duration,
            width = excluded.width,
            height = excluded.height,
            creative_tags_json = excluded.creative_tags_json,
            metadata_confidence = excluded.metadata_confidence,
            playback_available = excluded.playback_available,
            analysis_authorized = excluded.analysis_authorized,
            visual_analysis_authorized = excluded.visual_analysis_authorized,
            last_synced_at = excluded.last_synced_at`
        )
        .run(
          post.id,
          post.creatorId,
          post.platform,
          post.externalId,
          post.permalink,
          post.embedUrl,
          post.thumbnailUrl ?? null,
          post.caption ?? null,
          JSON.stringify(post.hashtags),
          post.publishedAt ?? null,
          post.duration ?? null,
          post.width ?? null,
          post.height ?? null,
          JSON.stringify(post.creativeTags),
          post.metadataConfidence,
          post.playbackAvailable ? 1 : 0,
          post.analysisAuthorized ? 1 : 0,
          post.visualAnalysisAuthorized ? 1 : 0,
          post.lastSyncedAt
        );

      this.database.db
        .prepare(
          `INSERT INTO video_embeddings (
            video_id, text_model_version, text_dimensions, text_embedding_json,
            visual_model_version, visual_dimensions, visual_embedding_json,
            metadata_confidence, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(video_id) DO UPDATE SET
            text_model_version = excluded.text_model_version,
            text_dimensions = excluded.text_dimensions,
            text_embedding_json = excluded.text_embedding_json,
            visual_model_version = excluded.visual_model_version,
            visual_dimensions = excluded.visual_dimensions,
            visual_embedding_json = excluded.visual_embedding_json,
            metadata_confidence = excluded.metadata_confidence,
            updated_at = excluded.updated_at`
        )
        .run(
          post.id,
          textModelVersion ?? null,
          textDimensions ?? null,
          textEmbedding ? JSON.stringify(textEmbedding) : null,
          visualModelVersion ?? null,
          visualDimensions ?? null,
          visualEmbedding ? JSON.stringify(visualEmbedding) : null,
          post.metadataConfidence,
          new Date().toISOString()
        );
    });

    return post;
  }

  getVideoById(videoId: string): VideoPost | null {
    const row = this.database.db
      .prepare(
        `SELECT vp.*, ve.text_model_version, ve.text_embedding_json,
                ve.visual_model_version, ve.visual_embedding_json
         FROM video_posts vp
         LEFT JOIN video_embeddings ve ON ve.video_id = vp.id
         WHERE vp.id = ?`
      )
      .get(videoId) as Record<string, unknown> | undefined;

    return row ? this.mapRowToVideoPost(row) : null;
  }

  getPostsByCreatorIds(creatorIds: string[]): Map<string, VideoPost[]> {
    const map = new Map<string, VideoPost[]>();
    if (creatorIds.length === 0) return map;

    const placeholders = creatorIds.map(() => "?").join(", ");
    const rows = this.database.db
      .prepare(
        `SELECT vp.*, ve.text_model_version, ve.text_embedding_json,
                ve.visual_model_version, ve.visual_embedding_json
         FROM video_posts vp
         LEFT JOIN video_embeddings ve ON ve.video_id = vp.id
         WHERE vp.creator_id IN (${placeholders})
         ORDER BY vp.published_at DESC`
      )
      .all(...creatorIds) as Record<string, unknown>[];

    for (const row of rows) {
      const post = this.mapRowToVideoPost(row);
      const list = map.get(post.creatorId) ?? [];
      list.push(post);
      map.set(post.creatorId, list);
    }
    return map;
  }

  revokePlatformAuthorization(creatorId: string, platform: Platform): void {
    this.database.transaction(() => {
      const col =
        platform === "tiktok" ? "platform_auth_tiktok" : "platform_auth_instagram";
      this.database.db
        .prepare(`UPDATE creator_profiles SET ${col} = 0, updated_at = ? WHERE creator_id = ?`)
        .run(new Date().toISOString(), creatorId);

      // Mark affected platform posts unauthorized & clear cached platform embeddings
      this.database.db
        .prepare(
          `UPDATE video_posts
           SET playback_available = 0, analysis_authorized = 0, visual_analysis_authorized = 0
           WHERE creator_id = ? AND platform = ?`
        )
        .run(creatorId, platform);

      this.database.db
        .prepare(
          `DELETE FROM video_embeddings
           WHERE video_id IN (SELECT id FROM video_posts WHERE creator_id = ? AND platform = ?)`
        )
        .run(creatorId, platform);
    });
  }

  private mapRowToVideoPost(row: Record<string, unknown>): VideoPost {
    return {
      id: String(row.id),
      creatorId: String(row.creator_id),
      platform: row.platform as Platform,
      externalId: String(row.external_id),
      permalink: String(row.permalink),
      embedUrl: String(row.embed_url),
      thumbnailUrl: row.thumbnail_url ? String(row.thumbnail_url) : undefined,
      caption: row.caption ? String(row.caption) : undefined,
      hashtags: JSON.parse(String(row.hashtags_json ?? "[]")),
      publishedAt: row.published_at ? String(row.published_at) : undefined,
      duration: row.duration !== null && row.duration !== undefined ? Number(row.duration) : undefined,
      width: row.width !== null && row.width !== undefined ? Number(row.width) : undefined,
      height: row.height !== null && row.height !== undefined ? Number(row.height) : undefined,
      creativeTags: JSON.parse(String(row.creative_tags_json ?? "[]")),
      textEmbedding: row.text_embedding_json
        ? JSON.parse(String(row.text_embedding_json))
        : undefined,
      textEmbeddingModelVersion: row.text_model_version
        ? String(row.text_model_version)
        : undefined,
      visualEmbedding: row.visual_embedding_json
        ? JSON.parse(String(row.visual_embedding_json))
        : undefined,
      visualEmbeddingModelVersion: row.visual_model_version
        ? String(row.visual_model_version)
        : undefined,
      metadataConfidence: Number(row.metadata_confidence ?? 0),
      playbackAvailable: Boolean(row.playback_available),
      analysisAuthorized: Boolean(row.analysis_authorized),
      visualAnalysisAuthorized: Boolean(row.visual_analysis_authorized),
      lastSyncedAt: String(row.last_synced_at),
    };
  }
}
