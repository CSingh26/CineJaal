export * from "./types";
export * from "./normalize";
export * from "./build-index";
export * from "./filter";
export * from "./traversal";
export * from "./pathfinding";
export * from "./timeline";

import type { BuildGraphIndexOptions } from "./build-index";
import { buildGraphIndex } from "./build-index";
import type { NormalizeGraphOptions } from "./normalize";
import { normalizeGraphData } from "./normalize";

/** One-call ingestion helper for the bundled JSON or split raw collections. */
export function createGraphIndex(
  raw: unknown,
  options: {
    normalize?: NormalizeGraphOptions;
    index?: BuildGraphIndexOptions;
  } = {},
) {
  return buildGraphIndex(
    normalizeGraphData(raw, options.normalize),
    options.index,
  );
}
