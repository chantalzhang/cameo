export type Platform = "tiktok" | "instagram";

export type AgeCohort = "minor" | "adult";
export type CommunityTier = "open" | "verified_only" | "moderated_youth";

export type InteractionType =
  | "feed_impression"
  | "completed_playback"
  | "opened_portfolio"
  | "saved_creator"
  | "cameo_like"
  | "introduction_requested"
  | "completed_collaboration"
  | "scrolled_past"
  | "not_interested";

export type DiscoveryType = "personalized" | "complementary" | "exploratory";

export type IntroductionStatus =
  | "matched"
  | "intro_requested"
  | "introduced"
  | "collaborating"
  | "completed";

export type RecommendationEventType =
  | "COLLABORATION_LIKE_RECORDED"
  | "COLLABORATION_LIKE_WITHDRAWN"
  | "INTERACTION_RECORDED"
  | "SHORT_TERM_PREFERENCE_UPDATED"
  | "LONG_TERM_PREFERENCE_UPDATED"
  | "PREFERENCES_RESET"
  | "ELIGIBLE_CANDIDATES_RETRIEVED"
  | "FEED_CANDIDATES_RERANKED"
  | "RECIPROCAL_EXPOSURE_EVALUATED"
  | "MUTUAL_MATCH_CREATED"
  | "FEED_REVISION_UPDATED";

export interface VideoPost {
  id: string;
  creatorId: string;

  platform: Platform;
  externalId: string;

  permalink: string;
  embedUrl: string;
  thumbnailUrl?: string;

  caption?: string;
  hashtags: string[];

  publishedAt?: string;
  duration?: number;

  width?: number;
  height?: number;

  creativeTags: string[];

  textEmbedding?: number[];
  textEmbeddingModelVersion?: string;
  visualEmbedding?: number[];
  visualEmbeddingModelVersion?: string;

  metadataConfidence: number;

  playbackAvailable: boolean;
  analysisAuthorized: boolean;
  visualAnalysisAuthorized: boolean;

  lastSyncedAt: string;
}

export interface VideoProvider {
  platform: Platform;
  getPlaybackReference(post: VideoPost): string;
  supportsAutoplay: boolean;
  supportsPlaybackEvents: boolean;
  supportsSeeking: boolean;
  normalizeExternalPost(raw: Record<string, unknown>, creatorId: string): Omit<VideoPost, "metadataConfidence" | "textEmbedding" | "visualEmbedding" | "textEmbeddingModelVersion" | "visualEmbeddingModelVersion">;
}

export interface CreatorProfile {
  creatorId: string;
  username: string;
  displayName: string;
  bio: string;
  location: string;
  ageCohort: AgeCohort;
  communityTier: CommunityTier;

  creativeDisciplines: string[];
  creativeStyles: string[];

  offeredCapabilities: string[];
  inferredCapabilities: string[];
  desiredCapabilities: string[];
  desiredProjectFormats: string[];
  collaborationIntentText: string;

  identityEmbedding: number[];
  capabilityEmbedding: number[];
  intentEmbedding: number[];

  explicitPreferenceEmbedding: number[];
  shortTermPreferenceEmbedding: number[];
  longTermPreferenceEmbedding: number[];

  interactionCount: number;

  openToCollaboration: boolean;
  discoveryOptedIn: boolean;
  platformAuthTiktok: boolean;
  platformAuthInstagram: boolean;

  embeddingModelVersion: string;
  lastAnalyzedAt: string;
}

export interface StructuredCreativeDescriptors {
  disciplines: string[];
  styles: string[];
  capabilities: string[];
  themes: string[];
  potentialCollaboratorDisciplines: string[];
}

export interface MutualIntroductionPath {
  mutualCreatorId: string;
  mutualCreatorName: string;
  mutualUsername: string;
  relationshipContext: string;
  introductionWillingness: number;
}

export interface EligibleCandidate {
  creator: CreatorProfile;
  introductionPaths: MutualIntroductionPath[];
  primaryIntroduction: MutualIntroductionPath;
  playablePosts: VideoPost[];
}

export interface ExcludedCandidate {
  creatorId: string;
  username: string;
  displayName: string;
  reasons: string[];
}

export interface ComponentScores {
  learnedPreference: number | null;
  complementarity: number | null;
  reciprocalIntent: number | null;
  artisticCompatibility: number | null;
  introductionReadiness: number | null;
}

export interface CandidateRankingDetail {
  creatorId: string;
  username: string;
  displayName: string;
  disciplines: string[];
  offeredCapabilities: string[];
  introductionPath: MutualIntroductionPath;
  playablePostCount: number;

  componentScores: ComponentScores;
  effectiveWeights: {
    learnedPreference: number;
    complementarity: number;
    reciprocalIntent: number;
    artisticCompatibility: number;
    introductionReadiness: number;
  };
  directionalAffinityAToB: number;
  directionalAffinityBToA: number;
  reciprocalAffinity: number;
  baseScore: number;
  reciprocalExposureBoost: number;
  diversityAdjustment: number;
  finalScore: number;
  discoveryType: DiscoveryType;
  reason: string;
  selectedVideoId: string;
}

export interface FeedRecommendation {
  creatorId: string;
  creator: {
    creatorId: string;
    username: string;
    displayName: string;
    bio: string;
    location: string;
    creativeDisciplines: string[];
    creativeStyles: string[];
    offeredCapabilities: string[];
    desiredCapabilities: string[];
    desiredProjectFormats: string[];
    collaborationIntentText: string;
    identityEmbedding: number[];
  };
  post: VideoPost;
  introduction: {
    mutualCreatorId: string;
    mutualCreatorName: string;
    mutualUsername: string;
    relationshipContext: string;
  };
  reason: string;
  discoveryType: DiscoveryType;
  feedRevision: string;
}

export interface FeedResponse {
  items: FeedRecommendation[];
  nextCursor: string | null;
  feedRevision: string;
  totalEligibleCreators: number;
  emptyStateReason?: string;
}

export interface CameoMatch {
  id: string;
  creatorAId: string;
  creatorBId: string;
  partner: {
    creatorId: string;
    username: string;
    displayName: string;
    creativeDisciplines: string[];
    offeredCapabilities: string[];
    location: string;
    ageCohort: AgeCohort;
  };
  myLikedVideo: VideoPost;
  partnerLikedVideo: VideoPost;
  mutualAcquaintance: {
    creatorId: string;
    username: string;
    displayName: string;
  };
  introductionStatus: IntroductionStatus;
  introductionNote?: string;
  requiresModeratedIntro: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecommendationEvent {
  id: string;
  userId: string;
  eventType: RecommendationEventType;
  durationMs: number;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface InteractionRecord {
  id: string;
  userId: string;
  targetCreatorId: string;
  videoId?: string;
  interactionType: InteractionType;
  weight: number;
  active: boolean;
  metadata: Record<string, unknown>;
  createdAt: string;
}
