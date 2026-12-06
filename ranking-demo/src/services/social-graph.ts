import crypto from "node:crypto";
import { unorderedPairKey, type CameoDatabase } from "../db/database.js";
import type { MutualIntroductionPath } from "../types/index.js";

/**
 * First-party confirmed acquaintance graph (Section 8).
 * Stored independently from social media API follower/following lists.
 */
export class SocialGraphService {
  constructor(private readonly database: CameoDatabase) {}

  addConfirmedAcquaintance(
    creatorAId: string,
    creatorBId: string,
    relationshipContext: string = "Confirmed acquaintance",
    introductionWillingness: number = 0.85
  ): void {
    if (creatorAId === creatorBId) {
      throw new Error("Cannot create self-connection");
    }
    const pairKey = unorderedPairKey(creatorAId, creatorBId);
    const now = new Date().toISOString();
    this.database.db
      .prepare(
        `INSERT INTO creator_connections (
          id, creator_a_id, creator_b_id, pair_key, status,
          relationship_context, introduction_willingness, confirmed_at
        ) VALUES (?, ?, ?, ?, 'confirmed', ?, ?, ?)
        ON CONFLICT(pair_key) DO UPDATE SET
          status = 'confirmed',
          relationship_context = excluded.relationship_context,
          introduction_willingness = excluded.introduction_willingness,
          confirmed_at = excluded.confirmed_at`
      )
      .run(
        `conn_${crypto.randomUUID().slice(0, 10)}`,
        creatorAId < creatorBId ? creatorAId : creatorBId,
        creatorAId < creatorBId ? creatorBId : creatorAId,
        pairKey,
        relationshipContext,
        Math.max(0.1, Math.min(1.0, introductionWillingness)),
        now
      );
  }

  removeAcquaintance(creatorAId: string, creatorBId: string): void {
    const pairKey = unorderedPairKey(creatorAId, creatorBId);
    this.database.db
      .prepare(`UPDATE creator_connections SET status = 'revoked' WHERE pair_key = ?`)
      .run(pairKey);
  }

  blockCreator(blockerId: string, blockedId: string, reason: string = "user_action"): void {
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO creator_blocks (blocker_id, blocked_id, reason, created_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(blocker_id, blocked_id) DO NOTHING`
        )
        .run(blockerId, blockedId, reason, new Date().toISOString());

      // Invalidate any reciprocal exposure boosts between blocked parties
      this.database.db
        .prepare(
          `UPDATE reciprocal_exposure
           SET active = 0
           WHERE (requesting_creator_id = ? AND receiving_creator_id = ?)
              OR (requesting_creator_id = ? AND receiving_creator_id = ?)`
        )
        .run(blockerId, blockedId, blockedId, blockerId);
    });
  }

  dismissCreator(userId: string, dismissedCreatorId: string): void {
    this.database.transaction(() => {
      this.database.db
        .prepare(
          `INSERT INTO creator_dismissals (user_id, dismissed_creator_id, created_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id, dismissed_creator_id) DO NOTHING`
        )
        .run(userId, dismissedCreatorId, new Date().toISOString());

      this.database.db
        .prepare(
          `UPDATE reciprocal_exposure
           SET active = 0
           WHERE requesting_creator_id = ? AND receiving_creator_id = ?`
        )
        .run(dismissedCreatorId, userId);
    });
  }

  getDirectAcquaintances(creatorId: string): Array<{
    creatorId: string;
    username: string;
    displayName: string;
    relationshipContext: string;
    introductionWillingness: number;
  }> {
    const rows = this.database.db
      .prepare(
        `SELECT
          CASE WHEN cc.creator_a_id = ? THEN cc.creator_b_id ELSE cc.creator_a_id END AS peer_id,
          cp.username,
          cp.display_name,
          cc.relationship_context,
          cc.introduction_willingness
         FROM creator_connections cc
         JOIN creator_profiles cp
           ON cp.creator_id = CASE WHEN cc.creator_a_id = ? THEN cc.creator_b_id ELSE cc.creator_a_id END
         WHERE (cc.creator_a_id = ? OR cc.creator_b_id = ?)
           AND cc.status = 'confirmed'`
      )
      .all(creatorId, creatorId, creatorId, creatorId) as Record<string, unknown>[];

    return rows.map((row) => ({
      creatorId: String(row.peer_id),
      username: String(row.username),
      displayName: String(row.display_name),
      relationshipContext: String(row.relationship_context ?? ""),
      introductionWillingness: Number(row.introduction_willingness ?? 0.85),
    }));
  }

  /**
   * Returns all second-degree creators reachable via at least one confirmed mutual acquaintance,
   * excluding the user themselves and their direct first-degree acquaintances.
   */
  getSecondDegreeIntroductionPaths(
    userId: string
  ): Map<string, MutualIntroductionPath[]> {
    const firstDegree = this.getDirectAcquaintances(userId);
    const firstDegreeIds = new Set(firstDegree.map((f) => f.creatorId));
    const pathsByCandidate = new Map<string, MutualIntroductionPath[]>();

    for (const acquaintance of firstDegree) {
      // Check if acquaintance is blocked by user
      if (this.isBlockedEitherWay(userId, acquaintance.creatorId)) {
        continue;
      }
      const secondHop = this.getDirectAcquaintances(acquaintance.creatorId);
      for (const peer of secondHop) {
        if (peer.creatorId === userId) continue;
        if (firstDegreeIds.has(peer.creatorId)) continue; // already 1st-degree acquaintance

        const list = pathsByCandidate.get(peer.creatorId) ?? [];
        const combinedWillingness = Math.min(
          acquaintance.introductionWillingness,
          peer.introductionWillingness
        );
        list.push({
          mutualCreatorId: acquaintance.creatorId,
          mutualCreatorName: acquaintance.displayName,
          mutualUsername: acquaintance.username,
          relationshipContext: acquaintance.relationshipContext,
          introductionWillingness: Number(combinedWillingness.toFixed(3)),
        });
        pathsByCandidate.set(peer.creatorId, list);
      }
    }

    // Sort each candidate's paths by willingness descending
    for (const [candidateId, list] of pathsByCandidate.entries()) {
      list.sort((a, b) => b.introductionWillingness - a.introductionWillingness);
      pathsByCandidate.set(candidateId, list);
    }

    return pathsByCandidate;
  }

  isBlockedEitherWay(creatorAId: string, creatorBId: string): boolean {
    const row = this.database.db
      .prepare(
        `SELECT 1 FROM creator_blocks
         WHERE (blocker_id = ? AND blocked_id = ?)
            OR (blocker_id = ? AND blocked_id = ?)
         LIMIT 1`
      )
      .get(creatorAId, creatorBId, creatorBId, creatorAId);
    return Boolean(row);
  }

  isDismissed(userId: string, targetCreatorId: string): boolean {
    const row = this.database.db
      .prepare(
        `SELECT 1 FROM creator_dismissals
         WHERE user_id = ? AND dismissed_creator_id = ?
         LIMIT 1`
      )
      .get(userId, targetCreatorId);
    return Boolean(row);
  }

  getMutualAcquaintanceBetween(
    creatorAId: string,
    creatorBId: string
  ): MutualIntroductionPath | null {
    const paths = this.getSecondDegreeIntroductionPaths(creatorAId).get(creatorBId);
    return paths && paths.length > 0 ? paths[0] : null;
  }
}
