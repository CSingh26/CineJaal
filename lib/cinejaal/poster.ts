/**
 * The CineJaal poster system.
 *
 * These are original editorial interpretations, never reproductions of
 * theatrical artwork. Every film gets a deterministic composition derived from
 * facts about the film itself — title, year, genre, runtime, franchise, studio,
 * and its shape in the graph — so the same film always looks the same, and
 * films that are actually related end up looking related.
 */
import { eraForYear, mix, paletteForYear, withAlpha, type EraPalette } from "./era";
import type { Movie } from "./types";

export const ARCHETYPES = [
  "solar",
  "strata",
  "monolith",
  "grid",
  "orbit",
  "split",
  "halftone",
  "constellation",
] as const;
export type Archetype = (typeof ARCHETYPES)[number];

/** Small, fast, stable string hash — the seed for every choice below. */
export function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic PRNG so a poster never changes between renders or reloads. */
export function makeRandom(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

const GENRE_AFFINITY: Record<string, Archetype[]> = {
  Action: ["split", "monolith", "grid"],
  Thriller: ["split", "halftone", "monolith"],
  Crime: ["monolith", "grid", "split"],
  Romance: ["solar", "strata", "halftone"],
  Drama: ["strata", "solar", "grid"],
  Musical: ["orbit", "solar", "halftone"],
  Music: ["orbit", "halftone", "solar"],
  Comedy: ["grid", "orbit", "split"],
  Family: ["strata", "grid", "solar"],
  Horror: ["monolith", "halftone", "constellation"],
  Mystery: ["constellation", "monolith", "halftone"],
  Adventure: ["orbit", "solar", "constellation"],
  Fantasy: ["orbit", "constellation", "solar"],
  "Sci-Fi": ["orbit", "constellation", "grid"],
  Biography: ["strata", "grid", "monolith"],
  History: ["strata", "monolith", "grid"],
  War: ["split", "monolith", "strata"],
  Sport: ["grid", "split", "strata"],
}

export interface PosterMotifs {
  /** A recurring glyph shared by every film in the same franchise. */
  franchise: { id: string; glyph: number; rotation: number } | null;
  /** A rule/mark treatment shared by every film from the same house. */
  house: { id: string; rule: number } | null;
  /** Node/edge counts pulled from the graph, drawn as a constellation. */
  connections: { nodes: number; edges: number };
}

export interface PosterSpec {
  id: string;
  archetype: Archetype;
  seed: number;
  palette: EraPalette;
  /** Poster stock and the ink printed on it. */
  paper: string;
  ink: string;
  accent: string;
  accent2: string;
  /** Title broken into lines, longest-word-aware. */
  lines: string[];
  /** Display size class: bigger titles for shorter names. */
  scale: number;
  align: "left" | "center";
  /** Rotation applied to the whole type block, in degrees. */
  tilt: number;
  grain: number;
  /** 0–1 knobs the renderer reads for its shapes. */
  k: number[];
  motifs: PosterMotifs;
  movie: Pick<Movie, "id" | "title" | "year" | "genres" | "runtimeMinutes" | "rating">;
  credits: { director?: string; music?: string; lead?: string; house?: string; franchise?: string };
}

/**
 * Break a title into 1–3 display lines.
 *
 * Long words are never split; the line count comes from the title's own shape,
 * which is what stops every poster from being the same two-line block.
 */
export function breakTitle(title: string, maxPerLine = 11): string[] {
  const words = title.replace(/\s+/g, " ").trim().split(" ");
  if (words.length === 1) return words;
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > maxPerLine && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  if (lines.length <= 3) return lines;
  // Too many lines: rebalance into three.
  const perLine = Math.ceil(words.length / 3);
  return [0, 1, 2]
    .map((i) => words.slice(i * perLine, (i + 1) * perLine).join(" "))
    .filter(Boolean);
}

export interface PosterContext {
  directorName?: string;
  musicName?: string;
  leadName?: string;
  houseName?: string;
  houseId?: string;
  franchiseName?: string;
  franchiseId?: string;
  connections?: { nodes: number; edges: number };
  /** Overrides the era palette, so a poster can follow the timeline scrubber. */
  yearOverride?: number;
}

export function buildPosterSpec(movie: Movie, context: PosterContext = {}): PosterSpec {
  const seed = hashString(movie.id);
  const random = makeRandom(seed);

  // Archetype: genre proposes, the film's own hash disposes. A film with no
  // usable genre still gets a stable pick rather than a default.
  const pool: Archetype[] = [];
  for (const genre of movie.genres) {
    const affinity = GENRE_AFFINITY[genre];
    if (affinity) pool.push(...affinity);
  }
  const archetype = pool.length
    ? pool[seed % pool.length]
    : ARCHETYPES[seed % ARCHETYPES.length];

  const palette = context.yearOverride != null
    ? paletteForYear(context.yearOverride)
    : eraForYear(movie.year);

  // Genre nudges which of the era's colours leads, so two 1990s films do not
  // arrive in identical rose.
  const heat = movie.genres.some((g) => ["Action", "Thriller", "Crime", "War"].includes(g));
  const warmth = movie.genres.some((g) => ["Romance", "Musical", "Family", "Comedy"].includes(g));
  const accent = heat
    ? mix(palette.accent, palette.accent3, 0.55)
    : warmth
      ? palette.accent
      : mix(palette.accent, palette.accent2, 0.35);
  const accent2 = heat ? palette.accent2 : mix(palette.accent2, palette.accent3, 0.4);

  const lines = breakTitle(movie.title, movie.title.length > 26 ? 13 : 11);
  const longest = Math.max(...lines.map((l) => l.length), 1);
  // Fit the longest line to the plate rather than scaling by character count alone.
  const scale = Math.max(0.42, Math.min(1.28, 11 / longest));

  const franchiseId = context.franchiseId ?? movie.franchiseIds[0];
  const houseId = context.houseId ?? movie.productionHouseIds[0];

  return {
    id: movie.id,
    archetype,
    seed,
    palette,
    paper: palette.paper,
    ink: palette.paperInk,
    accent,
    accent2,
    lines,
    scale,
    align: seed % 3 === 0 ? "center" : "left",
    tilt: archetype === "split" ? (seed % 2 ? -4 : 4) : 0,
    grain: palette.grain,
    k: Array.from({ length: 10 }, () => random()),
    motifs: {
      franchise: franchiseId
        ? { id: franchiseId, glyph: hashString(franchiseId) % 6, rotation: (hashString(franchiseId) % 8) * 45 }
        : null,
      house: houseId ? { id: houseId, rule: hashString(houseId) % 5 } : null,
      connections: context.connections ?? { nodes: 0, edges: 0 },
    },
    movie: {
      id: movie.id, title: movie.title, year: movie.year,
      genres: movie.genres, runtimeMinutes: movie.runtimeMinutes, rating: movie.rating,
    },
    credits: {
      director: context.directorName,
      music: context.musicName,
      lead: context.leadName,
      house: context.houseName,
      franchise: context.franchiseName,
    },
  };
}

/** Ink that stays readable on an arbitrary poster ground. */
export function posterInk(spec: PosterSpec, alpha = 1): string {
  return withAlpha(spec.ink, alpha);
}
