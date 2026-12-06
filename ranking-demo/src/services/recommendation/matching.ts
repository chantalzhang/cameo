import crypto from "node:crypto";
import { unorderedPairKey, type CameoDatabase } from "../../db/database.js";
import type { CameoMatch, IntroductionStatus } from "../../types/index.js";
import type { ContentIndexService } from "../content-index.js";
import type { CreatorProfileService } from "../creator-profile.js";
import type { RecommendationEventBus } from "../event-bus.js";
import type { SocialGraphService } from "../social-graph.js";
import type { EligibilityService } from "./eligibility.js";

/**
 * Transactional, concurrency-safe mutual matching & Cameo introduction service (Section 17).
 * Uses SQLite BEGIN IMMEDIATE transaction + UNIQUE(creator_pair_key) so simultaneous
 * reciprocal likes can never create duplicate Cameos.
 */
export class MatchingService {
  constructor(
    private readonly database: CameoDatabase,
    private readonly creators: CreatorProfileService,
    private readonly contentIndex: ContentIndexService,
    private readonly socialGraph: SocialGraphService,
    private readonly eligibility: EligibilityService,
    private readonly eventBus: RecommendationEventBus
  ) {}

  checkAndCreateMutualCameo(
    creatorAId: string,
    creatorBId: string
  ): { created: boolean; cameo: CameoMatch | null } {
    const start = performance.now();

    return this.database.transaction(() => {
      const pairKey = unorderedPairKey(creatorAId, creatorBId);

      // Check if match already exists
      const existingRow = this.database.db
        .prepare(`SELECT * FROM cameos WHERE creator_pair_key = ?`)
        .get(pairKey) as Record<string, unknown> | undefined;

      if (existingRow) {
        return {
          created: false,
          cameo: this.hydrateCameo(existingRow, creatorAId),
        };
      }

      // Check both active likes
      const likeAB = this.database.db
        .prepare(
          `SELECT trigger_video_id FROM collaboration_likes
           WHERE from_creator_id = ? AND to_creator_id = ? AND active = 1`
        )
        .get(creatorAId, creatorBId) as { trigger_video_id: string } | undefined;

      const likeBA = this.database.db
        .prepare(
          `SELECT trigger_video_id FROM collaboration_likes
           WHERE from_creator_id = ? AND to_creator_id = ? AND active = 1`
        )
        .get(creatorBId, creatorAId) as { trigger_video_id: string } | undefined;

      if (!likeAB || !likeBA) {
        return { created: false, cameo: null };
      }

      // Re-verify eligibility before forming match
      const creatorA = this.creators.getCreatorById(creatorAId);
      const creatorB = this.creators.getCreatorById(creatorBId);
      if (!creatorA || !creatorB) {
        return { created: false, cameo: null };
      }

      const eligAB = this.eligibility.checkPairEligibility(creatorA, creatorB, {
        excludeAlreadyLiked: false,
        requirePlayableContent: false,
      });
      if (!eligAB.eligible) {
        return { created: false, cameo: null };
      }

      const mutualPath = this.socialGraph.getMutualAcquaintanceBetween(
        creatorAId,
        creatorBId
      );
      if (!mutualPath) {
        return { created: false, cameo: null };
      }

      const [orderedA, orderedB] =
        creatorAId < creatorBId ? [creatorAId, creatorBId] : [creatorBId, creatorAId];
      const orderedALikedVideoId =
        orderedA === creatorAId ? likeAB.trigger_video_id : likeBA.trigger_video_id;
      const orderedBLikedVideoId =
        orderedB === creatorBId ? likeBA.trigger_video_id : likeAB.trigger_video_id;

      const id = `cameo_${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();

      this.database.db
        .prepare(
          `INSERT INTO cameos (
            id, creator_a_id, creator_b_id, creator_pair_key,
            creator_a_liked_video_id, creator_b_liked_video_id,
            mutual_acquaintance_id, introduction_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'matched', ?, ?)
          ON CONFLICT(creator_pair_key) DO NOTHING`
        )
        .run(
          id,
          orderedA,
          orderedB,
          pairKey,
          orderedALikedVideoId,
          orderedBLikedVideoId,
          mutualPath.mutualCreatorId,
          now,
          now
        );

      // Deactivate reciprocal exposure boosts once matched
      this.database.db
        .prepare(
          `UPDATE reciprocal_exposure
           SET active = 0
           WHERE (requesting_creator_id = ? AND receiving_creator_id = ?)
              OR (requesting_creator_id = ? AND receiving_creator_id = ?)`
        )
        .run(creatorAId, creatorBId, creatorBId, creatorAId);

      // Bump feed revisions for both creators so they exit each other's discovery pools
      this.creators.bumpFeedRevision(creatorAId);
      this.creators.bumpFeedRevision(creatorBId);

      const createdRow = this.database.db
        .prepare(`SELECT * FROM cameos WHERE creator_pair_key = ?`)
        .get(pairKey) as Record<string, unknown>;

      const duration = performance.now() - start;
      this.eventBus.record(creatorAId, "MUTUAL_MATCH_CREATED", duration, {
        cameoId: String(createdRow.id),
        partnerId: creatorBId,
        mutualAcquaintanceId: mutualPath.mutualCreatorId,
      });
      this.eventBus.record(creatorBId, "MUTUAL_MATCH_CREATED", duration, {
        cameoId: String(createdRow.id),
        partnerId: creatorAId,
        mutualAcquaintanceId: mutualPath.mutualCreatorId,
      });

      return {
        created: true,
        cameo: this.hydrateCameo(createdRow, creatorAId),
      };
    });
  }

  getCameosForCreator(userId: string): CameoMatch[] {
    const rows = this.database.db
      .prepare(
        `SELECT * FROM cameos
         WHERE creator_a_id = ? OR creator_b_id = ?
         ORDER BY created_at DESC`
      )
      .all(userId, userId) as Record<string, unknown>[];

    return rows
      .map((row) => this.hydrateCameo(row, userId))
      .filter((c): c is CameoMatch => c !== null);
  }

  requestIntroduction(
    cameoId: string,
    requestingUserId: string,
    note: string
  ): CameoMatch {
    const row = this.database.db
      .prepare(`SELECT * FROM cameos WHERE id = ?`)
      .get(cameoId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Error(`Cameo not found: ${cameoId}`);
    }
    if (row.creator_a_id !== requestingUserId && row.creator_b_id !== requestingUserId) {
      throw new Error("Unauthorized: user is not part of this Cameo");
    }

    const now = new Date().toISOString();
    this.database.db
      .prepare(
        `UPDATE cameos
         SET introduction_status = 'intro_requested',
             introduction_note = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(note.trim(), now, cameoId);

    const updated = this.database.db
      .prepare(`SELECT * FROM cameos WHERE id = ?`)
      .get(cameoId) as Record<string, unknown>;

    return this.hydrateCameo(updated, requestingUserId)!;
  }

  private hydrateCameo(
    row: Record<string, unknown>,
    viewerId: string
  ): CameoMatch | null {
    const creatorAId = String(row.creator_a_id);
    const creatorBId = String(row.creator_b_id);
    const partnerId = viewerId === creatorAId ? creatorBId : creatorAId;

    const partner = this.creators.getCreatorById(partnerId);
    const viewer = this.creators.getCreatorById(viewerId);
    const mutual = this.creators.getCreatorById(String(row.mutual_acquaintance_id));
    if (!partner || !viewer || !mutual) return null;

    const myLikedVideoId =
      viewerId === creatorAId
        ? String(row.creator_a_liked_video_id)
        : String(row.creator_b_liked_video_id);
    const partnerLikedVideoId =
      viewerId === creatorAId
        ? String(row.creator_b_liked_video_id)
        : String(row.creator_a_liked_video_id);

    const myLikedVideo = this.contentIndex.getVideoById(myLikedVideoId);
    const partnerLikedVideo = this.contentIndex.getVideoById(partnerLikedVideoId);
    if (!myLikedVideo || !partnerLikedVideo) return null;

    return {
      id: String(row.id),
      creatorAId,
      creatorBId,
      partner: {
        creatorId: partner.creatorId,
        username: partner.username,
        displayName: partner.displayName,
        creativeDisciplines: partner.creativeDisciplines,
        offeredCapabilities: partner.offeredCapabilities,
        location: partner.location,
        ageCohort: partner.ageCohort,
      },
      myLikedVideo,
      partnerLikedVideo,
      mutualAcquaintance: {
        creatorId: mutual.creatorId,
        username: mutual.username,
        displayName: mutual.displayName,
      },
      introductionStatus: row.introduction_status as IntroductionStatus,
      introductionNote: row.introduction_note ? String(row.introduction_note) : undefined,
      requiresModeratedIntro:
        viewer.ageCohort === "minor" || partner.ageCohort === "minor",
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}
