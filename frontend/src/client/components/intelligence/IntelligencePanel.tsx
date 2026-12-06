import React, { useState } from "react";
import { Activity, Cpu, RefreshCw, X } from "lucide-react";
import type { DebugSnapshot } from "../../../services/recommendation/engine.js";
import type { CandidateRankingDetail } from "../../../types/index.js";

interface IntelligencePanelProps {
  snapshot: DebugSnapshot | null;
  previousSnapshot: DebugSnapshot | null;
  onRefresh: () => void;
  onClose: () => void;
}

type IntelTab = "ranking" | "preferences" | "pool" | "events";

export const IntelligencePanel: React.FC<IntelligencePanelProps> = ({
  snapshot,
  previousSnapshot,
  onRefresh,
  onClose,
}) => {
  const [tab, setTab] = useState<IntelTab>("ranking");
  const [affinitySource, setAffinitySource] = useState<
    "combined" | "shortTerm" | "longTerm" | "identity"
  >("combined");

  const prevRankIndex = new Map<string, { rank: number; detail: CandidateRankingDetail }>();
  previousSnapshot?.rankedCandidates.forEach((c, idx) => {
    prevRankIndex.set(c.creatorId, { rank: idx + 1, detail: c });
  });

  return (
    <aside className="intelligence-panel" aria-label="CAMEO Intelligence Developer Panel">
      <div className="intel-header">
        <div className="intel-title">
          <Cpu size={14} />
          CAMEO Intelligence
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: "4px 6px" }}
            onClick={onRefresh}
            title="Refresh snapshot"
          >
            <RefreshCw size={13} />
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ padding: "4px 6px" }}
            onClick={onClose}
            title="Close Intelligence panel"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="intel-subtabs">
        {(
          [
            ["ranking", "Ranking"],
            ["preferences", "Preferences"],
            ["pool", "Pool"],
            ["events", "Live Log"],
          ] as Array<[IntelTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`intel-subtab ${tab === id ? "active" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {!snapshot ? (
        <div className="intel-body">
          <span className="mono-metric" style={{ color: "var(--text-secondary)" }}>
            Loading live engine telemetry...
          </span>
        </div>
      ) : (
        <div className="intel-body">
          {/* Header summary */}
          <div
            className="intel-card"
            style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}
          >
            <div>
              <div className="score-cell-label">Eligible</div>
              <div className="mono-metric">{snapshot.eligibleCount}</div>
            </div>
            <div>
              <div className="score-cell-label">Excluded</div>
              <div className="mono-metric">{snapshot.excludedCount}</div>
            </div>
            <div>
              <div className="score-cell-label">Interactions</div>
              <div className="mono-metric">{snapshot.interactionCount}</div>
            </div>
          </div>

          {/* TAB 1: Ranking Breakdown + Before/After Diff */}
          {tab === "ranking" && (
            <div className="intel-section">
              <div className="intel-section-title">
                Stage 1 Creator Ranking Breakdown (Rev {snapshot.feedRevision})
              </div>
              <div className="intel-card">
                {snapshot.rankedCandidates.length === 0 ? (
                  <p className="mono-metric" style={{ color: "var(--text-secondary)" }}>
                    No eligible candidates currently available.
                  </p>
                ) : (
                  snapshot.rankedCandidates.map((cand, idx) => {
                    const prev = prevRankIndex.get(cand.creatorId);
                    const rankDelta = prev ? prev.rank - (idx + 1) : 0;
                    const scoreDelta = prev
                      ? cand.finalScore - prev.detail.finalScore
                      : 0;

                    return (
                      <div key={cand.creatorId} className="ranking-row">
                        <div className="ranking-row-head">
                          <div>
                            <span className="mono-metric" style={{ color: "var(--text-secondary)", marginRight: 6 }}>
                              #{idx + 1}
                            </span>
                            <strong style={{ fontSize: "0.86rem" }}>
                              @{cand.username}
                            </strong>
                            <span
                              className="mono-metric"
                              style={{
                                marginLeft: 8,
                                fontSize: "0.66rem",
                                color: "var(--text-secondary)",
                                textTransform: "uppercase",
                              }}
                            >
                              {cand.discoveryType}
                            </span>
                          </div>

                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            {prev && rankDelta !== 0 && (
                              <span
                                className="mono-metric"
                                style={{
                                  fontSize: "0.68rem",
                                  padding: "1px 5px",
                                  borderRadius: 3,
                                  border: "1px solid var(--border-strong)",
                                }}
                              >
                                {rankDelta > 0 ? `↑${rankDelta}` : `↓${Math.abs(rankDelta)}`}
                              </span>
                            )}
                            <span className="mono-metric" style={{ fontWeight: 600 }}>
                              {cand.finalScore.toFixed(3)}
                            </span>
                          </div>
                        </div>

                        <div
                          className="mono-metric"
                          style={{ fontSize: "0.68rem", color: "var(--text-secondary)" }}
                        >
                          via {cand.introductionPath.mutualCreatorName} · {cand.disciplines.join(", ")}
                          {prev && Math.abs(scoreDelta) >= 0.0005 && (
                            <span>
                              {" "}
                              · Δscore {scoreDelta >= 0 ? "+" : ""}
                              {scoreDelta.toFixed(4)}
                            </span>
                          )}
                        </div>

                        <div className="score-grid">
                          <div className="score-cell">
                            <span className="score-cell-label">Pref (30%)</span>
                            <span className="score-cell-val">
                              {cand.componentScores.learnedPreference?.toFixed(3) ?? "n/a"}
                            </span>
                          </div>
                          <div className="score-cell">
                            <span className="score-cell-label">Comp (25%)</span>
                            <span className="score-cell-val">
                              {cand.componentScores.complementarity?.toFixed(3) ?? "n/a"}
                            </span>
                          </div>
                          <div className="score-cell">
                            <span className="score-cell-label">Recip (20%)</span>
                            <span className="score-cell-val">
                              {cand.componentScores.reciprocalIntent?.toFixed(3) ?? "n/a"}
                            </span>
                          </div>
                          <div className="score-cell">
                            <span className="score-cell-label">Style (15%)</span>
                            <span className="score-cell-val">
                              {cand.componentScores.artisticCompatibility?.toFixed(3) ?? "n/a"}
                            </span>
                          </div>
                          <div className="score-cell">
                            <span className="score-cell-label">Intro (10%)</span>
                            <span className="score-cell-val">
                              {cand.componentScores.introductionReadiness?.toFixed(3) ?? "n/a"}
                            </span>
                          </div>
                          <div className="score-cell">
                            <span className="score-cell-label">Boost / MMR</span>
                            <span className="score-cell-val">
                              +{cand.reciprocalExposureBoost.toFixed(3)} /{" "}
                              {cand.diversityAdjustment >= 0 ? "+" : ""}
                              {cand.diversityAdjustment.toFixed(2)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* TAB 2: Preference Evolution & 2D PCA Projection */}
          {tab === "preferences" && (
            <>
              <div className="intel-section">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span className="intel-section-title">Category Affinity Vector</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    {(["combined", "shortTerm", "longTerm", "identity"] as const).map((src) => (
                      <button
                        key={src}
                        type="button"
                        className="btn"
                        style={{
                          padding: "3px 7px",
                          fontSize: "0.66rem",
                          background: affinitySource === src ? "var(--text-primary)" : "var(--surface)",
                          color: affinitySource === src ? "var(--accent-inv)" : "var(--text-secondary)",
                        }}
                        onClick={() => setAffinitySource(src)}
                      >
                        {src}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="intel-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {snapshot.categoryAffinities[affinitySource].map((row) => (
                    <div key={row.category} className="affinity-bar-row">
                      <span style={{ color: "var(--text-secondary)" }}>{row.category}</span>
                      <div className="affinity-bar-track">
                        <div
                          className="affinity-bar-fill"
                          style={{ width: `${Math.round(row.score * 100)}%` }}
                        />
                      </div>
                      <span className="mono-metric" style={{ textAlign: "right" }}>
                        {row.score.toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="intel-section">
                <div className="intel-section-title">
                  2D Embedding Projection (Approximation)
                </div>
                <div className="intel-card">
                  <svg
                    viewBox="-120 -120 240 240"
                    style={{
                      width: "100%",
                      height: 210,
                      background: "#080808",
                      border: "1px solid var(--border)",
                      borderRadius: 6,
                    }}
                  >
                    <line x1="-110" y1="0" x2="110" y2="0" stroke="#1f1f1f" strokeWidth="1" />
                    <line x1="0" y1="-110" x2="0" y2="110" stroke="#1f1f1f" strokeWidth="1" />
                    {snapshot.embeddingProjection2D.points.map((pt) => {
                      const cx = pt.x * 86;
                      const cy = -pt.y * 86;
                      const isUserPref =
                        pt.kind === "user_combined" || pt.kind === "user_short_term";
                      const isIdentity = pt.kind === "user_identity";
                      return (
                        <g key={pt.id}>
                          <circle
                            cx={cx}
                            cy={cy}
                            r={isUserPref ? 5 : isIdentity ? 4.5 : 3.2}
                            fill={isUserPref ? "#F5F5F5" : isIdentity ? "none" : "#888888"}
                            stroke="#F5F5F5"
                            strokeWidth={isIdentity ? 1.5 : 0.8}
                          />
                          <text
                            x={cx + 6}
                            y={cy + 3}
                            fill={isUserPref ? "#F5F5F5" : "#888888"}
                            fontSize="7"
                            fontFamily="Geist Mono, monospace"
                          >
                            {pt.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                  <p
                    className="mono-metric"
                    style={{
                      fontSize: "0.66rem",
                      color: "var(--text-muted)",
                      marginTop: 8,
                      lineHeight: 1.4,
                    }}
                  >
                    {snapshot.embeddingProjection2D.disclaimer} Model:{" "}
                    {snapshot.embeddingProjection2D.modelVersion}
                  </p>
                </div>
              </div>
            </>
          )}

          {/* TAB 3: Candidate Pool & Social Graph Eligibility */}
          {tab === "pool" && (
            <>
              <div className="intel-section">
                <div className="intel-section-title">
                  Confirmed 1st-Degree Acquaintances ({snapshot.directAcquaintances.length})
                </div>
                <div className="intel-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {snapshot.directAcquaintances.map((acq) => (
                    <div
                      key={acq.creatorId}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: "0.8rem",
                      }}
                    >
                      <span>
                        <strong>{acq.displayName}</strong>{" "}
                        <span className="creator-username">@{acq.username}</span>
                      </span>
                      <span style={{ color: "var(--text-secondary)", fontSize: "0.74rem" }}>
                        {acq.relationshipContext}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="intel-section">
                <div className="intel-section-title">
                  Excluded Candidates ({snapshot.excludedCandidates.length})
                </div>
                <div className="intel-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {snapshot.excludedCandidates.map((ex) => (
                    <div
                      key={ex.creatorId}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                        paddingBottom: 8,
                        borderBottom: "1px solid var(--border)",
                      }}
                    >
                      <span style={{ fontSize: "0.8rem" }}>
                        <strong>{ex.displayName}</strong>{" "}
                        <span className="creator-username">@{ex.username}</span>
                      </span>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                        {ex.reasons.map((r) => (
                          <span key={r} className="tag-chip">
                            {r}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* TAB 4: Real Backend Event Log */}
          {tab === "events" && (
            <div className="intel-section">
              <div className="intel-section-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Activity size={12} /> Genuine Backend Events (Measured Duration)
              </div>
              {snapshot.recentEvents.map((evt) => (
                <div key={evt.id} className="event-log-item">
                  <div className="event-log-head">
                    <span style={{ color: "var(--text-primary)", fontWeight: 500 }}>
                      {evt.eventType}
                    </span>
                    <span style={{ color: "var(--text-secondary)" }}>
                      {evt.durationMs.toFixed(2)} ms
                    </span>
                  </div>
                  <div style={{ color: "var(--text-muted)", wordBreak: "break-word" }}>
                    {JSON.stringify(evt.payload)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
