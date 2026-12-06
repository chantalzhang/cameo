import type { CreatorProfile, VideoPost } from "../../types/index.js";
import { computeEffectiveVideoEmbedding } from "../content-index.js";
import type { RecommendationConfig } from "./config.js";
import { computeCombinedPreferenceVector } from "./reciprocal-affinity.js";
import {
  clamp01,
  cosineSimilarity,
  cosineToUnitScore,
  isZeroVector,
} from "./vector-math.js";

export interface SelectedVideoResult {
  video: VideoPost;
  score: number;
  breakdown: {
    relevanceToLearnedPreferences: number;
    relevanceToCreativeComplementarity: number;
    noveltyForUser: number;
    metadataConfidence: number;
    freshness: number;
  };
}

/**
 * Stage 2 — Representative Video Selection (Section 9 & Section 21).
 *
 * videoScore =
 *   0.45 * relevanceToLearnedPreferences
 * + 0.25 * relevanceToCreativeComplementarity
 * + 0.15 * noveltyForUser
 * + 0.10 * metadataConfidence
 * + 0.05 * freshness
 */
export function selectRepresentativeVideo(params: {
  requestingUser: CreatorProfile;
  candidateCreator: CreatorProfile;
  playablePosts: VideoPost[];
  recentlyShownVideoIds: Set<string>;
  config: RecommendationConfig;
  nowMs?: number;
}): SelectedVideoResult {
  const {
    requestingUser,
    candidateCreator,
    playablePosts,
    recentlyShownVideoIds,
    config,
  } = params;
  const nowMs = params.nowMs ?? Date.now();

  if (playablePosts.length === 0) {
    throw new Error(
      `No playable posts available for creator ${candidateCreator.creatorId}`
    );
  }

  const combinedPref = computeCombinedPreferenceVector(requestingUser, config);
  const w = config.videoSelectionWeights;

  const scored: SelectedVideoResult[] = playablePosts.map((post) => {
    const effectiveVec = computeEffectiveVideoEmbedding(post, candidateCreator);

    // 1. Relevance to requesting user's learned & explicit preferences
    const prefSim =
      !isZeroVector(combinedPref) && !isZeroVector(effectiveVec)
        ? cosineToUnitScore(cosineSimilarity(combinedPref, effectiveVec))
        : null;
    const relevanceToLearnedPreferences = prefSim ?? 0.5;

    // 2. Relevance to complementary skills desired by requesting user
    const intentSim =
      !isZeroVector(requestingUser.intentEmbedding) && !isZeroVector(effectiveVec)
        ? cosineToUnitScore(cosineSimilarity(requestingUser.intentEmbedding, effectiveVec))
        : null;
    const tagOverlap =
      requestingUser.desiredCapabilities.length > 0 && post.creativeTags.length > 0
        ? post.creativeTags.filter((tag) =>
            requestingUser.desiredCapabilities.some(
              (want) =>
                want.toLowerCase().includes(tag.toLowerCase()) ||
                tag.toLowerCase().includes(want.toLowerCase())
            )
          ).length / Math.min(3, requestingUser.desiredCapabilities.length)
        : 0;
    const relevanceToCreativeComplementarity = clamp01(
      intentSim !== null ? 0.65 * intentSim + 0.35 * Math.min(1, tagOverlap) : Math.min(1, 0.35 + tagOverlap)
    );

    // 3. Novelty for user (prefer posts not recently shown)
    const noveltyForUser = recentlyShownVideoIds.has(post.id) ? 0.15 : 1.0;

    // 4. Metadata reliability
    const metadataConfidence = clamp01(post.metadataConfidence);

    // 5. Publication freshness (secondary factor, gentle 90-day decay)
    let freshness = 0.5;
    if (post.publishedAt) {
      const ageDays = Math.max(
        0,
        (nowMs - new Date(post.publishedAt).getTime()) / (1000 * 3600 * 24)
      );
      freshness = clamp01(Math.exp(-ageDays / 90));
    }

    const score =
      w.relevanceToLearnedPreferences * relevanceToLearnedPreferences +
      w.relevanceToCreativeComplementarity * relevanceToCreativeComplementarity +
      w.noveltyForUser * noveltyForUser +
      w.metadataConfidence * metadataConfidence +
      w.freshness * freshness;

    return {
      video: post,
      score: Number(score.toFixed(4)),
      breakdown: {
        relevanceToLearnedPreferences: Number(relevanceToLearnedPreferences.toFixed(4)),
        relevanceToCreativeComplementarity: Number(
          relevanceToCreativeComplementarity.toFixed(4)
        ),
        noveltyForUser,
        metadataConfidence: Number(metadataConfidence.toFixed(4)),
        freshness: Number(freshness.toFixed(4)),
      },
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0];
}
