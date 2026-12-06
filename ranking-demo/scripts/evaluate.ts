import { createDatabase } from "../src/db/database.js";
import { createEmbeddingService } from "../src/services/embeddings.js";
import { CameoRecommendationEngine } from "../src/services/recommendation/engine.js";
import { seedDemoFixtures } from "../src/fixtures/demo-seed.js";
import { cosineSimilarity, cosineToUnitScore } from "../src/services/recommendation/vector-math.js";
import { computeReciprocalComplementarity } from "../src/services/recommendation/complementarity.js";
import type { EligibleCandidate } from "../src/types/index.js";

/**
 * Offline Evaluation Harness (Section 34).
 * Compares:
 * - Baseline A: Random selection from eligible creators (deterministic seed)
 * - Baseline B: Chronological ordering of eligible posts
 * - Baseline C: Static semantic similarity without adaptive preferences or reciprocity
 * - Proposed System: Graph-constrained reciprocal creator ranking + complementarity + adaptive preference + MMR diversity
 */

function seededShuffle<T>(arr: T[], seed: number): T[] {
  const copy = [...arr];
  let s = seed;
  for (let i = copy.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function runEvaluation() {
  const database = createDatabase(":memory:");
  const embeddings = createEmbeddingService();
  const engine = new CameoRecommendationEngine(database, embeddings);
  seedDemoFixtures(engine);

  const userId = "maya_chen";
  const user = engine.creators.getCreatorById(userId)!;
  const pool = engine.eligibility.retrieveCandidatePool(userId, {
    excludeAlreadyLiked: true,
  });
  const eligible = pool.eligible;

  const evaluateRanking = (
    name: string,
    ordered: EligibleCandidate[],
    latencyMs: number
  ) => {
    const top5 = ordered.slice(0, 5);
    const eligibleSet = new Set(eligible.map((e) => e.creator.creatorId));
    const eligibilityCorrectness =
      ordered.filter((c) => eligibleSet.has(c.creator.creatorId)).length /
      Math.max(1, ordered.length);

    // Relevance to confirmed collaboration interests (desiredCapabilities overlap in top 5)
    const desired = user.desiredCapabilities.map((d) => d.toLowerCase());
    const relevantInTop5 = top5.filter((c) =>
      [...c.creator.offeredCapabilities, ...c.creator.creativeDisciplines].some((cap) =>
        desired.some((w) => cap.toLowerCase().includes(w) || w.includes(cap.toLowerCase()))
      )
    ).length;
    const top5Precision = relevantInTop5 / Math.max(1, top5.length);

    // Mean reciprocal complementarity in top 5
    const meanComplementarity =
      top5.reduce((sum, c) => {
        const comp = computeReciprocalComplementarity(user, c.creator, engine.config);
        return sum + (comp.reciprocal ?? 0);
      }, 0) / Math.max(1, top5.length);

    // Discipline diversity in top 5
    const distinctDisciplinesTop5 = new Set(
      top5.map((c) => c.creator.creativeDisciplines[0] ?? "unknown")
    ).size;

    // Duplicate creator rate
    const uniqueCreators = new Set(ordered.map((c) => c.creator.creatorId)).size;
    const duplicateRate = 1 - uniqueCreators / Math.max(1, ordered.length);

    return {
      System: name,
      "Eligibility": `${(eligibilityCorrectness * 100).toFixed(0)}%`,
      "Top-5 Interest Match": `${(top5Precision * 100).toFixed(0)}%`,
      "Top-5 Recip. Comp.": meanComplementarity.toFixed(3),
      "Top-5 Disciplines": `${distinctDisciplinesTop5}/${top5.length}`,
      "Dup Rate": `${(duplicateRate * 100).toFixed(0)}%`,
      "Latency (ms)": latencyMs.toFixed(2),
    };
  };

  // Baseline A: Random eligible
  const tA = performance.now();
  const baselineA = seededShuffle(eligible, 42);
  const latA = performance.now() - tA;

  // Baseline B: Chronological (newest post first)
  const tB = performance.now();
  const baselineB = [...eligible].sort((a, b) => {
    const t1 = new Date(a.playablePosts[0]?.publishedAt ?? 0).getTime();
    const t2 = new Date(b.playablePosts[0]?.publishedAt ?? 0).getTime();
    return t2 - t1;
  });
  const latB = performance.now() - tB;

  // Baseline C: Static semantic similarity only (user identity vs candidate identity)
  const tC = performance.now();
  const baselineC = [...eligible].sort((a, b) => {
    const sA = cosineToUnitScore(cosineSimilarity(user.identityEmbedding, a.creator.identityEmbedding)) ?? 0;
    const sB = cosineToUnitScore(cosineSimilarity(user.identityEmbedding, b.creator.identityEmbedding)) ?? 0;
    return sB - sA;
  });
  const latC = performance.now() - tC;

  // Proposed System (Cold Start)
  const tP = performance.now();
  const proposedFeed = engine.getFeed({ userId, limit: 20, recordImpressions: false });
  const latP = performance.now() - tP;
  const byId = new Map(eligible.map((e) => [e.creator.creatorId, e]));
  const proposedOrdered = proposedFeed.items
    .map((item) => byId.get(item.creatorId)!)
    .filter(Boolean);

  // Measure ranking responsiveness after a like
  const beforeSnap = engine.getDebugSnapshot(userId);
  const soraBefore = beforeSnap.rankedCandidates.find((c) => c.creatorId === "sora_vfx")!;
  engine.handleCameoLike({ userId, videoId: "tt_7410002001" }); // Like Kai Sato (motion design)
  const afterSnap = engine.getDebugSnapshot(userId);
  const soraAfter = afterSnap.rankedCandidates.find((c) => c.creatorId === "sora_vfx")!;

  console.log("\n=== CAMEO Offline Evaluation (Observed Results on Deterministic Fixtures) ===\n");
  console.table([
    evaluateRanking("Baseline A (Random Eligible)", baselineA, latA),
    evaluateRanking("Baseline B (Chronological)", baselineB, latB),
    evaluateRanking("Baseline C (Static Similarity)", baselineC, latC),
    evaluateRanking("Proposed CAMEO Engine", proposedOrdered, latP),
  ]);

  console.log("Adaptive Responsiveness Check (after liking Motion Designer @kai.mograph):");
  console.log(
    `  @sora.vfx (Motion Design / VFX) learnedPreference: ${soraBefore.componentScores.learnedPreference} -> ${soraAfter.componentScores.learnedPreference} (delta: +${(
      (soraAfter.componentScores.learnedPreference ?? 0) -
      (soraBefore.componentScores.learnedPreference ?? 0)
    ).toFixed(4)})`
  );
  console.log(
    `  @sora.vfx finalScore: ${soraBefore.finalScore} -> ${soraAfter.finalScore}\n`
  );

  database.close();
}

runEvaluation();
