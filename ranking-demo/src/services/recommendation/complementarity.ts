import type { CreatorProfile } from "../../types/index.js";
import type { RecommendationConfig } from "./config.js";
import { clamp01, cosineSimilarity, cosineToUnitScore, isZeroVector } from "./vector-math.js";

function normalizeTerm(term: string): string {
  return term.trim().toLowerCase();
}

function tokenJaccard(a: string, b: string): number {
  const tokensA = new Set(a.split(/\s+/).filter((t) => t.length > 2));
  const tokensB = new Set(b.split(/\s+/).filter((t) => t.length > 2));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  return overlap / (tokensA.size + tokensB.size - overlap);
}

/**
 * Structured capability match between what A wants (`desiredCapabilities`)
 * and what B can contribute (`offeredCapabilities` + `creativeDisciplines`).
 */
export function computeStructuredSkillMatch(
  desiredList: string[],
  offeredList: string[]
): number | null {
  if (desiredList.length === 0 || offeredList.length === 0) return null;

  const desired = desiredList.map(normalizeTerm).filter(Boolean);
  const offered = offeredList.map(normalizeTerm).filter(Boolean);
  if (desired.length === 0 || offered.length === 0) return null;

  let bestMatchesSum = 0;
  for (const want of desired) {
    let bestForWant = 0;
    for (const offer of offered) {
      if (want === offer) {
        bestForWant = 1.0;
        break;
      }
      if (want.includes(offer) || offer.includes(want)) {
        bestForWant = Math.max(bestForWant, 0.85);
      } else {
        bestForWant = Math.max(bestForWant, tokenJaccard(want, offer) * 0.8);
      }
    }
    bestMatchesSum += bestForWant;
  }

  // Reward strong match on at least one desired capability (blend of max and mean)
  const meanScore = bestMatchesSum / desired.length;
  let maxScore = 0;
  for (const want of desired) {
    for (const offer of offered) {
      if (want === offer) maxScore = 1;
      else if (want.includes(offer) || offer.includes(want)) maxScore = Math.max(maxScore, 0.85);
      else maxScore = Math.max(maxScore, tokenJaccard(want, offer) * 0.8);
    }
  }

  return clamp01(0.55 * maxScore + 0.45 * meanScore);
}

/**
 * Cold-start prior complementarity based on configurable discipline pairs (Section 11).
 * Used as a fallback / secondary signal; explicit creator preferences always take precedence.
 */
export function computeColdStartDisciplinePrior(
  creatorA: CreatorProfile,
  creatorB: CreatorProfile,
  config: RecommendationConfig
): number | null {
  const disciplinesA = [
    ...creatorA.creativeDisciplines,
    ...creatorA.offeredCapabilities,
  ].map(normalizeTerm);
  const disciplinesB = [
    ...creatorB.creativeDisciplines,
    ...creatorB.offeredCapabilities,
  ].map(normalizeTerm);

  if (disciplinesA.length === 0 || disciplinesB.length === 0) return null;

  let bestPrior = 0;
  for (const [d1, d2, strength] of config.complementaryDisciplinePairs) {
    const aHas1 = disciplinesA.some((d) => d.includes(d1) || d1.includes(d));
    const bHas2 = disciplinesB.some((d) => d.includes(d2) || d2.includes(d));
    const aHas2 = disciplinesA.some((d) => d.includes(d2) || d2.includes(d));
    const bHas1 = disciplinesB.some((d) => d.includes(d1) || d1.includes(d));

    if ((aHas1 && bHas2) || (aHas2 && bHas1)) {
      bestPrior = Math.max(bestPrior, strength);
    }
  }

  return bestPrior > 0 ? bestPrior : 0.25;
}

/**
 * Directional complementarity: how well B's offered capabilities fulfill A's desired capabilities.
 */
export function computeDirectionalComplementarity(
  creatorA: CreatorProfile,
  creatorB: CreatorProfile,
  config: RecommendationConfig
): number | null {
  const bOffered = [...creatorB.offeredCapabilities, ...creatorB.creativeDisciplines];
  const structuredMatch = computeStructuredSkillMatch(creatorA.desiredCapabilities, bOffered);

  const semanticSim =
    !isZeroVector(creatorA.intentEmbedding) && !isZeroVector(creatorB.capabilityEmbedding)
      ? cosineToUnitScore(
          cosineSimilarity(creatorA.intentEmbedding, creatorB.capabilityEmbedding)
        )
      : null;

  const prior = computeColdStartDisciplinePrior(creatorA, creatorB, config);

  // Explicit preferences (structured + semantic intent) override broad discipline priors
  if (structuredMatch !== null && semanticSim !== null) {
    return clamp01(0.55 * structuredMatch + 0.35 * semanticSim + 0.10 * (prior ?? 0.25));
  }
  if (structuredMatch !== null) {
    return clamp01(0.80 * structuredMatch + 0.20 * (prior ?? 0.25));
  }
  if (semanticSim !== null) {
    return clamp01(0.75 * semanticSim + 0.25 * (prior ?? 0.25));
  }
  return prior;
}

/**
 * Reciprocal complementarity = (dir(A, B) + dir(B, A)) / 2 (Section 11).
 */
export function computeReciprocalComplementarity(
  creatorA: CreatorProfile,
  creatorB: CreatorProfile,
  config: RecommendationConfig
): {
  aToB: number | null;
  bToA: number | null;
  reciprocal: number | null;
  matchedCapabilities: string[];
} {
  const aToB = computeDirectionalComplementarity(creatorA, creatorB, config);
  const bToA = computeDirectionalComplementarity(creatorB, creatorA, config);

  const matchedCapabilities: string[] = [];
  const aDesired = creatorA.desiredCapabilities.map(normalizeTerm);
  for (const cap of [...creatorB.offeredCapabilities, ...creatorB.creativeDisciplines]) {
    const norm = normalizeTerm(cap);
    if (aDesired.some((w) => w === norm || w.includes(norm) || norm.includes(w))) {
      if (!matchedCapabilities.includes(cap)) {
        matchedCapabilities.push(cap);
      }
    }
  }

  if (aToB !== null && bToA !== null) {
    return {
      aToB,
      bToA,
      reciprocal: clamp01((aToB + bToA) / 2),
      matchedCapabilities,
    };
  }
  const available = aToB ?? bToA;
  return {
    aToB,
    bToA,
    reciprocal: available,
    matchedCapabilities,
  };
}
