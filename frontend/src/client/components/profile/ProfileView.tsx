import React, { useEffect, useState } from "react";
import { Check, ExternalLink, LogIn, LogOut, RotateCcw, Users } from "lucide-react";
import type {
  BackendMode,
  FastApiCatalog,
  FastApiProfile,
  FastApiProfileUpdate,
  UserPreferencesPayload,
} from "../../api/client.js";
import { getInstagramSignInUrl } from "../../api/client.js";
import { CreativeDNA } from "../dna/CreativeDNA.js";

interface ProfileViewProps {
  mode: BackendMode;
  catalog: FastApiCatalog;
  // Demo mode state
  preferences: UserPreferencesPayload | null;
  onSaveDemoIntent: (intentText: string, desiredCapabilities: string[]) => Promise<void>;
  onResetDemoPreferences: () => Promise<void>;
  // FastAPI mode state
  fastApiProfile: FastApiProfile | null;
  fastApiAuthenticated: boolean;
  onSaveFastApiProfile: (patch: FastApiProfileUpdate) => Promise<void>;
  onLogoutFastApi: () => Promise<void>;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  mode,
  catalog,
  preferences,
  onSaveDemoIntent,
  onResetDemoPreferences,
  fastApiProfile,
  fastApiAuthenticated,
  onSaveFastApiProfile,
  onLogoutFastApi,
}) => {
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [selectedStyles, setSelectedStyles] = useState<string[]>([]);
  const [intentText, setIntentText] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setSavedNotice(null);
    setErrorMsg(null);
    if (mode === "fastapi" && fastApiProfile) {
      setName(fastApiProfile.name || "");
      setBio(fastApiProfile.bio || "");
      setSelectedRoles(fastApiProfile.roles || []);
      setSelectedStyles(fastApiProfile.styles || []);
    } else if (mode === "demo" && preferences) {
      setName(preferences.displayName);
      setBio(preferences.bio ?? "");
      setIntentText(preferences.collaborationIntentText);
      // Map existing desiredCapabilities/styles to catalog slugs when possible
      setSelectedRoles(preferences.desiredCapabilities);
      setSelectedStyles(preferences.creativeStyles);
    }
  }, [mode, fastApiProfile, preferences]);

  const toggleItem = (list: string[], value: string, setter: (v: string[]) => void) => {
    setSavedNotice(null);
    if (list.includes(value)) {
      setter(list.filter((item) => item !== value));
    } else {
      setter([...list, value]);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    setSavedNotice(null);
    try {
      if (mode === "fastapi") {
        await onSaveFastApiProfile({
          name: name.trim(),
          bio: bio.trim(),
          roles: selectedRoles,
          styles: selectedStyles,
        });
        setSavedNotice("Saved to FastAPI /me/profile.");
      } else {
        await onSaveDemoIntent(intentText, selectedRoles);
        setSavedNotice("Updated explicit collaboration preferences.");
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (mode === "fastapi" && !fastApiAuthenticated) {
    return (
      <div className="page-container">
        <div className="empty-state">
          <h1 style={{ fontSize: "1.25rem", fontWeight: 600 }}>
            Connect Instagram to manage your CAMEO profile
          </h1>
          <p style={{ fontSize: "0.86rem", color: "var(--text-secondary)", lineHeight: 1.5 }}>
            Sign in through your FastAPI backend&apos;s official Instagram OAuth flow (
            <code>/auth/instagram/start</code>) to edit your creative roles, styles, and personalized feed.
          </p>
          <a href={getInstagramSignInUrl()} className="btn btn-primary">
            <LogIn size={14} />
            Continue with Instagram
          </a>
        </div>
      </div>
    );
  }

  const displayName =
    mode === "fastapi"
      ? fastApiProfile?.name || fastApiProfile?.username || "Creator"
      : preferences?.displayName || "Creator";
  const username =
    mode === "fastapi"
      ? fastApiProfile?.username || ""
      : preferences?.username || "";

  return (
    <div className="page-container">
      <div className="page-heading">
        <div>
          <h1>
            {displayName}{" "}
            {username && <span className="creator-username">@{username}</span>}
          </h1>
          <p>
            {mode === "fastapi"
              ? "Synced with chantalzhang/cameo FastAPI (/me/profile & /catalog)."
              : "Distinct creative identity vs. evolving collaboration preference profile."}
          </p>
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          {mode === "fastapi" ? (
            <button type="button" className="btn" onClick={onLogoutFastApi}>
              <LogOut size={13} />
              Sign Out
            </button>
          ) : (
            <button type="button" className="btn" onClick={onResetDemoPreferences}>
              <RotateCcw size={13} />
              Reset Learned Preferences
            </button>
          )}
        </div>
      </div>

      {/* Creative DNA (Demo mode has live identity vs preference vectors) */}
      {mode === "demo" && preferences && (
        <>
          <div className="dna-grid">
            <div
              className="intel-card"
              style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: 20 }}
            >
              <CreativeDNA
                vector={preferences.identityEmbedding}
                variant="identity"
                size={200}
                label="STABLE CREATIVE IDENTITY"
              />
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 6 }}>
                {preferences.offeredCapabilities.map((cap) => (
                  <span key={cap} className="tag-chip">
                    {cap}
                  </span>
                ))}
              </div>
            </div>

            <div
              className="intel-card"
              style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: 20 }}
            >
              <CreativeDNA
                vector={preferences.combinedPreferenceEmbedding}
                variant="preference"
                size={200}
                label={`COLLABORATION PREFERENCE (${preferences.interactionCount} SIGNALS)`}
              />
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 6 }}>
                {preferences.desiredCapabilities.map((cap) => (
                  <span key={cap} className="tag-chip">
                    seeking: {cap}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <p className="mono-metric" style={{ color: "var(--text-muted)", fontSize: "0.7rem" }}>
            Procedural geometry derived deterministically from stored semantic embeddings. For creative profile inspection only — not a psychological assessment.
          </p>
        </>
      )}

      {/* Catalog-Driven Profile Editor (/catalog roles & styles) */}
      <div className="intel-card" style={{ display: "flex", flexDirection: "column", gap: 16, padding: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span className="intel-section-title">
            {mode === "fastapi" ? "Profile & Catalog Tags (/me/profile)" : "Collaboration Preferences & Catalog"}
          </span>
          {mode === "fastapi" && fastApiProfile?.profile_url && (
            <a
              href={fastApiProfile.profile_url}
              target="_blank"
              rel="noopener noreferrer"
              className="embed-action-link"
            >
              Instagram Profile <ExternalLink size={11} />
            </a>
          )}
        </div>

        {mode === "fastapi" && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12 }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label className="score-cell-label" htmlFor="profile-name-input">
                Display Name
              </label>
              <input
                id="profile-name-input"
                type="text"
                maxLength={200}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="text-input"
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <label className="score-cell-label" htmlFor="profile-bio-input">
                Bio
              </label>
              <textarea
                id="profile-bio-input"
                rows={3}
                maxLength={2000}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                className="text-input"
              />
            </div>
          </div>
        )}

        {/* Canonical Roles from /catalog */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="score-cell-label">
            {mode === "fastapi"
              ? "Creative Roles (from /catalog)"
              : "Desired Collaborator Roles (from /catalog)"}
          </span>
          <div className="chip-picker">
            {catalog.roles.map((role) => {
              const active =
                selectedRoles.includes(role.slug) ||
                selectedRoles.some((r) => r.toLowerCase() === role.label.toLowerCase());
              return (
                <button
                  key={role.slug}
                  type="button"
                  className={`picker-chip ${active ? "selected" : ""}`}
                  onClick={() => toggleItem(selectedRoles, role.slug, setSelectedRoles)}
                >
                  {active && <Check size={12} />}
                  {role.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Canonical Styles from /catalog */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="score-cell-label">Creative Styles (from /catalog)</span>
          <div className="chip-picker">
            {catalog.styles.map((style) => {
              const active = selectedStyles.includes(style.slug);
              return (
                <button
                  key={style.slug}
                  type="button"
                  className={`picker-chip ${active ? "selected" : ""}`}
                  onClick={() => toggleItem(selectedStyles, style.slug, setSelectedStyles)}
                >
                  {active && <Check size={12} />}
                  {style.label}
                </button>
              );
            })}
          </div>
        </div>

        {mode === "demo" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label className="score-cell-label" htmlFor="collab-intent-input">
              Collaboration Intent
            </label>
            <textarea
              id="collab-intent-input"
              rows={2}
              value={intentText}
              onChange={(e) => setIntentText(e.target.value)}
              className="text-input"
            />
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: "0.78rem", color: errorMsg ? "#f87171" : "var(--text-secondary)" }}>
            {errorMsg ||
              savedNotice ||
              (mode === "fastapi"
                ? "Validated against Supabase creative_roles and creative_styles slugs."
                : "Updating intent updates your explicit preference vector without altering your creative identity.")}
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={handleSave}
          >
            {saving ? "Saving..." : "Save Profile"}
          </button>
        </div>
      </div>

      {/* Confirmed Acquaintance Network (Demo mode) */}
      {mode === "demo" && preferences && (
        <div className="intel-card" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 18 }}>
          <span className="intel-section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Users size={13} /> Confirmed Acquaintances ({preferences.directAcquaintances.length})
          </span>
          {preferences.directAcquaintances.map((acq) => (
            <div
              key={acq.creatorId}
              style={{
                display: "flex",
                justifyContent: "space-between",
                padding: "8px 0",
                borderBottom: "1px solid var(--border)",
                fontSize: "0.85rem",
              }}
            >
              <span>
                <strong>{acq.displayName}</strong>{" "}
                <span className="creator-username">@{acq.username}</span>
              </span>
              <span style={{ color: "var(--text-secondary)" }}>
                {acq.relationshipContext}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
