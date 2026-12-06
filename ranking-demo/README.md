# cameo. — Adaptive, Reciprocal Feed Ranking Engine

CAMEO is a collaboration-first social platform that aggregates TikTok and Instagram Reels metadata into a unified vertical video feed so creators can discover potential collaborators through people they already know.

> **TikTok uses your likes to find more content for you. CAMEO uses your likes to help the right creators find you, too.**

---

This directory contains the standalone ranking API and its demo data. The web app lives in `frontend/`.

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
cd ranking-demo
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

### 5. Run Tests & Evaluation

```bash
# Run the recommendation and HTTP API tests
npm test

# Compare Baseline A (random), Baseline B (chronological),
# Baseline C (static similarity) vs Proposed CAMEO Engine
npm run evaluate

# Run the TypeScript check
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
