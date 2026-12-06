import type { CreatorProfile } from "../../types/index.js";
import type { RecommendationConfig } from "./config.js";
import { computeDirectionalComplementarity } from "./complementarity.js";
import {
  clamp01,
  cosineSimilarity,
  cosineToUnitScore,
  isZeroVector,
  weightedBlend,
} from "./vector-math.js";

/**
 * Computes combined preference vector for a creator:
 * 0.30 * shortTerm + 0.45 * longTerm + 0.25 * explicit (Section 15).
 */
export function computeCombinedPreferenceVector(
  creator: CreatorProfile,
  config: RecommendationConfig
): number[] {
  const { shortTermBlend, longTermBlend, explicitBlend } = config.preferenceLearning;

  // Cold-start weighting: when interactionCount === 0, short & long equal explicit;
  // as interactions accumulate, learned preferences naturally steer the combined vector.
  const blended = weightedBlend([
    { vector: creator.shortTermPreferenceEmbedding, weight: shortTermBlend },
    { vector: creator.longTermPreferenceEmbedding, weight: longTermBlend },
    { vector: creator.explicitPreferenceEmbedding, weight: explicitBlend },
  ]);

  return blended;
}

/**
 * Evaluates directional affinity(A -> B):
 * How likely Creator A is to want to collaborate with Creator B based on
 * A's combined preferences, A's stated collaboration intent, and B's creative identity & capabilities.
 */
export function computeDirectionalAffinity(
  creatorA: CreatorProfile,
  creatorB: CreatorProfile,
  config: RecommendationConfig
): number {
  const prefA = computeCombinedPreferenceVector(creatorA, config);

  const prefToIdentity =
    !isZeroVector(prefA) && !isZeroVector(creatorB.identityEmbedding)
      ? cosineToUnitScore(cosineSimilarity(prefA, creatorB.identityEmbedding))
      : null;

  const prefToCapability =
    !isZeroVector(prefA) && !isZeroVector(creatorB.capabilityEmbedding)
      ? cosineToUnitScore(cosineSimilarity(prefA, creatorB.capabilityEmbedding))
      : null;

  const dirComp = computeDirectionalComplementarity(creatorA, creatorB, config);

  const sharedFormats = creatorA.desiredProjectFormats.filter((fmt) =>
    creatorB.desiredProjectFormats.some(
      (other) => other.toLowerCase() === fmt.toLowerCase()
    )
  );
  const formatAlignment =
    creatorA.desiredProjectFormats.length > 0 && creatorB.desiredProjectFormats.length > 0
      ? Math.min(1, sharedFormats.length / Math.min(creatorA.desiredProjectFormats.length, 2))
      : null;

  const weightedParts: Array<{ value: number | null; weight: number }> = [
    { value: prefToIdentity, weight: 0.35 },
    { value: prefToCapability, weight: 0.25 },
    { value: dirComp, weight: 0.25 },
    { value: formatAlignment, weight: 0.15 },
  ];

  let totalWeight = 0;
  let scoreSum = 0;
  for (const part of weightedParts) {
    if (part.value !== null) {
      scoreSum += part.value * part.weight;
      totalWeight += part.weight;
    }
  }

  return totalWeight > 0 ? clamp01(scoreSum / totalWeight) : 0.35;
}

/**
 * Reciprocal affinity using geometric mean sqrt(affinity(A->B) * affinity(B->A)) (Section 12).
 * Rewards balanced mutual collaboration potential over strongly one-sided interest.
 */
export function computeReciprocalAffinity(
  creatorA: CreatorProfile,
  creatorB: CreatorProfile,
  config: RecommendationConfig
): {
  aToB: number;
  bToA: number;
  reciprocal: number;
} {
  const aToB = computeDirectionalAffinity(creatorA, creatorB, config);
  const bToA = computeDirectionalAffinity(creatorB, creatorA, config);
  const reciprocal = clamp01(Math.sqrt(Math.max(0, aToB) * Math.max(0, bToA)));
  return { aToB, bToA, reciprocal };
}
