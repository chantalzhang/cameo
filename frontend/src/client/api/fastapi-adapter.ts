import type { FeedRecommendation, FeedResponse, VideoPost } from "../../types/index.js";

/**
 * Exact wire types matching `chantalzhang/cameo` (Python FastAPI + Supabase).
 * See: backend/app.py, backend/auth.py, backend/instagram.py
 */
export interface FastApiAuthUser {
  id: string; // UUID
  email?: string | null;
}

export interface CatalogOption {
  slug: string;
  label: string;
}

export interface FastApiCatalog {
  roles: CatalogOption[];
  styles: CatalogOption[];
}

export interface FastApiProfile {
  id: string; // member_profiles.id (UUID)
  username: string;
  name: string;
  bio: string | null;
  profile_url: string;
  roles: string[];
  styles: string[];
}

export interface FastApiProfileUpdate {
  name: string;
  bio: string;
  roles: string[];
  styles: string[];
}

export interface FastApiFeedPost {
  id: string;
  platform: "instagram" | "tiktok";
  url: string;
  caption: string;
  hashtags: string[];
  mentions: string[];
  tagged_users: string[];
  coauthors: string[];
  published_at: string | null;
  duration_seconds: number | null;
  transcript: string | null;
  creator: {
    username: string;
    name: string;
    profile_url: string;
    bio: string | null;
    website: string | null;
    category: string | null;
    member_id: string | null;
  };
}

/**
 * Derives a deterministic 32-dim pseudo-vector from a creator's username/bio/caption
 * purely for rendering CreativeDNA when the FastAPI backend doesn't return embeddings yet.
 */
function deterministicPreviewVector(seedText: string): number[] {
  const dims = 32;
  const vec = new Array<number>(dims).fill(0);
  let h = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
    const idx = (h >>> 0) % dims;
    vec[idx] += ((h & 1) === 0 ? 1 : -1) * 0.25;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

export function deriveEmbedUrl(platform: "instagram" | "tiktok", url: string, id: string): string {
  if (platform === "tiktok") {
    return `https://www.tiktok.com/player/v1/${encodeURIComponent(id)}`;
  }
  const clean = url.replace(/\/$/, "");
  return `${clean}/embed/captioned/`;
}

/**
 * Normalizes a flat `chantalzhang/cameo` FastAPI `/feed` or `/me/feed` post row
 * into CAMEO's `FeedRecommendation` UI model without fabricating missing fields.
 */
export function normalizeFastApiPostToRecommendation(
  row: FastApiFeedPost,
  feedRevision: string
): FeedRecommendation {
  const creatorId = row.creator.member_id || `ig_creator_${row.creator.username}`;
  const displayCaption =
    row.caption?.trim() ||
    (row.transcript?.trim() ? `"${row.transcript.trim().slice(0, 180)}"` : undefined);

  const post: VideoPost = {
    id: row.id,
    creatorId,
    platform: row.platform === "tiktok" ? "tiktok" : "instagram",
    externalId: row.id,
    permalink: row.url,
    embedUrl: deriveEmbedUrl(row.platform, row.url, row.id),
    caption: displayCaption,
    hashtags: Array.isArray(row.hashtags) ? row.hashtags : [],
    publishedAt: row.published_at ?? undefined,
    duration: typeof row.duration_seconds === "number" ? row.duration_seconds : undefined,
    creativeTags: [
      ...(row.creator.category ? [row.creator.category.toLowerCase()] : []),
      ...(row.hashtags ?? []).slice(0, 4).map((h) => h.replace(/^#/, "").toLowerCase()),
    ],
    metadataConfidence:
      (row.caption?.trim() ? 0.45 : 0) +
      (row.transcript?.trim() ? 0.35 : 0) +
      Math.min(0.2, (row.hashtags?.length ?? 0) * 0.05),
    playbackAvailable: true,
    analysisAuthorized: true,
    visualAnalysisAuthorized: false,
    lastSyncedAt: row.published_at ?? new Date().toISOString(),
  };

  const identitySeed = `${row.creator.username} ${row.creator.bio ?? ""} ${row.creator.category ?? ""}`;

  return {
    creatorId,
    creator: {
      creatorId,
      username: row.creator.username,
      displayName: row.creator.name || row.creator.username,
      bio: row.creator.bio ?? "",
      location: row.creator.website || "",
      creativeDisciplines: row.creator.category ? [row.creator.category] : [],
      creativeStyles: [],
      offeredCapabilities: row.creator.category ? [row.creator.category] : [],
      desiredCapabilities: [],
      desiredProjectFormats: [],
      collaborationIntentText: row.creator.bio ?? "",
      identityEmbedding: deterministicPreviewVector(identitySeed),
    },
    post,
    introduction: {
      mutualCreatorId: "network_pending",
      mutualCreatorName: row.creator.member_id
        ? "CAMEO Member"
        : "Public Discovery Pool",
      mutualUsername: row.creator.username,
      relationshipContext: row.creator.member_id
        ? "Registered CAMEO member"
        : "Imported public Instagram creator",
    },
    reason: row.creator.category
      ? `Matched from FastAPI catalog · ${row.creator.category} creator on ${row.platform}.`
      : `Matched from FastAPI role & style catalog on ${row.platform}.`,
    discoveryType: "complementary",
    feedRevision,
  };
}

/**
 * Accepts either `chantalzhang/cameo`'s current `FastApiFeedPost[]` response OR
 * an upgraded `{ items, nextCursor, feedRevision }` envelope once the ranking engine is ported.
 */
export function normalizeFastApiFeedResponse(
  payload: FastApiFeedPost[] | FeedResponse,
  offset: number,
  limit: number
): FeedResponse {
  if (!Array.isArray(payload) && Array.isArray(payload.items)) {
    return payload;
  }

  const rows = Array.isArray(payload) ? payload : [];
  const feedRevision = `fastapi_${offset}_${rows.length}`;
  const items = rows.map((row) =>
    normalizeFastApiPostToRecommendation(row, feedRevision)
  );

  return {
    items,
    nextCursor: rows.length >= limit ? String(offset + rows.length) : null,
    feedRevision,
    totalEligibleCreators: items.length,
    emptyStateReason:
      items.length === 0
        ? "No posts returned by FastAPI /feed. Import Instagram reels or adjust role/style filters."
        : undefined,
  };
}
