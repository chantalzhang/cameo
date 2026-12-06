import { unorderedPairKey, type CameoDatabase } from "../../db/database.js";
import type {
  CreatorProfile,
  EligibleCandidate,
  ExcludedCandidate,
} from "../../types/index.js";
import type { ContentIndexService } from "../content-index.js";
import type { CreatorProfileService } from "../creator-profile.js";
import type { SocialGraphService } from "../social-graph.js";

export interface EligibilityCheckResult {
  eligible: boolean;
  reasons: string[];
}

export interface CandidatePoolResult {
  eligible: EligibleCandidate[];
  excluded: ExcludedCandidate[];
}

/**
 * Enforces Section 8 foundational social graph & safety eligibility rules.
 */
export class EligibilityService {
  constructor(
    private readonly database: CameoDatabase,
    private readonly creators: CreatorProfileService,
    private readonly contentIndex: ContentIndexService,
    private readonly socialGraph: SocialGraphService
  ) {}

  areCommunityAndAgeSettingsCompatible(a: CreatorProfile, b: CreatorProfile): boolean {
    // Age-appropriate discovery safeguards: minors only match with minors
    if (a.ageCohort !== b.ageCohort) {
      return false;
    }
    if (a.communityTier === "moderated_youth" || b.communityTier === "moderated_youth") {
      return a.ageCohort === "minor" && b.ageCohort === "minor";
    }
    return true;
  }

  isAlreadyMatched(creatorAId: string, creatorBId: string): boolean {
    const pairKey = unorderedPairKey(creatorAId, creatorBId);
    const row = this.database.db
      .prepare(`SELECT 1 FROM cameos WHERE creator_pair_key = ? LIMIT 1`)
      .get(pairKey);
    return Boolean(row);
  }

  hasActiveLikeFrom(fromCreatorId: string, toCreatorId: string): boolean {
    const row = this.database.db
      .prepare(
        `SELECT 1 FROM collaboration_likes
         WHERE from_creator_id = ? AND to_creator_id = ? AND active = 1
         LIMIT 1`
      )
      .get(fromCreatorId, toCreatorId);
    return Boolean(row);
  }

  checkPairEligibility(
    requestingUser: CreatorProfile,
    targetCreator: CreatorProfile,
    options: { excludeAlreadyLiked?: boolean; requirePlayableContent?: boolean } = {}
  ): EligibilityCheckResult {
    const reasons: string[] = [];

    if (requestingUser.creatorId === targetCreator.creatorId) {
      reasons.push("self_profile");
      return { eligible: false, reasons };
    }

    if (!requestingUser.discoveryOptedIn) {
      reasons.push("requesting_user_opted_out_of_discovery");
    }
    if (!targetCreator.discoveryOptedIn) {
      reasons.push("target_opted_out_of_discovery");
    }
    if (!requestingUser.openToCollaboration || !targetCreator.openToCollaboration) {
      reasons.push("collaboration_closed");
    }
    if (!this.areCommunityAndAgeSettingsCompatible(requestingUser, targetCreator)) {
      reasons.push("incompatible_age_or_community_safeguards");
    }
    if (this.socialGraph.isBlockedEitherWay(requestingUser.creatorId, targetCreator.creatorId)) {
      reasons.push("blocked_relationship");
    }
    if (this.socialGraph.isDismissed(requestingUser.creatorId, targetCreator.creatorId)) {
      reasons.push("dismissed_by_user");
    }

    const mutualPath = this.socialGraph.getMutualAcquaintanceBetween(
      requestingUser.creatorId,
      targetCreator.creatorId
    );
    if (!mutualPath) {
      reasons.push("no_confirmed_second_degree_introduction_path");
    }

    if (this.isAlreadyMatched(requestingUser.creatorId, targetCreator.creatorId)) {
      reasons.push("already_matched_cameo");
    }

    if (
      options.excludeAlreadyLiked &&
      this.hasActiveLikeFrom(requestingUser.creatorId, targetCreator.creatorId)
    ) {
      reasons.push("already_liked_by_user");
    }

    if (options.requirePlayableContent !== false) {
      const posts = this.contentIndex.getPostsByCreatorIds([targetCreator.creatorId]).get(
        targetCreator.creatorId
      ) ?? [];
      const playable = posts.filter((p) => p.playbackAvailable && p.analysisAuthorized);
      if (playable.length === 0) {
        reasons.push("no_playable_authorized_content");
      }
    }

    return {
      eligible: reasons.length === 0,
      reasons,
    };
  }

  /**
   * Retrieves the full eligible 2nd-degree candidate pool plus excluded candidates
   * with explicit diagnostic reasons (used by both feed ranking and CAMEO Intelligence).
   */
  retrieveCandidatePool(
    userId: string,
    options: { excludeAlreadyLiked?: boolean } = { excludeAlreadyLiked: true }
  ): CandidatePoolResult {
    const user = this.creators.getCreatorById(userId);
    if (!user) {
      throw new Error(`Requesting creator not found: ${userId}`);
    }

    const allCreators = this.creators.listAllCreators();
    const secondDegreePaths = this.socialGraph.getSecondDegreeIntroductionPaths(userId);
    const directAcquaintanceIds = new Set(
      this.socialGraph.getDirectAcquaintances(userId).map((a) => a.creatorId)
    );

    const allCreatorIds = allCreators
      .filter((c) => c.creatorId !== userId)
      .map((c) => c.creatorId);
    const postsByCreator = this.contentIndex.getPostsByCreatorIds(allCreatorIds);

    const eligible: EligibleCandidate[] = [];
    const excluded: ExcludedCandidate[] = [];

    for (const candidate of allCreators) {
      if (candidate.creatorId === userId) continue;

      const reasons: string[] = [];
      const paths = secondDegreePaths.get(candidate.creatorId) ?? [];

      if (directAcquaintanceIds.has(candidate.creatorId)) {
        reasons.push("direct_first_degree_acquaintance");
      } else if (paths.length === 0) {
        reasons.push("no_confirmed_introduction_path");
      }

      if (!user.discoveryOptedIn) {
        reasons.push("requesting_user_opted_out");
      }
      if (!candidate.discoveryOptedIn) {
        reasons.push("target_opted_out_of_discovery");
      }
      if (!user.openToCollaboration || !candidate.openToCollaboration) {
        reasons.push("not_open_to_collaboration");
      }
      if (!this.areCommunityAndAgeSettingsCompatible(user, candidate)) {
        reasons.push("age_or_community_safeguard_mismatch");
      }
      if (this.socialGraph.isBlockedEitherWay(userId, candidate.creatorId)) {
        reasons.push("blocked_relationship");
      }
      if (this.socialGraph.isDismissed(userId, candidate.creatorId)) {
        reasons.push("dismissed_by_user");
      }
      if (this.isAlreadyMatched(userId, candidate.creatorId)) {
        reasons.push("already_matched_cameo");
      }
      if (
        options.excludeAlreadyLiked &&
        this.hasActiveLikeFrom(userId, candidate.creatorId)
      ) {
        reasons.push("already_liked_by_user");
      }

      const posts = postsByCreator.get(candidate.creatorId) ?? [];
      const playablePosts = posts.filter((p) => {
        const platformAuthorized =
          p.platform === "tiktok"
            ? candidate.platformAuthTiktok
            : candidate.platformAuthInstagram;
        return p.playbackAvailable && p.analysisAuthorized && platformAuthorized;
      });

      if (playablePosts.length === 0) {
        reasons.push("no_playable_authorized_content");
      }

      if (reasons.length === 0 && paths.length > 0) {
        eligible.push({
          creator: candidate,
          introductionPaths: paths,
          primaryIntroduction: paths[0],
          playablePosts,
        });
      } else {
        excluded.push({
          creatorId: candidate.creatorId,
          username: candidate.username,
          displayName: candidate.displayName,
          reasons,
        });
      }
    }

    return { eligible, excluded };
  }
}
