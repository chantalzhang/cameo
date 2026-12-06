import type {
  CandidateRankingDetail,
  ComponentScores,
  CreatorProfile,
  EligibleCandidate,
  VideoPost,
} from "../../types/index.js";
import type { RecommendationConfig } from "./config.js";
import { computeReciprocalComplementarity } from "./complementarity.js";
import { rerankWithDiversity, type RerankableCandidate } from "./diversity-reranking.js";
import { buildRecommendationExplanation } from "./explanations.js";
import {
  computeCombinedPreferenceVector,
  computeReciprocalAffinity,
} from "./reciprocal-affinity.js";
import {
  clamp01,
  cosineSimilarity,
  cosineToUnitScore,
  isZeroVector,
} from "./vector-math.js";
import { selectRepresentativeVideo } from "./video-selection.js";

export interface RankedCreatorEntry {
  candidate: EligibleCandidate;
  selectedVideo: VideoPost;
  detail: CandidateRankingDetail;
}

/**
 * Normalizes weights across available (non-null) component scores so missing optional
 * features never unfairly penalize a candidate with a zero (Section 10).
 */
export function computeWeightedScoreWithRedistribution(
  scores: ComponentScores,
  config: RecommendationConfig
): {
  baseScore: number;
  effectiveWeights: CandidateRankingDetail["effectiveWeights"];
} {
  const rawWeights = config.rankingWeights;
  const entries: Array<[keyof ComponentScores, number, number | null]> = [
    ["learnedPreference", rawWeights.learnedPreference, scores.learnedPreference],
    ["complementarity", rawWeights.complementarity, scores.complementarity],
    ["reciprocalIntent", rawWeights.reciprocalIntent, scores.reciprocalIntent],
    ["artisticCompatibility", rawWeights.artisticCompatibility, scores.artisticCompatibility],
    ["introductionReadiness", rawWeights.introductionReadiness, scores.introductionReadiness],
  ];

  const availableWeightSum = entries.reduce(
    (sum, [, weight, val]) => (val !== null ? sum + weight : sum),
    0
  );

  const effectiveWeights: CandidateRankingDetail["effectiveWeights"] = {
    learnedPreference: 0,
    complementarity: 0,
    reciprocalIntent: 0,
    artisticCompatibility: 0,
    introductionReadiness: 0,
  };

  if (availableWeightSum <= 0) {
    return { baseScore: 0.5, effectiveWeights };
  }

  let totalScore = 0;
  for (const [key, weight, val] of entries) {
    if (val !== null) {
      const redistributed = weight / availableWeightSum;
      effectiveWeights[key] = Number(redistributed.toFixed(4));
      totalScore += redistributed * clamp01(val);
    }
  }

  return {
    baseScore: Number(clamp01(totalScore).toFixed(4)),
    effectiveWeights,
  };
}

/**
 * Full two-stage ranking pipeline:
 * Stage 1: Rank eligible creators by weighted reciprocal score + bounded reciprocal exposure.
 * Diversity: Apply MMR diversity & exploration reranking.
 * Stage 2: Select the most representative playable video for each ranked creator.
 */
export function rankEligibleCreators(params: {
  requestingUser: CreatorProfile;
  candidates: EligibleCandidate[];
  reciprocalBoosts: Map<string, number>;
  recentlyShownVideoIds: Set<string>;
  recentExposureCountByCreator: Map<string, number>;
  config: RecommendationConfig;
  nowMs?: number;
}): RankedCreatorEntry[] {
  const {
    requestingUser,
    candidates,
    reciprocalBoosts,
    recentlyShownVideoIds,
    recentExposureCountByCreator,
    config,
    nowMs,
  } = params;

  if (candidates.length === 0) return [];

  const combinedPref = computeCombinedPreferenceVector(requestingUser, config);
  const hasCombinedPref = !isZeroVector(combinedPref);

  const intermediate = candidates.map((cand) => {
    const target = cand.creator;

    // 1. Learned creative preferences (30%)
    let learnedPreference: number | null = null;
    if (hasCombinedPref && !isZeroVector(target.identityEmbedding)) {
      const idSim = cosineToUnitScore(
        cosineSimilarity(combinedPref, target.identityEmbedding)
      );
      const capSim = !isZeroVector(target.capabilityEmbedding)
        ? cosineToUnitScore(cosineSimilarity(combinedPref, target.capabilityEmbedding))
        : null;
      if (idSim !== null && capSim !== null) {
        learnedPreference = clamp01(0.65 * idSim + 0.35 * capSim);
      } else {
        learnedPreference = idSim ?? capSim;
      }
    }

    // 2. Creative complementarity (25%)
    const comp = computeReciprocalComplementarity(requestingUser, target, config);
    const complementarity = comp.reciprocal;

    // 3. Reciprocal collaboration intent (20%)
    const reciprocalAff = computeReciprocalAffinity(requestingUser, target, config);
    const reciprocalIntent = reciprocalAff.reciprocal;

    // 4. Artistic compatibility (15%) — identity & style alignment (distinct from skill complementarity)
    let artisticCompatibility: number | null = null;
    if (
      !isZeroVector(requestingUser.identityEmbedding) &&
      !isZeroVector(target.identityEmbedding)
    ) {
      const identitySim = cosineToUnitScore(
        cosineSimilarity(requestingUser.identityEmbedding, target.identityEmbedding)
      );
      const sharedStyles = requestingUser.creativeStyles.filter((s) =>
        target.creativeStyles.some((o) => o.toLowerCase() === s.toLowerCase())
      );
      const styleOverlap =
        requestingUser.creativeStyles.length > 0 && target.creativeStyles.length > 0
          ? Math.min(1, sharedStyles.length / Math.min(2, requestingUser.creativeStyles.length))
          : null;

      if (identitySim !== null && styleOverlap !== null) {
        artisticCompatibility = clamp01(0.65 * identitySim + 0.35 * styleOverlap);
      } else {
        artisticCompatibility = identitySim ?? styleOverlap;
      }
    }

    // 5. Introduction readiness (10%) — willingness of mutual acquaintance + multiple confirmed paths
    const bestPathWillingness = cand.primaryIntroduction.introductionWillingness;
    const multiPathBonus = Math.min(0.15, (cand.introductionPaths.length - 1) * 0.075);
    const introductionReadiness = clamp01(bestPathWillingness + multiPathBonus);

    const componentScores: ComponentScores = {
      learnedPreference:
        learnedPreference !== null ? Number(learnedPreference.toFixed(4)) : null,
      complementarity:
        complementarity !== null ? Number(complementarity.toFixed(4)) : null,
      reciprocalIntent: Number(reciprocalIntent.toFixed(4)),
      artisticCompatibility:
        artisticCompatibility !== null ? Number(artisticCompatibility.toFixed(4)) : null,
      introductionReadiness: Number(introductionReadiness.toFixed(4)),
    };

    const { baseScore, effectiveWeights } = computeWeightedScoreWithRedistribution(
      componentScores,
      config
    );

    const reciprocalExposureBoost = Math.min(
      config.reciprocalExposure.maxBoost,
      reciprocalBoosts.get(target.creatorId) ?? 0
    );

    const preDiversityScore = clamp01(baseScore + reciprocalExposureBoost);

    return {
      cand,
      componentScores,
      effectiveWeights,
      matchedCapabilities: comp.matchedCapabilities,
      reciprocalAff,
      baseScore,
      reciprocalExposureBoost,
      preDiversityScore,
    };
  });

  // Sort by preDiversityScore descending before MMR
  intermediate.sort((a, b) => b.preDiversityScore - a.preDiversityScore);

  const rerankInputs: RerankableCandidate[] = intermediate.map((item) => ({
    creator: item.cand.creator,
    primaryIntroducerId: item.cand.primaryIntroduction.mutualCreatorId,
    baseScore: item.baseScore,
    reciprocalExposureBoost: item.reciprocalExposureBoost,
    preDiversityScore: item.preDiversityScore,
    complementarityScore: item.componentScores.complementarity ?? 0.5,
    learnedPreferenceScore: item.componentScores.learnedPreference ?? 0.5,
    recentExposureCount: recentExposureCountByCreator.get(item.cand.creator.creatorId) ?? 0,
  }));

  const reranked = rerankWithDiversity(rerankInputs, config);
  const byCreatorId = new Map(intermediate.map((i) => [i.cand.creator.creatorId, i]));

  return reranked.map((rr) => {
    const item = byCreatorId.get(rr.creatorId)!;
    const videoRes = selectRepresentativeVideo({
      requestingUser,
      candidateCreator: item.cand.creator,
      playablePosts: item.cand.playablePosts,
      recentlyShownVideoIds,
      config,
      nowMs,
    });

    const reason = buildRecommendationExplanation({
      requestingUser,
      candidate: item.cand.creator,
      introductionPath: item.cand.primaryIntroduction,
      componentScores: item.componentScores,
      matchedCapabilities: item.matchedCapabilities,
      discoveryType: rr.discoveryType,
    });

    const detail: CandidateRankingDetail = {
      creatorId: item.cand.creator.creatorId,
      username: item.cand.creator.username,
      displayName: item.cand.creator.displayName,
      disciplines: item.cand.creator.creativeDisciplines,
      offeredCapabilities: item.cand.creator.offeredCapabilities,
      introductionPath: item.cand.primaryIntroduction,
      playablePostCount: item.cand.playablePosts.length,
      componentScores: item.componentScores,
      effectiveWeights: item.effectiveWeights,
      directionalAffinityAToB: Number(item.reciprocalAff.aToB.toFixed(4)),
      directionalAffinityBToA: Number(item.reciprocalAff.bToA.toFixed(4)),
      reciprocalAffinity: Number(item.reciprocalAff.reciprocal.toFixed(4)),
      baseScore: item.baseScore,
      reciprocalExposureBoost: item.reciprocalExposureBoost,
      diversityAdjustment: rr.diversityAdjustment,
      finalScore: rr.finalScore,
      discoveryType: rr.discoveryType,
      reason,
      selectedVideoId: videoRes.video.id,
    };

    return {
      candidate: item.cand,
      selectedVideo: videoRes.video,
      detail,
    };
  });
}
