import crypto from "node:crypto";
import type { CameoDatabase } from "../../db/database.js";
import type {
  CreatorProfile,
  InteractionRecord,
  InteractionType,
  VideoPost,
} from "../../types/index.js";
import { computeEffectiveVideoEmbedding, type ContentIndexService } from "../content-index.js";
import type { CreatorProfileService } from "../creator-profile.js";
import type { RecommendationEventBus } from "../event-bus.js";
import type { RecommendationConfig } from "./config.js";
import { clamp01, isZeroVector, normalize, weightedBlend } from "./vector-math.js";

/**
 * Constructs a combined interaction representation from both the video and its creator (Section 14).
 * Default contribution weights: 55% video, 30% creator identity, 15% creator capability.
 * When metadataConfidence is low, dynamically shifts weight from the video toward confirmed creator info.
 */
export function buildInteractionEmbedding(
  targetCreator: CreatorProfile,
  video: VideoPost | null,
  config: RecommendationConfig
): number[] {
  const {
    interactionVideoWeight,
    interactionIdentityWeight,
    interactionCapabilityWeight,
  } = config.preferenceLearning;

  if (!video) {
    return weightedBlend([
      { vector: targetCreator.identityEmbedding, weight: 0.65 },
      { vector: targetCreator.capabilityEmbedding, weight: 0.35 },
    ]);
  }

  const effectiveVideo = computeEffectiveVideoEmbedding(video, targetCreator);
  const conf = clamp01(video.metadataConfidence);

  // Dynamically scale video weight by metadata confidence so poorly described videos
  // rely more heavily on confirmed creator identity & capabilities
  const videoW = interactionVideoWeight * (0.35 + 0.65 * conf);
  const redistributed = interactionVideoWeight - videoW;
  const identityW = interactionIdentityWeight + redistributed * 0.65;
  const capabilityW = interactionCapabilityWeight + redistributed * 0.35;

  return weightedBlend([
    { vector: effectiveVideo, weight: videoW },
    { vector: targetCreator.identityEmbedding, weight: identityW },
    { vector: targetCreator.capabilityEmbedding, weight: capabilityW },
  ]);
}

/**
 * Pure EMA preference update step (Section 15).
 * For positive interactions: P_new = normalize((1 - effAlpha) * P_old + effAlpha * E)
 * For negative interactions (not_interested): gently moves away from E without collapsing vector.
 */
export function applyEmaStep(
  currentVector: number[],
  interactionVector: number[],
  baseAlpha: number,
  interactionWeight: number,
  diminishingFactor: number,
  negativeStrength: number
): number[] {
  if (isZeroVector(interactionVector) || interactionWeight === 0) {
    return currentVector;
  }

  const effectiveMagnitude = Math.min(0.85, baseAlpha * Math.abs(interactionWeight) * diminishingFactor);

  if (interactionWeight > 0) {
    if (isZeroVector(currentVector)) {
      return normalize(interactionVector);
    }
    return weightedBlend([
      { vector: currentVector, weight: 1 - effectiveMagnitude },
      { vector: interactionVector, weight: effectiveMagnitude },
    ]);
  } else {
    // Explicit negative feedback ("not_interested") moves preference slightly away from E
    if (isZeroVector(currentVector)) {
      return currentVector;
    }
    const pushAway = Math.min(0.25, baseAlpha * negativeStrength * Math.abs(interactionWeight) * diminishingFactor);
    const out = currentVector.map((v, i) => v - pushAway * interactionVector[i]);
    return isZeroVector(out) ? currentVector : normalize(out);
  }
}

export class PreferenceLearningService {
  constructor(
    private readonly database: CameoDatabase,
    private readonly creators: CreatorProfileService,
    private readonly contentIndex: ContentIndexService,
    private readonly eventBus: RecommendationEventBus,
    private readonly config: RecommendationConfig
  ) {}

  /**
   * Records a first-party interaction idempotently and updates short/long-term preference vectors.
   * Never modifies the user's own creative identity or offered capabilities.
   */
  recordInteractionAndUpdate(params: {
    interactionId: string;
    userId: string;
    targetCreatorId: string;
    videoId?: string;
    interactionType: InteractionType;
    metadata?: Record<string, unknown>;
  }): { created: boolean; interaction: InteractionRecord; feedRevision: string } {
    const start = performance.now();
    const weight = this.config.interactionWeights[params.interactionType] ?? 0;

    return this.database.transaction(() => {
      const existing = this.database.db
        .prepare(`SELECT * FROM interactions WHERE id = ?`)
        .get(params.interactionId) as Record<string, unknown> | undefined;

      if (existing) {
        return {
          created: false,
          interaction: this.mapInteractionRow(existing),
          feedRevision: this.creators.getFeedRevision(params.userId),
        };
      }

      const now = new Date().toISOString();
      this.database.db
        .prepare(
          `INSERT INTO interactions (
            id, user_id, target_creator_id, video_id, interaction_type, weight, active, metadata_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          params.interactionId,
          params.userId,
          params.targetCreatorId,
          params.videoId ?? null,
          params.interactionType,
          weight,
          JSON.stringify(params.metadata ?? {}),
          now
        );

      const interaction: InteractionRecord = {
        id: params.interactionId,
        userId: params.userId,
        targetCreatorId: params.targetCreatorId,
        videoId: params.videoId,
        interactionType: params.interactionType,
        weight,
        active: true,
        metadata: params.metadata ?? {},
        createdAt: now,
      };

      let feedRevision = this.creators.getFeedRevision(params.userId);

      // Zero-weight interactions (feed_impression, scrolled_past) do NOT alter preferences (Section 18)
      if (weight !== 0) {
        feedRevision = this.applyIncrementalUpdate(params.userId, interaction);
      } else {
        this.eventBus.record(
          params.userId,
          "INTERACTION_RECORDED",
          performance.now() - start,
          {
            interactionType: params.interactionType,
            targetCreatorId: params.targetCreatorId,
            weight,
            preferenceUpdated: false,
          }
        );
      }

      return { created: true, interaction, feedRevision };
    });
  }

  /**
   * Applies incremental EMA update to short-term and long-term preference vectors
   * with diminishing influence for repeated interactions with the same creator.
   */
  private applyIncrementalUpdate(userId: string, interaction: InteractionRecord): string {
    const tShortStart = performance.now();
    const user = this.creators.getCreatorById(userId);
    const target = this.creators.getCreatorById(interaction.targetCreatorId);
    if (!user || !target) {
      throw new Error("Creator not found during preference update");
    }

    const video = interaction.videoId
      ? this.contentIndex.getVideoById(interaction.videoId)
      : null;

    // Count active learning interactions with this same target creator for diminishing returns (Section 14)
    const countRow = this.database.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM interactions
         WHERE user_id = ? AND target_creator_id = ? AND active = 1 AND weight != 0`
      )
      .get(userId, interaction.targetCreatorId) as { cnt: number };
    const creatorInteractionCount = Math.max(1, Number(countRow.cnt));
    const diminishingFactor = 1 / Math.sqrt(creatorInteractionCount);

    const interactionVec = buildInteractionEmbedding(target, video, this.config);

    const nextShort = applyEmaStep(
      user.shortTermPreferenceEmbedding,
      interactionVec,
      this.config.preferenceLearning.alphaShort,
      interaction.weight,
      diminishingFactor,
      this.config.preferenceLearning.negativeFeedbackStrength
    );
    const shortDuration = performance.now() - tShortStart;

    const tLongStart = performance.now();
    const nextLong = applyEmaStep(
      user.longTermPreferenceEmbedding,
      interactionVec,
      this.config.preferenceLearning.alphaLong,
      interaction.weight,
      diminishingFactor,
      this.config.preferenceLearning.negativeFeedbackStrength
    );
    const longDuration = performance.now() - tLongStart;

    const newRev = `rev_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    this.database.db
      .prepare(
        `UPDATE creator_preferences
         SET short_term_preference_json = ?,
             long_term_preference_json = ?,
             feed_revision = ?,
             version = version + 1,
             updated_at = ?
         WHERE creator_id = ?`
      )
      .run(
        JSON.stringify(nextShort),
        JSON.stringify(nextLong),
        newRev,
        now,
        userId
      );

    this.database.db
      .prepare(
        `UPDATE creator_profiles
         SET interaction_count = interaction_count + 1, updated_at = ?
         WHERE creator_id = ?`
      )
      .run(now, userId);

    this.eventBus.record(userId, "SHORT_TERM_PREFERENCE_UPDATED", shortDuration, {
      alpha: this.config.preferenceLearning.alphaShort,
      targetCreatorId: interaction.targetCreatorId,
      interactionType: interaction.interactionType,
      diminishingFactor: Number(diminishingFactor.toFixed(3)),
    });

    this.eventBus.record(userId, "LONG_TERM_PREFERENCE_UPDATED", longDuration, {
      alpha: this.config.preferenceLearning.alphaLong,
      targetCreatorId: interaction.targetCreatorId,
      interactionType: interaction.interactionType,
      diminishingFactor: Number(diminishingFactor.toFixed(3)),
    });

    this.eventBus.record(userId, "FEED_REVISION_UPDATED", 0.1, {
      feedRevision: newRev,
    });

    return newRev;
  }

  /**
   * Recomputes short-term and long-term preferences deterministically from explicit onboarding
   * preferences + all remaining active interactions (Section 15: never blindly subtract normalized vectors).
   */
  recomputePreferencesFromHistory(userId: string): string {
    const start = performance.now();
    return this.database.transaction(() => {
      const user = this.creators.getCreatorById(userId);
      if (!user) {
        throw new Error(`Creator not found: ${userId}`);
      }

      let shortVec = [...user.explicitPreferenceEmbedding];
      let longVec = [...user.explicitPreferenceEmbedding];

      const rows = this.database.db
        .prepare(
          `SELECT * FROM interactions
           WHERE user_id = ? AND active = 1 AND weight != 0
           ORDER BY rowid ASC`
        )
        .all(userId) as Record<string, unknown>[];

      const perCreatorCounts = new Map<string, number>();

      for (const row of rows) {
        const interaction = this.mapInteractionRow(row);
        const target = this.creators.getCreatorById(interaction.targetCreatorId);
        if (!target) continue;

        const prevCount = perCreatorCounts.get(interaction.targetCreatorId) ?? 0;
        const count = prevCount + 1;
        perCreatorCounts.set(interaction.targetCreatorId, count);
        const diminishingFactor = 1 / Math.sqrt(count);

        const video = interaction.videoId
          ? this.contentIndex.getVideoById(interaction.videoId)
          : null;
        const interactionVec = buildInteractionEmbedding(target, video, this.config);

        shortVec = applyEmaStep(
          shortVec,
          interactionVec,
          this.config.preferenceLearning.alphaShort,
          interaction.weight,
          diminishingFactor,
          this.config.preferenceLearning.negativeFeedbackStrength
        );
        longVec = applyEmaStep(
          longVec,
          interactionVec,
          this.config.preferenceLearning.alphaLong,
          interaction.weight,
          diminishingFactor,
          this.config.preferenceLearning.negativeFeedbackStrength
        );
      }

      const newRev = `rev_${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();

      this.database.db
        .prepare(
          `UPDATE creator_preferences
           SET short_term_preference_json = ?,
               long_term_preference_json = ?,
               feed_revision = ?,
               version = version + 1,
               updated_at = ?
           WHERE creator_id = ?`
        )
        .run(
          JSON.stringify(shortVec),
          JSON.stringify(longVec),
          newRev,
          now,
          userId
        );

      this.database.db
        .prepare(
          `UPDATE creator_profiles
           SET interaction_count = ?, updated_at = ?
           WHERE creator_id = ?`
        )
        .run(rows.length, now, userId);

      this.eventBus.record(
        userId,
        "SHORT_TERM_PREFERENCE_UPDATED",
        performance.now() - start,
        { recomputedFromHistory: true, activeInteractions: rows.length }
      );

      return newRev;
    });
  }

  /**
   * Resets learned preferences back to explicit onboarding preferences (Section 15).
   */
  resetLearnedPreferences(userId: string): string {
    const start = performance.now();
    return this.database.transaction(() => {
      const user = this.creators.getCreatorById(userId);
      if (!user) {
        throw new Error(`Creator not found: ${userId}`);
      }

      // Mark learning interactions inactive so history is preserved for auditing
      this.database.db
        .prepare(`UPDATE interactions SET active = 0 WHERE user_id = ? AND active = 1`)
        .run(userId);

      const newRev = `rev_${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const baseline = JSON.stringify(user.explicitPreferenceEmbedding);

      this.database.db
        .prepare(
          `UPDATE creator_preferences
           SET short_term_preference_json = ?,
               long_term_preference_json = ?,
               feed_revision = ?,
               version = version + 1,
               updated_at = ?
           WHERE creator_id = ?`
        )
        .run(baseline, baseline, newRev, now, userId);

      this.database.db
        .prepare(
          `UPDATE creator_profiles SET interaction_count = 0, updated_at = ? WHERE creator_id = ?`
        )
        .run(now, userId);

      this.eventBus.record(userId, "PREFERENCES_RESET", performance.now() - start, {
        feedRevision: newRev,
      });

      return newRev;
    });
  }

  private mapInteractionRow(row: Record<string, unknown>): InteractionRecord {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      targetCreatorId: String(row.target_creator_id),
      videoId: row.video_id ? String(row.video_id) : undefined,
      interactionType: row.interaction_type as InteractionType,
      weight: Number(row.weight),
      active: Boolean(row.active),
      metadata: JSON.parse(String(row.metadata_json ?? "{}")),
      createdAt: String(row.created_at),
    };
  }
}
