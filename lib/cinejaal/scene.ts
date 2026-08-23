import { neighborhood, type GraphIndex } from "./graph";
import type { EntityType, GraphNode, Relationship, Role } from "./types";

export interface Filters {
  types: EntityType[];
  roles: Role[];
  genres: string[];
  relationships: Relationship[];
  franchiseId: string | null;
  productionHouseId: string | null;
  yearRange: [number, number];
  /** Minimum IMDb votes for a film to appear; keeps the long tail out. */
  minVotes: number;
}

export const ALL_TYPES: EntityType[] = ["movie", "person", "production-house", "franchise"];
export const ALL_ROLES: Role[] = ["actor", "director", "music-director", "singer"];
export const ALL_RELATIONSHIPS: Relationship[] = [
  "ACTED_IN", "DIRECTED", "COMPOSED_FOR", "SANG_FOR", "PRODUCED", "PART_OF_FRANCHISE",
];

export function defaultFilters(minYear: number, maxYear: number): Filters {
  return {
    types: [...ALL_TYPES],
    roles: [...ALL_ROLES],
    genres: [],
    relationships: [...ALL_RELATIONSHIPS],
    franchiseId: null,
    productionHouseId: null,
    yearRange: [minYear, maxYear],
    minVotes: 0,
  };
}

export interface Scene {
  /** Nodes to draw, already capped for legibility. */
  nodes: GraphNode[];
  visible: Set<string>;
  /** Edge indices into index.edges — kept as indices to avoid copying. */
  edges: number[];
  /** Nodes that pass the filters, before the legibility cap. */
  matchCount: number;
  /** Ids allowed to carry a label, most important first. */
  labelOrder: string[];
  focusRing: Map<string, number>;
  truncated: boolean;
}

/** The film set implied by the year window and film-level filters. */
function matchingFilms(index: GraphIndex, filters: Filters): Set<string> {
  const [from, to] = filters.yearRange;
  const genres = filters.genres.length ? new Set(filters.genres) : null;
  const films = new Set<string>();
  for (const movie of index.movies) {
    if (movie.year < from || movie.year > to) continue;
    if (filters.minVotes && (movie.voteCount ?? 0) < filters.minVotes) continue;
    if (genres && !movie.genres.some((g) => genres.has(g))) continue;
    if (filters.franchiseId && !movie.franchiseIds.includes(filters.franchiseId)) continue;
    if (filters.productionHouseId && !movie.productionHouseIds.includes(filters.productionHouseId)) continue;
    films.add(movie.id);
  }
  return films;
}

/**
 * Which nodes pass the filters.
 *
 * Non-film entities inherit the time window from their filmography: an actor is
 * "in" 1975–1985 if any of their films are, which is what makes scrubbing the
 * timeline feel like watching careers appear and fade rather than watching a
 * year label change.
 */
function matchingNodes(index: GraphIndex, filters: Filters, films: Set<string>): Set<string> {
  const types = new Set(filters.types);
  const roles = new Set(filters.roles);
  const rolesNarrowed = filters.roles.length < ALL_ROLES.length;
  const filmScoped =
    filters.genres.length > 0 ||
    filters.franchiseId !== null ||
    filters.productionHouseId !== null ||
    filters.minVotes > 0 ||
    filters.yearRange[0] > index.minYear ||
    filters.yearRange[1] < index.maxYear;

  const matched = new Set<string>();
  for (const node of index.nodes) {
    if (!types.has(node.type)) continue;
    if (node.type === "movie") {
      if (films.has(node.id)) matched.add(node.id);
      continue;
    }
    if (node.type === "person" && rolesNarrowed) {
      if (!node.roles?.some((r) => roles.has(r))) continue;
    }
    if (!filmScoped) {
      matched.add(node.id);
      continue;
    }
    const own = index.filmsByEntity.get(node.id);
    if (own?.some((id) => films.has(id))) matched.add(node.id);
  }
  return matched;
}

export interface SceneOptions {
  focusId: string | null;
  /** 1 = immediate neighbours, 2 = their neighbours too. */
  focusDepth: number;
  pinned: string[];
  /** Legibility cap. Above roughly 900 marks the canvas reads as noise. */
  maxNodes: number;
  maxLabels: number;
}

export function buildScene(index: GraphIndex, filters: Filters, options: SceneOptions): Scene {
  const films = matchingFilms(index, filters);
  const matched = matchingNodes(index, filters, films);
  const matchCount = matched.size;

  const focusRing = new Map<string, number>();
  let candidates: string[];

  if (options.focusId && index.nodeById.has(options.focusId)) {
    // Focused: the neighbourhood is the scene. Filters still apply beyond ring 1
    // so a focused actor inside a decade window shows that decade's collaborators.
    const ring1 = neighborhood(index, [options.focusId], 1);
    const ring2 = options.focusDepth > 1 ? neighborhood(index, [options.focusId], 2) : ring1;
    focusRing.set(options.focusId, 0);
    for (const id of ring1) if (id !== options.focusId) focusRing.set(id, 1);
    for (const id of ring2) if (!focusRing.has(id)) focusRing.set(id, 2);
    candidates = [...ring2].filter(
      (id) => focusRing.get(id)! <= 1 || matched.has(id),
    );
  } else {
    candidates = [...matched];
  }

  for (const id of options.pinned) {
    if (index.nodeById.has(id) && !candidates.includes(id)) candidates.push(id);
  }

  // Rank by weighted degree, but give the focus and its first ring absolute
  // priority so a focused node never loses its own neighbours to the cap.
  const ranked = candidates
    .map((id) => index.nodeById.get(id)!)
    .filter(Boolean)
    .sort((a, b) => {
      const ra = focusRing.get(a.id) ?? 9;
      const rb = focusRing.get(b.id) ?? 9;
      if (ra !== rb) return ra - rb;
      return b.weight - a.weight;
    });

  const truncated = ranked.length > options.maxNodes;
  const nodes = truncated ? ranked.slice(0, options.maxNodes) : ranked;
  const visible = new Set(nodes.map((n) => n.id));

  const relationships = new Set(filters.relationships);
  const edges: number[] = [];
  for (let i = 0; i < index.edges.length; i += 1) {
    const edge = index.edges[i];
    if (!relationships.has(edge.type)) continue;
    if (visible.has(edge.source) && visible.has(edge.target)) edges.push(i);
  }

  const labelOrder = nodes
    .slice()
    .sort((a, b) => {
      const ra = focusRing.get(a.id) ?? 9;
      const rb = focusRing.get(b.id) ?? 9;
      if (ra !== rb) return ra - rb;
      return b.weight - a.weight;
    })
    .slice(0, options.maxLabels)
    .map((n) => n.id);

  return { nodes, visible, edges, matchCount, labelOrder, focusRing, truncated };
}

/** Films released in a given year that are currently visible — drives the timeline. */
export function filmsInYear(index: GraphIndex, year: number, visible?: Set<string>): string[] {
  const ids = index.moviesByYear.get(year) ?? [];
  return visible ? ids.filter((id) => visible.has(id)) : ids;
}

export function yearHistogram(index: GraphIndex, filters: Filters): number[] {
  const films = matchingFilms(index, {
    ...filters,
    yearRange: [index.minYear, index.maxYear],
  });
  const span = index.maxYear - index.minYear + 1;
  const counts = new Array<number>(span).fill(0);
  for (const id of films) {
    const year = index.nodeById.get(id)?.year;
    if (year != null) counts[year - index.minYear] += 1;
  }
  return counts;
}
