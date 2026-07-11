import type {
  GraphIndex,
  NodeId,
  RelationshipType,
} from "./types";
import { compareStableStrings, decadeForYear } from "./types";

export interface TimelineRangeOptions {
  padding?: number;
  clamp?: { min?: number; max?: number } | readonly [number, number];
  /** Used only when the selection has no movie years. Set to null for no range. */
  fallback?: readonly [number, number] | null;
}

export interface TimelineRange {
  startYear: number;
  endYear: number;
  minYear: number;
  maxYear: number;
  years: readonly number[];
  observedYears: readonly number[];
  decades: readonly number[];
  hasData: boolean;
}

export interface TimelineBucketOptions {
  includeNeighbors?: boolean;
  includeEmptyYears?: boolean;
  range?: TimelineRangeOptions;
}

export interface TimelineYearBucket {
  year: number;
  movieIds: readonly NodeId[];
  nodeIds: readonly NodeId[];
  edgeIds: readonly string[];
}

export interface EntityTimelineEntry {
  year: number;
  movieIds: readonly NodeId[];
  edgeIds: readonly string[];
  relationships: readonly RelationshipType[];
}

function relevantMovieIds(
  index: GraphIndex,
  nodeIds: readonly NodeId[] | undefined,
): NodeId[] {
  if (nodeIds === undefined) return [...(index.nodeIdsByType.get("movie") ?? [])];

  const movies = new Set<NodeId>();
  for (const nodeId of nodeIds) {
    for (const movieId of index.movieIdsByEntity.get(nodeId) ?? []) {
      movies.add(movieId);
    }
  }
  return [...movies];
}

function orderedBounds(
  bounds: readonly [number, number],
): readonly [number, number] {
  return bounds[0] <= bounds[1] ? bounds : [bounds[1], bounds[0]];
}

function clampBounds(
  start: number,
  end: number,
  clamp: TimelineRangeOptions["clamp"],
): readonly [number, number] {
  if (!clamp) return orderedBounds([start, end]);
  const tuple = Array.isArray(clamp) ? clamp as readonly number[] : undefined;
  const object = tuple ? undefined : clamp as { min?: number; max?: number };
  const rawMin = tuple?.[0] ?? object?.min;
  const rawMax = tuple?.[1] ?? object?.max;
  const clampMin = rawMin ?? Number.NEGATIVE_INFINITY;
  const clampMax = rawMax ?? Number.POSITIVE_INFINITY;
  const [minimum, maximum] = orderedBounds([clampMin, clampMax]);
  return [
    Math.max(minimum, Math.min(start, maximum)),
    Math.max(minimum, Math.min(end, maximum)),
  ];
}

function inclusiveYears(start: number, end: number): number[] {
  const values: number[] = [];
  for (let year = start; year <= end; year += 1) values.push(year);
  return values;
}

/**
 * Derive timeline bounds from movies attached to a selection. A person, studio,
 * or franchise therefore gets its actual active span rather than birth/founding
 * dates that may not correspond to a graph credit.
 */
export function deriveTimelineRange(
  index: GraphIndex,
  nodeIds?: NodeId | readonly NodeId[],
  options: TimelineRangeOptions = {},
): TimelineRange | null {
  const selection = typeof nodeIds === "string" ? [nodeIds] : nodeIds;
  const movies = relevantMovieIds(index, selection);
  const observedYears = [...new Set(
    movies
      .map((id) => index.nodeById.get(id))
      .filter((node) => node?.type === "movie")
      .map((movie) => movie.year),
  )].sort((a, b) => a - b);
  const hasData = observedYears.length > 0;

  let rawBounds: readonly [number, number] | undefined;
  if (hasData) {
    rawBounds = [observedYears[0], observedYears.at(-1)!];
  } else if (options.fallback === null) {
    return null;
  } else if (options.fallback) {
    rawBounds = orderedBounds(options.fallback);
  } else {
    const metadataMin = Number(index.data.metadata?.minYear);
    const metadataMax = Number(index.data.metadata?.maxYear);
    rawBounds = Number.isFinite(metadataMin) && Number.isFinite(metadataMax)
      ? orderedBounds([metadataMin, metadataMax])
      : [1970, 2026];
  }

  const padding = Math.max(0, Math.trunc(options.padding ?? 0));
  const [startYear, endYear] = clampBounds(
    Math.trunc(rawBounds[0]) - padding,
    Math.trunc(rawBounds[1]) + padding,
    options.clamp,
  );
  const normalizedStart = Math.min(startYear, endYear);
  const normalizedEnd = Math.max(startYear, endYear);
  const years = inclusiveYears(normalizedStart, normalizedEnd);
  const decades = [...new Set(years.map(decadeForYear))];

  return {
    startYear: normalizedStart,
    endYear: normalizedEnd,
    minYear: normalizedStart,
    maxYear: normalizedEnd,
    years,
    observedYears,
    decades,
    hasData,
  };
}

export function deriveNodeYearRange(
  index: GraphIndex,
  nodeId: NodeId,
  options: TimelineRangeOptions = {},
): TimelineRange | null {
  return deriveTimelineRange(index, nodeId, options);
}

/** Year buckets ready to drive synchronized graph/timeline visibility. */
export function buildTimelineBuckets(
  index: GraphIndex,
  nodeIds?: NodeId | readonly NodeId[],
  options: TimelineBucketOptions = {},
): readonly TimelineYearBucket[] {
  const selection = typeof nodeIds === "string" ? [nodeIds] : nodeIds;
  const movies = relevantMovieIds(index, selection).sort((a, b) => {
    const left = index.nodeById.get(a);
    const right = index.nodeById.get(b);
    return (
      (left?.type === "movie" ? left.year : Number.MAX_SAFE_INTEGER)
        - (right?.type === "movie" ? right.year : Number.MAX_SAFE_INTEGER)
      || compareStableStrings(a, b)
    );
  });
  const byYear = new Map<number, NodeId[]>();
  for (const id of movies) {
    const movie = index.nodeById.get(id);
    if (movie?.type !== "movie") continue;
    const values = byYear.get(movie.year);
    if (values) values.push(id);
    else byYear.set(movie.year, [id]);
  }

  let years = [...byYear.keys()].sort((a, b) => a - b);
  if (options.includeEmptyYears) {
    const range = deriveTimelineRange(index, selection, options.range);
    if (range) years = [...range.years];
  }

  const selectedSet = selection ? new Set(selection) : undefined;
  const includeNeighbors = options.includeNeighbors ?? true;
  return years.map((year) => {
    const movieIds = [...(byYear.get(year) ?? [])].sort(compareStableStrings);
    const movieIdSet = new Set(movieIds);
    const nodeSet = new Set<NodeId>(movieIds);
    const edgeSet = new Set<string>();

    for (const movieId of movieIds) {
      for (const entry of index.adjacency.get(movieId) ?? []) {
        if (includeNeighbors || selectedSet?.has(entry.neighborId)) {
          nodeSet.add(entry.neighborId);
          edgeSet.add(entry.edgeId);
        }
      }
    }
    if (selectedSet) {
      for (const id of selectedSet) {
        if ((index.movieIdsByEntity.get(id) ?? []).some((movieId) => movieIdSet.has(movieId))) {
          nodeSet.add(id);
        }
      }
    }

    return {
      year,
      movieIds,
      nodeIds: [...nodeSet].sort(compareStableStrings),
      edgeIds: [...edgeSet].sort(compareStableStrings),
    };
  });
}

/** Compact chronological filmography/career representation for one entity. */
export function getEntityTimeline(
  index: GraphIndex,
  entityId: NodeId,
): readonly EntityTimelineEntry[] {
  const movieIds = [...(index.movieIdsByEntity.get(entityId) ?? [])].sort(
    compareStableStrings,
  );
  const buckets = new Map<
    number,
    { movieIds: Set<NodeId>; edgeIds: Set<string>; relationships: Set<RelationshipType> }
  >();
  const creditsByMovie = new Map<NodeId, { edgeIds: Set<string>; relationships: Set<RelationshipType> }>();
  for (const entry of index.adjacency.get(entityId) ?? []) {
    if (index.nodeById.get(entry.neighborId)?.type !== "movie") continue;
    let credit = creditsByMovie.get(entry.neighborId);
    if (!credit) {
      credit = { edgeIds: new Set(), relationships: new Set() };
      creditsByMovie.set(entry.neighborId, credit);
    }
    credit.edgeIds.add(entry.edgeId);
    credit.relationships.add(entry.relationship);
  }

  for (const movieId of movieIds) {
    const movie = index.nodeById.get(movieId);
    if (movie?.type !== "movie") continue;
    let bucket = buckets.get(movie.year);
    if (!bucket) {
      bucket = {
        movieIds: new Set(),
        edgeIds: new Set(),
        relationships: new Set(),
      };
      buckets.set(movie.year, bucket);
    }
    bucket.movieIds.add(movieId);
    const credit = creditsByMovie.get(movieId);
    for (const edgeId of credit?.edgeIds ?? []) bucket.edgeIds.add(edgeId);
    for (const relationship of credit?.relationships ?? []) {
      bucket.relationships.add(relationship);
    }
  }

  return [...buckets.entries()]
    .sort(([left], [right]) => left - right)
    .map(([year, bucket]) => ({
      year,
      movieIds: [...bucket.movieIds].sort(compareStableStrings),
      edgeIds: [...bucket.edgeIds].sort(compareStableStrings),
      relationships: [...bucket.relationships].sort(compareStableStrings),
    }));
}

export function getActiveYears(
  index: GraphIndex,
  nodeId: NodeId,
): readonly number[] {
  return getEntityTimeline(index, nodeId).map((entry) => entry.year);
}
