import type { CreatorProfile, DiscoveryType } from "../../types/index.js";
import type { RecommendationConfig } from "./config.js";
import { clamp01, cosineSimilarity, cosineToUnitScore } from "./vector-math.js";

export interface RerankableCandidate {
  creator: CreatorProfile;
  primaryIntroducerId: string;
  baseScore: number;
  reciprocalExposureBoost: number;
  preDiversityScore: number;
  complementarityScore: number;
  learnedPreferenceScore: number;
  recentExposureCount: number;
}

export interface RerankedResult {
  creatorId: string;
  discoveryType: DiscoveryType;
  diversityAdjustment: number;
  finalScore: number;
}

/**
 * Diversity & Exploration Reranking using Maximal Marginal Relevance (MMR)
 * combined with target 60% personalized / 25% complementary / 15% exploratory discovery mix (Section 19).
 * Adapts gracefully to small candidate pools while enforcing:
 * - No consecutive posts from same creator (guaranteed since Stage 1 ranks distinct creators)
 * - Bounded repetition of one discipline
 * - Balanced reliance across multiple mutual acquaintances
 * - Exposure boost for eligible creators with limited historical exposure
 */
export function rerankWithDiversity(
  candidates: RerankableCandidate[],
  config: RecommendationConfig
): RerankedResult[] {
  if (candidates.length === 0) return [];

  const remaining = [...candidates];
  const selected: Array<RerankableCandidate & { result: RerankedResult }> = [];
  const lambda = config.diversity.mmrLambda;

  // Determine target counts for small or large pools
  const total = candidates.length;
  const targetExploratory = total >= 4 ? Math.max(1, Math.round(total * config.diversity.exploratoryRatio)) : 0;
  const targetComplementary = total >= 3 ? Math.max(1, Math.round(total * config.diversity.complementaryRatio)) : 0;

  let exploratoryUsed = 0;
  let complementaryUsed = 0;

  while (remaining.length > 0) {
    const stepIndex = selected.length;
    // Periodically inject complementary (e.g. slot 2, 6, 10) and exploratory (e.g. slot 4, 9)
    // to preserve healthy discovery mix without starving top personalized matches.
    const wantExploratorySlot =
      exploratoryUsed < targetExploratory &&
      stepIndex >= 3 &&
      (stepIndex === 3 || stepIndex % 5 === 4);

    const wantComplementarySlot =
      !wantExploratorySlot &&
      complementaryUsed < targetComplementary &&
      stepIndex >= 1 &&
      (stepIndex === 1 || stepIndex % 4 === 2);

    let bestIdx = 0;
    let bestObjective = -Infinity;
    let bestAdjustment = 0;
    let bestType: DiscoveryType = "personalized";

    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      const relevance = cand.preDiversityScore;

      // Redundancy against already-selected creators
      let maxRedundancy = 0;
      if (selected.length > 0) {
        for (const prev of selected) {
          const vecSim =
            cosineToUnitScore(
              cosineSimilarity(cand.creator.identityEmbedding, prev.creator.identityEmbedding)
            ) ?? 0.5;

          const sharedDisc = cand.creator.creativeDisciplines.some((d) =>
            prev.creator.creativeDisciplines.includes(d)
          )
            ? 1
            : 0;
          const sharedStyle = cand.creator.creativeStyles.some((s) =>
            prev.creator.creativeStyles.includes(s)
          )
            ? 1
            : 0;
          const sameIntroducer =
            cand.primaryIntroducerId === prev.primaryIntroducerId ? 1 : 0;

          const pairRedundancy =
            0.45 * vecSim + 0.30 * sharedDisc + 0.15 * sharedStyle + 0.10 * sameIntroducer;
          if (pairRedundancy > maxRedundancy) {
            maxRedundancy = pairRedundancy;
          }
        }
      }

      // Consecutive same-discipline penalty
      const lastSelected = selected[selected.length - 1];
      const consecutiveSameDiscipline =
        lastSelected &&
        cand.creator.creativeDisciplines.some((d) =>
          lastSelected.creator.creativeDisciplines.includes(d)
        )
          ? 0.08
          : 0;

      // Single introducer over-reliance penalty
      const introducerCount = selected.filter(
        (s) => s.primaryIntroducerId === cand.primaryIntroducerId
      ).length;
      const introducerShare =
        selected.length > 0 ? introducerCount / selected.length : 0;
      const introducerPenalty =
        selected.length >= 2 && introducerShare > config.diversity.maxSingleIntroducerShare
          ? 0.06
          : 0;

      // Small novelty bonus for creators with limited historical exposure
      const underExposedBonus = cand.recentExposureCount === 0 ? 0.025 : 0;

      // Base MMR objective
      let mmrScore =
        lambda * relevance -
        (1 - lambda) * maxRedundancy -
        consecutiveSameDiscipline -
        introducerPenalty +
        underExposedBonus;

      let slotType: DiscoveryType = "personalized";

      if (wantExploratorySlot) {
        // Exploratory: favor novel disciplines / low redundancy / under-exposed eligible creators
        const noveltyFactor = 1 - maxRedundancy;
        mmrScore = 0.45 * relevance + 0.45 * noveltyFactor + (cand.recentExposureCount === 0 ? 0.10 : 0);
        slotType = "exploratory";
      } else if (wantComplementarySlot) {
        // Complementary: prioritize strong creative complementarity with distinct disciplines
        mmrScore =
          0.55 * cand.complementarityScore +
          0.30 * relevance -
          0.15 * maxRedundancy;
        slotType = "complementary";
      } else if (
        cand.complementarityScore > cand.learnedPreferenceScore + 0.12 &&
        cand.complementarityScore >= 0.65
      ) {
        slotType = "complementary";
      }

      if (mmrScore > bestObjective) {
        bestObjective = mmrScore;
        bestIdx = i;
        bestAdjustment = Number((mmrScore - relevance).toFixed(4));
        bestType = slotType;
      }
    }

    const chosen = remaining.splice(bestIdx, 1)[0];
    if (bestType === "exploratory") exploratoryUsed++;
    if (bestType === "complementary") complementaryUsed++;

    selected.push({
      ...chosen,
      result: {
        creatorId: chosen.creator.creatorId,
        discoveryType: bestType,
        diversityAdjustment: bestAdjustment,
        finalScore: Number(clamp01(chosen.preDiversityScore + bestAdjustment * 0.35).toFixed(4)),
      },
    });
  }

  return selected.map((s) => s.result);
}
