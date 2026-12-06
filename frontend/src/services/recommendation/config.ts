import type { InteractionType } from "../../types/index.js";

export interface RankingWeightsConfig {
  learnedPreference: number;
  complementarity: number;
  reciprocalIntent: number;
  artisticCompatibility: number;
  introductionReadiness: number;
}

export interface PreferenceLearningConfig {
  alphaShort: number;
  alphaLong: number;
  shortTermBlend: number;
  longTermBlend: number;
  explicitBlend: number;
  interactionVideoWeight: number;
  interactionIdentityWeight: number;
  interactionCapabilityWeight: number;
  negativeFeedbackStrength: number;
}

export interface VideoSelectionWeightsConfig {
  relevanceToLearnedPreferences: number;
  relevanceToCreativeComplementarity: number;
  noveltyForUser: number;
  metadataConfidence: number;
  freshness: number;
}

export interface DiversityConfig {
  mmrLambda: number;
  personalizedRatio: number;
  complementaryRatio: number;
  exploratoryRatio: number;
  maxConsecutiveSameDiscipline: number;
  maxSingleIntroducerShare: number;
}

export interface ReciprocalExposureConfig {
  maxBoost: number;
  minBaseRelevanceThreshold: number;
  expirationHours: number;
}

export interface RecommendationConfig {
  rankingWeights: RankingWeightsConfig;
  preferenceLearning: PreferenceLearningConfig;
  videoSelectionWeights: VideoSelectionWeightsConfig;
  diversity: DiversityConfig;
  reciprocalExposure: ReciprocalExposureConfig;
  interactionWeights: Record<InteractionType, number>;
  complementaryDisciplinePairs: Array<[string, string, number]>;
}

export const DEFAULT_RECOMMENDATION_CONFIG: RecommendationConfig = {
  rankingWeights: {
    learnedPreference: 0.30,
    complementarity: 0.25,
    reciprocalIntent: 0.20,
    artisticCompatibility: 0.15,
    introductionReadiness: 0.10,
  },
  preferenceLearning: {
    alphaShort: 0.20,
    alphaLong: 0.03,
    shortTermBlend: 0.30,
    longTermBlend: 0.45,
    explicitBlend: 0.25,
    interactionVideoWeight: 0.55,
    interactionIdentityWeight: 0.30,
    interactionCapabilityWeight: 0.15,
    negativeFeedbackStrength: 0.12,
  },
  videoSelectionWeights: {
    relevanceToLearnedPreferences: 0.45,
    relevanceToCreativeComplementarity: 0.25,
    noveltyForUser: 0.15,
    metadataConfidence: 0.10,
    freshness: 0.05,
  },
  diversity: {
    mmrLambda: 0.72,
    personalizedRatio: 0.60,
    complementaryRatio: 0.25,
    exploratoryRatio: 0.15,
    maxConsecutiveSameDiscipline: 2,
    maxSingleIntroducerShare: 0.65,
  },
  reciprocalExposure: {
    maxBoost: 0.05,
    minBaseRelevanceThreshold: 0.28,
    expirationHours: 72,
  },
  interactionWeights: {
    feed_impression: 0,
    completed_playback: 0.05,
    opened_portfolio: 0.25,
    saved_creator: 0.50,
    cameo_like: 1.00,
    introduction_requested: 1.50,
    completed_collaboration: 2.00,
    scrolled_past: 0,
    not_interested: -0.75,
  },
  // Configurable cold-start complementary discipline priors (Section 11)
  complementaryDisciplinePairs: [
    ["cinematography", "music production", 0.92],
    ["filmmaking", "music production", 0.92],
    ["cinematography", "sound design", 0.90],
    ["filmmaking", "motion design", 0.90],
    ["filmmaking", "motion graphics", 0.90],
    ["cinematography", "motion design", 0.88],
    ["photography", "fashion design", 0.92],
    ["photography", "styling", 0.88],
    ["photography", "graphic design", 0.80],
    ["animation", "sound design", 0.92],
    ["animation", "music production", 0.88],
    ["graphic design", "creative coding", 0.90],
    ["motion design", "sound design", 0.88],
    ["motion design", "music production", 0.85],
    ["fashion design", "cinematography", 0.84],
    ["fashion design", "filmmaking", 0.84],
    ["storytelling", "animation", 0.86],
    ["storytelling", "cinematography", 0.85],
    ["creative coding", "music production", 0.82],
    ["creative coding", "motion design", 0.85],
    ["editing", "music production", 0.82],
  ],
};
