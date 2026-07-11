import type {
  AdjacencyEntry,
  DanglingEdgeDiagnostic,
  EntityType,
  GraphData,
  GraphEdge,
  GraphIndex,
  GraphNode,
  NodeId,
} from "./types";
import {
  ENTITY_TYPES,
  compareStableStrings,
  decadeForYear,
  getEdgeRelationship,
  normalizeLookupKey,
} from "./types";

export type DuplicatePolicy = "first" | "last" | "throw";
export type DanglingEdgePolicy = "ignore" | "throw";

export interface BuildGraphIndexOptions {
  duplicateNodes?: DuplicatePolicy;
  duplicateEdges?: DuplicatePolicy;
  danglingEdges?: DanglingEdgePolicy;
}

function addToSetMap<K>(map: Map<K, Set<string>>, key: K, value: string): void {
  const values = map.get(key);
  if (values) values.add(value);
  else map.set(key, new Set([value]));
}

function appendToArrayMap<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const values = map.get(key);
  if (values) values.push(value);
  else map.set(key, [value]);
}

function freezeSetMap<K>(
  map: ReadonlyMap<K, ReadonlySet<string>>,
): ReadonlyMap<K, readonly string[]> {
  const result = new Map<K, readonly string[]>();
  for (const [key, values] of map) {
    result.set(key, Object.freeze([...values].sort(compareStableStrings)));
  }
  return result;
}

function adjacencyComparator(a: AdjacencyEntry, b: AdjacencyEntry): number {
  return (
    compareStableStrings(a.neighborId, b.neighborId)
    || compareStableStrings(a.relationship, b.relationship)
    || compareStableStrings(a.edgeId, b.edgeId)
    || compareStableStrings(a.direction, b.direction)
  );
}

function freezeAdjacencyMap(
  map: ReadonlyMap<NodeId, readonly AdjacencyEntry[]>,
): ReadonlyMap<NodeId, readonly AdjacencyEntry[]> {
  const result = new Map<NodeId, readonly AdjacencyEntry[]>();
  for (const [id, entries] of map) {
    result.set(id, Object.freeze([...entries].sort(adjacencyComparator)));
  }
  return result;
}

function dedupeById<T extends { id: string }>(
  values: readonly T[],
  policy: DuplicatePolicy,
  kind: "node" | "edge",
): { values: T[]; duplicates: string[] } {
  const byId = new Map<string, T>();
  const order: string[] = [];
  const duplicates: string[] = [];

  for (const value of values) {
    if (byId.has(value.id)) {
      duplicates.push(value.id);
      if (policy === "throw") {
        throw new Error(`Duplicate ${kind} id: ${value.id}`);
      }
      if (policy === "last") byId.set(value.id, value);
      continue;
    }
    byId.set(value.id, value);
    order.push(value.id);
  }

  return {
    values: order.map((id) => byId.get(id)!),
    duplicates: [...new Set(duplicates)].sort(compareStableStrings),
  };
}

/**
 * Build all hot-path lookup structures in O(nodes + edges). The returned
 * adjacency arrays are pre-sorted so traversal results are deterministic.
 */
export function buildGraphIndex(
  graph: GraphData,
  options: BuildGraphIndexOptions = {},
): GraphIndex {
  const duplicateNodes = options.duplicateNodes ?? "first";
  const duplicateEdges = options.duplicateEdges ?? "first";
  const danglingEdges = options.danglingEdges ?? "ignore";

  const dedupedNodes = dedupeById(graph.nodes, duplicateNodes, "node");
  const dedupedEdges = dedupeById(graph.edges, duplicateEdges, "edge");
  const nodeById = new Map<NodeId, GraphNode>(
    dedupedNodes.values.map((node) => [node.id, node]),
  );
  const edgeById = new Map<string, GraphEdge>();
  const validEdges: GraphEdge[] = [];
  const danglingDiagnostics: DanglingEdgeDiagnostic[] = [];

  for (const edge of dedupedEdges.values) {
    const missing = [edge.source, edge.target].filter((id) => !nodeById.has(id));
    if (missing.length) {
      const diagnostic: DanglingEdgeDiagnostic = {
        edgeId: edge.id,
        source: edge.source,
        target: edge.target,
        missing,
      };
      if (danglingEdges === "throw") {
        throw new Error(
          `Edge ${edge.id} references missing node${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`,
        );
      }
      danglingDiagnostics.push(diagnostic);
      continue;
    }
    edgeById.set(edge.id, edge);
    validEdges.push(edge);
  }

  const adjacency = new Map<NodeId, AdjacencyEntry[]>();
  const outgoing = new Map<NodeId, AdjacencyEntry[]>();
  const incoming = new Map<NodeId, AdjacencyEntry[]>();
  const idsByType = new Map<EntityType, Set<string>>();
  const idsByLabel = new Map<string, Set<string>>();
  const personIdsByProfession = new Map<string, Set<string>>();
  const movieIdsByYear = new Map<number, Set<string>>();
  const movieIdsByDecade = new Map<number, Set<string>>();
  const movieIdsByGenre = new Map<string, Set<string>>();
  const movieIdsByEntity = new Map<NodeId, Set<string>>();
  const franchiseIdsByMovie = new Map<NodeId, Set<string>>();
  const productionHouseIdsByMovie = new Map<NodeId, Set<string>>();
  const movieIdsByFranchise = new Map<NodeId, Set<string>>();
  const movieIdsByProductionHouse = new Map<NodeId, Set<string>>();

  for (const type of ENTITY_TYPES) idsByType.set(type, new Set());
  for (const node of dedupedNodes.values) {
    adjacency.set(node.id, []);
    outgoing.set(node.id, []);
    incoming.set(node.id, []);
    movieIdsByEntity.set(node.id, new Set());
    addToSetMap(idsByType, node.type, node.id);
    addToSetMap(idsByLabel, normalizeLookupKey(node.label), node.id);
    for (const alias of node.aliases ?? []) {
      addToSetMap(idsByLabel, normalizeLookupKey(alias), node.id);
    }

    if (node.type === "movie") {
      addToSetMap(movieIdsByYear, node.year, node.id);
      addToSetMap(movieIdsByDecade, decadeForYear(node.year), node.id);
      addToSetMap(movieIdsByEntity, node.id, node.id);
      for (const genre of node.genres) {
        addToSetMap(movieIdsByGenre, normalizeLookupKey(genre), node.id);
      }
    } else if (node.type === "person") {
      for (const profession of node.professions) {
        addToSetMap(
          personIdsByProfession,
          normalizeLookupKey(profession),
          node.id,
        );
      }
    }
  }

  for (const edge of validEdges) {
    const relationship = getEdgeRelationship(edge);
    const sourceEntry: AdjacencyEntry = {
      edgeId: edge.id,
      neighborId: edge.target,
      relationship,
      direction: "outgoing",
    };
    const targetEntry: AdjacencyEntry = {
      edgeId: edge.id,
      neighborId: edge.source,
      relationship,
      direction: "incoming",
    };
    appendToArrayMap(adjacency, edge.source, sourceEntry);
    appendToArrayMap(adjacency, edge.target, targetEntry);
    appendToArrayMap(outgoing, edge.source, sourceEntry);
    appendToArrayMap(incoming, edge.target, targetEntry);

    const sourceNode = nodeById.get(edge.source)!;
    const targetNode = nodeById.get(edge.target)!;
    const movieNode = sourceNode.type === "movie"
      ? sourceNode
      : targetNode.type === "movie"
        ? targetNode
        : undefined;
    const otherNode = movieNode
      ? sourceNode.id === movieNode.id
        ? targetNode
        : sourceNode
      : undefined;

    if (movieNode && otherNode) {
      addToSetMap(movieIdsByEntity, otherNode.id, movieNode.id);
    }

    if (relationship === "PART_OF_FRANCHISE" && movieNode) {
      const franchise = sourceNode.type === "franchise"
        ? sourceNode
        : targetNode.type === "franchise"
          ? targetNode
          : undefined;
      if (franchise) {
        addToSetMap(franchiseIdsByMovie, movieNode.id, franchise.id);
        addToSetMap(movieIdsByFranchise, franchise.id, movieNode.id);
      }
    }

    if (relationship === "PRODUCED" && movieNode) {
      const productionHouse = sourceNode.type === "production-house"
        ? sourceNode
        : targetNode.type === "production-house"
          ? targetNode
          : undefined;
      if (productionHouse) {
        addToSetMap(productionHouseIdsByMovie, movieNode.id, productionHouse.id);
        addToSetMap(movieIdsByProductionHouse, productionHouse.id, movieNode.id);
      }
    }
  }

  return {
    data: {
      nodes: dedupedNodes.values,
      edges: validEdges,
      ...(graph.metadata ? { metadata: graph.metadata } : {}),
    },
    nodeById,
    edgeById,
    adjacency: freezeAdjacencyMap(adjacency),
    outgoing: freezeAdjacencyMap(outgoing),
    incoming: freezeAdjacencyMap(incoming),
    nodeIdsByType: freezeSetMap(idsByType),
    nodeIdsByLabel: freezeSetMap(idsByLabel),
    personIdsByProfession: freezeSetMap(personIdsByProfession),
    movieIdsByYear: freezeSetMap(movieIdsByYear),
    movieIdsByDecade: freezeSetMap(movieIdsByDecade),
    movieIdsByGenre: freezeSetMap(movieIdsByGenre),
    movieIdsByEntity: freezeSetMap(movieIdsByEntity),
    franchiseIdsByMovie: freezeSetMap(franchiseIdsByMovie),
    productionHouseIdsByMovie: freezeSetMap(productionHouseIdsByMovie),
    movieIdsByFranchise: freezeSetMap(movieIdsByFranchise),
    movieIdsByProductionHouse: freezeSetMap(movieIdsByProductionHouse),
    diagnostics: {
      duplicateNodeIds: dedupedNodes.duplicates,
      duplicateEdgeIds: dedupedEdges.duplicates,
      danglingEdges: danglingDiagnostics,
    },
  };
}

export type AdjacencyDirection = "both" | "outgoing" | "incoming";

export function getAdjacentEntries(
  index: GraphIndex,
  nodeId: NodeId,
  direction: AdjacencyDirection = "both",
): readonly AdjacencyEntry[] {
  if (direction === "outgoing") return index.outgoing.get(nodeId) ?? [];
  if (direction === "incoming") return index.incoming.get(nodeId) ?? [];
  return index.adjacency.get(nodeId) ?? [];
}

export function getAssociatedMovieIds(
  index: GraphIndex,
  nodeId: NodeId,
): readonly NodeId[] {
  return index.movieIdsByEntity.get(nodeId) ?? [];
}

export function getNodeDegree(index: GraphIndex, nodeId: NodeId): number {
  return index.adjacency.get(nodeId)?.length ?? 0;
}

export function resolveNodeIdsByLabel(
  index: GraphIndex,
  label: string,
): readonly NodeId[] {
  return index.nodeIdsByLabel.get(normalizeLookupKey(label)) ?? [];
}
