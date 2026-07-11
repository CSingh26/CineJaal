import type {
  EntityType,
  GraphData,
  GraphIndex,
  GraphNode,
  MovieNode,
  NodeId,
  Profession,
} from "./types";
import { compareStableStrings, decadeForYear, normalizeLookupKey } from "./types";
import { normalizeProfession } from "./normalize";

export type OneOrMany<T> = T | readonly T[];

export interface YearRangeFilter {
  from?: number;
  to?: number;
  min?: number;
  max?: number;
}

export type YearFilter = number | readonly number[] | YearRangeFilter;
export type EntitySelector = string | { id?: NodeId; label?: string };

export interface GraphFilter {
  year?: YearFilter;
  decade?: OneOrMany<number | string>;
  genre?: OneOrMany<string>;
  /** `entity` is a concise alias for `entityType`; both may be arrays. */
  entity?: OneOrMany<EntityType>;
  entityType?: OneOrMany<EntityType>;
  profession?: OneOrMany<Profession>;
  franchise?: OneOrMany<EntitySelector>;
  productionHouse?: OneOrMany<EntitySelector>;
}

export type ContextMode = "none" | "movies" | "neighbors";

export interface FilterGraphOptions {
  /** How values inside each multi-value field are combined. */
  match?: "any" | "all";
  /**
   * `movies` keeps matching credits beside exact matches; `neighbors` also
   * keeps the other entities attached to those movies.
   */
  includeContext?: ContextMode | boolean;
  /** Caps only added context. Exact matches are never discarded. */
  maxContextNodes?: number;
}

export interface FilteredGraphResult {
  data: GraphData;
  /** Exact filter hits, before adding graph context. */
  matchedNodeIds: readonly NodeId[];
  contextNodeIds: readonly NodeId[];
  nodeIds: readonly NodeId[];
  edgeIds: readonly string[];
  matchingMovieIds: readonly NodeId[];
}

interface PreparedFilter {
  entityTypes?: ReadonlySet<EntityType>;
  professions?: readonly string[];
  franchiseIds?: ReadonlySet<NodeId>;
  productionHouseIds?: ReadonlySet<NodeId>;
  requestedFranchise: boolean;
  requestedProductionHouse: boolean;
  hasMovieCriteria: boolean;
  matchingMovieIds: ReadonlySet<NodeId>;
  matchMode: "any" | "all";
}

function toArray<T>(value: OneOrMany<T> | undefined): readonly T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value as T];
}

function parseDecade(value: number | string): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.floor(value / 10) * 10;
  }
  const match = String(value).match(/(18|19|20|21)\d0/);
  return match ? Number(match[0]) : undefined;
}

function yearMatches(year: number, filter: YearFilter | undefined): boolean {
  if (filter === undefined) return true;
  if (typeof filter === "number") return year === filter;
  if (Array.isArray(filter)) return !filter.length || filter.includes(year);

  const range = filter as YearRangeFilter;
  const from = range.from ?? range.min ?? Number.NEGATIVE_INFINITY;
  const to = range.to ?? range.max ?? Number.POSITIVE_INFINITY;
  return year >= Math.min(from, to) && year <= Math.max(from, to);
}

function valuesMatch<T>(
  actual: ReadonlySet<T>,
  requested: readonly T[],
  mode: "any" | "all",
): boolean {
  if (!requested.length) return true;
  return mode === "all"
    ? requested.every((value) => actual.has(value))
    : requested.some((value) => actual.has(value));
}

function resolveSelectors(
  index: GraphIndex,
  selectors: readonly EntitySelector[],
  expectedType: EntityType,
): ReadonlySet<NodeId> {
  const ids = new Set<NodeId>();
  for (const selector of selectors) {
    const id = typeof selector === "string" ? selector : selector.id;
    const label = typeof selector === "string" ? selector : selector.label;
    if (id && index.nodeById.get(id)?.type === expectedType) ids.add(id);
    if (!label) continue;
    for (const labelId of index.nodeIdsByLabel.get(normalizeLookupKey(label)) ?? []) {
      if (index.nodeById.get(labelId)?.type === expectedType) ids.add(labelId);
    }
  }
  return ids;
}

function movieMatchesFilter(
  index: GraphIndex,
  movie: MovieNode,
  filter: GraphFilter,
  matchMode: "any" | "all",
  franchiseIds: ReadonlySet<NodeId>,
  productionHouseIds: ReadonlySet<NodeId>,
  requestedFranchise: boolean,
  requestedProductionHouse: boolean,
): boolean {
  if (!yearMatches(movie.year, filter.year)) return false;

  const decades = toArray(filter.decade)
    .map(parseDecade)
    .filter((value): value is number => value !== undefined);
  if (decades.length && !decades.includes(decadeForYear(movie.year))) return false;

  const genres = toArray(filter.genre).map(normalizeLookupKey).filter(Boolean);
  const movieGenres = new Set(movie.genres.map(normalizeLookupKey));
  if (!valuesMatch(movieGenres, genres, matchMode)) return false;

  if (requestedFranchise) {
    if (!franchiseIds.size) return false;
    const actual = new Set(index.franchiseIdsByMovie.get(movie.id) ?? []);
    if (!valuesMatch(actual, [...franchiseIds], matchMode)) return false;
  }

  if (requestedProductionHouse) {
    if (!productionHouseIds.size) return false;
    const actual = new Set(index.productionHouseIdsByMovie.get(movie.id) ?? []);
    if (!valuesMatch(actual, [...productionHouseIds], matchMode)) return false;
  }
  return true;
}

function prepareFilter(
  index: GraphIndex,
  filter: GraphFilter,
  options: FilterGraphOptions,
): PreparedFilter {
  const matchMode = options.match ?? "any";
  const entityTypes = new Set([
    ...toArray(filter.entity),
    ...toArray(filter.entityType),
  ]);
  const professions = toArray(filter.profession).map((profession) =>
    normalizeLookupKey(normalizeProfession(profession)),
  ).filter(Boolean);
  const hasSelectorValue = (selector: EntitySelector) =>
    typeof selector === "string"
      ? selector.trim().length > 0
      : Boolean(selector.id?.trim() || selector.label?.trim());
  const franchiseSelectors = toArray(filter.franchise).filter(hasSelectorValue);
  const productionHouseSelectors = toArray(filter.productionHouse).filter(
    hasSelectorValue,
  );
  const franchiseIds = resolveSelectors(index, franchiseSelectors, "franchise");
  const productionHouseIds = resolveSelectors(
    index,
    productionHouseSelectors,
    "production-house",
  );
  const hasYearFilter = filter.year !== undefined
    && (!Array.isArray(filter.year) || filter.year.length > 0)
    && (
      typeof filter.year !== "object"
      || Array.isArray(filter.year)
      || Object.keys(filter.year).length > 0
    );
  const hasMovieCriteria =
    hasYearFilter
    || toArray(filter.decade).some((value) => parseDecade(value) !== undefined)
    || toArray(filter.genre).some((value) => normalizeLookupKey(value).length > 0)
    || franchiseSelectors.length > 0
    || productionHouseSelectors.length > 0;
  const matchingMovieIds = new Set<NodeId>();

  for (const id of index.nodeIdsByType.get("movie") ?? []) {
    const movie = index.nodeById.get(id);
    if (
      movie?.type === "movie"
      && movieMatchesFilter(
        index,
        movie,
        filter,
        matchMode,
        franchiseIds,
        productionHouseIds,
        franchiseSelectors.length > 0,
        productionHouseSelectors.length > 0,
      )
    ) {
      matchingMovieIds.add(id);
    }
  }

  return {
    entityTypes: entityTypes.size ? entityTypes : undefined,
    professions: professions.length ? professions : undefined,
    franchiseIds,
    productionHouseIds,
    requestedFranchise: franchiseSelectors.length > 0,
    requestedProductionHouse: productionHouseSelectors.length > 0,
    hasMovieCriteria,
    matchingMovieIds,
    matchMode,
  };
}

function nodeMatchesPrepared(
  index: GraphIndex,
  node: GraphNode,
  prepared: PreparedFilter,
): boolean {
  if (prepared.entityTypes && !prepared.entityTypes.has(node.type)) return false;

  if (prepared.professions) {
    if (node.type !== "person") return false;
    const actual = new Set(node.professions.map((profession) => normalizeLookupKey(profession)));
    if (!valuesMatch(actual, prepared.professions, prepared.matchMode)) return false;
  }

  if (prepared.hasMovieCriteria) {
    const associatedMovies = index.movieIdsByEntity.get(node.id) ?? [];
    if (!associatedMovies.some((id) => prepared.matchingMovieIds.has(id))) return false;
  }

  return true;
}

export function hasActiveGraphFilters(filter: GraphFilter): boolean {
  return Object.values(filter).some((value) => {
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "object" && value !== null) {
      return Object.values(value).some(
        (item) => item !== undefined && item !== null && item !== "",
      );
    }
    return value !== undefined && value !== null && value !== "";
  });
}

export function getMatchingMovieIds(
  index: GraphIndex,
  filter: GraphFilter,
  options: Pick<FilterGraphOptions, "match"> = {},
): readonly NodeId[] {
  return [...prepareFilter(index, filter, options).matchingMovieIds].sort(
    compareStableStrings,
  );
}

export function nodeMatchesGraphFilter(
  index: GraphIndex,
  node: GraphNode | NodeId,
  filter: GraphFilter,
  options: Pick<FilterGraphOptions, "match"> = {},
): boolean {
  const resolved = typeof node === "string" ? index.nodeById.get(node) : node;
  return resolved
    ? nodeMatchesPrepared(index, resolved, prepareFilter(index, filter, options))
    : false;
}

function normalizeContextMode(value: ContextMode | boolean | undefined): ContextMode {
  if (value === true || value === undefined) return "neighbors";
  if (value === false) return "none";
  return value;
}

function compareMovieIds(index: GraphIndex, a: NodeId, b: NodeId): number {
  const left = index.nodeById.get(a);
  const right = index.nodeById.get(b);
  const yearDifference =
    (left?.type === "movie" ? left.year : Number.MAX_SAFE_INTEGER)
    - (right?.type === "movie" ? right.year : Number.MAX_SAFE_INTEGER);
  return yearDifference || compareStableStrings(a, b);
}

/**
 * Filter the normalized graph while retaining optional cinematic context.
 * Temporal, genre, franchise, and studio constraints are evaluated against a
 * node's associated movies, so a query like “actors in the 1990s” works.
 */
export function filterGraph(
  index: GraphIndex,
  filter: GraphFilter = {},
  options: FilterGraphOptions = {},
): FilteredGraphResult {
  const prepared = prepareFilter(index, filter, options);
  const matchedNodeIds = index.data.nodes
    .filter((node) => nodeMatchesPrepared(index, node, prepared))
    .map((node) => node.id)
    .sort(compareStableStrings);
  const matchedSet = new Set(matchedNodeIds);
  const contextMode = normalizeContextMode(options.includeContext);
  const maxContextNodes = Math.max(
    0,
    Math.trunc(options.maxContextNodes ?? Number.POSITIVE_INFINITY),
  );
  const contextNodeIds: NodeId[] = [];
  const contextSet = new Set<NodeId>();

  const addContext = (id: NodeId) => {
    if (
      matchedSet.has(id)
      || contextSet.has(id)
      || contextNodeIds.length >= maxContextNodes
    ) {
      return;
    }
    contextSet.add(id);
    contextNodeIds.push(id);
  };

  const relevantMovieIds = new Set<NodeId>();
  if (contextMode !== "none") {
    for (const id of matchedNodeIds) {
      for (const movieId of index.movieIdsByEntity.get(id) ?? []) {
        if (prepared.matchingMovieIds.has(movieId)) relevantMovieIds.add(movieId);
      }
    }
    for (const movieId of [...relevantMovieIds].sort((a, b) =>
      compareMovieIds(index, a, b)
    )) {
      addContext(movieId);
    }
  }

  if (contextMode === "neighbors") {
    for (const movieId of [...relevantMovieIds].sort((a, b) =>
      compareMovieIds(index, a, b)
    )) {
      for (const entry of index.adjacency.get(movieId) ?? []) {
        addContext(entry.neighborId);
      }
    }
  }

  const nodeIds = [...matchedNodeIds, ...contextNodeIds];
  const visibleSet = new Set(nodeIds);
  const nodes = nodeIds
    .map((id) => index.nodeById.get(id))
    .filter((node): node is GraphNode => node !== undefined);
  const edges = index.data.edges.filter(
    (edge) => visibleSet.has(edge.source) && visibleSet.has(edge.target),
  );

  return {
    data: {
      nodes,
      edges,
      ...(index.data.metadata ? { metadata: index.data.metadata } : {}),
    },
    matchedNodeIds,
    contextNodeIds,
    nodeIds,
    edgeIds: edges.map((edge) => edge.id),
    matchingMovieIds: [...prepared.matchingMovieIds].sort((a, b) =>
      compareMovieIds(index, a, b)
    ),
  };
}

export function filterGraphData(
  index: GraphIndex,
  filter: GraphFilter = {},
  options: FilterGraphOptions = {},
): GraphData {
  return filterGraph(index, filter, options).data;
}
