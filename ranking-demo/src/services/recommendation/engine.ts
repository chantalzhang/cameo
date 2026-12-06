import crypto from "node:crypto";
import type { CameoDatabase } from "../../db/database.js";
import type {
  CameoMatch,
  CandidateRankingDetail,
  CreatorProfile,
  ExcludedCandidate,
  FeedRecommendation,
  FeedResponse,
  InteractionType,
  RecommendationEvent,
} from "../../types/index.js";
import { ContentIndexService } from "../content-index.js";
import { CreatorProfileService } from "../creator-profile.js";
import {
  computeCategoryAffinities,
  type EmbeddingService,
} from "../embeddings.js";
import { RecommendationEventBus } from "../event-bus.js";
import { SocialGraphService } from "../social-graph.js";
import {
  DEFAULT_RECOMMENDATION_CONFIG,
  type RecommendationConfig,
} from "./config.js";
import { rankEligibleCreators, type RankedCreatorEntry } from "./creator-ranking.js";
import { EligibilityService } from "./eligibility.js";
import { MatchingService } from "./matching.js";
import { PreferenceLearningService } from "./preference-learning.js";
import { computeCombinedPreferenceVector } from "./reciprocal-affinity.js";
import { ReciprocalExposureService } from "./reciprocal-exposure.js";
import { projectTo2D } from "./vector-math.js";

export interface LikeResult {
  liked: boolean;
  created: boolean;
  targetCreatorId: string;
  videoId: string;
  match: CameoMatch | null;
  reciprocalExposureGranted: boolean;
  feedRevision: string;
}

export interface DebugSnapshot {
  userId: string;
  username: string;
  displayName: string;
  feedRevision: string;
  interactionCount: number;
  eligibleCount: number;
  excludedCount: number;
  directAcquaintances: Array<{
    creatorId: string;
    username: string;
    displayName: string;
    relationshipContext: string;
  }>;
  rankedCandidates: CandidateRankingDetail[];
  excludedCandidates: ExcludedCandidate[];
  categoryAffinities: {
    identity: Array<{ category: string; score: number }>;
    explicit: Array<{ category: string; score: number }>;
    shortTerm: Array<{ category: string; score: number }>;
    longTerm: Array<{ category: string; score: number }>;
    combined: Array<{ category: string; score: number }>;
  };
  embeddingProjection2D: {
    disclaimer: string;
    modelVersion: string;
    points: Array<{
      id: string;
      label: string;
      kind: "user_identity" | "user_short_term" | "user_long_term" | "user_combined" | "candidate";
      x: number;
      y: number;
    }>;
  };
  recentEvents: RecommendationEvent[];
}

export class CameoRecommendationEngine {
  public readonly creators: CreatorProfileService;
  public readonly contentIndex: ContentIndexService;
  public readonly socialGraph: SocialGraphService;
  public readonly eligibility: EligibilityService;
  public readonly preferenceLearning: PreferenceLearningService;
  public readonly reciprocalExposure: ReciprocalExposureService;
  public readonly matching: MatchingService;
  public readonly eventBus: RecommendationEventBus;
  public readonly config: RecommendationConfig;

  constructor(
    public readonly database: CameoDatabase,
    public readonly embeddings: EmbeddingService,
    configOverride?: Partial<RecommendationConfig>
  ) {
    this.config = {
      ...DEFAULT_RECOMMENDATION_CONFIG,
      ...configOverride,
      rankingWeights: {
        ...DEFAULT_RECOMMENDATION_CONFIG.rankingWeights,
        ...configOverride?.rankingWeights,
      },
      preferenceLearning: {
        ...DEFAULT_RECOMMENDATION_CONFIG.preferenceLearning,
        ...configOverride?.preferenceLearning,
      },
      videoSelectionWeights: {
        ...DEFAULT_RECOMMENDATION_CONFIG.videoSelectionWeights,
        ...configOverride?.videoSelectionWeights,
      },
      diversity: {
        ...DEFAULT_RECOMMENDATION_CONFIG.diversity,
        ...configOverride?.diversity,
      },
      reciprocalExposure: {
        ...DEFAULT_RECOMMENDATION_CONFIG.reciprocalExposure,
        ...configOverride?.reciprocalExposure,
      },
      interactionWeights: {
        ...DEFAULT_RECOMMENDATION_CONFIG.interactionWeights,
        ...configOverride?.interactionWeights,
      },
    };

    this.eventBus = new RecommendationEventBus(database);
    this.creators = new CreatorProfileService(database, embeddings);
    this.contentIndex = new ContentIndexService(database, embeddings);
    this.socialGraph = new SocialGraphService(database);
    this.eligibility = new EligibilityService(
      database,
      this.creators,
      this.contentIndex,
      this.socialGraph
    );
    this.preferenceLearning = new PreferenceLearningService(
      database,
      this.creators,
      this.contentIndex,
      this.eventBus,
      this.config
    );
    this.reciprocalExposure = new ReciprocalExposureService(
      database,
      this.creators,
      this.eligibility,
      this.eventBus,
      this.config
    );
    this.matching = new MatchingService(
      database,
      this.creators,
      this.contentIndex,
      this.socialGraph,
      this.eligibility,
      this.eventBus
    );
  }

  /**
   * Generates a paginated, graph-constrained, diversity-reranked feed (Section 22 & 29).
   * Supports `excludeCreatorIds` so dynamic reranking only updates the unseen candidate pool
   * without duplicating or disturbing previously viewed / currently playing items.
   */
  getFeed(params: {
    userId: string;
    limit?: number;
    cursor?: string;
    excludeCreatorIds?: string[];
    recordImpressions?: boolean;
  }): FeedResponse {
    const limit = Math.max(1, Math.min(25, params.limit ?? 10));
    const offset = params.cursor ? Math.max(0, parseInt(params.cursor, 10) || 0) : 0;
    const excludeSet = new Set(params.excludeCreatorIds ?? []);

    const { ranked, feedRevision, user } = this.computeRankedPool(params.userId, true);

    if (ranked.length === 0) {
      const directCount = this.socialGraph.getDirectAcquaintances(params.userId).length;
      const emptyStateReason = !user.discoveryOptedIn
        ? "You have paused discovery. Enable discovery in preferences to see creators through your network."
        : directCount === 0
          ? "Connect with confirmed acquaintances you know in real life to unlock second-degree collaborator discovery."
          : "You've seen every eligible creator currently reachable through your confirmed acquaintances. Add more confirmed acquaintances to expand your discovery network.";

      return {
        items: [],
        nextCursor: null,
        feedRevision,
        totalEligibleCreators: 0,
        emptyStateReason,
      };
    }

    const filtered = ranked.filter((r) => !excludeSet.has(r.candidate.creator.creatorId));
    const page = filtered.slice(offset, offset + limit);
    const nextCursor =
      offset + limit < filtered.length ? String(offset + limit) : null;

    if (params.recordImpressions !== false && page.length > 0) {
      this.recordFeedImpressions(params.userId, page, feedRevision, offset);
    }

    const items: FeedRecommendation[] = page.map((entry) => ({
      creatorId: entry.candidate.creator.creatorId,
      creator: {
        creatorId: entry.candidate.creator.creatorId,
        username: entry.candidate.creator.username,
        displayName: entry.candidate.creator.displayName,
        bio: entry.candidate.creator.bio,
        location: entry.candidate.creator.location,
        creativeDisciplines: entry.candidate.creator.creativeDisciplines,
        creativeStyles: entry.candidate.creator.creativeStyles,
        offeredCapabilities: entry.candidate.creator.offeredCapabilities,
        desiredCapabilities: entry.candidate.creator.desiredCapabilities,
        desiredProjectFormats: entry.candidate.creator.desiredProjectFormats,
        collaborationIntentText: entry.candidate.creator.collaborationIntentText,
        identityEmbedding: entry.candidate.creator.identityEmbedding,
      },
      post: entry.selectedVideo,
      introduction: {
        mutualCreatorId: entry.candidate.primaryIntroduction.mutualCreatorId,
        mutualCreatorName: entry.candidate.primaryIntroduction.mutualCreatorName,
        mutualUsername: entry.candidate.primaryIntroduction.mutualUsername,
        relationshipContext: entry.candidate.primaryIntroduction.relationshipContext,
      },
      reason: entry.detail.reason,
      discoveryType: entry.detail.discoveryType,
      feedRevision,
    }));

    return {
      items,
      nextCursor,
      feedRevision,
      totalEligibleCreators: ranked.length,
    };
  }

  /**
   * Core adaptive workflow when Creator A likes a video belonging to Creator B (Section 13 & 30).
   */
  handleCameoLike(params: {
    userId: string;
    videoId: string;
    interactionId?: string;
  }): LikeResult {
    const start = performance.now();
    const interactionId =
      params.interactionId ?? `like_${crypto.randomUUID().slice(0, 12)}`;

    const video = this.contentIndex.getVideoById(params.videoId);
    if (!video) {
      throw new Error(`Video not found: ${params.videoId}`);
    }

    const user = this.creators.getCreatorById(params.userId);
    const targetCreator = this.creators.getCreatorById(video.creatorId);
    if (!user || !targetCreator) {
      throw new Error("Creator not found");
    }

    // Validate eligibility (allow re-checking if already liked for idempotency)
    const elig = this.eligibility.checkPairEligibility(user, targetCreator, {
      excludeAlreadyLiked: false,
      requirePlayableContent: false,
    });
    if (!elig.eligible) {
      throw new Error(
        `Collaboration like not eligible: ${elig.reasons.join(", ")}`
      );
    }

    return this.database.transaction(() => {
      // Idempotent check by interactionId or active like on creator pair
      const existingLike = this.database.db
        .prepare(
          `SELECT * FROM collaboration_likes
           WHERE from_creator_id = ? AND to_creator_id = ?`
        )
        .get(params.userId, targetCreator.creatorId) as
        | { id: string; active: number; interaction_id: string }
        | undefined;

      if (existingLike && existingLike.active === 1) {
        const existingMatch = this.matching.checkAndCreateMutualCameo(
          params.userId,
          targetCreator.creatorId
        );
        return {
          liked: true,
          created: false,
          targetCreatorId: targetCreator.creatorId,
          videoId: video.id,
          match: existingMatch.cameo,
          reciprocalExposureGranted: false,
          feedRevision: this.creators.getFeedRevision(params.userId),
        };
      }

      const now = new Date().toISOString();
      if (existingLike) {
        this.database.db
          .prepare(
            `UPDATE collaboration_likes
             SET active = 1, trigger_video_id = ?, interaction_id = ?, created_at = ?, withdrawn_at = NULL
             WHERE id = ?`
          )
          .run(video.id, interactionId, now, existingLike.id);
      } else {
        this.database.db
          .prepare(
            `INSERT INTO collaboration_likes (
              id, from_creator_id, to_creator_id, trigger_video_id, interaction_id, active, created_at
            ) VALUES (?, ?, ?, ?, ?, 1, ?)`
          )
          .run(
            `clike_${crypto.randomUUID().slice(0, 10)}`,
            params.userId,
            targetCreator.creatorId,
            video.id,
            interactionId,
            now
          );
      }

      this.eventBus.record(
        params.userId,
        "COLLABORATION_LIKE_RECORDED",
        performance.now() - start,
        {
          targetCreatorId: targetCreator.creatorId,
          targetUsername: targetCreator.username,
          videoId: video.id,
          interactionId,
        }
      );

      // Update short-term & long-term preferences incrementally (no model retraining, no embedding API calls)
      const prefRes = this.preferenceLearning.recordInteractionAndUpdate({
        interactionId,
        userId: params.userId,
        targetCreatorId: targetCreator.creatorId,
        videoId: video.id,
        interactionType: "cameo_like",
      });

      // Evaluate bounded reciprocal exposure boost in B's feed
      const expRes = this.reciprocalExposure.evaluateAndGrantBoost({
        requestingCreatorId: params.userId,
        receivingCreatorId: targetCreator.creatorId,
      });

      // Check for mutual Cameo match atomically
      const matchRes = this.matching.checkAndCreateMutualCameo(
        params.userId,
        targetCreator.creatorId
      );

      return {
        liked: true,
        created: true,
        targetCreatorId: targetCreator.creatorId,
        videoId: video.id,
        match: matchRes.cameo,
        reciprocalExposureGranted: expRes.granted,
        feedRevision: prefRes.feedRevision,
      };
    });
  }

  /**
   * Withdraws a collaboration like and cleanly recomputes preference state from valid history (Section 15).
   */
  withdrawCameoLike(userId: string, targetCreatorId: string): {
    withdrawn: boolean;
    feedRevision: string;
  } {
    const start = performance.now();
    return this.database.transaction(() => {
      const existing = this.database.db
        .prepare(
          `SELECT id, interaction_id FROM collaboration_likes
           WHERE from_creator_id = ? AND to_creator_id = ? AND active = 1`
        )
        .get(userId, targetCreatorId) as
        | { id: string; interaction_id: string }
        | undefined;

      if (!existing) {
        return {
          withdrawn: false,
          feedRevision: this.creators.getFeedRevision(userId),
        };
      }

      this.database.db
        .prepare(
          `UPDATE collaboration_likes
           SET active = 0, withdrawn_at = ?
           WHERE id = ?`
        )
        .run(new Date().toISOString(), existing.id);

      this.database.db
        .prepare(
          `UPDATE interactions SET active = 0 WHERE id = ?`
        )
        .run(existing.interaction_id);

      this.reciprocalExposure.revokeBoost(userId, targetCreatorId);

      // Recompute preferences cleanly from remaining active history (never subtract normalized vectors)
      const feedRevision = this.preferenceLearning.recomputePreferencesFromHistory(userId);

      this.eventBus.record(
        userId,
        "COLLABORATION_LIKE_WITHDRAWN",
        performance.now() - start,
        { targetCreatorId, feedRevision }
      );

      return { withdrawn: true, feedRevision };
    });
  }

  /**
   * Records any general first-party interaction (saved_creator, opened_portfolio, not_interested, etc.).
   */
  recordInteraction(params: {
    userId: string;
    targetCreatorId: string;
    videoId?: string;
    interactionType: InteractionType;
    interactionId?: string;
    metadata?: Record<string, unknown>;
  }) {
    const interactionId =
      params.interactionId ?? `int_${crypto.randomUUID().slice(0, 12)}`;

    if (params.interactionType === "not_interested") {
      this.socialGraph.dismissCreator(params.userId, params.targetCreatorId);
    }

    return this.preferenceLearning.recordInteractionAndUpdate({
      interactionId,
      userId: params.userId,
      targetCreatorId: params.targetCreatorId,
      videoId: params.videoId,
      interactionType: params.interactionType,
      metadata: params.metadata,
    });
  }

  getExplanationForCreator(
    userId: string,
    targetCreatorId: string
  ): CandidateRankingDetail | null {
    const { ranked } = this.computeRankedPool(userId, false);
    const found = ranked.find((r) => r.candidate.creator.creatorId === targetCreatorId);
    return found ? found.detail : null;
  }

  /**
   * Full diagnostic snapshot for the internal CAMEO Intelligence developer panel (Section 26).
   */
  getDebugSnapshot(userId: string): DebugSnapshot {
    const { ranked, excluded, feedRevision, user } = this.computeRankedPool(
      userId,
      false
    );

    const combinedPref = computeCombinedPreferenceVector(user, this.config);

    // Build 2D PCA projection clearly labeled as dimensionality-reduced approximation
    const vectorsForProjection: number[][] = [
      user.identityEmbedding,
      user.shortTermPreferenceEmbedding,
      user.longTermPreferenceEmbedding,
      combinedPref,
      ...ranked.map((r) => r.candidate.creator.identityEmbedding),
    ];
    const coords = projectTo2D(vectorsForProjection);
    const points: DebugSnapshot["embeddingProjection2D"]["points"] = [
      { id: `${user.creatorId}:id`, label: `${user.displayName} (Identity)`, kind: "user_identity", ...coords[0] },
      { id: `${user.creatorId}:st`, label: "Short-Term Pref", kind: "user_short_term", ...coords[1] },
      { id: `${user.creatorId}:lt`, label: "Long-Term Pref", kind: "user_long_term", ...coords[2] },
      { id: `${user.creatorId}:cb`, label: "Combined Pref", kind: "user_combined", ...coords[3] },
      ...ranked.map((r, idx) => ({
        id: r.candidate.creator.creatorId,
        label: `@${r.candidate.creator.username}`,
        kind: "candidate" as const,
        ...coords[idx + 4],
      })),
    ];

    const directAcquaintances = this.socialGraph
      .getDirectAcquaintances(userId)
      .map((a) => ({
        creatorId: a.creatorId,
        username: a.username,
        displayName: a.displayName,
        relationshipContext: a.relationshipContext,
      }));

    return {
      userId: user.creatorId,
      username: user.username,
      displayName: user.displayName,
      feedRevision,
      interactionCount: user.interactionCount,
      eligibleCount: ranked.length,
      excludedCount: excluded.length,
      directAcquaintances,
      rankedCandidates: ranked.map((r) => r.detail),
      excludedCandidates: excluded,
      categoryAffinities: {
        identity: computeCategoryAffinities(user.identityEmbedding, this.embeddings),
        explicit: computeCategoryAffinities(user.explicitPreferenceEmbedding, this.embeddings),
        shortTerm: computeCategoryAffinities(user.shortTermPreferenceEmbedding, this.embeddings),
        longTerm: computeCategoryAffinities(user.longTermPreferenceEmbedding, this.embeddings),
        combined: computeCategoryAffinities(combinedPref, this.embeddings),
      },
      embeddingProjection2D: {
        disclaimer:
          "2D PCA dimensionality-reduced approximation of 64-dimensional semantic embeddings for visualization only.",
        modelVersion: user.embeddingModelVersion,
        points,
      },
      recentEvents: this.eventBus.getRecentEvents(userId, 40),
    };
  }

  private computeRankedPool(
    userId: string,
    emitEvents: boolean
  ): {
    user: CreatorProfile;
    ranked: RankedCreatorEntry[];
    excluded: ExcludedCandidate[];
    feedRevision: string;
  } {
    const tRetrieve = performance.now();
    const user = this.creators.getCreatorById(userId);
    if (!user) {
      throw new Error(`Creator not found: ${userId}`);
    }

    const pool = this.eligibility.retrieveCandidatePool(userId, {
      excludeAlreadyLiked: true,
    });
    const retrieveMs = performance.now() - tRetrieve;

    if (emitEvents) {
      this.eventBus.record(userId, "ELIGIBLE_CANDIDATES_RETRIEVED", retrieveMs, {
        eligibleCount: pool.eligible.length,
        excludedCount: pool.excluded.length,
      });
    }

    const tRank = performance.now();
    const reciprocalBoosts = this.reciprocalExposure.getActiveBoostsForReceiver(userId);
    const { recentlyShownVideoIds, recentExposureCountByCreator } =
      this.getRecentExposureState(userId);

    const ranked = rankEligibleCreators({
      requestingUser: user,
      candidates: pool.eligible,
      reciprocalBoosts,
      recentlyShownVideoIds,
      recentExposureCountByCreator,
      config: this.config,
    });
    const rankMs = performance.now() - tRank;

    if (emitEvents) {
      this.eventBus.record(userId, "FEED_CANDIDATES_RERANKED", rankMs, {
        rankedCount: ranked.length,
        topCreator: ranked[0]?.candidate.creator.username ?? null,
      });
    }

    return {
      user,
      ranked,
      excluded: pool.excluded,
      feedRevision: this.creators.getFeedRevision(userId),
    };
  }

  private getRecentExposureState(userId: string): {
    recentlyShownVideoIds: Set<string>;
    recentExposureCountByCreator: Map<string, number>;
  } {
    const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const rows = this.database.db
      .prepare(
        `SELECT creator_id, video_id FROM feed_impressions
         WHERE user_id = ? AND shown_at > ?`
      )
      .all(userId, cutoff) as Array<{ creator_id: string; video_id: string }>;

    const recentlyShownVideoIds = new Set<string>();
    const recentExposureCountByCreator = new Map<string, number>();

    for (const row of rows) {
      recentlyShownVideoIds.add(row.video_id);
      recentExposureCountByCreator.set(
        row.creator_id,
        (recentExposureCountByCreator.get(row.creator_id) ?? 0) + 1
      );
    }

    return { recentlyShownVideoIds, recentExposureCountByCreator };
  }

  private recordFeedImpressions(
    userId: string,
    page: RankedCreatorEntry[],
    feedRevision: string,
    offset: number
  ): void {
    const now = new Date().toISOString();
    const stmt = this.database.db.prepare(
      `INSERT INTO feed_impressions (id, user_id, creator_id, video_id, feed_revision, position, shown_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    this.database.transaction(() => {
      page.forEach((entry, idx) => {
        stmt.run(
          `imp_${crypto.randomUUID().slice(0, 10)}`,
          userId,
          entry.candidate.creator.creatorId,
          entry.selectedVideo.id,
          feedRevision,
          offset + idx,
          now
        );
      });
    });
  }
}
