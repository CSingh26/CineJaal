import type {
  Cluster,
  Dataset,
  Entity,
  EntityType,
  Franchise,
  GraphEdge,
  GraphNode,
  Movie,
  Person,
  ProductionHouse,
  Relationship,
  Role,
} from "./types";

export interface Adjacent {
  edgeId: string;
  nodeId: string;
  type: Relationship;
  /** Direction relative to the node that owns this adjacency entry. */
  outgoing: boolean;
  credits?: string[];
}

export interface GraphIndex {
  nodes: GraphNode[];
  edges: GraphEdge[];
  clusters: Cluster[];
  nodeById: Map<string, GraphNode>;
  entityById: Map<string, Entity>;
  edgeById: Map<string, GraphEdge>;
  adjacency: Map<string, Adjacent[]>;
  movies: Movie[];
  people: Person[];
  productionHouses: ProductionHouse[];
  franchises: Franchise[];
  idsByType: Map<EntityType, string[]>;
  idsByRole: Map<Role, string[]>;
  genres: string[];
  moviesByYear: Map<number, string[]>;
  /** For any entity, the films it is connected to — the spine of the timeline. */
  filmsByEntity: Map<string, string[]>;
  yearsByEntity: Map<string, number[]>;
  minYear: number;
  maxYear: number;
  maxDegree: number;
}

export function buildIndex(dataset: Dataset): GraphIndex {
  const { graph, movies, people, productionHouses, franchises } = dataset;

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const entityById = new Map<string, Entity>();
  for (const list of [movies, people, productionHouses, franchises] as Entity[][]) {
    for (const entity of list) entityById.set(entity.id, entity);
  }

  const edgeById = new Map<string, GraphEdge>();
  const adjacency = new Map<string, Adjacent[]>();
  const push = (from: string, entry: Adjacent) => {
    const list = adjacency.get(from);
    if (list) list.push(entry);
    else adjacency.set(from, [entry]);
  };
  for (const edge of graph.edges) {
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) continue;
    edgeById.set(edge.id, edge);
    push(edge.source, {
      edgeId: edge.id, nodeId: edge.target, type: edge.type,
      outgoing: true, credits: edge.credits,
    });
    push(edge.target, {
      edgeId: edge.id, nodeId: edge.source, type: edge.type,
      outgoing: false, credits: edge.credits,
    });
  }

  const idsByType = new Map<EntityType, string[]>();
  for (const node of graph.nodes) {
    const list = idsByType.get(node.type);
    if (list) list.push(node.id);
    else idsByType.set(node.type, [node.id]);
  }

  const idsByRole = new Map<Role, string[]>();
  for (const person of people) {
    for (const role of person.roles) {
      const list = idsByRole.get(role);
      if (list) list.push(person.id);
      else idsByRole.set(role, [person.id]);
    }
  }

  const moviesByYear = new Map<number, string[]>();
  const genreSet = new Set<string>();
  for (const movie of movies) {
    const list = moviesByYear.get(movie.year);
    if (list) list.push(movie.id);
    else moviesByYear.set(movie.year, [movie.id]);
    for (const genre of movie.genres) genreSet.add(genre);
  }

  // Every non-film entity resolves to the set of films it touches, which is what
  // both the timeline and the year filter operate on.
  const filmsByEntity = new Map<string, string[]>();
  const yearsByEntity = new Map<string, number[]>();
  for (const node of graph.nodes) {
    if (node.type === "movie") {
      filmsByEntity.set(node.id, [node.id]);
      yearsByEntity.set(node.id, [node.year ?? 0]);
      continue;
    }
    const films: string[] = [];
    for (const entry of adjacency.get(node.id) ?? []) {
      const neighbor = nodeById.get(entry.nodeId);
      if (neighbor?.type === "movie") films.push(neighbor.id);
    }
    filmsByEntity.set(node.id, films);
    yearsByEntity.set(
      node.id,
      [...new Set(films.map((id) => nodeById.get(id)?.year ?? 0))].sort((a, b) => a - b),
    );
  }

  const years = movies.map((m) => m.year);
  return {
    nodes: graph.nodes,
    edges: graph.edges,
    clusters: graph.clusters ?? [],
    nodeById,
    entityById,
    edgeById,
    adjacency,
    movies,
    people,
    productionHouses,
    franchises,
    idsByType,
    idsByRole,
    genres: [...genreSet].sort(),
    moviesByYear,
    filmsByEntity,
    yearsByEntity,
    minYear: Math.min(...years),
    maxYear: Math.max(...years),
    maxDegree: Math.max(...graph.nodes.map((n) => n.degree)),
  };
}

// ---------------------------------------------------------------------------
// Traversal
// ---------------------------------------------------------------------------

export function neighbors(index: GraphIndex, id: string): Adjacent[] {
  return index.adjacency.get(id) ?? [];
}

/** Node ids within `depth` hops, including the seeds themselves. */
export function neighborhood(
  index: GraphIndex,
  seeds: string[],
  depth: number,
  limitPerRing = 220,
): Set<string> {
  const seen = new Set<string>(seeds);
  let frontier = seeds;
  for (let d = 0; d < depth; d += 1) {
    const next: string[] = [];
    for (const id of frontier) {
      const entries = neighbors(index, id);
      // Hubs are ranked so a ring stays legible instead of dumping 400 nodes.
      const ranked = entries.length > limitPerRing
        ? [...entries].sort(
            (a, b) => (index.nodeById.get(b.nodeId)?.weight ?? 0) - (index.nodeById.get(a.nodeId)?.weight ?? 0),
          ).slice(0, limitPerRing)
        : entries;
      for (const entry of ranked) {
        if (seen.has(entry.nodeId)) continue;
        seen.add(entry.nodeId);
        next.push(entry.nodeId);
      }
    }
    frontier = next;
    if (!frontier.length) break;
  }
  return seen;
}

export interface PathStep {
  from: GraphNode;
  to: GraphNode;
  type: Relationship;
  edgeId: string;
  /** True when the relationship reads naturally from `from` to `to`. */
  forward: boolean;
  credits?: string[];
}

export interface PathResult {
  nodes: GraphNode[];
  steps: PathStep[];
  degrees: number;
}

/**
 * Shortest connection between two entities, via bidirectional breadth-first
 * search — the two frontiers meet in the middle, which on a graph this dense is
 * an order of magnitude less work than expanding from one end.
 */
export function shortestPath(
  index: GraphIndex,
  sourceId: string,
  targetId: string,
): PathResult | null {
  if (sourceId === targetId) return null;
  if (!index.nodeById.has(sourceId) || !index.nodeById.has(targetId)) return null;

  const forwardParent = new Map<string, { node: string; edgeId: string } | null>([[sourceId, null]]);
  const backwardParent = new Map<string, { node: string; edgeId: string } | null>([[targetId, null]]);
  let forwardFrontier = [sourceId];
  let backwardFrontier = [targetId];
  let meeting: string | null = null;

  const expand = (
    frontier: string[],
    parents: Map<string, { node: string; edgeId: string } | null>,
    otherParents: Map<string, { node: string; edgeId: string } | null>,
  ): string[] => {
    const next: string[] = [];
    for (const id of frontier) {
      for (const entry of neighbors(index, id)) {
        if (parents.has(entry.nodeId)) continue;
        parents.set(entry.nodeId, { node: id, edgeId: entry.edgeId });
        if (otherParents.has(entry.nodeId)) {
          meeting = entry.nodeId;
          return next;
        }
        next.push(entry.nodeId);
      }
    }
    return next;
  };

  // Six degrees is the promise; twelve hops is a hard stop for disconnected pairs.
  for (let depth = 0; depth < 12 && !meeting; depth += 1) {
    if (forwardFrontier.length <= backwardFrontier.length) {
      forwardFrontier = expand(forwardFrontier, forwardParent, backwardParent);
      if (!forwardFrontier.length && !meeting) return null;
    } else {
      backwardFrontier = expand(backwardFrontier, backwardParent, forwardParent);
      if (!backwardFrontier.length && !meeting) return null;
    }
  }
  if (!meeting) return null;

  const chain: Array<{ id: string; edgeId?: string }> = [];
  let cursor: string | null = meeting;
  while (cursor) {
    const parent = forwardParent.get(cursor);
    chain.unshift({ id: cursor, edgeId: parent?.edgeId });
    cursor = parent ? parent.node : null;
  }
  cursor = backwardParent.get(meeting)?.node ?? null;
  let edgeId = backwardParent.get(meeting)?.edgeId;
  while (cursor) {
    chain.push({ id: cursor, edgeId });
    const parent = backwardParent.get(cursor);
    edgeId = parent?.edgeId;
    cursor = parent ? parent.node : null;
  }

  const nodes = chain.map((link) => index.nodeById.get(link.id)!).filter(Boolean);
  const steps: PathStep[] = [];
  for (let i = 0; i < nodes.length - 1; i += 1) {
    const linkEdgeId = chain[i + 1].edgeId;
    const edge = linkEdgeId ? index.edgeById.get(linkEdgeId) : undefined;
    if (!edge) continue;
    steps.push({
      from: nodes[i],
      to: nodes[i + 1],
      type: edge.type,
      edgeId: edge.id,
      forward: edge.source === nodes[i].id,
      credits: edge.credits,
    });
  }
  return { nodes, steps, degrees: steps.length };
}

/** A few real, interesting pairs to seed Six Degrees with. */
export function suggestedPairs(index: GraphIndex): Array<[string, string]> {
  const pick = (name: string, type: EntityType): string | undefined =>
    index.nodes.find((n) => n.type === type && n.label === name)?.id;
  const candidates: Array<[string | undefined, string | undefined]> = [
    [pick("Amitabh Bachchan", "person"), pick("Alia Bhatt", "person")],
    [pick("Lata Mangeshkar", "person"), pick("Anurag Kashyap", "person")],
    [pick("Yash Raj Films", "production-house"), pick("Arijit Singh", "person")],
    [pick("Sholay", "movie"), pick("Gully Boy", "movie")],
    [pick("R. D. Burman", "person"), pick("A. R. Rahman", "person")],
    [pick("Rekha", "person"), pick("Ranveer Singh", "person")],
  ];
  return candidates.filter((pair): pair is [string, string] => Boolean(pair[0] && pair[1]));
}
