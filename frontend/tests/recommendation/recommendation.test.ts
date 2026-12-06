import { describe, expect, it, beforeEach } from "vitest";
import { createDatabase, type CameoDatabase } from "../../src/db/database.js";
import { createEmbeddingService } from "../../src/services/embeddings.js";
import { CameoRecommendationEngine } from "../../src/services/recommendation/engine.js";
import { seedDemoFixtures } from "../../src/fixtures/demo-seed.js";
import {
  computeEffectiveVideoEmbedding,
  computeMetadataConfidence,
} from "../../src/services/content-index.js";
import { cosineSimilarity } from "../../src/services/recommendation/vector-math.js";

describe("CAMEO Adaptive, Reciprocal Feed Ranking Engine", () => {
  let database: CameoDatabase;
  let engine: CameoRecommendationEngine;

  beforeEach(() => {
    database = createDatabase(":memory:");
    const embeddings = createEmbeddingService();
    engine = new CameoRecommendationEngine(database, embeddings);
    seedDemoFixtures(engine);
  });

  // 1. Cold start
  it("1. Cold start: new user with zero likes receives relevant recommendations from confirmed capabilities & intent", () => {
    const maya = engine.creators.getCreatorById("maya_chen")!;
    expect(maya.interactionCount).toBe(0);

    const feed = engine.getFeed({ userId: "maya_chen", limit: 10 });
    expect(feed.items.length).toBeGreaterThanOrEqual(7);

    // Top recommendations should include complementary motion design / music production / sound design creators
    const topThreeIds = feed.items.slice(0, 3).map((i) => i.creatorId);
    const expectedComplementary = ["kai_motion", "marcus_beats", "sora_vfx", "devon_sound"];
    expect(topThreeIds.some((id) => expectedComplementary.includes(id))).toBe(true);

    // Every item must have a grounded explanation with a confirmed mutual acquaintance and no fake % compatibility
    for (const item of feed.items) {
      expect(item.reason).toContain(`Through ${item.introduction.mutualCreatorName}`);
      expect(item.reason).not.toMatch(/\d+%/);
    }
  });

  // 2. Positive preference learning
  it("2. Positive preference learning: liking motion design increases ranking/score of other eligible motion designers", () => {
    const beforeDebug = engine.getDebugSnapshot("maya_chen");
    const soraBefore = beforeDebug.rankedCandidates.find((c) => c.creatorId === "sora_vfx")!;
    expect(soraBefore).toBeDefined();

    // Like Kai Sato's motion design video
    engine.handleCameoLike({
      userId: "maya_chen",
      videoId: "tt_7410002001",
    });

    const afterDebug = engine.getDebugSnapshot("maya_chen");
    const soraAfter = afterDebug.rankedCandidates.find((c) => c.creatorId === "sora_vfx")!;
    expect(soraAfter).toBeDefined();

    // Sora's learned preference component score should strictly increase after liking Kai's motion design video
    expect(soraAfter.componentScores.learnedPreference!).toBeGreaterThan(
      soraBefore.componentScores.learnedPreference!
    );

    // Kai should be removed from Maya's ordinary discovery feed after liking
    expect(afterDebug.rankedCandidates.find((c) => c.creatorId === "kai_motion")).toBeUndefined();
  });

  // 3. Stable creative identity
  it("3. Stable creative identity: liking animation content must not change filmmaker's confirmed identity or capabilities", () => {
    const before = engine.creators.getCreatorById("maya_chen")!;

    engine.handleCameoLike({
      userId: "maya_chen",
      videoId: "ig_C9lenaInk01", // Lena Kovacs (Animator)
    });

    const after = engine.creators.getCreatorById("maya_chen")!;
    expect(after.creativeDisciplines).toEqual(before.creativeDisciplines);
    expect(after.offeredCapabilities).toEqual(before.offeredCapabilities);
    expect(after.identityEmbedding).toEqual(before.identityEmbedding);
    expect(after.capabilityEmbedding).toEqual(before.capabilityEmbedding);

    // Preference vectors DID change
    expect(after.shortTermPreferenceEmbedding).not.toEqual(before.shortTermPreferenceEmbedding);
  });

  // 4. Short-term versus long-term adaptation
  it("4. Short-term vs long-term adaptation: recent interactions shift short-term vector more strongly than long-term", () => {
    const before = engine.creators.getCreatorById("maya_chen")!;
    const fashionCreator = engine.creators.getCreatorById("clara_atelier")!;

    const shortSimBefore = cosineSimilarity(
      before.shortTermPreferenceEmbedding,
      fashionCreator.identityEmbedding
    )!;
    const longSimBefore = cosineSimilarity(
      before.longTermPreferenceEmbedding,
      fashionCreator.identityEmbedding
    )!;

    // Like fashion design creator
    engine.handleCameoLike({
      userId: "maya_chen",
      videoId: "tt_7410004001",
    });

    const after = engine.creators.getCreatorById("maya_chen")!;
    const shortSimAfter = cosineSimilarity(
      after.shortTermPreferenceEmbedding,
      fashionCreator.identityEmbedding
    )!;
    const longSimAfter = cosineSimilarity(
      after.longTermPreferenceEmbedding,
      fashionCreator.identityEmbedding
    )!;

    const shortDelta = shortSimAfter - shortSimBefore;
    const longDelta = longSimAfter - longSimBefore;

    expect(shortDelta).toBeGreaterThan(0);
    expect(longDelta).toBeGreaterThan(0);
    expect(shortDelta).toBeGreaterThan(longDelta * 2);
  });

  // 5. Reciprocal exposure
  it("5. Reciprocal exposure: when A likes B, A receives a bounded boost (<= 0.05) in B's feed if eligible", () => {
    const kaiBefore = engine.getDebugSnapshot("kai_motion");
    const mayaInKaiBefore = kaiBefore.rankedCandidates.find((c) => c.creatorId === "maya_chen")!;
    expect(mayaInKaiBefore).toBeDefined();
    expect(mayaInKaiBefore.reciprocalExposureBoost).toBe(0);

    // Maya likes Kai's motion design video
    const likeRes = engine.handleCameoLike({
      userId: "maya_chen",
      videoId: "tt_7410002001",
    });
    expect(likeRes.reciprocalExposureGranted).toBe(true);

    const kaiAfter = engine.getDebugSnapshot("kai_motion");
    const mayaInKaiAfter = kaiAfter.rankedCandidates.find((c) => c.creatorId === "maya_chen")!;
    expect(mayaInKaiAfter.reciprocalExposureBoost).toBeGreaterThan(0);
    expect(mayaInKaiAfter.reciprocalExposureBoost).toBeLessThanOrEqual(0.05);

    // Explanation for Kai must NOT reveal Maya's private incoming like
    expect(mayaInKaiAfter.reason.toLowerCase()).not.toContain("liked you");
  });

  // 6. Social graph enforcement
  it("6. Social graph enforcement: unconnected stranger & minor cohort creator never appear in feed", () => {
    const feed = engine.getFeed({ userId: "maya_chen", limit: 25 });
    const ids = feed.items.map((i) => i.creatorId);

    expect(ids).not.toContain("stranger_vfx");
    expect(ids).not.toContain("youth_animator");
    // Direct 1st-degree acquaintances also do not appear as 2nd-degree discovery targets
    expect(ids).not.toContain("jamie_lin");

    const debug = engine.getDebugSnapshot("maya_chen");
    const strangerExcl = debug.excludedCandidates.find((e) => e.creatorId === "stranger_vfx");
    expect(strangerExcl?.reasons).toContain("no_confirmed_introduction_path");

    const youthExcl = debug.excludedCandidates.find((e) => e.creatorId === "youth_animator");
    expect(youthExcl?.reasons).toContain("age_or_community_safeguard_mismatch");
  });

  // 7. Mutual match
  it("7. Mutual match: reciprocal likes create exactly one Cameo and remove both from each other's discovery feed", () => {
    const like1 = engine.handleCameoLike({
      userId: "maya_chen",
      videoId: "tt_7410002001", // Kai's video
    });
    expect(like1.match).toBeNull();

    const like2 = engine.handleCameoLike({
      userId: "kai_motion",
      videoId: "tt_7410001001", // Maya's video
    });
    expect(like2.match).not.toBeNull();
    expect(like2.match!.mutualAcquaintance.creatorId).toBe("jamie_lin");
    expect(like2.match!.myLikedVideo.id).toBe("tt_7410001001");
    expect(like2.match!.partnerLikedVideo.id).toBe("tt_7410002001");

    // Verify exactly 1 Cameo in DB
    const mayaCameos = engine.matching.getCameosForCreator("maya_chen");
    const kaiCameos = engine.matching.getCameosForCreator("kai_motion");
    expect(mayaCameos).toHaveLength(1);
    expect(kaiCameos).toHaveLength(1);
    expect(mayaCameos[0].id).toBe(kaiCameos[0].id);

    // Neither appears in each other's discovery pool anymore
    const mayaFeed = engine.getFeed({ userId: "maya_chen", limit: 25 });
    const kaiFeed = engine.getFeed({ userId: "kai_motion", limit: 25 });
    expect(mayaFeed.items.map((i) => i.creatorId)).not.toContain("kai_motion");
    expect(kaiFeed.items.map((i) => i.creatorId)).not.toContain("maya_chen");
  });

  // 8. Metadata fallback
  it("8. Metadata fallback: generic caption '#fyp #viral' yields low confidence and falls back to creator identity", () => {
    const weakPost = engine.contentIndex.getVideoById("ig_C9kaiCoffee02")!;
    const strongPost = engine.contentIndex.getVideoById("tt_7410002001")!;
    const kai = engine.creators.getCreatorById("kai_motion")!;

    expect(weakPost.metadataConfidence).toBeLessThan(0.15);
    expect(strongPost.metadataConfidence).toBeGreaterThan(0.65);

    const confCheck = computeMetadataConfidence({
      caption: "another one lol #fyp #viral",
      hashtags: ["#fyp", "#viral"],
      creativeTags: [],
      hasVisualEmbedding: false,
      analysisAuthorized: true,
    });
    expect(confCheck).toBeLessThan(0.1);

    const effectiveWeak = computeEffectiveVideoEmbedding(weakPost, kai);
    const simToCreator = cosineSimilarity(effectiveWeak, kai.identityEmbedding)!;
    expect(simToCreator).toBeGreaterThan(0.95);
  });

  // 9. Platform asymmetry
  it("9. Platform asymmetry: Instagram posts missing duration/dimensions rank alongside TikTok posts seamlessly", () => {
    const igPost = engine.contentIndex.getVideoById("ig_C9soraHoudini01")!;
    const ttPost = engine.contentIndex.getVideoById("tt_7410002001")!;

    expect(igPost.platform).toBe("instagram");
    expect(igPost.duration).toBeUndefined();
    expect(igPost.width).toBeUndefined();
    expect(ttPost.platform).toBe("tiktok");
    expect(ttPost.duration).toBe(28);

    const igProvider = engine.contentIndex.getProvider("instagram");
    const ttProvider = engine.contentIndex.getProvider("tiktok");
    expect(igProvider.supportsPlaybackEvents).toBe(false);
    expect(ttProvider.supportsPlaybackEvents).toBe(true);

    const feed = engine.getFeed({ userId: "maya_chen", limit: 15 });
    const platforms = new Set(feed.items.map((i) => i.post.platform));
    expect(platforms.has("tiktok")).toBe(true);
    expect(platforms.has("instagram")).toBe(true);
  });

  // 10. Diversity
  it("10. Diversity: repeated likes in one discipline preserve complementary and exploratory recommendations", () => {
    // Like both motion design creators
    engine.handleCameoLike({ userId: "maya_chen", videoId: "tt_7410002001" });
    engine.handleCameoLike({ userId: "maya_chen", videoId: "ig_C9soraHoudini01" });

    const feed = engine.getFeed({ userId: "maya_chen", limit: 10 });
    const discoveryTypes = new Set(feed.items.map((i) => i.discoveryType));
    expect(discoveryTypes.size).toBeGreaterThanOrEqual(2);
    expect(discoveryTypes.has("exploratory") || discoveryTypes.has("complementary")).toBe(true);

    // Distinct disciplines represented
    const primaryDisciplines = new Set(
      feed.items.map((i) => i.creator.creativeDisciplines[0])
    );
    expect(primaryDisciplines.size).toBeGreaterThanOrEqual(4);
  });

  // 11. Deduplication & Pagination
  it("11. Deduplication: pagination and dynamic reranking never duplicate creators or videos", () => {
    const page1 = engine.getFeed({ userId: "maya_chen", limit: 4 });
    const page1Ids = page1.items.map((i) => i.creatorId);
    expect(new Set(page1Ids).size).toBe(page1Ids.length);

    const page2 = engine.getFeed({
      userId: "maya_chen",
      limit: 4,
      excludeCreatorIds: page1Ids,
    });
    const page2Ids = page2.items.map((i) => i.creatorId);
    for (const id of page2Ids) {
      expect(page1Ids).not.toContain(id);
    }
  });

  // 12. Unlike and reset
  it("12. Unlike and reset: withdrawing a like recomputes preference cleanly; reset restores explicit baseline", () => {
    const baseline = engine.creators.getCreatorById("maya_chen")!;

    engine.handleCameoLike({ userId: "maya_chen", videoId: "tt_7410004001" }); // Clara (fashion)
    const afterLike = engine.creators.getCreatorById("maya_chen")!;
    expect(afterLike.shortTermPreferenceEmbedding).not.toEqual(
      baseline.shortTermPreferenceEmbedding
    );

    // Withdraw like -> recomputed from 0 active interactions -> matches baseline exactly
    const withdraw = engine.withdrawCameoLike("maya_chen", "clara_atelier");
    expect(withdraw.withdrawn).toBe(true);

    const afterWithdraw = engine.creators.getCreatorById("maya_chen")!;
    expect(afterWithdraw.shortTermPreferenceEmbedding).toEqual(
      baseline.explicitPreferenceEmbedding
    );
    expect(afterWithdraw.interactionCount).toBe(0);

    // Like two creators then reset
    engine.handleCameoLike({ userId: "maya_chen", videoId: "tt_7410002001" });
    engine.handleCameoLike({ userId: "maya_chen", videoId: "ig_C9lenaInk01" });
    engine.preferenceLearning.resetLearnedPreferences("maya_chen");

    const afterReset = engine.creators.getCreatorById("maya_chen")!;
    expect(afterReset.shortTermPreferenceEmbedding).toEqual(
      baseline.explicitPreferenceEmbedding
    );
    expect(afterReset.longTermPreferenceEmbedding).toEqual(
      baseline.explicitPreferenceEmbedding
    );
  });

  // 13. Authorization changes, blocks, removed relationships, consent withdrawal
  it("13. Authorization changes: revoked platform auth, removed edge, block, or opt-out immediately invalidate recommendations", () => {
    // 1. Revoke TikTok auth for Marcus -> his only post is TikTok, so he becomes ineligible
    engine.contentIndex.revokePlatformAuthorization("marcus_beats", "tiktok");
    let feed = engine.getFeed({ userId: "maya_chen", limit: 25 });
    expect(feed.items.map((i) => i.creatorId)).not.toContain("marcus_beats");

    // 2. Block Kai
    engine.socialGraph.blockCreator("maya_chen", "kai_motion");
    feed = engine.getFeed({ userId: "maya_chen", limit: 25 });
    expect(feed.items.map((i) => i.creatorId)).not.toContain("kai_motion");

    // 3. Remove acquaintance edge Maya <-> Taylor -> Lena, Nadia, Eli lose their only path
    engine.socialGraph.removeAcquaintance("maya_chen", "taylor_brooks");
    feed = engine.getFeed({ userId: "maya_chen", limit: 25 });
    expect(feed.items.map((i) => i.creatorId)).not.toContain("lena_frames");
    expect(feed.items.map((i) => i.creatorId)).not.toContain("nadia_photo");

    // 4. Withdraw discovery consent for Maya -> honest empty state
    engine.creators.updateCollaborationPreferences("maya_chen", {
      discoveryOptedIn: false,
    });
    feed = engine.getFeed({ userId: "maya_chen", limit: 25 });
    expect(feed.items).toHaveLength(0);
    expect(feed.emptyStateReason).toBeTruthy();
  });

  // 14. Concurrency & idempotency
  it("14. Concurrency & idempotency: simultaneous reciprocal likes and duplicate interactionIds never create duplicate Cameos or corrupt state", async () => {
    const [r1, r2, r3] = await Promise.all([
      Promise.resolve(
        engine.handleCameoLike({
          userId: "maya_chen",
          videoId: "tt_7410002001",
          interactionId: "idemp_maya_kai_1",
        })
      ),
      Promise.resolve(
        engine.handleCameoLike({
          userId: "maya_chen",
          videoId: "tt_7410002001",
          interactionId: "idemp_maya_kai_1",
        })
      ),
      Promise.resolve(
        engine.handleCameoLike({
          userId: "kai_motion",
          videoId: "tt_7410001001",
          interactionId: "idemp_kai_maya_1",
        })
      ),
    ]);

    expect(r1.created).toBe(true);
    expect(r2.created).toBe(false);
    expect(r3.match).not.toBeNull();

    const cameoCount = database.db
      .prepare(`SELECT COUNT(*) AS cnt FROM cameos`)
      .get() as { cnt: number };
    expect(cameoCount.cnt).toBe(1);
  });
});
