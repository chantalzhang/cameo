import crypto from "node:crypto";
import type { CameoDatabase } from "../db/database.js";
import type {
  AgeCohort,
  CommunityTier,
  CreatorProfile,
  StructuredCreativeDescriptors,
} from "../types/index.js";
import type { EmbeddingService } from "./embeddings.js";
import { isZeroVector } from "./recommendation/vector-math.js";

export interface UpsertCreatorInput {
  creatorId: string;
  username: string;
  displayName: string;
  bio?: string;
  location?: string;
  ageCohort?: AgeCohort;
  communityTier?: CommunityTier;
  creativeDisciplines: string[];
  creativeStyles: string[];
  offeredCapabilities: string[];
  inferredCapabilities?: string[];
  desiredCapabilities: string[];
  desiredProjectFormats: string[];
  collaborationIntentText?: string;
  openToCollaboration?: boolean;
  discoveryOptedIn?: boolean;
  platformAuthTiktok?: boolean;
  platformAuthInstagram?: boolean;
}

/**
 * Deterministic structured descriptor extraction from authorized creator text (Section 6).
 * Never infers sensitive personal attributes, age, or private info.
 */
export function extractStructuredDescriptors(text: string): StructuredCreativeDescriptors {
  const lower = text.toLowerCase();
  const matchList = (candidates: string[]) =>
    candidates.filter((term) => lower.includes(term));

  const disciplines = matchList([
    "cinematography",
    "filmmaking",
    "photography",
    "motion design",
    "animation",
    "music production",
    "sound design",
    "fashion design",
    "graphic design",
    "creative coding",
    "storytelling",
  ]);
  const styles = matchList([
    "minimalist",
    "atmospheric",
    "architectural",
    "experimental",
    "monochrome",
    "tactile",
    "kinetic",
    "brutalist",
    "editorial",
    "documentary",
    "analog",
    "noir",
  ]);
  const capabilities = matchList([
    "cinematography",
    "video editing",
    "color grading",
    "visual storytelling",
    "motion graphics",
    "3d animation",
    "film scoring",
    "sound design",
    "portrait photography",
    "garment design",
    "typography",
    "shader programming",
    "creative direction",
  ]);
  const themes = matchList([
    "architecture",
    "urban environments",
    "movement",
    "music",
    "fashion",
    "nature",
    "technology",
    "culture",
    "short films",
  ]);

  const potentialCollaboratorDisciplines: string[] = [];
  if (disciplines.includes("cinematography") || disciplines.includes("filmmaking")) {
    potentialCollaboratorDisciplines.push("motion design", "music production", "sound design");
  }
  if (disciplines.includes("photography")) {
    potentialCollaboratorDisciplines.push("fashion design", "graphic design");
  }
  if (disciplines.includes("animation")) {
    potentialCollaboratorDisciplines.push("sound design", "music production");
  }
  if (disciplines.includes("graphic design")) {
    potentialCollaboratorDisciplines.push("creative coding", "motion design");
  }

  return {
    disciplines: Array.from(new Set(disciplines)),
    styles: Array.from(new Set(styles)),
    capabilities: Array.from(new Set(capabilities)),
    themes: Array.from(new Set(themes)),
    potentialCollaboratorDisciplines: Array.from(new Set(potentialCollaboratorDisciplines)),
  };
}

export class CreatorProfileService {
  constructor(
    private readonly database: CameoDatabase,
    private readonly embeddings: EmbeddingService
  ) {}

  /**
   * Creates or updates a creator profile and precomputes independent
   * identity, capability, and intent embeddings (Section 5 & Section 20).
   */
  upsertCreator(input: UpsertCreatorInput): CreatorProfile {
    const now = new Date().toISOString();
    const identityText = [
      ...input.creativeDisciplines,
      ...input.creativeStyles,
      input.bio ?? "",
    ]
      .filter(Boolean)
      .join(" ");

    const capabilityText = [...input.offeredCapabilities, ...input.creativeDisciplines]
      .filter(Boolean)
      .join(" ");

    const intentText = [
      ...input.desiredCapabilities,
      ...input.desiredProjectFormats,
      input.collaborationIntentText ?? "",
    ]
      .filter(Boolean)
      .join(" ");

    const identityRes = this.embeddings.embedTextSync(identityText);
    const capabilityRes = this.embeddings.embedTextSync(capabilityText);
    const intentRes = this.embeddings.embedTextSync(intentText);

    // Explicit preference vector is initialized from confirmed collaboration intent & desired capabilities.
    // Never fabricate a vector from empty input (Section 20).
    const explicitPrefVec = !isZeroVector(intentRes.vector)
      ? intentRes.vector
      : new Array<number>(this.embeddings.textDimensions).fill(0);

    this.database.transaction(() => {
      const existing = this.database.db
        .prepare(`SELECT creator_id FROM creator_profiles WHERE creator_id = ?`)
        .get(input.creatorId) as { creator_id: string } | undefined;

      this.database.db
        .prepare(
          `INSERT INTO creator_profiles (
            creator_id, username, display_name, bio, location, age_cohort, community_tier,
            creative_disciplines_json, creative_styles_json,
            offered_capabilities_json, inferred_capabilities_json,
            desired_capabilities_json, desired_project_formats_json,
            collaboration_intent_text,
            open_to_collaboration, discovery_opted_in,
            platform_auth_tiktok, platform_auth_instagram,
            embedding_model_version, last_analyzed_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(creator_id) DO UPDATE SET
            username = excluded.username,
            display_name = excluded.display_name,
            bio = excluded.bio,
            location = excluded.location,
            age_cohort = excluded.age_cohort,
            community_tier = excluded.community_tier,
            creative_disciplines_json = excluded.creative_disciplines_json,
            creative_styles_json = excluded.creative_styles_json,
            offered_capabilities_json = excluded.offered_capabilities_json,
            inferred_capabilities_json = excluded.inferred_capabilities_json,
            desired_capabilities_json = excluded.desired_capabilities_json,
            desired_project_formats_json = excluded.desired_project_formats_json,
            collaboration_intent_text = excluded.collaboration_intent_text,
            open_to_collaboration = excluded.open_to_collaboration,
            discovery_opted_in = excluded.discovery_opted_in,
            platform_auth_tiktok = excluded.platform_auth_tiktok,
            platform_auth_instagram = excluded.platform_auth_instagram,
            embedding_model_version = excluded.embedding_model_version,
            last_analyzed_at = excluded.last_analyzed_at,
            updated_at = excluded.updated_at`
        )
        .run(
          input.creatorId,
          input.username,
          input.displayName,
          input.bio ?? "",
          input.location ?? "",
          input.ageCohort ?? "adult",
          input.communityTier ?? "open",
          JSON.stringify(input.creativeDisciplines),
          JSON.stringify(input.creativeStyles),
          JSON.stringify(input.offeredCapabilities),
          JSON.stringify(input.inferredCapabilities ?? []),
          JSON.stringify(input.desiredCapabilities),
          JSON.stringify(input.desiredProjectFormats),
          input.collaborationIntentText ?? "",
          (input.openToCollaboration ?? true) ? 1 : 0,
          (input.discoveryOptedIn ?? true) ? 1 : 0,
          (input.platformAuthTiktok ?? true) ? 1 : 0,
          (input.platformAuthInstagram ?? true) ? 1 : 0,
          this.embeddings.textModelVersion,
          now,
          now,
          now
        );

      this.database.db
        .prepare(
          `INSERT INTO creator_embeddings (
            creator_id, model_version, dimensions,
            identity_embedding_json, capability_embedding_json, intent_embedding_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(creator_id) DO UPDATE SET
            model_version = excluded.model_version,
            dimensions = excluded.dimensions,
            identity_embedding_json = excluded.identity_embedding_json,
            capability_embedding_json = excluded.capability_embedding_json,
            intent_embedding_json = excluded.intent_embedding_json,
            updated_at = excluded.updated_at`
        )
        .run(
          input.creatorId,
          this.embeddings.textModelVersion,
          this.embeddings.textDimensions,
          JSON.stringify(identityRes.vector),
          JSON.stringify(capabilityRes.vector),
          JSON.stringify(intentRes.vector),
          now
        );

      if (!existing) {
        this.database.db
          .prepare(
            `INSERT INTO creator_preferences (
              creator_id, model_version, dimensions,
              explicit_preference_json, short_term_preference_json, long_term_preference_json,
              feed_revision, version, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
          )
          .run(
            input.creatorId,
            this.embeddings.textModelVersion,
            this.embeddings.textDimensions,
            JSON.stringify(explicitPrefVec),
            JSON.stringify(explicitPrefVec),
            JSON.stringify(explicitPrefVec),
            `rev_${crypto.randomUUID().slice(0, 8)}`,
            now
          );
      } else {
        // Update explicit preference vector without wiping learned short/long term vectors
        this.database.db
          .prepare(
            `UPDATE creator_preferences
             SET explicit_preference_json = ?, feed_revision = ?, version = version + 1, updated_at = ?
             WHERE creator_id = ?`
          )
          .run(
            JSON.stringify(explicitPrefVec),
            `rev_${crypto.randomUUID().slice(0, 8)}`,
            now,
            input.creatorId
          );
      }
    });

    return this.getCreatorById(input.creatorId)!;
  }

  /**
   * Allows a creator to directly update their collaboration intent and desired capabilities (Section 5).
   * Does not alter their creative identity or offered capabilities.
   */
  updateCollaborationPreferences(
    creatorId: string,
    patch: {
      desiredCapabilities?: string[];
      desiredProjectFormats?: string[];
      collaborationIntentText?: string;
      openToCollaboration?: boolean;
      discoveryOptedIn?: boolean;
    }
  ): CreatorProfile {
    const existing = this.getCreatorById(creatorId);
    if (!existing) {
      throw new Error(`Creator not found: ${creatorId}`);
    }

    const desiredCapabilities = patch.desiredCapabilities ?? existing.desiredCapabilities;
    const desiredProjectFormats = patch.desiredProjectFormats ?? existing.desiredProjectFormats;
    const collaborationIntentText =
      patch.collaborationIntentText ?? existing.collaborationIntentText;
    const openToCollaboration = patch.openToCollaboration ?? existing.openToCollaboration;
    const discoveryOptedIn = patch.discoveryOptedIn ?? existing.discoveryOptedIn;

    const intentText = [
      ...desiredCapabilities,
      ...desiredProjectFormats,
      collaborationIntentText,
    ]
      .filter(Boolean)
      .join(" ");

    const intentRes = this.embeddings.embedTextSync(intentText);
    const explicitPrefVec = !isZeroVector(intentRes.vector)
      ? intentRes.vector
      : new Array<number>(this.embeddings.textDimensions).fill(0);
    const now = new Date().toISOString();

    this.database.transaction(() => {
      this.database.db
        .prepare(
          `UPDATE creator_profiles
           SET desired_capabilities_json = ?,
               desired_project_formats_json = ?,
               collaboration_intent_text = ?,
               open_to_collaboration = ?,
               discovery_opted_in = ?,
               updated_at = ?
           WHERE creator_id = ?`
        )
        .run(
          JSON.stringify(desiredCapabilities),
          JSON.stringify(desiredProjectFormats),
          collaborationIntentText,
          openToCollaboration ? 1 : 0,
          discoveryOptedIn ? 1 : 0,
          now,
          creatorId
        );

      this.database.db
        .prepare(
          `UPDATE creator_embeddings SET intent_embedding_json = ?, updated_at = ? WHERE creator_id = ?`
        )
        .run(JSON.stringify(intentRes.vector), now, creatorId);

      this.database.db
        .prepare(
          `UPDATE creator_preferences
           SET explicit_preference_json = ?, feed_revision = ?, version = version + 1, updated_at = ?
           WHERE creator_id = ?`
        )
        .run(
          JSON.stringify(explicitPrefVec),
          `rev_${crypto.randomUUID().slice(0, 8)}`,
          now,
          creatorId
        );
    });

    return this.getCreatorById(creatorId)!;
  }

  getCreatorById(creatorId: string): CreatorProfile | null {
    const row = this.database.db
      .prepare(
        `SELECT cp.*,
                ce.identity_embedding_json, ce.capability_embedding_json, ce.intent_embedding_json,
                pref.explicit_preference_json, pref.short_term_preference_json, pref.long_term_preference_json
         FROM creator_profiles cp
         JOIN creator_embeddings ce ON ce.creator_id = cp.creator_id
         JOIN creator_preferences pref ON pref.creator_id = cp.creator_id
         WHERE cp.creator_id = ?`
      )
      .get(creatorId) as Record<string, unknown> | undefined;

    return row ? this.mapRow(row) : null;
  }

  getCreatorsByIds(creatorIds: string[]): Map<string, CreatorProfile> {
    const map = new Map<string, CreatorProfile>();
    if (creatorIds.length === 0) return map;

    const placeholders = creatorIds.map(() => "?").join(", ");
    const rows = this.database.db
      .prepare(
        `SELECT cp.*,
                ce.identity_embedding_json, ce.capability_embedding_json, ce.intent_embedding_json,
                pref.explicit_preference_json, pref.short_term_preference_json, pref.long_term_preference_json
         FROM creator_profiles cp
         JOIN creator_embeddings ce ON ce.creator_id = cp.creator_id
         JOIN creator_preferences pref ON pref.creator_id = cp.creator_id
         WHERE cp.creator_id IN (${placeholders})`
      )
      .all(...creatorIds) as Record<string, unknown>[];

    for (const row of rows) {
      const profile = this.mapRow(row);
      map.set(profile.creatorId, profile);
    }
    return map;
  }

  listAllCreators(): CreatorProfile[] {
    const rows = this.database.db
      .prepare(
        `SELECT cp.*,
                ce.identity_embedding_json, ce.capability_embedding_json, ce.intent_embedding_json,
                pref.explicit_preference_json, pref.short_term_preference_json, pref.long_term_preference_json
         FROM creator_profiles cp
         JOIN creator_embeddings ce ON ce.creator_id = cp.creator_id
         JOIN creator_preferences pref ON pref.creator_id = cp.creator_id
         ORDER BY cp.display_name ASC`
      )
      .all() as Record<string, unknown>[];

    return rows.map((row) => this.mapRow(row));
  }

  getFeedRevision(creatorId: string): string {
    const row = this.database.db
      .prepare(`SELECT feed_revision FROM creator_preferences WHERE creator_id = ?`)
      .get(creatorId) as { feed_revision: string } | undefined;
    return row?.feed_revision ?? "rev_initial";
  }

  bumpFeedRevision(creatorId: string): string {
    const newRev = `rev_${crypto.randomUUID().slice(0, 8)}`;
    this.database.db
      .prepare(
        `UPDATE creator_preferences
         SET feed_revision = ?, version = version + 1, updated_at = ?
         WHERE creator_id = ?`
      )
      .run(newRev, new Date().toISOString(), creatorId);
    return newRev;
  }

  private mapRow(row: Record<string, unknown>): CreatorProfile {
    return {
      creatorId: String(row.creator_id),
      username: String(row.username),
      displayName: String(row.display_name),
      bio: String(row.bio ?? ""),
      location: String(row.location ?? ""),
      ageCohort: row.age_cohort as AgeCohort,
      communityTier: row.community_tier as CommunityTier,
      creativeDisciplines: JSON.parse(String(row.creative_disciplines_json ?? "[]")),
      creativeStyles: JSON.parse(String(row.creative_styles_json ?? "[]")),
      offeredCapabilities: JSON.parse(String(row.offered_capabilities_json ?? "[]")),
      inferredCapabilities: JSON.parse(String(row.inferred_capabilities_json ?? "[]")),
      desiredCapabilities: JSON.parse(String(row.desired_capabilities_json ?? "[]")),
      desiredProjectFormats: JSON.parse(String(row.desired_project_formats_json ?? "[]")),
      collaborationIntentText: String(row.collaboration_intent_text ?? ""),
      identityEmbedding: JSON.parse(String(row.identity_embedding_json ?? "[]")),
      capabilityEmbedding: JSON.parse(String(row.capability_embedding_json ?? "[]")),
      intentEmbedding: JSON.parse(String(row.intent_embedding_json ?? "[]")),
      explicitPreferenceEmbedding: JSON.parse(String(row.explicit_preference_json ?? "[]")),
      shortTermPreferenceEmbedding: JSON.parse(String(row.short_term_preference_json ?? "[]")),
      longTermPreferenceEmbedding: JSON.parse(String(row.long_term_preference_json ?? "[]")),
      interactionCount: Number(row.interaction_count ?? 0),
      openToCollaboration: Boolean(row.open_to_collaboration),
      discoveryOptedIn: Boolean(row.discovery_opted_in),
      platformAuthTiktok: Boolean(row.platform_auth_tiktok),
      platformAuthInstagram: Boolean(row.platform_auth_instagram),
      embeddingModelVersion: String(row.embedding_model_version),
      lastAnalyzedAt: String(row.last_analyzed_at),
    };
  }
}
