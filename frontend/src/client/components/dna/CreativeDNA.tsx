import React from "react";

interface CreativeDNAProps {
  vector: number[];
  variant: "identity" | "preference";
  size?: number;
  label?: string;
}

/**
 * Procedural monochromatic Creative DNA visualization (Section 25).
 * Deterministically maps stored embedding dimensions to concentric contour lines
 * and radial node distributions. Never uses random decorative noise.
 */
export const CreativeDNA: React.FC<CreativeDNAProps> = ({
  vector,
  variant,
  size = 180,
  label,
}) => {
  const cx = size / 2;
  const cy = size / 2;
  const maxR = size * 0.42;

  const safeVec =
    vector && vector.length > 0 ? vector : new Array<number>(32).fill(0.1);

  // Build 5 concentric organic contour rings from deterministic slices of the embedding
  const rings = [0, 1, 2, 3, 4].map((ringIdx) => {
    const baseR = maxR * (0.28 + ringIdx * 0.16);
    const points = 24;
    const coords: string[] = [];

    for (let i = 0; i < points; i++) {
      const angle = (i / points) * Math.PI * 2;
      const dimIdx = (ringIdx * 7 + i) % safeVec.length;
      const val = safeVec[dimIdx] ?? 0;
      const modulation =
        variant === "identity"
          ? val * (maxR * 0.22)
          : Math.sin(val * 4 + ringIdx) * (maxR * 0.26);
      const r = Math.max(8, baseR + modulation);
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      coords.push(`${i === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`);
    }
    coords.push("Z");

    return {
      d: coords.join(" "),
      opacity: variant === "identity" ? 0.25 + ringIdx * 0.14 : 0.2 + ringIdx * 0.16,
      strokeDasharray:
        variant === "preference" && ringIdx % 2 === 1 ? "3 4" : undefined,
    };
  });

  // Deterministic radial feature particles from top active dimensions
  const particles = safeVec.slice(0, 24).map((val, idx) => {
    const angle = (idx / 24) * Math.PI * 2;
    const magnitude = Math.min(1, Math.abs(val) * 2.4);
    const r = maxR * (0.25 + magnitude * 0.68);
    return {
      x: cx + Math.cos(angle) * r,
      y: cy + Math.sin(angle) * r,
      r: 1.2 + magnitude * 2.2,
      opacity: 0.25 + magnitude * 0.7,
    };
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={label ?? `Creative DNA (${variant})`}
        style={{
          background: "#080808",
          border: "1px solid #262626",
          borderRadius: 8,
        }}
      >
        <circle
          cx={cx}
          cy={cy}
          r={maxR}
          fill="none"
          stroke="#1c1c1c"
          strokeWidth={1}
        />
        {rings.map((ring, idx) => (
          <path
            key={idx}
            d={ring.d}
            fill="none"
            stroke="#F5F5F5"
            strokeWidth={idx === rings.length - 1 ? 1.25 : 0.85}
            strokeOpacity={ring.opacity}
            strokeDasharray={ring.strokeDasharray}
          />
        ))}
        {particles.map((p, idx) => (
          <circle
            key={idx}
            cx={p.x}
            cy={p.y}
            r={p.r}
            fill="#F5F5F5"
            fillOpacity={p.opacity}
          />
        ))}
        <circle cx={cx} cy={cy} r={2.5} fill="#F5F5F5" />
      </svg>
      {label && (
        <span className="mono-metric" style={{ color: "var(--text-secondary)", fontSize: "0.7rem" }}>
          {label}
        </span>
      )}
    </div>
  );
};
