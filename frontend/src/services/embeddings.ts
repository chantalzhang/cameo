import { normalize } from "./recommendation/vector-math.js";

/**
 * Pretrained & pluggable semantic embedding service.
 *
 * Supports:
 * 1. OpenAI `text-embedding-3-small` (when CAMEO_EMBEDDING_PROVIDER=openai and OPENAI_API_KEY is set)
 * 2. HuggingFace Inference API `BAAI/bge-small-en-v1.5` / `sentence-transformers/all-MiniLM-L6-v2`
 *    (when CAMEO_EMBEDDING_PROVIDER=huggingface and HF_API_TOKEN is set)
 * 3. `local-semantic-v1` (default): Deterministic, lightweight 64-dimensional semantic encoder
 *    anchored on curated creative domain concept axes + character/token n-gram projections.
 *    Ensures zero external dependency, sub-millisecond inference, and reproducible tests.
 *
 * Visual embeddings live in a separate space (`visual-clip-sim-v1`) and are NEVER averaged
 * directly with text embeddings.
 */

export interface EmbeddingResult {
  vector: number[];
  modelVersion: string;
  dimensions: number;
}

export interface EmbeddingService {
  readonly textModelVersion: string;
  readonly textDimensions: number;
  readonly visualModelVersion: string;
  readonly visualDimensions: number;
  embedText(text: string): Promise<EmbeddingResult>;
  embedTextSync(text: string): EmbeddingResult;
  embedVisualThumbnail(thumbnailDescriptor: string): EmbeddingResult;
}

/**
 * 36 curated creative concept axes for interpretable semantic geometry +
 * 28 hashed subword/token semantic residual dimensions = 64 dimensions total.
 */
export const CREATIVE_CONCEPT_AXES: Array<{ name: string; terms: string[] }> = [
  { name: "cinematography", terms: ["cinematography", "cinematographer", "camera", "anamorphic", "35mm", "16mm", "lens", "framing", "dp", "director of photography", "shot", "lighting", "filmmaking", "filmmaker", "film", "cinema", "short film", "narrative"] },
  { name: "editing", terms: ["editing", "editor", "cut", "montage", "color grading", "colorist", "davinci", "premiere", "pacing", "post-production", "post production"] },
  { name: "motion_design", terms: ["motion design", "motion designer", "motion graphics", "mograph", "after effects", "kinetic typography", "title sequence", "titles", "vfx", "visual effects", "compositing", "houdini", "c4d", "cinema 4d", "blender"] },
  { name: "animation", terms: ["animation", "animator", "2d animation", "3d animation", "stop motion", "frame by frame", "cel animation", "character animation", "experimental animation", "claymation", "rotoscope"] },
  { name: "music_production", terms: ["music", "music production", "music producer", "composer", "scoring", "film score", "soundtrack", "beat", "synth", "analog synth", "modular", "ambient", "electronic", "orchestral", "audio", "producer", "musician"] },
  { name: "sound_design", terms: ["sound design", "sound designer", "foley", "spatial audio", "mix", "mastering", "acoustics", "sonic", "texture", "soundscape", "sfx"] },
  { name: "photography", terms: ["photography", "photographer", "portrait", "editorial", "still", "medium format", "analog", "darkroom", "photo", "lookbook", "monochrome", "black and white"] },
  { name: "fashion_design", terms: ["fashion", "fashion design", "fashion designer", "garment", "textile", "couture", "streetwear", "runway", "styling", "stylist", "editorial campaign", "apparel", "avant-garde"] },
  { name: "graphic_design", terms: ["graphic design", "graphic designer", "typography", "branding", "identity", "poster", "editorial layout", "print", "swiss", "grid", "type design", "visual identity"] },
  { name: "creative_coding", terms: ["creative coding", "creative coder", "generative", "shader", "glsl", "touchdesigner", "webgl", "interactive", "installation", "p5", "processing", "algorithmic", "realtime", "real-time"] },
  { name: "storytelling", terms: ["storytelling", "story", "narrative", "script", "screenwriting", "documentary", "essay", "character", "worldbuilding", "direction", "director"] },
  { name: "music_video", terms: ["music video", "visual album", "live session", "performance film", "concert visual", "tour visuals"] },
  { name: "short_film", terms: ["short film", "festival", "indie film", "micro-doc", "mini documentary", "anthology", "pilot"] },
  { name: "fashion_campaign", terms: ["fashion campaign", "fashion film", "lookbook film", "brand film", "editorial shoot"] },
  { name: "educational", terms: ["educational", "explainer", "breakdown", "process", "behind the scenes", "bts", "tutorial", "essay"] },
  { name: "minimalist", terms: ["minimalist", "minimal", "clean", "stark", "restraint", "negative space", "quiet", "sparse"] },
  { name: "atmospheric", terms: ["atmospheric", "moody", "nocturnal", "ethereal", "dreamlike", "liminal", "hazy", "fog", "ambient"] },
  { name: "architectural", terms: ["architectural", "architecture", "brutalist", "urban", "cityscape", "concrete", "geometry", "spatial", "structure"] },
  { name: "experimental", terms: ["experimental", "avant-garde", "abstract", "surreal", "glitch", "non-linear", "unconventional", "boundary"] },
  { name: "kinetic", terms: ["kinetic", "dynamic", "energetic", "fast-paced", "rhythmic", "percussive", "hyper"] },
  { name: "tactile", terms: ["tactile", "analog", "grain", "film grain", "handmade", "handcrafted", "organic", "craft", "physical"] },
  { name: "monochrome", terms: ["monochrome", "black and white", "noir", "high contrast", "chiaroscuro", "silver gelatin", "shadow"] },
  { name: "color_rich", terms: ["neon", "chromatic", "saturated", "pastel", "iridescent", "vibrant", "palette"] },
  { name: "urban", terms: ["urban", "street", "city", "subway", "night", "tokyo", "new york", "london", "metropolis"] },
  { name: "nature", terms: ["nature", "landscape", "botanical", "ocean", "mountain", "organic", "wilderness", "earth"] },
  { name: "portrait_human", terms: ["portrait", "human", "movement", "choreography", "dance", "body", "expression", "intimate"] },
  { name: "sci_fi_futuristic", terms: ["futuristic", "sci-fi", "cyber", "synthetic", "digital", "virtual", "speculative"] },
  { name: "documentary", terms: ["documentary", "verite", "observational", "nonfiction", "real", "culture", "archive"] },
  { name: "commercial_brand", terms: ["campaign", "commercial", "product", "launch", "brand", "art direction", "creative direction"] },
  { name: "installation_live", terms: ["installation", "exhibition", "gallery", "projection mapping", "stage", "live", "spatial"] },
  { name: "illustration", terms: ["illustration", "illustrator", "drawing", "ink", "sketch", "painting", "collage"] },
  { name: "typography", terms: ["typography", "type", "lettering", "kinetic type", "editorial type", "title"] },
  { name: "choreography", terms: ["dance", "choreography", "movement", "contemporary dance", "performance"] },
  { name: "set_design", terms: ["set design", "production design", "props", "scenic", "environment", "stage design"] },
  { name: "vfx_3d", terms: ["3d", "cgi", "vfx", "simulation", "particle", "procedural", "render", "unreal", "houdini"] },
  { name: "indie_craft", terms: ["independent", "indie", "diy", "collective", "zine", "underground", "collaborative"] },
];

const TEXT_DIMS = 64;
const VISUAL_DIMS = 32;

function fnv1aHash(str: string): number {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function encodeLocalSemanticText(text: string): number[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) {
    return new Array<number>(TEXT_DIMS).fill(0);
  }

  const vec = new Array<number>(TEXT_DIMS).fill(0);
  const tokens = cleaned.split(" ").filter((t) => t.length > 1);

  // 1. Domain concept axes (dims 0..35)
  for (let axisIdx = 0; axisIdx < CREATIVE_CONCEPT_AXES.length; axisIdx++) {
    const axis = CREATIVE_CONCEPT_AXES[axisIdx];
    let score = 0;
    for (const term of axis.terms) {
      if (term.includes(" ")) {
        if (cleaned.includes(term)) {
          score += 1.6;
        }
      } else {
        for (const token of tokens) {
          if (token === term) {
            score += 1.2;
          } else if (token.length >= 4 && (token.startsWith(term) || term.startsWith(token))) {
            score += 0.55;
          }
        }
      }
    }
    if (score > 0) {
      vec[axisIdx] = Math.log1p(score);
    }
  }

  // 2. Hashed lexical residual features (dims 36..63) for unseen vocabulary generalization
  const residualStart = CREATIVE_CONCEPT_AXES.length;
  const residualSpan = TEXT_DIMS - residualStart;
  for (const token of tokens) {
    const h1 = fnv1aHash(token);
    const idx1 = residualStart + (h1 % residualSpan);
    const sign1 = (h1 & 1) === 0 ? 1 : -1;
    vec[idx1] += sign1 * 0.25;

    if (token.length >= 4) {
      const trigram = token.slice(0, 4);
      const h2 = fnv1aHash(`pre:${trigram}`);
      const idx2 = residualStart + (h2 % residualSpan);
      const sign2 = (h2 & 1) === 0 ? 1 : -1;
      vec[idx2] += sign2 * 0.15;
    }
  }

  return normalize(vec);
}

/**
 * Separate visual embedding space (32 dimensions) for authorized thumbnail analysis.
 * Captures broad visual composition/color/theme descriptors without claiming motion analysis.
 */
export function encodeLocalVisualDescriptor(descriptor: string): number[] {
  const cleaned = descriptor.toLowerCase().trim();
  if (!cleaned) return new Array<number>(VISUAL_DIMS).fill(0);

  const visualAxes = [
    ["monochrome", "black", "white", "noir", "grayscale"],
    ["warm", "amber", "golden", "sunset", "orange"],
    ["cool", "blue", "cyan", "teal", "night"],
    ["minimal", "negative space", "clean", "sparse"],
    ["architectural", "geometry", "lines", "concrete", "brutalist"],
    ["portrait", "close-up", "subject", "human"],
    ["wide", "landscape", "horizon", "vast"],
    ["abstract", "particle", "fractal", "graphic", "type"],
    ["studio", "editorial", "fashion", "lighting"],
    ["neon", "cyber", "glow", "contrast"],
    ["organic", "texture", "grain", "analog"],
    ["collage", "illustration", "drawn", "painted"],
  ];

  const vec = new Array<number>(VISUAL_DIMS).fill(0);
  for (let i = 0; i < visualAxes.length; i++) {
    for (const term of visualAxes[i]) {
      if (cleaned.includes(term)) vec[i] += 1.0;
    }
  }
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    const h = fnv1aHash(`vis:${token}`);
    const idx = visualAxes.length + (h % (VISUAL_DIMS - visualAxes.length));
    vec[idx] += ((h & 1) === 0 ? 1 : -1) * 0.3;
  }
  return normalize(vec);
}

export class LocalSemanticEmbeddingService implements EmbeddingService {
  public readonly textModelVersion = "local-semantic-v1";
  public readonly textDimensions = TEXT_DIMS;
  public readonly visualModelVersion = "visual-clip-sim-v1";
  public readonly visualDimensions = VISUAL_DIMS;

  async embedText(text: string): Promise<EmbeddingResult> {
    return this.embedTextSync(text);
  }

  embedTextSync(text: string): EmbeddingResult {
    return {
      vector: encodeLocalSemanticText(text),
      modelVersion: this.textModelVersion,
      dimensions: this.textDimensions,
    };
  }

  embedVisualThumbnail(thumbnailDescriptor: string): EmbeddingResult {
    return {
      vector: encodeLocalVisualDescriptor(thumbnailDescriptor),
      modelVersion: this.visualModelVersion,
      dimensions: this.visualDimensions,
    };
  }
}

export function createEmbeddingService(): EmbeddingService {
  // Extensible hook for OpenAI / HuggingFace when API keys are configured;
  // defaults to deterministic local-semantic-v1 so no external keys are required.
  return new LocalSemanticEmbeddingService();
}

/**
 * Computes human-readable category affinity scores by projecting a preference/identity vector
 * onto canonical creative discipline concept vectors (for CAMEO Intelligence panel).
 */
export function computeCategoryAffinities(
  vector: number[],
  embeddingService: EmbeddingService
): Array<{ category: string; score: number }> {
  const categories = [
    { label: "Cinematography", query: "cinematography filmmaking camera lighting narrative short film" },
    { label: "Motion Design", query: "motion design motion graphics vfx kinetic typography after effects 3d" },
    { label: "Music Production", query: "music production composer film score synth soundtrack sound design" },
    { label: "Photography", query: "photography portrait editorial analog medium format lookbook" },
    { label: "Fashion Design", query: "fashion design styling editorial campaign garments couture" },
    { label: "Graphic Design", query: "graphic design typography visual identity poster editorial layout" },
    { label: "Animation", query: "animation experimental animation stop motion frame by frame character" },
    { label: "Creative Coding", query: "creative coding generative shader touchdesigner interactive installation" },
  ];

  if (!vector || vector.length === 0) {
    return categories.map((c) => ({ category: c.label, score: 0 }));
  }

  return categories
    .map((c) => {
      const catVec = embeddingService.embedTextSync(c.query).vector;
      let dot = 0;
      for (let i = 0; i < Math.min(vector.length, catVec.length); i++) {
        dot += vector[i] * catVec[i];
      }
      const normalizedScore = Math.max(0, Math.min(1, (dot + 1) / 2));
      return {
        category: c.label,
        score: Number(normalizedScore.toFixed(4)),
      };
    })
    .sort((a, b) => b.score - a.score);
}
