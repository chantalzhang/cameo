import React, { useState } from "react";
import { CheckCircle2, ExternalLink, Send, Shield, Sparkles, Users } from "lucide-react";
import type { CameoMatch } from "../../../types/index.js";

interface CameosViewProps {
  cameos: CameoMatch[];
  onRequestIntroduction: (cameoId: string, note: string) => Promise<void>;
}

export const CameosView: React.FC<CameosViewProps> = ({
  cameos,
  onRequestIntroduction,
}) => {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const handleSubmit = async (cameoId: string) => {
    const note =
      notes[cameoId]?.trim() ||
      "Would love to connect and explore collaborating on an upcoming project.";
    setSubmittingId(cameoId);
    try {
      await onRequestIntroduction(cameoId, note);
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className="page-container">
      <div className="page-heading">
        <div>
          <h1>Cameos</h1>
          <p>
            Mutual collaboration matches ready for a warm introduction through a confirmed acquaintance.
          </p>
        </div>
        <span className="mono-metric" style={{ color: "var(--text-secondary)" }}>
          {cameos.length} {cameos.length === 1 ? "MATCH" : "MATCHES"}
        </span>
      </div>

      {cameos.length === 0 ? (
        <div className="empty-state">
          <Sparkles size={26} strokeWidth={1.5} />
          <h2 style={{ fontSize: "1.05rem", fontWeight: 500 }}>No Cameos yet</h2>
          <p style={{ fontSize: "0.85rem", color: "var(--text-secondary)", lineHeight: 1.5 }}>
            When you express interest in collaborating with a creator and they reciprocate, your Cameo appears here with your mutual acquaintance ready to introduce you.
          </p>
        </div>
      ) : (
        cameos.map((cameo) => (
          <div key={cameo.id} className="cameo-match-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <h2 style={{ fontSize: "1.12rem", fontWeight: 600 }}>
                    {cameo.partner.displayName}
                  </h2>
                  <span className="creator-username">@{cameo.partner.username}</span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                  {cameo.partner.offeredCapabilities.map((cap) => (
                    <span key={cap} className="tag-chip">
                      {cap}
                    </span>
                  ))}
                </div>
              </div>

              <span className="platform-pill">
                <Users size={12} />
                Intro via {cameo.mutualAcquaintance.displayName}
              </span>
            </div>

            {cameo.requiresModeratedIntro && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 12px",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  fontSize: "0.8rem",
                  color: "var(--text-secondary)",
                }}
              >
                <Shield size={14} />
                Age-appropriate safeguard active: moderated group introduction required.
              </div>
            )}

            {/* Preserved original liked videos as creative references */}
            <div className="cameo-refs-grid">
              <div className="ref-box">
                <span className="score-cell-label">Video you liked</span>
                <p style={{ fontSize: "0.82rem", lineHeight: 1.4 }}>
                  {cameo.myLikedVideo.caption || cameo.myLikedVideo.externalId}
                </p>
                <a
                  href={cameo.myLikedVideo.permalink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="embed-action-link"
                  style={{ alignSelf: "flex-start", marginTop: 4 }}
                >
                  {cameo.myLikedVideo.platform} <ExternalLink size={11} />
                </a>
              </div>

              <div className="ref-box">
                <span className="score-cell-label">
                  Video {cameo.partner.displayName} liked from you
                </span>
                <p style={{ fontSize: "0.82rem", lineHeight: 1.4 }}>
                  {cameo.partnerLikedVideo.caption || cameo.partnerLikedVideo.externalId}
                </p>
                <a
                  href={cameo.partnerLikedVideo.permalink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="embed-action-link"
                  style={{ alignSelf: "flex-start", marginTop: 4 }}
                >
                  {cameo.partnerLikedVideo.platform} <ExternalLink size={11} />
                </a>
              </div>
            </div>

            {/* Introduction Request Workflow */}
            {cameo.introductionStatus === "matched" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <label
                  className="score-cell-label"
                  htmlFor={`intro-note-${cameo.id}`}
                >
                  Request introduction through {cameo.mutualAcquaintance.displayName}
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    id={`intro-note-${cameo.id}`}
                    type="text"
                    value={notes[cameo.id] ?? ""}
                    onChange={(e) =>
                      setNotes((prev) => ({ ...prev, [cameo.id]: e.target.value }))
                    }
                    placeholder={`Share project context for ${cameo.mutualAcquaintance.displayName}...`}
                    style={{
                      flex: 1,
                      background: "var(--surface-elevated)",
                      border: "1px solid var(--border)",
                      borderRadius: 6,
                      padding: "8px 12px",
                      fontSize: "0.84rem",
                      outline: "none",
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={submittingId === cameo.id}
                    onClick={() => handleSubmit(cameo.id)}
                  >
                    <Send size={13} />
                    Request Intro
                  </button>
                </div>
              </div>
            ) : (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "10px 12px",
                  border: "1px solid var(--border-strong)",
                  borderRadius: 6,
                  background: "var(--surface-elevated)",
                  fontSize: "0.82rem",
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <CheckCircle2 size={15} />
                  Introduction requested via {cameo.mutualAcquaintance.displayName}
                </span>
                {cameo.introductionNote && (
                  <span style={{ color: "var(--text-secondary)", fontStyle: "italic" }}>
                    "{cameo.introductionNote}"
                  </span>
                )}
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
};
