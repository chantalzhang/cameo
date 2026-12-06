-- CAMEO Adaptive, Reciprocal Feed Ranking Engine
-- Initial SQLite Schema Migration (001_initial_schema.sql)
-- Compatible with PostgreSQL (with minor type adjustments / pgvector for vector columns)

PRAGMA foreign_keys = ON;

-- 1. Creator Profiles (confirmed creative descriptors, capabilities, intent, safety & consent)
CREATE TABLE IF NOT EXISTS creator_profiles (
  creator_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  age_cohort TEXT NOT NULL DEFAULT 'adult' CHECK (age_cohort IN ('minor', 'adult')),
  community_tier TEXT NOT NULL DEFAULT 'open' CHECK (community_tier IN ('open', 'verified_only', 'moderated_youth')),

  -- Structured confirmed attributes (stored as JSON arrays)
  creative_disciplines_json TEXT NOT NULL DEFAULT '[]',
  creative_styles_json TEXT NOT NULL DEFAULT '[]',
  offered_capabilities_json TEXT NOT NULL DEFAULT '[]',
  inferred_capabilities_json TEXT NOT NULL DEFAULT '[]',
  desired_capabilities_json TEXT NOT NULL DEFAULT '[]',
  desired_project_formats_json TEXT NOT NULL DEFAULT '[]',
  collaboration_intent_text TEXT NOT NULL DEFAULT '',

  open_to_collaboration INTEGER NOT NULL DEFAULT 1,
  discovery_opted_in INTEGER NOT NULL DEFAULT 1,
  platform_auth_tiktok INTEGER NOT NULL DEFAULT 1,
  platform_auth_instagram INTEGER NOT NULL DEFAULT 1,
  interaction_count INTEGER NOT NULL DEFAULT 0,

  embedding_model_version TEXT NOT NULL DEFAULT 'local-semantic-v1',
  last_analyzed_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 2. Creator Embeddings (versioned, independent identity, capability, and intent vectors)
CREATE TABLE IF NOT EXISTS creator_embeddings (
  creator_id TEXT PRIMARY KEY REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  model_version TEXT NOT NULL,
  dimensions INTEGER NOT NULL,
  identity_embedding_json TEXT NOT NULL,
  capability_embedding_json TEXT NOT NULL,
  intent_embedding_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 3. Normalized Video Posts (provider-independent TikTok & Instagram metadata, no video hosting)
CREATE TABLE IF NOT EXISTS video_posts (
  id TEXT PRIMARY KEY,
  creator_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('tiktok', 'instagram')),
  external_id TEXT NOT NULL,
  permalink TEXT NOT NULL,
  embed_url TEXT NOT NULL,
  thumbnail_url TEXT,
  caption TEXT,
  hashtags_json TEXT NOT NULL DEFAULT '[]',
  published_at TEXT,
  duration REAL,
  width INTEGER,
  height INTEGER,
  creative_tags_json TEXT NOT NULL DEFAULT '[]',
  metadata_confidence REAL NOT NULL DEFAULT 0.0,
  playback_available INTEGER NOT NULL DEFAULT 1,
  analysis_authorized INTEGER NOT NULL DEFAULT 1,
  visual_analysis_authorized INTEGER NOT NULL DEFAULT 0,
  last_synced_at TEXT NOT NULL,
  UNIQUE(platform, external_id)
);

CREATE INDEX IF NOT EXISTS idx_video_posts_creator ON video_posts(creator_id);
CREATE INDEX IF NOT EXISTS idx_video_posts_playable ON video_posts(creator_id, playback_available, analysis_authorized);

-- 4. Video Embeddings (cached text and optional separate visual embeddings with model versioning)
CREATE TABLE IF NOT EXISTS video_embeddings (
  video_id TEXT PRIMARY KEY REFERENCES video_posts(id) ON DELETE CASCADE,
  text_model_version TEXT,
  text_dimensions INTEGER,
  text_embedding_json TEXT,
  visual_model_version TEXT,
  visual_dimensions INTEGER,
  visual_embedding_json TEXT,
  metadata_confidence REAL NOT NULL DEFAULT 0.0,
  updated_at TEXT NOT NULL
);

-- 5. Confirmed Acquaintance Graph (independent from social platform follow lists)
CREATE TABLE IF NOT EXISTS creator_connections (
  id TEXT PRIMARY KEY,
  creator_a_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  creator_b_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  pair_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending', 'confirmed', 'revoked')),
  relationship_context TEXT NOT NULL DEFAULT '',
  introduction_willingness REAL NOT NULL DEFAULT 0.85,
  confirmed_at TEXT NOT NULL,
  CHECK (creator_a_id != creator_b_id)
);

CREATE INDEX IF NOT EXISTS idx_connections_a ON creator_connections(creator_a_id, status);
CREATE INDEX IF NOT EXISTS idx_connections_b ON creator_connections(creator_b_id, status);

-- 6. Blocks & Dismissals (strict safety & non-repetition constraints)
CREATE TABLE IF NOT EXISTS creator_blocks (
  blocker_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT 'user_action',
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS creator_dismissals (
  user_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  dismissed_creator_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, dismissed_creator_id)
);

-- 7. Creator Preferences (explicit, short-term EMA, long-term EMA, and feed revision)
CREATE TABLE IF NOT EXISTS creator_preferences (
  creator_id TEXT PRIMARY KEY REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  model_version TEXT NOT NULL,
  dimensions INTEGER NOT NULL,
  explicit_preference_json TEXT NOT NULL,
  short_term_preference_json TEXT NOT NULL,
  long_term_preference_json TEXT NOT NULL,
  feed_revision TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- 8. First-Party Interactions (idempotent, append-only log for recomputable preference learning)
CREATE TABLE IF NOT EXISTS interactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  target_creator_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  video_id TEXT REFERENCES video_posts(id) ON DELETE SET NULL,
  interaction_type TEXT NOT NULL CHECK (
    interaction_type IN (
      'feed_impression',
      'completed_playback',
      'opened_portfolio',
      'saved_creator',
      'cameo_like',
      'introduction_requested',
      'completed_collaboration',
      'scrolled_past',
      'not_interested'
    )
  ),
  weight REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_interactions_user ON interactions(user_id, active, created_at);
CREATE INDEX IF NOT EXISTS idx_interactions_target ON interactions(user_id, target_creator_id, interaction_type);

-- 9. Collaboration Likes (directional creator-level interest with triggering video context)
CREATE TABLE IF NOT EXISTS collaboration_likes (
  id TEXT PRIMARY KEY,
  from_creator_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  to_creator_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  trigger_video_id TEXT NOT NULL REFERENCES video_posts(id) ON DELETE CASCADE,
  interaction_id TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  withdrawn_at TEXT,
  UNIQUE(from_creator_id, to_creator_id)
);

CREATE INDEX IF NOT EXISTS idx_collab_likes_from ON collaboration_likes(from_creator_id, active);
CREATE INDEX IF NOT EXISTS idx_collab_likes_to ON collaboration_likes(to_creator_id, active);

-- 10. Reciprocal Exposure (bounded, expiring private boosts)
CREATE TABLE IF NOT EXISTS reciprocal_exposure (
  id TEXT PRIMARY KEY,
  requesting_creator_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  receiving_creator_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  boost_amount REAL NOT NULL CHECK (boost_amount >= 0 AND boost_amount <= 0.05),
  base_relevance REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  UNIQUE(requesting_creator_id, receiving_creator_id)
);

CREATE INDEX IF NOT EXISTS idx_reciprocal_receiving ON reciprocal_exposure(receiving_creator_id, active, expires_at);

-- 11. Cameos (unique mutual matches with unordered pair key to prevent concurrency duplicates)
CREATE TABLE IF NOT EXISTS cameos (
  id TEXT PRIMARY KEY,
  creator_a_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  creator_b_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  creator_pair_key TEXT NOT NULL UNIQUE,
  creator_a_liked_video_id TEXT NOT NULL REFERENCES video_posts(id) ON DELETE CASCADE,
  creator_b_liked_video_id TEXT NOT NULL REFERENCES video_posts(id) ON DELETE CASCADE,
  mutual_acquaintance_id TEXT NOT NULL REFERENCES creator_profiles(creator_id),
  introduction_status TEXT NOT NULL DEFAULT 'matched' CHECK (
    introduction_status IN ('matched', 'intro_requested', 'introduced', 'collaborating', 'completed')
  ),
  introduction_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cameos_a ON cameos(creator_a_id);
CREATE INDEX IF NOT EXISTS idx_cameos_b ON cameos(creator_b_id);

-- 12. Feed Impressions (deduplication, exposure measurement, novelty & diversity)
CREATE TABLE IF NOT EXISTS feed_impressions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  creator_id TEXT NOT NULL REFERENCES creator_profiles(creator_id) ON DELETE CASCADE,
  video_id TEXT NOT NULL REFERENCES video_posts(id) ON DELETE CASCADE,
  feed_revision TEXT NOT NULL,
  position INTEGER NOT NULL,
  shown_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_impressions_user ON feed_impressions(user_id, shown_at);
CREATE INDEX IF NOT EXISTS idx_impressions_user_video ON feed_impressions(user_id, video_id);

-- 13. Recommendation Event Log (genuine backend events with measured durations for CAMEO Intelligence)
CREATE TABLE IF NOT EXISTS recommendation_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  duration_ms REAL NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rec_events_user ON recommendation_events(user_id, created_at);
