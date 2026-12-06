/**
 * Pure vector math utilities for deterministic embedding operations.
 * Guarantees safe handling of zero-vectors and dimension checks.
 */

export function l2Norm(vec: number[]): number {
  let sum = 0;
  for (let i = 0; i < vec.length; i++) {
    sum += vec[i] * vec[i];
  }
  return Math.sqrt(sum);
}

export function isZeroVector(vec: number[] | undefined): boolean {
  if (!vec || vec.length === 0) return true;
  return l2Norm(vec) < 1e-12;
}

export function normalize(vec: number[]): number[] {
  const norm = l2Norm(vec);
  if (norm < 1e-12) {
    return new Array(vec.length).fill(0);
  }
  return vec.map((v) => v / norm);
}

export function cosineSimilarity(a: number[] | undefined, b: number[] | undefined): number | null {
  if (!a || !b || a.length === 0 || b.length === 0) return null;
  if (a.length !== b.length) {
    throw new Error(
      `Incompatible embedding dimensions: ${a.length} vs ${b.length}. Never compare vectors from different embedding spaces.`
    );
  }
  const normA = l2Norm(a);
  const normB = l2Norm(b);
  if (normA < 1e-12 || normB < 1e-12) return null;

  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  return Math.max(-1, Math.min(1, dot / (normA * normB)));
}

/**
 * Maps cosine similarity [-1, 1] into [0, 1] for normalized ranking components.
 */
export function cosineToUnitScore(sim: number | null): number | null {
  if (sim === null) return null;
  return Math.max(0, Math.min(1, (sim + 1) / 2));
}

export function weightedBlend(
  items: Array<{ vector: number[] | undefined; weight: number }>
): number[] {
  const valid = items.filter(
    (item) => item.vector && item.vector.length > 0 && !isZeroVector(item.vector) && item.weight !== 0
  );
  if (valid.length === 0) return [];

  const dims = valid[0].vector!.length;
  for (const item of valid) {
    if (item.vector!.length !== dims) {
      throw new Error(
        `Cannot blend embeddings of mismatched dimensions: expected ${dims}, got ${item.vector!.length}`
      );
    }
  }

  const out = new Array<number>(dims).fill(0);
  for (const item of valid) {
    const v = item.vector!;
    for (let i = 0; i < dims; i++) {
      out[i] += v[i] * item.weight;
    }
  }
  return normalize(out);
}

export function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Simple deterministic 2D PCA-like projection (power iteration for top 2 eigenvectors)
 * used ONLY for the labeled dimensionality-reduced visualization in CAMEO Intelligence.
 */
export function projectTo2D(vectors: number[][]): Array<{ x: number; y: number }> {
  if (vectors.length === 0) return [];
  const dims = vectors[0].length;
  if (dims < 2) {
    return vectors.map((v) => ({ x: v[0] ?? 0, y: 0 }));
  }

  // Center the data
  const mean = new Array<number>(dims).fill(0);
  for (const v of vectors) {
    for (let i = 0; i < dims; i++) mean[i] += v[i] / vectors.length;
  }
  const centered = vectors.map((v) => v.map((val, i) => val - mean[i]));

  // Power iteration for 1st principal direction
  const powerIter = (data: number[][], seedOffset: number): number[] => {
    let pc = new Array<number>(dims).fill(0).map((_, i) => Math.sin(i * 1.7 + seedOffset));
    pc = normalize(pc);
    for (let iter = 0; iter < 20; iter++) {
      const next = new Array<number>(dims).fill(0);
      for (const row of data) {
        let dot = 0;
        for (let i = 0; i < dims; i++) dot += row[i] * pc[i];
        for (let i = 0; i < dims; i++) next[i] += dot * row[i];
      }
      if (isZeroVector(next)) break;
      pc = normalize(next);
    }
    return pc;
  };

  const pc1 = powerIter(centered, 1);
  // Deflate for 2nd principal direction
  const deflated = centered.map((row) => {
    let dot = 0;
    for (let i = 0; i < dims; i++) dot += row[i] * pc1[i];
    return row.map((val, i) => val - dot * pc1[i]);
  });
  const pc2 = powerIter(deflated, 7);

  const rawCoords = centered.map((row) => {
    let x = 0;
    let y = 0;
    for (let i = 0; i < dims; i++) {
      x += row[i] * pc1[i];
      y += row[i] * pc2[i];
    }
    return { x, y };
  });

  // Scale to [-1, 1] for clean chart rendering
  const maxAbs = Math.max(
    1e-6,
    ...rawCoords.map((c) => Math.max(Math.abs(c.x), Math.abs(c.y)))
  );
  return rawCoords.map((c) => ({
    x: Number((c.x / maxAbs).toFixed(4)),
    y: Number((c.y / maxAbs).toFixed(4)),
  }));
}
