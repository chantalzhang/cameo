import path from "node:path";
import { createDatabase } from "../db/database.js";
import { createEmbeddingService } from "../services/embeddings.js";
import { CameoRecommendationEngine } from "../services/recommendation/engine.js";
import { seedDemoFixtures } from "../fixtures/demo-seed.js";
import { createApp } from "./app.js";

const PORT = Number(process.env.PORT ?? 3001);
const DB_PATH = process.env.CAMEO_DB_PATH
  ? path.resolve(process.cwd(), process.env.CAMEO_DB_PATH)
  : path.resolve(process.cwd(), "data", "cameo.sqlite");

const database = createDatabase(DB_PATH);
const embeddings = createEmbeddingService();
const engine = new CameoRecommendationEngine(database, embeddings);

// Seed clearly labeled demonstration fixtures if database is empty
const shouldSeed = process.env.CAMEO_SEED_DEMO !== "false";
if (shouldSeed && engine.creators.listAllCreators().length === 0) {
  seedDemoFixtures(engine);
  console.log("[cameo] Seeded deterministic demonstration fixtures.");
}

const app = createApp(engine, {
  enableDebugPanel: process.env.CAMEO_ENABLE_DEBUG_PANEL !== "false",
  serveStaticClient: process.env.NODE_ENV === "production",
});

app.listen(PORT, () => {
  console.log(`[cameo] API server running on http://localhost:${PORT}`);
});
