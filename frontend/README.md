# cameo. — Adaptive, Reciprocal Feed Ranking Engine

CAMEO is a collaboration-first social platform that aggregates TikTok and Instagram Reels metadata into a unified vertical video feed so creators can discover potential collaborators through people they already know.

> **TikTok uses your likes to find more content for you. CAMEO uses your likes to help the right creators find you, too.**

---

## Architecture Overview

```text
TikTok API Adapter ────┐
                       ├── Normalized Content Index (SQLite, no video downloads)
Instagram API Adapter ─┘             │
                                     ▼
                         Creative Profile & Embeddings
                     (identity · capability · intent · prefs)
                                     │
                                     ▼
                       Social Graph Eligibility Filter
                 (confirmed 2nd-degree paths · consent · safety)
                                     │
                                     ▼
                        Stage 1: Reciprocal Creator Ranking
                   (30% pref · 25% comp · 20% recip · 15% style · 10% intro)
                                     │
                                     ▼
                     MMR Diversity & Exploration Reranking
                      (60% personalized · 25% complementary · 15% exploratory)
                                     │
                                     ▼
                    Stage 2: Representative Video Selection
                                     │
                                     ▼
                 Responsive Feed + Adaptive EMA Preference Updates
```

---

## Quick Start

### 1. Install dependencies

```bash
cd cameo
npm install
```

### 2. Configure environment variables (optional)

Copy `.env.example` to `.env` if you want to customize settings:

```bash
cp .env.example .env
```

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3001` | Backend Express API port |
| `CAMEO_DB_PATH` | `./data/cameo.sqlite` | SQLite database file path (`:memory:` for ephemeral) |
| `CAMEO_ENABLE_DEBUG_PANEL` | `true` | Enables `/api/internal/recommendation-debug` for CAMEO Intelligence |
| `CAMEO_SEED_DEMO` | `true` | Seeds clearly labeled deterministic demonstration fixtures when DB is empty |
| `CAMEO_EMBEDDING_PROVIDER` | `local` | Embedding provider (`local` deterministic 64-dim semantic encoder, or extensible to `openai` / `huggingface`) |

### 3. Database Migrations

Migrations in `migrations/001_initial_schema.sql` run automatically on startup via Node's built-in `node:sqlite` (`DatabaseSync`) with `PRAGMA foreign_keys = ON`, `WAL` mode, and `BEGIN IMMEDIATE` transactions.

### 4. Run locally

```bash
npm run dev
```

- Express API: `http://localhost:3001`
- Vite React UI: `http://localhost:5173` (proxies `/api` to `:3001`)

### 5. Run Tests & Evaluation

```bash
# Run all 14 deterministic recommendation & concurrency tests
npm test

# Compare Baseline A (random), Baseline B (chronological),
# Baseline C (static similarity) vs Proposed CAMEO Engine
npm run evaluate

# Strict TypeScript check + production build
npm run build
```

---

## API Endpoints

All endpoints accept `x-cameo-user-id` (or `?userId=...`) to identify the active demo creator.

- `GET /api/feed` — Paginated, diversity-reranked feed with `feedRevision` and `excludeCreatorIds` for non-disruptive unseen pool reranking
- `POST /api/likes` — Idempotent collaboration like -> EMA preference update -> bounded reciprocal exposure -> transactional mutual Cameo check
- `DELETE /api/likes/:creatorId` — Withdraws like and cleanly recomputes preference vectors from valid interaction history
- `POST /api/interactions` — Records weighted first-party signals (`completed_playback`, `opened_portfolio`, `saved_creator`, `not_interested`, etc.)
- `GET /api/preferences` / `PATCH /api/preferences` / `POST /api/preferences/reset` — Inspect, update explicit collaboration intent, or reset learned preferences
- `GET /api/cameos` / `POST /api/cameos/:id/introduction` — Mutual Cameos with preserved triggering videos and introduction request workflow
- `GET /api/recommendations/:creatorId/explanation` — Grounded natural-language explanation (never leaks private likes)
- `GET /api/internal/recommendation-debug` — Full CAMEO Intelligence snapshot (ranking breakdown, candidate pool, excluded reasons, category affinities, 2D PCA approximation, live backend event log)

---

## 12-Step Hackathon Demonstration Flow

1. Start with **Maya Chen (`@maya.cinema`)** (Filmmaker / Cinematographer) selected in the top-right Demo User switcher.
2. Open **Creative DNA** to show her confirmed acquaintance network (Jamie Lin, Taylor Brooks, Alex Rivera) and her distinct Identity vs. Collaboration Preference DNA.
3. Return to **Feed** to view her cold-start recommendations across complementary disciplines.
4. Open **CAMEO Intelligence** (right panel) to inspect the live 5-component ranking breakdown and excluded candidates (`@stranger.mograph` with no confirmed path, `@sam.sketches` under youth safeguards).
5. Click **Collaborate** on **Kai Sato (`@kai.mograph`)** (Motion Designer).
6. Watch the **Ranking** tab show before/after score deltas and `@sora.vfx` (Motion Design / VFX) moving up in the unseen pool while playback/scroll stays uninterrupted.
7. Check **Preferences** and **Live Log** to observe real measured `SHORT_TERM_PREFERENCE_UPDATED` and `LONG_TERM_PREFERENCE_UPDATED` durations.
8. Scroll down to confirm other creative disciplines remain represented via MMR diversity & exploration.
9. Switch Demo User to **Kai Sato (`@kai.mograph`)**.
10. Open **CAMEO Intelligence -> Ranking** to observe Maya Chen's bounded reciprocal exposure boost (`<= 0.05`).
11. Click **Collaborate** on **Maya Chen (`@maya.cinema`)**.
12. Open **Cameos** from the match toast to view the unique mutual Cameo, both preserved liked videos, and request a warm introduction through **Jamie Lin**.
