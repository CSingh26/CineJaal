import type {
  AdjacencyEntry,
  EntityType,
  GraphData,
  GraphIndex,
  GraphNode,
  NodeId,
  RelationshipType,
} from "./types";
import { compareStableStrings, decadeForYear, getEdgeRelationship } from "./types";
import type { AdjacencyDirection } from "./build-index";
import { getNodeDegree } from "./build-index";

export interface NeighborhoodOptions {
  maxDepth?: number;
  maxNodes?: number;
  direction?: AdjacencyDirection;
  relationships?: readonly RelationshipType[];
  entityTypes?: readonly EntityType[];
  allowedNodeIds?: ReadonlySet<NodeId> | readonly NodeId[];
  /** Prevent a single hub from consuming the entire node budget. */
  perNodeLimit?: number;
  /** Include every edge among selected nodes, not just BFS discovery edges. */
  includeInducedEdges?: boolean;
}

export interface NeighborhoodResult {
  nodeIds: readonly NodeId[];
  edgeIds: readonly string[];
  traversalEdgeIds: readonly string[];
  depthByNode: ReadonlyMap<NodeId, number>;
  truncated: boolean;
}

export interface InitialSelectionOptions {
  maxNodes?: number;
  maxDepth?: number;
  movieRootCount?: number;
  focusNodeId?: NodeId;
  yearRange?: { from?: number; to?: number; min?: number; max?: number };
  entityTypes?: readonly EntityType[];
  allowedNodeIds?: ReadonlySet<NodeId> | readonly NodeId[];
  relationships?: readonly RelationshipType[];
  perRootNeighborLimit?: number;
}

export interface InitialGraphSelection extends NeighborhoodResult {
  rootIds: readonly NodeId[];
}

const RELATIONSHIP_PRIORITY: Readonly<Record<string, number>> = {
  ACTED_IN: 0,
  DIRECTED: 1,
  COMPOSED_FOR: 2,
  SANG_FOR: 3,
  PRODUCED: 4,
  PART_OF_FRANCHISE: 5,
};

function asAllowedSet(
  values: ReadonlySet<NodeId> | readonly NodeId[] | undefined,
): ReadonlySet<NodeId> | undefined {
  if (!values) return undefined;
  return values instanceof Set ? values : new Set(values);
}

function nodeImportance(index: GraphIndex, node: GraphNode): number {
  const degree = getNodeDegree(index, node.id);
  const metadataImportance = Number(node.metadata?.importance ?? node.metadata?.score ?? 0);
  const safeMetadataImportance = Number.isFinite(metadataImportance)
    ? metadataImportance
    : 0;
  if (node.type !== "movie") return safeMetadataImportance * 100 + degree;

  const votes = Math.max(0, node.voteCount ?? 0);
  const rating = Math.max(0, node.rating ?? 0);
  return (
    safeMetadataImportance * 100
    + Math.log10(votes + 1) * 12
    + rating * 2
    + Math.min(degree, 30) * 0.25
  );
}

function compareNodePriority(
  index: GraphIndex,
  leftId: NodeId,
  rightId: NodeId,
): number {
  const left = index.nodeById.get(leftId);
  const right = index.nodeById.get(rightId);
  if (!left || !right) return compareStableStrings(leftId, rightId);
  return (
    nodeImportance(index, right) - nodeImportance(index, left)
    || compareStableStrings(leftId, rightId)
  );
}

function compareAdjacencyPriority(
  index: GraphIndex,
  left: AdjacencyEntry,
  right: AdjacencyEntry,
): number {
  return (
    (RELATIONSHIP_PRIORITY[left.relationship] ?? 99)
      - (RELATIONSHIP_PRIORITY[right.relationship] ?? 99)
    || compareNodePriority(index, left.neighborId, right.neighborId)
    || compareStableStrings(left.edgeId, right.edgeId)
  );
}

function entriesForDirection(
  index: GraphIndex,
  id: NodeId,
  direction: AdjacencyDirection,
): readonly AdjacencyEntry[] {
  if (direction === "outgoing") return index.outgoing.get(id) ?? [];
  if (direction === "incoming") return index.incoming.get(id) ?? [];
  return index.adjacency.get(id) ?? [];
}

/** Deterministic, budgeted multi-source BFS for focus and expansion actions. */
export function expandNeighborhood(
  index: GraphIndex,
  rootIds: NodeId | readonly NodeId[],
  options: NeighborhoodOptions = {},
): NeighborhoodResult {
  const maxDepth = Math.max(0, Math.trunc(options.maxDepth ?? 1));
  const maxNodes = Math.max(0, Math.trunc(options.maxNodes ?? 120));
  const perNodeLimit = Math.max(
    0,
    Math.trunc(options.perNodeLimit ?? Number.POSITIVE_INFINITY),
  );
  const direction = options.direction ?? "both";
  const includeInducedEdges = options.includeInducedEdges ?? true;
  const allowedNodeIds = asAllowedSet(options.allowedNodeIds);
  const allowedRelationships = options.relationships?.length
    ? new Set(options.relationships)
    : undefined;
  const allowedEntityTypes = options.entityTypes?.length
    ? new Set(options.entityTypes)
    : undefined;
  const roots = [...new Set(typeof rootIds === "string" ? [rootIds] : rootIds)]
    .filter((id) => index.nodeById.has(id))
    .sort(compareStableStrings);
  const selected: NodeId[] = [];
  const selectedSet = new Set<NodeId>();
  const depthByNode = new Map<NodeId, number>();
  const traversalEdges = new Set<string>();
  let truncated = roots.length > maxNodes;

  for (const root of roots.slice(0, maxNodes)) {
    selected.push(root);
    selectedSet.add(root);
    depthByNode.set(root, 0);
  }

  let cursor = 0;
  while (cursor < selected.length) {
    const current = selected[cursor++];
    const depth = depthByNode.get(current)!;
    if (depth >= maxDepth) continue;

    const candidates = entriesForDirection(index, current, direction)
      .filter((entry) => {
        if (allowedRelationships && !allowedRelationships.has(entry.relationship)) return false;
        if (allowedNodeIds && !allowedNodeIds.has(entry.neighborId)) return false;
        const neighbor = index.nodeById.get(entry.neighborId);
        return neighbor
          ? !allowedEntityTypes || allowedEntityTypes.has(neighbor.type)
          : false;
      })
      .sort((a, b) => compareAdjacencyPriority(index, a, b));

    if (candidates.length > perNodeLimit) truncated = true;
    let acceptedFromCurrent = 0;
    for (const entry of candidates) {
      if (acceptedFromCurrent >= perNodeLimit) break;
      if (selectedSet.has(entry.neighborId)) {
        if (includeInducedEdges) traversalEdges.add(entry.edgeId);
        continue;
      }
      if (selected.length >= maxNodes) {
        truncated = true;
        break;
      }
      selectedSet.add(entry.neighborId);
      selected.push(entry.neighborId);
      depthByNode.set(entry.neighborId, depth + 1);
      traversalEdges.add(entry.edgeId);
      acceptedFromCurrent += 1;
    }
  }

  let edgeIds: string[];
  if (includeInducedEdges) {
    edgeIds = index.data.edges
      .filter((edge) => {
        const relationship = getEdgeRelationship(edge);
        return (
          selectedSet.has(edge.source)
          && selectedSet.has(edge.target)
          && (!allowedRelationships || allowedRelationships.has(relationship))
        );
      })
      .map((edge) => edge.id)
      .sort(compareStableStrings);
  } else {
    edgeIds = [...traversalEdges].sort(compareStableStrings);
  }

  return {
    nodeIds: selected,
    edgeIds,
    traversalEdgeIds: [...traversalEdges].sort(compareStableStrings),
    depthByNode,
    truncated,
  };
}

function matchesYearRange(
  year: number,
  range: InitialSelectionOptions["yearRange"],
): boolean {
  if (!range) return true;
  const from = range.from ?? range.min ?? Number.NEGATIVE_INFINITY;
  const to = range.to ?? range.max ?? Number.POSITIVE_INFINITY;
  return year >= Math.min(from, to) && year <= Math.max(from, to);
}

function chooseStratifiedMovieRoots(
  index: GraphIndex,
  candidates: readonly NodeId[],
  count: number,
): NodeId[] {
  const groups = new Map<number, NodeId[]>();
  for (const id of candidates) {
    const movie = index.nodeById.get(id);
    if (movie?.type !== "movie") continue;
    const decade = decadeForYear(movie.year);
    const group = groups.get(decade);
    if (group) group.push(id);
    else groups.set(decade, [id]);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => compareNodePriority(index, a, b));
  }

  const decades = [...groups.keys()].sort((a, b) => a - b);
  const offsets = new Map(decades.map((decade) => [decade, 0]));
  const selected: NodeId[] = [];
  while (selected.length < count) {
    let added = false;
    for (const decade of decades) {
      const group = groups.get(decade)!;
      const offset = offsets.get(decade)!;
      if (offset >= group.length) continue;
      selected.push(group[offset]);
      offsets.set(decade, offset + 1);
      added = true;
      if (selected.length >= count) break;
    }
    if (!added) break;
  }
  return selected;
}

/**
 * Pick a compact initial slice without favoring only the newest or most
 * connected era. Movie roots are round-robined across decades, then expanded.
 */
export function selectInitialGraph(
  index: GraphIndex,
  options: InitialSelectionOptions = {},
): InitialGraphSelection {
  const maxNodes = Math.max(0, Math.trunc(options.maxNodes ?? 90));
  if (!maxNodes) {
    return {
      rootIds: [],
      nodeIds: [],
      edgeIds: [],
      traversalEdgeIds: [],
      depthByNode: new Map(),
      truncated: index.data.nodes.length > 0,
    };
  }

  if (options.focusNodeId && index.nodeById.has(options.focusNodeId)) {
    const result = expandNeighborhood(index, options.focusNodeId, {
      maxDepth: options.maxDepth ?? 2,
      maxNodes,
      relationships: options.relationships,
      entityTypes: options.entityTypes,
      allowedNodeIds: options.allowedNodeIds,
    });
    return { rootIds: [options.focusNodeId], ...result };
  }

  const allowedNodeIds = asAllowedSet(options.allowedNodeIds);
  const entityTypes = options.entityTypes?.length
    ? new Set(options.entityTypes)
    : undefined;
  const movieCandidates = (index.nodeIdsByType.get("movie") ?? [])
    .filter((id) => {
      if (allowedNodeIds && !allowedNodeIds.has(id)) return false;
      if (entityTypes && !entityTypes.has("movie")) return false;
      const movie = index.nodeById.get(id);
      return movie?.type === "movie" && matchesYearRange(movie.year, options.yearRange);
    });
  const defaultRootCount = Math.min(24, Math.max(1, Math.floor(maxNodes / 4)));
  const requestedRootCount = Math.max(
    1,
    Math.trunc(options.movieRootCount ?? defaultRootCount),
  );
  let rootIds = chooseStratifiedMovieRoots(
    index,
    movieCandidates,
    Math.min(maxNodes, requestedRootCount),
  );

  if (!rootIds.length) {
    rootIds = index.data.nodes
      .filter((node) => {
        if (allowedNodeIds && !allowedNodeIds.has(node.id)) return false;
        return !entityTypes || entityTypes.has(node.type);
      })
      .map((node) => node.id)
      .sort((a, b) => compareNodePriority(index, a, b))
      .slice(0, Math.min(maxNodes, requestedRootCount));
  }

  const availableForNeighbors = Math.max(0, maxNodes - rootIds.length);
  const balancedPerRootLimit = rootIds.length
    ? Math.max(1, Math.ceil(availableForNeighbors / rootIds.length))
    : 0;
  const result = expandNeighborhood(index, rootIds, {
    maxDepth: options.maxDepth ?? 1,
    maxNodes,
    relationships: options.relationships,
    entityTypes: options.entityTypes,
    allowedNodeIds: options.allowedNodeIds,
    perNodeLimit: options.perRootNeighborLimit ?? balancedPerRootLimit,
  });
  return { rootIds, ...result };
}

export function selectInitialNodeIds(
  index: GraphIndex,
  options: InitialSelectionOptions = {},
): readonly NodeId[] {
  return selectInitialGraph(index, options).nodeIds;
}

export function neighborhoodData(
  index: GraphIndex,
  neighborhood: Pick<NeighborhoodResult, "nodeIds" | "edgeIds">,
): GraphData {
  const nodeIds = new Set(neighborhood.nodeIds);
  const edgeIds = new Set(neighborhood.edgeIds);
  return {
    nodes: neighborhood.nodeIds
      .map((id) => index.nodeById.get(id))
      .filter((node): node is GraphNode => node !== undefined),
    edges: index.data.edges.filter(
      (edge) =>
        edgeIds.has(edge.id)
        && nodeIds.has(edge.source)
        && nodeIds.has(edge.target),
    ),
    ...(index.data.metadata ? { metadata: index.data.metadata } : {}),
  };
}
