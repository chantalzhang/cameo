import type {
  CameoMatch,
  FeedResponse,
  InteractionType,
} from "../../types/index.js";
import type { DebugSnapshot, LikeResult } from "../../services/recommendation/engine.js";
import {
  normalizeFastApiFeedResponse,
  type CatalogOption,
  type FastApiAuthUser,
  type FastApiCatalog,
  type FastApiFeedPost,
  type FastApiProfile,
  type FastApiProfileUpdate,
} from "./fastapi-adapter.js";

export type BackendMode = "demo" | "fastapi";

export interface CreatorSummary {
  creatorId: string;
  username: string;
  displayName: string;
  bio: string;
  location: string;
  ageCohort: "minor" | "adult";
  creativeDisciplines: string[];
  creativeStyles: string[];
  offeredCapabilities: string[];
  desiredCapabilities: string[];
  desiredProjectFormats: string[];
  collaborationIntentText: string;
  interactionCount: number;
  openToCollaboration: boolean;
  discoveryOptedIn: boolean;
}

export interface UserPreferencesPayload {
  creatorId: string;
  username: string;
  displayName: string;
  bio?: string;
  profileUrl?: string;
  creativeDisciplines: string[];
  creativeStyles: string[];
  offeredCapabilities: string[];
  desiredCapabilities: string[];
  desiredProjectFormats: string[];
  collaborationIntentText: string;
  openToCollaboration: boolean;
  discoveryOptedIn: boolean;
  interactionCount: number;
  feedRevision: string;
  identityEmbedding: number[];
  combinedPreferenceEmbedding: number[];
  shortTermPreferenceEmbedding: number[];
  longTermPreferenceEmbedding: number[];
  categoryAffinities: {
    identity: Array<{ category: string; score: number }>;
    combined: Array<{ category: string; score: number }>;
  };
  directAcquaintances: Array<{
    creatorId: string;
    username: string;
    displayName: string;
    relationshipContext: string;
  }>;
}

export const INITIAL_BACKEND_MODE: BackendMode =
  import.meta.env.VITE_API_MODE === "fastapi" ? "fastapi" : "demo";

/**
 * Resolves the FastAPI base URL:
 * - Uses VITE_API_BASE_URL if explicitly set (e.g. https://api.cameo.app)
 * - Otherwise uses Vite's dev proxy at `/fastapi` (rewritten to http://localhost:8000)
 */
export function getFastApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (configured) {
    return configured.replace(/\/$/, "");
  }
  return "/fastapi";
}

/**
 * OAuth & session endpoints (`/auth/instagram/start`, `/auth/instagram/callback`, `/auth/logout`)
 * must live at `/auth/*` (not `/fastapi/auth/*`) when same-site proxied so the backend's
 * `path="/auth/instagram"` state cookie is sent on the documented `/auth/instagram/callback` URI.
 */
export function getFastApiAuthRoot(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (configured) {
    return configured.replace(/\/$/, "");
  }
  return "";
}

export function getInstagramSignInUrl(): string {
  return `${getFastApiAuthRoot()}/auth/instagram/start`;
}

async function demoFetch<T>(
  url: string,
  userId: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "x-cameo-user-id": userId,
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(body.error || `Request failed (${res.status})`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  return res.json() as Promise<T>;
}

async function fastApiFetch<T>(
  path: string,
  bearerToken?: string | null,
  init?: RequestInit
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (bearerToken) {
    headers["Authorization"] = `Bearer ${bearerToken}`;
  }
  const res = await fetch(`${getFastApiBaseUrl()}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });
  if (res.status === 204) {
    return undefined as unknown as T;
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const err = new Error(body.detail || body.error || `FastAPI request failed (${res.status})`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  return res.json() as Promise<T>;
}

const FALLBACK_CATALOG: FastApiCatalog = {
  roles: [
    { slug: "filmmaker", label: "Filmmaker / videographer" },
    { slug: "photographer", label: "Photographer" },
    { slug: "fashion_designer", label: "Fashion designer" },
    { slug: "fashion_creator_stylist", label: "Fashion creator / stylist" },
    { slug: "model", label: "Model" },
  ],
  styles: [
    { slug: "minimal", label: "Minimal" },
    { slug: "editorial", label: "Editorial / high-fashion" },
    { slug: "experimental", label: "Experimental / avant-garde" },
    { slug: "streetwear", label: "Streetwear" },
    { slug: "vintage", label: "Vintage / retro" },
  ],
};

export const cameoApi = {
  // --- Auth & Catalog (works across FastAPI and Demo modes) ---
  async getCatalog(
    mode: BackendMode,
    userId: string,
    signal?: AbortSignal
  ): Promise<FastApiCatalog> {
    try {
      if (mode === "fastapi") {
        return await fastApiFetch<FastApiCatalog>("/catalog", null, { signal });
      }
      return await demoFetch<FastApiCatalog>("/api/catalog", userId, { signal });
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err;
      return FALLBACK_CATALOG;
    }
  },

  async getFastApiCurrentUser(
    bearerToken?: string | null,
    signal?: AbortSignal
  ): Promise<FastApiAuthUser | null> {
    try {
      return await fastApiFetch<FastApiAuthUser>("/me", bearerToken, { signal });
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err;
      const status = (err as { status?: number }).status;
      if (status === 401 || status === 403) return null;
      throw err;
    }
  },

  async logoutFastApi(bearerToken?: string | null): Promise<void> {
    const headers: Record<string, string> = {};
    if (bearerToken) {
      headers["Authorization"] = `Bearer ${bearerToken}`;
    }
    const res = await fetch(`${getFastApiAuthRoot()}/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers,
    });
    if (!res.ok && res.status !== 204) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || `Logout failed (${res.status})`);
    }
  },

  async getFastApiProfile(
    bearerToken?: string | null,
    signal?: AbortSignal
  ): Promise<FastApiProfile | null> {
    try {
      return await fastApiFetch<FastApiProfile>("/me/profile", bearerToken, { signal });
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err;
      const status = (err as { status?: number }).status;
      if (status === 401 || status === 404) return null;
      throw err;
    }
  },

  async updateFastApiProfile(
    patch: FastApiProfileUpdate,
    bearerToken?: string | null
  ): Promise<FastApiProfile> {
    return fastApiFetch<FastApiProfile>("/me/profile", bearerToken, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  async getFastApiFeed(params: {
    authenticated: boolean;
    limit?: number;
    offset?: number;
    roles?: string[];
    styles?: string[];
    bearerToken?: string | null;
    signal?: AbortSignal;
  }): Promise<FeedResponse> {
    const limit = params.limit ?? 20;
    const offset = params.offset ?? 0;
    const qs = new URLSearchParams();
    qs.set("limit", String(limit));
    qs.set("offset", String(offset));

    if (!params.authenticated) {
      for (const role of params.roles ?? []) qs.append("roles", role);
      for (const style of params.styles ?? []) qs.append("styles", style);
    }

    const endpoint = params.authenticated
      ? `/me/feed?${qs.toString()}`
      : `/feed?${qs.toString()}`;

    const raw = await fastApiFetch<FastApiFeedPost[] | FeedResponse>(
      endpoint,
      params.bearerToken,
      { signal: params.signal }
    );
    return normalizeFastApiFeedResponse(raw, offset, limit);
  },

  // --- Demo Engine APIs (Local TS Express Backend) ---
  listCreators(userId: string, signal?: AbortSignal) {
    return demoFetch<{ creators: CreatorSummary[] }>("/api/creators", userId, { signal });
  },
  getFeed(
    userId: string,
    params: {
      limit?: number;
      cursor?: string;
      excludeCreatorIds?: string[];
      signal?: AbortSignal;
    } = {}
  ) {
    const qs = new URLSearchParams();
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.cursor) qs.set("cursor", params.cursor);
    if (params.excludeCreatorIds && params.excludeCreatorIds.length > 0) {
      qs.set("excludeCreatorIds", params.excludeCreatorIds.join(","));
    }
    return demoFetch<FeedResponse>(`/api/feed?${qs.toString()}`, userId, {
      signal: params.signal,
    });
  },
  likeVideo(userId: string, videoId: string) {
    return demoFetch<LikeResult>("/api/likes", userId, {
      method: "POST",
      body: JSON.stringify({ videoId }),
    });
  },
  withdrawLike(userId: string, creatorId: string) {
    return demoFetch<{ withdrawn: boolean; feedRevision: string }>(
      `/api/likes/${encodeURIComponent(creatorId)}`,
      userId,
      { method: "DELETE" }
    );
  },
  recordInteraction(
    userId: string,
    payload: {
      targetCreatorId: string;
      videoId?: string;
      interactionType: InteractionType;
    }
  ) {
    return demoFetch<{ created: boolean; feedRevision: string }>(
      "/api/interactions",
      userId,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );
  },
  getPreferences(userId: string, signal?: AbortSignal) {
    return demoFetch<UserPreferencesPayload>("/api/preferences", userId, { signal });
  },
  updatePreferences(
    userId: string,
    patch: {
      desiredCapabilities?: string[];
      desiredProjectFormats?: string[];
      collaborationIntentText?: string;
      openToCollaboration?: boolean;
      discoveryOptedIn?: boolean;
    }
  ) {
    return demoFetch<Record<string, unknown>>("/api/preferences", userId, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },
  resetPreferences(userId: string) {
    return demoFetch<{ reset: boolean; feedRevision: string }>(
      "/api/preferences/reset",
      userId,
      { method: "POST" }
    );
  },
  getCameos(userId: string, signal?: AbortSignal) {
    return demoFetch<{ cameos: CameoMatch[] }>("/api/cameos", userId, { signal });
  },
  requestIntroduction(userId: string, cameoId: string, note: string) {
    return demoFetch<{ cameo: CameoMatch }>(
      `/api/cameos/${encodeURIComponent(cameoId)}/introduction`,
      userId,
      {
        method: "POST",
        body: JSON.stringify({ note }),
      }
    );
  },
  getDebugSnapshot(userId: string, signal?: AbortSignal) {
    return demoFetch<DebugSnapshot>("/api/internal/recommendation-debug", userId, {
      signal,
    });
  },
};

export type { CatalogOption, FastApiCatalog, FastApiProfile, FastApiProfileUpdate };
