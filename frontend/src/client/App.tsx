import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Cpu,
  Dna,
  Film,
  LogIn,
  Server,
  Sparkles,
  X,
} from "lucide-react";
import type { CameoMatch, FeedRecommendation } from "../types/index.js";
import type { DebugSnapshot } from "../services/recommendation/engine.js";
import {
  cameoApi,
  getInstagramSignInUrl,
  INITIAL_BACKEND_MODE,
  type BackendMode,
  type CreatorSummary,
  type FastApiCatalog,
  type FastApiProfile,
  type FastApiProfileUpdate,
  type UserPreferencesPayload,
} from "./api/client.js";
import { Feed } from "./components/feed/Feed.js";
import { CameosView } from "./components/cameos/CameosView.js";
import { IntelligencePanel } from "./components/intelligence/IntelligencePanel.js";
import { ProfileView } from "./components/profile/ProfileView.js";

type MainTab = "feed" | "cameos" | "profile";

const EMPTY_CATALOG: FastApiCatalog = { roles: [], styles: [] };

function isDesktopViewport(): boolean {
  return typeof window === "undefined" || window.innerWidth >= 1024;
}

export const App: React.FC = () => {
  const [backendMode, setBackendMode] = useState<BackendMode>(INITIAL_BACKEND_MODE);
  const [activeUserId, setActiveUserId] = useState<string>("maya_chen");
  const [creators, setCreators] = useState<CreatorSummary[]>([]);
  const [catalog, setCatalog] = useState<FastApiCatalog>(EMPTY_CATALOG);
  const [tab, setTab] = useState<MainTab>("feed");
  // Do not auto-open the desktop Intelligence panel on phone/tablet widths
  const [intelOpen, setIntelOpen] = useState<boolean>(
    INITIAL_BACKEND_MODE === "demo" && isDesktopViewport()
  );
  const [debugPanelAvailable, setDebugPanelAvailable] = useState<boolean>(true);

  // FastAPI auth + profile + public filter state
  const [fastApiAuthenticated, setFastApiAuthenticated] = useState<boolean>(false);
  const [fastApiProfile, setFastApiProfile] = useState<FastApiProfile | null>(null);
  const [fastApiError, setFastApiError] = useState<string | null>(null);
  const [filterRoles, setFilterRoles] = useState<string[]>([]);
  const [filterStyles, setFilterStyles] = useState<string[]>([]);

  // Feed state
  const [feedItems, setFeedItems] = useState<FeedRecommendation[]>([]);
  const [feedRevision, setFeedRevision] = useState<string>("rev_init");
  const [emptyStateReason, setEmptyStateReason] = useState<string | undefined>();
  const [feedLoading, setFeedLoading] = useState<boolean>(true);
  const [likedCreatorIds, setLikedCreatorIds] = useState<Set<string>>(new Set());
  const [busyCreatorId, setBusyCreatorId] = useState<string | null>(null);
  const activeIndexRef = useRef<number>(0);

  // Request cancellation + monotonic sequence guards to prevent stale responses overwriting newer state
  const activeAbortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef<number>(0);

  // Demo engine state
  const [cameos, setCameos] = useState<CameoMatch[]>([]);
  const [preferences, setPreferences] = useState<UserPreferencesPayload | null>(null);
  const [debugSnapshot, setDebugSnapshot] = useState<DebugSnapshot | null>(null);
  const [previousDebugSnapshot, setPreviousDebugSnapshot] =
    useState<DebugSnapshot | null>(null);

  const [portfolioItem, setPortfolioItem] = useState<FeedRecommendation | null>(null);
  const [matchBanner, setMatchBanner] = useState<CameoMatch | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  /**
   * Loads the optional CAMEO Intelligence debug snapshot independently so a 403
   * (CAMEO_ENABLE_DEBUG_PANEL=false) never blocks the feed or user interactions.
   */
  const fetchDebugSnapshotSafe = useCallback(
    async (userId: string, signal?: AbortSignal, reqId?: number) => {
      try {
        const snap = await cameoApi.getDebugSnapshot(userId, signal);
        if (reqId !== undefined && reqId !== requestSeqRef.current) return;
        setDebugPanelAvailable(true);
        setDebugSnapshot(snap);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        if (reqId !== undefined && reqId !== requestSeqRef.current) return;
        const status = (err as { status?: number }).status;
        if (status === 403) {
          setDebugPanelAvailable(false);
          setIntelOpen(false);
        }
        setDebugSnapshot(null);
      }
    },
    []
  );

  const loadDemoState = useCallback(
    async (userId: string) => {
      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;
      const reqId = ++requestSeqRef.current;

      setFeedLoading(true);
      setFastApiError(null);
      setPreviousDebugSnapshot(null);
      setLikedCreatorIds(new Set());
      activeIndexRef.current = 0;

      try {
        const [catalogRes, creatorsRes, feedRes, cameosRes, prefsRes] =
          await Promise.all([
            cameoApi.getCatalog("demo", userId, controller.signal),
            cameoApi.listCreators(userId, controller.signal),
            cameoApi.getFeed(userId, { limit: 15, signal: controller.signal }),
            cameoApi.getCameos(userId, controller.signal),
            cameoApi.getPreferences(userId, controller.signal),
          ]);

        if (reqId !== requestSeqRef.current) return;

        setCatalog(catalogRes);
        setCreators(creatorsRes.creators);
        setFeedItems(feedRes.items);
        setFeedRevision(feedRes.feedRevision);
        setEmptyStateReason(feedRes.emptyStateReason);
        setCameos(cameosRes.cameos);
        setPreferences(prefsRes);

        // Load debug panel independently so 403 when disabled never breaks the feed
        void fetchDebugSnapshotSafe(userId, controller.signal, reqId);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        if (reqId !== requestSeqRef.current) return;
        console.error("Failed loading CAMEO demo state:", err);
        setEmptyStateReason((err as Error).message);
      } finally {
        if (reqId === requestSeqRef.current) {
          setFeedLoading(false);
        }
      }
    },
    [fetchDebugSnapshotSafe]
  );

  const loadFastApiState = useCallback(
    async (rolesFilter: string[], stylesFilter: string[]) => {
      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;
      const reqId = ++requestSeqRef.current;

      setFeedLoading(true);
      setFastApiError(null);
      setDebugSnapshot(null);
      setCameos([]);
      activeIndexRef.current = 0;

      try {
        const [catalogRes, authUser] = await Promise.all([
          cameoApi.getCatalog("fastapi", "", controller.signal),
          cameoApi.getFastApiCurrentUser(null, controller.signal),
        ]);

        if (reqId !== requestSeqRef.current) return;
        setCatalog(catalogRes);

        const isSignedIn = Boolean(authUser);
        setFastApiAuthenticated(isSignedIn);

        let profile: FastApiProfile | null = null;
        if (isSignedIn) {
          profile = await cameoApi.getFastApiProfile(null, controller.signal);
          if (reqId !== requestSeqRef.current) return;
        }
        setFastApiProfile(profile);

        const feedRes = await cameoApi.getFastApiFeed({
          authenticated: Boolean(isSignedIn && profile),
          limit: 20,
          offset: 0,
          roles: rolesFilter,
          styles: stylesFilter,
          signal: controller.signal,
        });

        if (reqId !== requestSeqRef.current) return;

        setFeedItems(feedRes.items);
        setFeedRevision(feedRes.feedRevision);
        setEmptyStateReason(feedRes.emptyStateReason);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        if (reqId !== requestSeqRef.current) return;
        const message = (err as Error).message || "Unable to reach FastAPI backend.";
        setFastApiError(
          `FastAPI backend unreachable (${message}). Start chantalzhang/cameo on :8000 or switch to Demo Engine.`
        );
        setFeedItems([]);
        setEmptyStateReason(
          "Could not connect to FastAPI backend. Start uvicorn backend.app:app on port 8000 or switch to Demo Engine in the top bar."
        );
      } finally {
        if (reqId === requestSeqRef.current) {
          setFeedLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (backendMode === "demo") {
      loadDemoState(activeUserId);
    } else {
      loadFastApiState(filterRoles, filterStyles);
    }
    return () => {
      activeAbortRef.current?.abort();
    };
  }, [backendMode, activeUserId, filterRoles, filterStyles, loadDemoState, loadFastApiState]);

  /**
   * Non-disruptive dynamic reranking (Section 22):
   * Preserves previously viewed items and the currently playing item,
   * while replacing ONLY the unseen upcoming candidate pool with freshly ranked results.
   */
  const refreshUnseenPoolNonDisruptively = useCallback(
    async (userId: string, currentItems: FeedRecommendation[]) => {
      const keepCount = Math.min(currentItems.length, activeIndexRef.current + 1);
      const preserved = currentItems.slice(0, keepCount);
      const preservedIds = preserved.map((p) => p.creatorId);

      const [unseenRes, prefsRes, cameosRes] = await Promise.all([
        cameoApi.getFeed(userId, {
          limit: 15,
          excludeCreatorIds: preservedIds,
        }),
        cameoApi.getPreferences(userId),
        cameoApi.getCameos(userId),
      ]);

      setFeedItems([...preserved, ...unseenRes.items]);
      setFeedRevision(unseenRes.feedRevision);
      setEmptyStateReason(unseenRes.emptyStateReason);
      setPreferences(prefsRes);
      setCameos(cameosRes.cameos);

      if (debugPanelAvailable) {
        void fetchDebugSnapshotSafe(userId);
      }
    },
    [debugPanelAvailable, fetchDebugSnapshotSafe]
  );

  const handleLike = async (item: FeedRecommendation) => {
    if (backendMode === "fastapi") {
      setLikedCreatorIds((prev) => new Set(prev).add(item.creatorId));
      setStatusNotice(
        `Saved local collaboration interest for @${item.creator.username} (POST /likes not yet wired on FastAPI).`
      );
      return;
    }

    setBusyCreatorId(item.creatorId);
    if (debugSnapshot) setPreviousDebugSnapshot(debugSnapshot);

    try {
      const res = await cameoApi.likeVideo(activeUserId, item.post.id);
      setLikedCreatorIds((prev) => new Set(prev).add(item.creatorId));
      if (res.match) setMatchBanner(res.match);
      await refreshUnseenPoolNonDisruptively(activeUserId, feedItems);
    } catch (err) {
      console.error("Like failed:", err);
    } finally {
      setBusyCreatorId(null);
    }
  };

  const handleWithdrawLike = async (item: FeedRecommendation) => {
    if (backendMode === "fastapi") {
      setLikedCreatorIds((prev) => {
        const next = new Set(prev);
        next.delete(item.creatorId);
        return next;
      });
      return;
    }

    setBusyCreatorId(item.creatorId);
    if (debugSnapshot) setPreviousDebugSnapshot(debugSnapshot);
    try {
      await cameoApi.withdrawLike(activeUserId, item.creatorId);
      setLikedCreatorIds((prev) => {
        const next = new Set(prev);
        next.delete(item.creatorId);
        return next;
      });
      await refreshUnseenPoolNonDisruptively(activeUserId, feedItems);
    } finally {
      setBusyCreatorId(null);
    }
  };

  const handleSaveCreator = async (item: FeedRecommendation) => {
    if (backendMode === "fastapi") return;
    if (debugSnapshot) setPreviousDebugSnapshot(debugSnapshot);
    await cameoApi.recordInteraction(activeUserId, {
      targetCreatorId: item.creatorId,
      videoId: item.post.id,
      interactionType: "saved_creator",
    });
    await refreshUnseenPoolNonDisruptively(activeUserId, feedItems);
  };

  const handleNotInterested = async (item: FeedRecommendation) => {
    if (backendMode === "fastapi") {
      setFeedItems((prev) => prev.filter((i) => i.creatorId !== item.creatorId));
      return;
    }
    if (debugSnapshot) setPreviousDebugSnapshot(debugSnapshot);
    await cameoApi.recordInteraction(activeUserId, {
      targetCreatorId: item.creatorId,
      videoId: item.post.id,
      interactionType: "not_interested",
    });
    const remaining = feedItems.filter((i) => i.creatorId !== item.creatorId);
    setFeedItems(remaining);
    await refreshUnseenPoolNonDisruptively(activeUserId, remaining);
  };

  const handleOpenPortfolio = async (item: FeedRecommendation) => {
    setPortfolioItem(item);
    if (backendMode === "fastapi") return;
    await cameoApi.recordInteraction(activeUserId, {
      targetCreatorId: item.creatorId,
      videoId: item.post.id,
      interactionType: "opened_portfolio",
    });
    if (debugPanelAvailable) {
      void fetchDebugSnapshotSafe(activeUserId);
    }
  };

  const handleCompletedPlayback = async (item: FeedRecommendation) => {
    if (backendMode === "fastapi") return;
    await cameoApi.recordInteraction(activeUserId, {
      targetCreatorId: item.creatorId,
      videoId: item.post.id,
      interactionType: "completed_playback",
    });
  };

  const handleRequestIntro = async (cameoId: string, note: string) => {
    await cameoApi.requestIntroduction(activeUserId, cameoId, note);
    const cameosRes = await cameoApi.getCameos(activeUserId);
    setCameos(cameosRes.cameos);
    if (debugPanelAvailable) {
      void fetchDebugSnapshotSafe(activeUserId);
    }
  };

  const handleResetPreferences = async () => {
    if (debugSnapshot) setPreviousDebugSnapshot(debugSnapshot);
    await cameoApi.resetPreferences(activeUserId);
    await loadDemoState(activeUserId);
  };

  const handleSaveDemoIntent = async (
    collaborationIntentText: string,
    desiredCapabilities: string[]
  ) => {
    await cameoApi.updatePreferences(activeUserId, {
      collaborationIntentText,
      desiredCapabilities,
    });
    await loadDemoState(activeUserId);
  };

  const handleSaveFastApiProfile = async (patch: FastApiProfileUpdate) => {
    const updated = await cameoApi.updateFastApiProfile(patch);
    setFastApiProfile(updated);
    await loadFastApiState(filterRoles, filterStyles);
  };

  const handleLogoutFastApi = async () => {
    await cameoApi.logoutFastApi();
    setFastApiAuthenticated(false);
    setFastApiProfile(null);
    await loadFastApiState(filterRoles, filterStyles);
  };

  const toggleFilter = (list: string[], slug: string, setter: (v: string[]) => void) => {
    setter(list.includes(slug) ? list.filter((x) => x !== slug) : [...list, slug]);
  };

  return (
    <div className="app-shell">
      {/* Responsive Minimal Cinematic Top Bar */}
      <header className="top-bar">
        <div className="wordmark">
          <span>cameo.</span>
          <span className="wordmark-tag">
            {backendMode === "fastapi" ? "FastAPI" : "Demo"}
          </span>
        </div>

        <nav className="nav-tabs" aria-label="Primary Navigation">
          <button
            type="button"
            className={`nav-tab ${tab === "feed" ? "active" : ""}`}
            onClick={() => setTab("feed")}
          >
            <Film size={15} />
            Feed
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === "cameos" ? "active" : ""}`}
            onClick={() => setTab("cameos")}
          >
            <Sparkles size={15} />
            Cameos
            {cameos.length > 0 && <span className="nav-badge">{cameos.length}</span>}
          </button>
          <button
            type="button"
            className={`nav-tab ${tab === "profile" ? "active" : ""}`}
            onClick={() => setTab("profile")}
          >
            <Dna size={15} />
            {backendMode === "fastapi" ? "Profile" : "DNA"}
          </button>
        </nav>

        <div className="top-controls">
          {/* Backend Mode Switcher (Demo TS Engine vs Real FastAPI Backend) */}
          <div className="mode-pill-group" role="group" aria-label="Backend mode">
            <button
              type="button"
              className={`mode-pill ${backendMode === "demo" ? "active" : ""}`}
              onClick={() => {
                setStatusNotice(null);
                setBackendMode("demo");
              }}
              title="Use local deterministic TypeScript ranking engine"
            >
              Demo
            </button>
            <button
              type="button"
              className={`mode-pill ${backendMode === "fastapi" ? "active" : ""}`}
              onClick={() => {
                setStatusNotice(null);
                setIntelOpen(false);
                setBackendMode("fastapi");
              }}
              title="Connect to chantalzhang/cameo FastAPI backend (/me/feed, /catalog, /auth/instagram/start)"
            >
              <Server size={11} />
              FastAPI
            </button>
          </div>

          {backendMode === "demo" ? (
            <div className="account-switcher">
              <label htmlFor="demo-account-select">User</label>
              <select
                id="demo-account-select"
                value={activeUserId}
                onChange={(e) => {
                  setMatchBanner(null);
                  setActiveUserId(e.target.value);
                }}
              >
                {creators.map((c) => (
                  <option key={c.creatorId} value={c.creatorId}>
                    {c.displayName} (@{c.username})
                  </option>
                ))}
              </select>
            </div>
          ) : fastApiAuthenticated && fastApiProfile ? (
            <button
              type="button"
              className="btn"
              onClick={() => setTab("profile")}
            >
              @{fastApiProfile.username}
            </button>
          ) : (
            <a href={getInstagramSignInUrl()} className="btn btn-primary">
              <LogIn size={13} />
              <span className="btn-label-full">Sign in with Instagram</span>
              <span className="btn-label-short">Sign in</span>
            </a>
          )}

          {backendMode === "demo" && debugPanelAvailable && (
            <button
              type="button"
              className={`btn ${intelOpen ? "btn-primary" : ""}`}
              onClick={() => setIntelOpen((v) => !v)}
              aria-label="Toggle CAMEO Intelligence panel"
            >
              <Cpu size={14} />
              <span className="btn-label-full">Intelligence</span>
            </button>
          )}
        </div>
      </header>

      {/* Optional FastAPI public /feed catalog filter bar when signed out */}
      {backendMode === "fastapi" && !fastApiAuthenticated && tab === "feed" && (
        <div className="catalog-filter-bar">
          <span className="mono-metric" style={{ color: "var(--text-secondary)", fontSize: "0.7rem" }}>
            FILTERS:
          </span>
          <div className="chip-picker">
            {catalog.roles.map((r) => (
              <button
                key={r.slug}
                type="button"
                className={`picker-chip ${filterRoles.includes(r.slug) ? "selected" : ""}`}
                onClick={() => toggleFilter(filterRoles, r.slug, setFilterRoles)}
              >
                {r.label}
              </button>
            ))}
            {catalog.styles.map((s) => (
              <button
                key={s.slug}
                type="button"
                className={`picker-chip ${filterStyles.includes(s.slug) ? "selected" : ""}`}
                onClick={() => toggleFilter(filterStyles, s.slug, setFilterStyles)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {(fastApiError || statusNotice) && (
        <div className="status-banner">
          <span>{fastApiError || statusNotice}</span>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: "2px 6px" }}
            onClick={() => {
              setFastApiError(null);
              setStatusNotice(null);
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Main Stage + Optional CAMEO Intelligence Developer Panel */}
      <div className="workspace-body">
        <main className="main-stage">
          {tab === "feed" && (
            <Feed
              items={feedItems}
              likedCreatorIds={likedCreatorIds}
              busyCreatorId={busyCreatorId}
              feedRevision={feedRevision}
              emptyStateReason={emptyStateReason}
              loading={feedLoading}
              onLike={handleLike}
              onWithdrawLike={handleWithdrawLike}
              onSaveCreator={handleSaveCreator}
              onNotInterested={handleNotInterested}
              onOpenPortfolio={handleOpenPortfolio}
              onCompletedPlayback={handleCompletedPlayback}
              onRefresh={() =>
                backendMode === "demo"
                  ? loadDemoState(activeUserId)
                  : loadFastApiState(filterRoles, filterStyles)
              }
              onActiveIndexChange={(idx) => {
                activeIndexRef.current = idx;
              }}
            />
          )}

          {tab === "cameos" && (
            <CameosView
              cameos={cameos}
              onRequestIntroduction={handleRequestIntro}
            />
          )}

          {tab === "profile" && (
            <ProfileView
              mode={backendMode}
              catalog={catalog}
              preferences={preferences}
              onSaveDemoIntent={handleSaveDemoIntent}
              onResetDemoPreferences={handleResetPreferences}
              fastApiProfile={fastApiProfile}
              fastApiAuthenticated={fastApiAuthenticated}
              onSaveFastApiProfile={handleSaveFastApiProfile}
              onLogoutFastApi={handleLogoutFastApi}
            />
          )}
        </main>

        {backendMode === "demo" && debugPanelAvailable && intelOpen && (
          <IntelligencePanel
            snapshot={debugSnapshot}
            previousSnapshot={previousDebugSnapshot}
            onRefresh={() => void fetchDebugSnapshotSafe(activeUserId)}
            onClose={() => setIntelOpen(false)}
          />
        )}
      </div>

      {/* Creator Portfolio Modal */}
      {portfolioItem && (
        <div
          className="modal-overlay"
          onClick={() => setPortfolioItem(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h2 style={{ fontSize: "1.15rem", fontWeight: 600 }}>
                  {portfolioItem.creator.displayName}
                </h2>
                <span className="creator-username">
                  @{portfolioItem.creator.username}
                  {portfolioItem.creator.location ? ` · ${portfolioItem.creator.location}` : ""}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setPortfolioItem(null)}
              >
                <X size={16} />
              </button>
            </div>

            {portfolioItem.creator.bio && (
              <p style={{ fontSize: "0.88rem", lineHeight: 1.55, color: "var(--text-primary)" }}>
                {portfolioItem.creator.bio}
              </p>
            )}

            {portfolioItem.creator.offeredCapabilities.length > 0 && (
              <div>
                <div className="score-cell-label" style={{ marginBottom: 6 }}>
                  Confirmed Capabilities
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {portfolioItem.creator.offeredCapabilities.map((cap) => (
                    <span key={cap} className="tag-chip">
                      {cap}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {portfolioItem.creator.collaborationIntentText && (
              <div>
                <div className="score-cell-label" style={{ marginBottom: 6 }}>
                  Collaboration Intent
                </div>
                <p style={{ fontSize: "0.84rem", color: "var(--text-secondary)", lineHeight: 1.45 }}>
                  {portfolioItem.creator.collaborationIntentText}
                </p>
              </div>
            )}

            <div className="ref-box">
              <span className="score-cell-label">Introduction Path</span>
              <span style={{ fontSize: "0.84rem" }}>
                Through <strong>{portfolioItem.introduction.mutualCreatorName}</strong> (
                {portfolioItem.introduction.relationshipContext})
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Mutual Match Toast */}
      {matchBanner && (
        <div className="match-toast" role="status">
          <Sparkles size={18} />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>
              It&apos;s a Cameo with {matchBanner.partner.displayName}
            </div>
            <div style={{ fontSize: "0.78rem", opacity: 0.8 }}>
              {matchBanner.mutualAcquaintance.displayName} can introduce you.
            </div>
          </div>
          <button
            type="button"
            className="btn"
            style={{ background: "#080808", color: "#F5F5F5", borderColor: "#080808" }}
            onClick={() => {
              setTab("cameos");
              setMatchBanner(null);
            }}
          >
            View Cameo
          </button>
        </div>
      )}
    </div>
  );
};
