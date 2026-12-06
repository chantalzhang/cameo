import type {
  ComponentScores,
  CreatorProfile,
  DiscoveryType,
  MutualIntroductionPath,
} from "../../types/index.js";

/**
 * Generates concise, grounded natural-language explanations derived strictly from
 * actual ranking features and confirmed mutual acquaintance relationships (Section 24).
 *
 * Rules:
 * - Never fabricate artistic similarities or capabilities.
 * - Never reveal private incoming likes or reciprocal exposure boosts.
 * - Never display pseudo-scientific compatibility percentages (e.g. "97% compatible").
 */
export function buildRecommendationExplanation(params: {
  requestingUser: CreatorProfile;
  candidate: CreatorProfile;
  introductionPath: MutualIntroductionPath;
  componentScores: ComponentScores;
  matchedCapabilities: string[];
  discoveryType: DiscoveryType;
}): string {
  const {
    requestingUser,
    candidate,
    introductionPath,
    componentScores,
    matchedCapabilities,
    discoveryType,
  } = params;

  const introPrefix = `Through ${introductionPath.mutualCreatorName}`;
  const candidatePrimaryDiscipline =
    candidate.creativeDisciplines[0] ?? candidate.offeredCapabilities[0] ?? "creative work";
  const userPrimaryDiscipline =
    requestingUser.creativeDisciplines[0] ?? requestingUser.offeredCapabilities[0] ?? "your work";

  // Check shared desired project formats
  const sharedFormat = requestingUser.desiredProjectFormats.find((fmt) =>
    candidate.desiredProjectFormats.some(
      (other) => other.toLowerCase() === fmt.toLowerCase()
    )
  );

  // Check shared confirmed artistic styles
  const sharedStyle = requestingUser.creativeStyles.find((st) =>
    candidate.creativeStyles.some((other) => other.toLowerCase() === st.toLowerCase())
  );

  if (discoveryType === "exploratory") {
    return `${introPrefix} · Expanding your network into ${candidatePrimaryDiscipline}.`;
  }

  // Pick the strongest grounded explanation driver
  const compScore = componentScores.complementarity ?? 0;
  const prefScore = componentScores.learnedPreference ?? 0;
  const intentScore = componentScores.reciprocalIntent ?? 0;
  const styleScore = componentScores.artisticCompatibility ?? 0;

  if (matchedCapabilities.length > 0 && compScore >= prefScore - 0.05) {
    const cap = matchedCapabilities[0];
    const capLabel = cap.charAt(0).toUpperCase() + cap.slice(1);
    return `${introPrefix} · ${capLabel} complements your ${userPrimaryDiscipline}.`;
  }

  if (sharedFormat && intentScore >= 0.55) {
    return `${introPrefix} · You both want to create ${sharedFormat.toLowerCase()}.`;
  }

  if (requestingUser.interactionCount > 0 && prefScore >= 0.62) {
    return `${introPrefix} · You've expressed interest in ${candidatePrimaryDiscipline}.`;
  }

  if (sharedStyle && styleScore >= 0.58) {
    return `${introPrefix} · Shared ${sharedStyle.toLowerCase()} visual sensibility across ${candidatePrimaryDiscipline}.`;
  }

  if (compScore >= 0.55) {
    const discLabel =
      candidatePrimaryDiscipline.charAt(0).toUpperCase() +
      candidatePrimaryDiscipline.slice(1);
    return `${introPrefix} · ${discLabel} complements your ${userPrimaryDiscipline}.`;
  }

  return `${introPrefix} · ${candidatePrimaryDiscipline.charAt(0).toUpperCase() + candidatePrimaryDiscipline.slice(1)} creator open to collaborating.`;
}
