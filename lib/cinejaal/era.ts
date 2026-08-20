/**
 * The era system: six visual identities for six decades of Hindi cinema.
 *
 * Every era owns a full token set, and any year in between is a genuine blend
 * of the two eras it sits between — interpolated in Oklab so a burnt orange
 * crossing into magenta stays saturated instead of passing through mud.
 */

export interface EraPalette {
  key: string;
  decade: number;
  label: string;
  /** Editorial subtitle used in the timeline and era rail. */
  title: string;
  mood: string[];
  /** Page ground, deepest surface. */
  bg: string;
  /** Raised panel surface. */
  surface: string;
  /** Hairline / edge colour. */
  line: string;
  /** Primary reading colour. */
  ink: string;
  /** Secondary reading colour. */
  inkMuted: string;
  /** The era's signature colour. */
  accent: string;
  /** Supporting colour, used for the second series in any pairing. */
  accent2: string;
  /** Third colour, used sparingly for franchise and path highlights. */
  accent3: string;
  /** Poster stock — the light ground the era's print work would have used. */
  paper: string;
  /** Ink printed on `paper`. */
  paperInk: string;
  /** Grain strength, 0–1: analogue eras are noisier than digital ones. */
  grain: number;
  /** Display letterspacing accent in em. */
  tracking: number;
}

export const ERAS: EraPalette[] = [
  {
    key: "1970s",
    decade: 1970,
    label: "1970s",
    title: "Vintage Grit",
    mood: ["raw", "earthy", "analogue", "retro print", "rebellious"],
    bg: "#17100B",
    surface: "#241811",
    line: "#4A3220",
    ink: "#F2E4C6",
    inkMuted: "#A78B67",
    accent: "#D9642A",
    accent2: "#D9A521",
    accent3: "#B03B2E",
    paper: "#EFE1C1",
    paperInk: "#2A1B10",
    grain: 1,
    tracking: 0.02,
  },
  {
    key: "1980s",
    decade: 1980,
    label: "1980s",
    title: "Masala Energy",
    mood: ["bold", "vibrant", "theatrical", "disco", "high energy"],
    bg: "#140B18",
    surface: "#221029",
    line: "#4B2358",
    ink: "#FFEFD2",
    inkMuted: "#B393BE",
    accent: "#EF3A96",
    accent2: "#3C7DF5",
    accent3: "#E9B93C",
    paper: "#F4E3C6",
    paperInk: "#25102C",
    grain: 0.86,
    tracking: 0.03,
  },
  {
    key: "1990s",
    decade: 1990,
    label: "1990s",
    title: "Romantic Bollywood",
    mood: ["romantic", "lush", "dreamy", "melodramatic", "sentimental"],
    bg: "#1E0D14",
    surface: "#331520",
    line: "#65293A",
    ink: "#FFF0E2",
    inkMuted: "#CE9A9C",
    accent: "#E2566E",
    accent2: "#7FC0E6",
    accent3: "#F3A98A",
    paper: "#FBEEE2",
    paperInk: "#4A1420",
    grain: 0.7,
    tracking: 0.015,
  },
  {
    key: "2000s",
    decade: 2000,
    label: "2000s",
    title: "Glossy Multiplex",
    mood: ["sleek", "polished", "global", "stylish", "glossy"],
    bg: "#07141F",
    surface: "#0E2333",
    line: "#1F455C",
    ink: "#F2F8FB",
    inkMuted: "#8FA9B9",
    accent: "#1BA8A2",
    accent2: "#C0CEDA",
    accent3: "#D23A54",
    paper: "#F4F8FA",
    paperInk: "#08202E",
    grain: 0.5,
    tracking: 0.01,
  },
  {
    key: "2010s",
    decade: 2010,
    label: "2010s",
    title: "Modern Cinematic",
    mood: ["premium", "mature", "urban", "refined", "cinematic"],
    bg: "#0D1013",
    surface: "#161B21",
    line: "#2C353F",
    ink: "#F1EEE6",
    inkMuted: "#8C97A2",
    accent: "#D9A03F",
    accent2: "#6D7C8B",
    accent3: "#C0A06A",
    paper: "#EDE9E1",
    paperInk: "#14181D",
    grain: 0.38,
    tracking: 0.008,
  },
  {
    key: "2020s",
    decade: 2020,
    label: "2020s",
    title: "Digital Streaming",
    mood: ["minimal", "sharp", "digital", "bold", "high contrast"],
    bg: "#050607",
    surface: "#101315",
    line: "#262C30",
    ink: "#F6F4F0",
    inkMuted: "#889096",
    accent: "#FF3B3B",
    accent2: "#3ED2E4",
    accent3: "#C9CED2",
    paper: "#F6F4F0",
    paperInk: "#0A0C0D",
    grain: 0.22,
    tracking: 0.006,
  },
];

export const ERA_KEYS = ERAS.map((e) => e.key);
export const FIRST_YEAR = 1970;
export const LAST_YEAR = 2026;

// ---------------------------------------------------------------------------
// Oklab colour interpolation
// ---------------------------------------------------------------------------

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const v = hex.replace("#", "");
  const full = v.length === 3 ? v.split("").map((c) => c + c).join("") : v;
  return [
    parseInt(full.slice(0, 2), 16) / 255,
    parseInt(full.slice(2, 4), 16) / 255,
    parseInt(full.slice(4, 6), 16) / 255,
  ];
}

function toLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function fromLinear(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

function rgbToOklab([r, g, b]: RGB): RGB {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb([L, a, b]: RGB): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function rgbToHex([r, g, b]: RGB): string {
  return (
    "#" +
    [r, g, b]
      .map((c) => Math.round(clamp01(c) * 255).toString(16).padStart(2, "0"))
      .join("")
  );
}

/** Blend two hex colours through Oklab, so the midpoint keeps its chroma. */
export function mix(from: string, to: string, t: number): string {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const a = rgbToOklab(hexToRgb(from));
  const b = rgbToOklab(hexToRgb(to));
  return rgbToHex(oklabToRgb([
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ]));
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`;
}

/** Perceived lightness, 0–1. Used to pick readable ink over an arbitrary ground. */
export function lightness(hex: string): number {
  return rgbToOklab(hexToRgb(hex))[0];
}

// ---------------------------------------------------------------------------
// Era resolution
// ---------------------------------------------------------------------------

export function eraForYear(year: number): EraPalette {
  let index = 0;
  for (let i = 0; i < ERAS.length; i += 1) {
    if (year >= ERAS[i].decade) index = i;
  }
  return ERAS[index];
}

export function eraIndexForYear(year: number): number {
  return ERAS.indexOf(eraForYear(year));
}

/**
 * The blended palette for a point in time.
 *
 * Eras cross-fade over a window straddling each decade boundary, symmetrically:
 * 1978 is already a quarter of the way into masala, and 1981 is still a quarter
 * of the way back in grit. Blending on only one side of the boundary would put a
 * visible step at the moment of the change — exactly the hard switch this system
 * exists to avoid.
 */
const CROSSFADE = 5;

export function paletteForYear(year: number): EraPalette {
  const clamped = Math.min(LAST_YEAR, Math.max(FIRST_YEAR, year));
  const index = eraIndexForYear(clamped);
  const current = ERAS[index];

  const previous = index > 0 ? ERAS[index - 1] : null;
  const next = index + 1 < ERAS.length ? ERAS[index + 1] : null;

  let from = current;
  let to = current;
  let t = 0;

  if (previous && clamped < current.decade + CROSSFADE / 2) {
    // Just past a boundary: still fading out of the previous era.
    from = previous;
    to = current;
    t = (clamped - (current.decade - CROSSFADE / 2)) / CROSSFADE;
  } else if (next && clamped > next.decade - CROSSFADE / 2) {
    // Approaching the next boundary.
    from = current;
    to = next;
    t = (clamped - (next.decade - CROSSFADE / 2)) / CROSSFADE;
  }

  if (from === to) return current;

  const clampedT = Math.min(1, Math.max(0, t));
  const smooth = clampedT * clampedT * (3 - 2 * clampedT);
  const blend = (key: keyof EraPalette) => mix(from[key] as string, to[key] as string, smooth);
  const dominant = smooth < 0.5 ? from : to;

  return {
    ...dominant,
    bg: blend("bg"),
    surface: blend("surface"),
    line: blend("line"),
    ink: blend("ink"),
    inkMuted: blend("inkMuted"),
    accent: blend("accent"),
    accent2: blend("accent2"),
    accent3: blend("accent3"),
    paper: blend("paper"),
    paperInk: blend("paperInk"),
    grain: from.grain + (to.grain - from.grain) * smooth,
    tracking: from.tracking + (to.tracking - from.tracking) * smooth,
  };
}

/** Palette tokens as CSS custom properties for the app shell. */
export function paletteVars(p: EraPalette): Record<string, string> {
  return {
    "--bg": p.bg,
    "--surface": p.surface,
    "--surface-2": mix(p.surface, p.ink, 0.06),
    "--line": p.line,
    "--line-soft": withAlpha(p.ink, 0.1),
    "--ink": p.ink,
    "--ink-muted": p.inkMuted,
    "--ink-faint": withAlpha(p.ink, 0.42),
    "--accent": p.accent,
    "--accent-2": p.accent2,
    "--accent-3": p.accent3,
    "--accent-soft": withAlpha(p.accent, 0.16),
    "--accent-glow": withAlpha(p.accent, 0.45),
    "--paper": p.paper,
    "--paper-ink": p.paperInk,
    "--grain": String(p.grain),
    "--tracking": `${p.tracking}em`,
  };
}

/** Colour used for a node of a given entity type in the current era. */
export function entityColor(p: EraPalette, type: string): string {
  switch (type) {
    case "movie":
      return p.accent;
    case "person":
      return p.ink;
    case "production-house":
      return p.accent2;
    case "franchise":
      return p.accent3;
    default:
      return p.inkMuted;
  }
}
