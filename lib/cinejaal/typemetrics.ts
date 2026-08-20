/**
 * Advance widths for the Bodoni Moda display face, in em.
 *
 * SVG cannot measure text before it paints, and guessing a single average
 * advance overflows on wide titles ("Dilwale Dulhania Le Jayenge") while
 * under-filling narrow ones. A per-glyph table gets close enough that the
 * `textLength` fit applied on top of it is imperceptible.
 */
const WIDTHS: Record<string, number> = {
  A: 0.68, B: 0.66, C: 0.68, D: 0.73, E: 0.62, F: 0.58, G: 0.72, H: 0.75,
  I: 0.36, J: 0.41, K: 0.71, L: 0.58, M: 0.91, N: 0.75, O: 0.74, P: 0.58,
  Q: 0.74, R: 0.68, S: 0.56, T: 0.62, U: 0.73, V: 0.68, W: 0.97, X: 0.68,
  Y: 0.66, Z: 0.60,
  a: 0.48, b: 0.52, c: 0.42, d: 0.52, e: 0.44, f: 0.33, g: 0.48, h: 0.53,
  i: 0.28, j: 0.28, k: 0.50, l: 0.28, m: 0.79, n: 0.53, o: 0.50, p: 0.52,
  q: 0.52, r: 0.38, s: 0.38, t: 0.33, u: 0.53, v: 0.48, w: 0.71, x: 0.48,
  y: 0.48, z: 0.42,
  "0": 0.52, "1": 0.52, "2": 0.52, "3": 0.52, "4": 0.52,
  "5": 0.52, "6": 0.52, "7": 0.52, "8": 0.52, "9": 0.52,
  " ": 0.25, ".": 0.26, ",": 0.26, ":": 0.26, ";": 0.26, "!": 0.30, "?": 0.44,
  "'": 0.20, '"': 0.34, "-": 0.33, "–": 0.52, "—": 1, "&": 0.72, "/": 0.36,
};

const FALLBACK = 0.52;

/** Width of `text` in em at the display face. */
export function measureEm(text: string): number {
  let total = 0;
  for (const char of text) total += WIDTHS[char] ?? FALLBACK;
  return total;
}

/**
 * Font size that makes every line fit `width`, plus each line's exact target
 * width so the renderer can pin it with `textLength`.
 */
export function fitLines(
  lines: string[],
  width: number,
  maxSize: number,
  tracking = -0.025,
): { size: number; widths: number[] } {
  const ems = lines.map((line) => Math.max(measureEm(line) + line.length * tracking, 0.5));
  const size = Math.min(maxSize, ...ems.map((em) => width / em));
  return { size, widths: ems.map((em) => Math.min(width, em * size)) };
}
