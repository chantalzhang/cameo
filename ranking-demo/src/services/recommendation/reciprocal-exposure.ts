import crypto from "node:crypto";
import type { CameoDatabase } from "../../db/database.js";
import type { CreatorProfileService } from "../creator-profile.js";
import type { RecommendationEventBus } from "../event-bus.js";
import type { RecommendationConfig } from "./config.js";
import type { EligibilityService } from "./eligibility.js";
import { computeDirectionalAffinity } from "./reciprocal-affinity.js";

/**
 * Reciprocal Exposure Service (Section 16).
 *
 * When Creator A likes Creator B, evaluates whether A should receive a modest,
 * bounded, expiring boost (<= 5% of normalized range) in B's feed.
 * Incoming likes remain strictly private until mutual interest is established.
 */
export class ReciprocalExposureService {
  constructor(
    private readonly database: CameoDatabase,
    private readonly creators: CreatorProfileService,
    private readonly eligibility: EligibilityService,
    private readonly eventBus: RecommendationEventBus,
    private readonly config: RecommendationConfig
  ) {}

  evaluateAndGrantBoost(params: {
    requestingCreatorId: string;
    receivingCreatorId: string;
  }): { granted: boolean; boostAmount: number; reason: string } {
    const start = performance.now();
    const requesting = this.creators.getCreatorById(params.requestingCreatorId);
    const receiving = this.creators.getCreatorById(params.receivingCreatorId);

    if (!requesting || !receiving) {
      return { granted: false, boostAmount: 0, reason: "creator_not_found" };
    }

    // Check full eligibility of A appearing in B's feed
    const elig = this.eligibility.checkPairEligibility(receiving, requesting, {
      excludeAlreadyLiked: true,
      requirePlayableContent: true,
    });

    if (!elig.eligible) {
      this.eventBus.record(
        params.requestingCreatorId,
        "RECIPROCAL_EXPOSURE_EVALUATED",
        performance.now() - start,
        {
          granted: false,
          reason: elig.reasons.join(","),
        }
      );
      return { granted: false, boostAmount: 0, reason: elig.reasons.join(",") };
    }

    // Underlying creative relevance from B's perspective must exceed minimum threshold
    const baseRelevance = computeDirectionalAffinity(receiving, requesting, this.config);
    if (baseRelevance < this.config.reciprocalExposure.minBaseRelevanceThreshold) {
      this.eventBus.record(
        params.requestingCreatorId,
        "RECIPROCAL_EXPOSURE_EVALUATED",
        performance.now() - start,
        {
          granted: false,
          reason: "below_relevance_threshold",
          baseRelevance: Number(baseRelevance.toFixed(4)),
        }
      );
      return { granted: false, boostAmount: 0, reason: "below_relevance_threshold" };
    }

    // Bounded boost scaled smoothly by relevance, strictly capped at maxBoost (default 0.05)
    const rawBoost = this.config.reciprocalExposure.maxBoost * (0.5 + 0.5 * baseRelevance);
    const boostAmount = Number(
      Math.min(this.config.reciprocalExposure.maxBoost, rawBoost).toFixed(4)
    );

    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + this.config.reciprocalExposure.expirationHours * 3600 * 1000
    ).toISOString();

    this.database.db
      .prepare(
        `INSERT INTO reciprocal_exposure (
          id, requesting_creator_id, receiving_creator_id, boost_amount, base_relevance, active, created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(requesting_creator_id, receiving_creator_id) DO UPDATE SET
          boost_amount = excluded.boost_amount,
          base_relevance = excluded.base_relevance,
          active = 1,
          created_at = excluded.created_at,
          expires_at = excluded.expires_at`
      )
      .run(
        `rexp_${crypto.randomUUID().slice(0, 10)}`,
        params.requestingCreatorId,
        params.receivingCreatorId,
        boostAmount,
        baseRelevance,
        now.toISOString(),
        expiresAt
      );

    // Bump receiving user's feed revision so unseen pool picks up eligible boost
    this.creators.bumpFeedRevision(params.receivingCreatorId);

    this.eventBus.record(
      params.requestingCreatorId,
      "RECIPROCAL_EXPOSURE_EVALUATED",
      performance.now() - start,
      {
        granted: true,
        boostAmount,
        expiresAt,
      }
    );

    return { granted: true, boostAmount, reason: "eligible_boost_granted" };
  }

  revokeBoost(requestingCreatorId: string, receivingCreatorId: string): void {
    this.database.db
      .prepare(
        `UPDATE reciprocal_exposure
         SET active = 0
         WHERE requesting_creator_id = ? AND receiving_creator_id = ?`
      )
      .run(requestingCreatorId, receivingCreatorId);
  }

  getActiveBoostsForReceiver(receivingCreatorId: string): Map<string, number> {
    const nowIso = new Date().toISOString();
    const rows = this.database.db
      .prepare(
        `SELECT requesting_creator_id, boost_amount
         FROM reciprocal_exposure
         WHERE receiving_creator_id = ?
           AND active = 1
           AND expires_at > ?`
      )
      .all(receivingCreatorId, nowIso) as Array<{
      requesting_creator_id: string;
      boost_amount: number;
    }>;

    const map = new Map<string, number>();
    for (const row of rows) {
      map.set(
        row.requesting_creator_id,
        Math.min(this.config.reciprocalExposure.maxBoost, Number(row.boost_amount))
      );
    }
    return map;
  }
}
