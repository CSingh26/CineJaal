import type {
  GraphEdge,
  GraphIndex,
  GraphNode,
  NodeId,
  RelationshipType,
} from "./types";
import { compareStableStrings, getEdgeRelationship } from "./types";

export type PathDirection = "both" | "forward";

export interface ShortestPathOptions {
  /** `forward` respects source -> target; graph exploration usually uses `both`. */
  direction?: PathDirection;
  relationships?: readonly RelationshipType[];
  excludedRelationships?: readonly RelationshipType[];
  allowedNodeIds?: ReadonlySet<NodeId> | readonly NodeId[];
  blockedNodeIds?: ReadonlySet<NodeId> | readonly NodeId[];
  maxDepth?: number;
  maxVisited?: number;
  nodePredicate?: (node: GraphNode) => boolean;
  edgePredicate?: (edge: GraphEdge, from: NodeId, to: NodeId) => boolean;
}

export interface GraphPathStep {
  from: NodeId;
  to: NodeId;
  edgeId: string;
  relationship: RelationshipType;
  direction: "forward" | "reverse";
}

export interface GraphPath {
  startId: NodeId;
  endId: NodeId;
  nodeIds: readonly NodeId[];
  edgeIds: readonly string[];
  steps: readonly GraphPathStep[];
  length: number;
  visitedCount: number;
}

export type PathSearchStatus =
  | "found"
  | "not-found"
  | "invalid-endpoint"
  | "max-depth"
  | "visit-limit";

export interface PathSearchResult {
  status: PathSearchStatus;
  path: GraphPath | null;
  visitedCount: number;
}

interface ParentLink {
  nodeId: NodeId;
  edgeId: string;
}

function toSet<T>(
  values: ReadonlySet<T> | readonly T[] | undefined,
): ReadonlySet<T> | undefined {
  if (!values) return undefined;
  return values instanceof Set ? values : new Set(values);
}

function makePath(
  index: GraphIndex,
  startId: NodeId,
  endId: NodeId,
  meetId: NodeId,
  forwardParents: ReadonlyMap<NodeId, ParentLink>,
  backwardNext: ReadonlyMap<NodeId, ParentLink>,
  visitedCount: number,
): GraphPath {
  const leftNodes: NodeId[] = [meetId];
  const leftEdges: string[] = [];
  let cursor = meetId;
  while (cursor !== startId) {
    const parent = forwardParents.get(cursor);
    if (!parent) throw new Error(`Could not reconstruct path from ${startId} to ${meetId}`);
    leftNodes.unshift(parent.nodeId);
    leftEdges.unshift(parent.edgeId);
    cursor = parent.nodeId;
  }

  const nodeIds = [...leftNodes];
  const edgeIds = [...leftEdges];
  cursor = meetId;
  while (cursor !== endId) {
    const next = backwardNext.get(cursor);
    if (!next) throw new Error(`Could not reconstruct path from ${meetId} to ${endId}`);
    edgeIds.push(next.edgeId);
    nodeIds.push(next.nodeId);
    cursor = next.nodeId;
  }

  const steps: GraphPathStep[] = edgeIds.map((edgeId, indexInPath) => {
    const edge = index.edgeById.get(edgeId);
    if (!edge) throw new Error(`Path references unknown edge ${edgeId}`);
    const from = nodeIds[indexInPath];
    const to = nodeIds[indexInPath + 1];
    return {
      from,
      to,
      edgeId,
      relationship: getEdgeRelationship(edge),
      direction:
        edge.source === from && edge.target === to ? "forward" : "reverse",
    };
  });

  return {
    startId,
    endId,
    nodeIds,
    edgeIds,
    steps,
    length: edgeIds.length,
    visitedCount,
  };
}

/**
 * Bidirectional breadth-first search. It expands the smaller frontier while
 * preserving complete BFS layers, giving shortest unweighted paths with a
 * much smaller search surface on dense cast/film networks.
 */
export function findShortestPathDetailed(
  index: GraphIndex,
  startId: NodeId,
  endId: NodeId,
  options: ShortestPathOptions = {},
): PathSearchResult {
  const start = index.nodeById.get(startId);
  const end = index.nodeById.get(endId);
  if (!start || !end) {
    return { status: "invalid-endpoint", path: null, visitedCount: 0 };
  }

  const allowedNodeIds = toSet(options.allowedNodeIds);
  const blockedNodeIds = toSet(options.blockedNodeIds);
  const allowedRelationships = options.relationships?.length
    ? new Set(options.relationships)
    : undefined;
  const excludedRelationships = options.excludedRelationships?.length
    ? new Set(options.excludedRelationships)
    : undefined;
  const maxDepth = Math.max(
    0,
    Math.trunc(options.maxDepth ?? Number.POSITIVE_INFINITY),
  );
  const maxVisited = Math.max(1, Math.trunc(options.maxVisited ?? 50_000));
  const direction = options.direction ?? "both";

  const endpointAllowed = (node: GraphNode) =>
    (!allowedNodeIds || allowedNodeIds.has(node.id))
    && !blockedNodeIds?.has(node.id)
    && (!options.nodePredicate || options.nodePredicate(node));
  if (!endpointAllowed(start) || !endpointAllowed(end)) {
    return { status: "invalid-endpoint", path: null, visitedCount: 0 };
  }

  if (startId === endId) {
    const path: GraphPath = {
      startId,
      endId,
      nodeIds: [startId],
      edgeIds: [],
      steps: [],
      length: 0,
      visitedCount: 1,
    };
    return { status: "found", path, visitedCount: 1 };
  }
  if (maxVisited < 2) {
    return { status: "visit-limit", path: null, visitedCount: 1 };
  }

  const forwardDistances = new Map<NodeId, number>([[startId, 0]]);
  const backwardDistances = new Map<NodeId, number>([[endId, 0]]);
  const visitedNodeIds = new Set<NodeId>([startId, endId]);
  const forwardParents = new Map<NodeId, ParentLink>();
  const backwardNext = new Map<NodeId, ParentLink>();
  let forwardFrontier: NodeId[] = [startId];
  let backwardFrontier: NodeId[] = [endId];
  let forwardDepth = 0;
  let backwardDepth = 0;
  let bestMeet: NodeId | undefined;
  let bestLength = Number.POSITIVE_INFINITY;
  let depthLimited = false;

  const considerMeeting = (id: NodeId) => {
    const left = forwardDistances.get(id);
    const right = backwardDistances.get(id);
    if (left === undefined || right === undefined) return;
    const length = left + right;
    if (length > maxDepth) {
      depthLimited = true;
      return;
    }
    if (
      length < bestLength
      || (length === bestLength && bestMeet !== undefined && compareStableStrings(id, bestMeet) < 0)
      || (length === bestLength && bestMeet === undefined)
    ) {
      bestLength = length;
      bestMeet = id;
    }
  };

  const entryAllowed = (
    entry: { relationship: RelationshipType; edgeId: string; neighborId: NodeId },
    from: NodeId,
    expandingForward: boolean,
  ) => {
    if (allowedRelationships && !allowedRelationships.has(entry.relationship)) return false;
    if (excludedRelationships?.has(entry.relationship)) return false;
    const neighbor = index.nodeById.get(entry.neighborId);
    if (!neighbor || !endpointAllowed(neighbor)) return false;
    const edge = index.edgeById.get(entry.edgeId);
    if (!edge) return false;
    if (!options.edgePredicate) return true;
    return expandingForward
      ? options.edgePredicate(edge, from, entry.neighborId)
      : options.edgePredicate(edge, entry.neighborId, from);
  };

  while (forwardFrontier.length && backwardFrontier.length) {
    if (bestMeet !== undefined && bestLength <= forwardDepth + backwardDepth) {
      const count = visitedNodeIds.size;
      const path = makePath(
        index,
        startId,
        endId,
        bestMeet,
        forwardParents,
        backwardNext,
        count,
      );
      return { status: "found", path, visitedCount: count };
    }
    if (forwardDepth + backwardDepth >= maxDepth) {
      depthLimited = true;
      break;
    }

    const expandForward =
      forwardFrontier.length < backwardFrontier.length
      || (
        forwardFrontier.length === backwardFrontier.length
        && forwardDepth <= backwardDepth
      );
    const currentFrontier = expandForward ? forwardFrontier : backwardFrontier;
    const currentDepth = expandForward ? forwardDepth : backwardDepth;
    const ownDistances = expandForward ? forwardDistances : backwardDistances;
    const nextFrontier: NodeId[] = [];

    for (const current of currentFrontier) {
      const entries = direction === "both"
        ? index.adjacency.get(current) ?? []
        : expandForward
          ? index.outgoing.get(current) ?? []
          : index.incoming.get(current) ?? [];

      for (const entry of entries) {
        if (!entryAllowed(entry, current, expandForward)) continue;
        const nextDepth = currentDepth + 1;
        if (nextDepth > maxDepth) {
          depthLimited = true;
          continue;
        }
        if (!ownDistances.has(entry.neighborId)) {
          if (!visitedNodeIds.has(entry.neighborId) && visitedNodeIds.size >= maxVisited) {
            if (bestMeet !== undefined && bestLength <= forwardDepth + backwardDepth + 1) {
              const count = visitedNodeIds.size;
              const path = makePath(
                index,
                startId,
                endId,
                bestMeet,
                forwardParents,
                backwardNext,
                count,
              );
              return { status: "found", path, visitedCount: count };
            }
            return {
              status: "visit-limit",
              path: null,
              visitedCount: visitedNodeIds.size,
            };
          }
          ownDistances.set(entry.neighborId, nextDepth);
          visitedNodeIds.add(entry.neighborId);
          if (expandForward) {
            forwardParents.set(entry.neighborId, {
              nodeId: current,
              edgeId: entry.edgeId,
            });
          } else {
            backwardNext.set(entry.neighborId, {
              nodeId: current,
              edgeId: entry.edgeId,
            });
          }
          nextFrontier.push(entry.neighborId);
        }
        considerMeeting(entry.neighborId);
      }
    }

    const uniqueNext = [...new Set(nextFrontier)].sort(compareStableStrings);
    if (expandForward) {
      forwardFrontier = uniqueNext;
      forwardDepth = currentDepth + 1;
    } else {
      backwardFrontier = uniqueNext;
      backwardDepth = currentDepth + 1;
    }
  }

  const count = visitedNodeIds.size;
  if (bestMeet !== undefined) {
    const path = makePath(
      index,
      startId,
      endId,
      bestMeet,
      forwardParents,
      backwardNext,
      count,
    );
    return { status: "found", path, visitedCount: count };
  }
  return {
    status: depthLimited ? "max-depth" : "not-found",
    path: null,
    visitedCount: count,
  };
}

export function findShortestPath(
  index: GraphIndex,
  startId: NodeId,
  endId: NodeId,
  options: ShortestPathOptions = {},
): GraphPath | null {
  return findShortestPathDetailed(index, startId, endId, options).path;
}

export interface PathExplanationOptions {
  includeYears?: boolean;
}

export interface PathExplanation {
  summary: string;
  route: string;
  steps: readonly string[];
  narrative: string;
}

function displayLabel(node: GraphNode, includeYears: boolean): string {
  return includeYears && node.type === "movie"
    ? `${node.title} (${node.year})`
    : node.label;
}

function readableRelationship(value: string): string {
  return value
    .toLocaleLowerCase("en")
    .split("_")
    .filter(Boolean)
    .join(" ");
}

export function explainPathStep(
  index: GraphIndex,
  step: GraphPathStep,
  options: PathExplanationOptions = {},
): string {
  const fromNode = index.nodeById.get(step.from);
  const toNode = index.nodeById.get(step.to);
  if (!fromNode || !toNode) return `${step.from} connects to ${step.to}.`;
  const includeYears = options.includeYears ?? true;
  const from = displayLabel(fromNode, includeYears);
  const to = displayLabel(toNode, includeYears);

  switch (step.relationship) {
    case "ACTED_IN":
      return fromNode.type === "person"
        ? `${from} acted in ${to}.`
        : `${from} features ${to}.`;
    case "DIRECTED":
      return fromNode.type === "person"
        ? `${from} directed ${to}.`
        : `${from} was directed by ${to}.`;
    case "COMPOSED_FOR":
      return fromNode.type === "person"
        ? `${from} composed the music for ${to}.`
        : `${from}'s music was composed by ${to}.`;
    case "SANG_FOR":
      return fromNode.type === "person"
        ? `${from} sang for ${to}.`
        : `${from} features vocals by ${to}.`;
    case "PRODUCED":
      return fromNode.type === "production-house"
        ? `${from} produced ${to}.`
        : `${from} was produced by ${to}.`;
    case "PART_OF_FRANCHISE":
      return fromNode.type === "movie"
        ? `${from} is part of ${to}.`
        : `${from} includes ${to}.`;
    default:
      return `${from} is connected to ${to} through ${readableRelationship(step.relationship)}.`;
  }
}

export function explainPath(
  index: GraphIndex,
  path: GraphPath,
  options: PathExplanationOptions = {},
): PathExplanation {
  const includeYears = options.includeYears ?? true;
  const labels = path.nodeIds.map((id) => {
    const node = index.nodeById.get(id);
    return node ? displayLabel(node, includeYears) : id;
  });
  const start = labels[0] ?? path.startId;
  const end = labels.at(-1) ?? path.endId;
  const steps = path.steps.map((step) => explainPathStep(index, step, options));
  const summary = path.length === 0
    ? `${start} is the selected entity.`
    : `${start} and ${end} are connected in ${path.length} ${path.length === 1 ? "step" : "steps"}.`;
  return {
    summary,
    route: labels.join(" → "),
    steps,
    narrative: [summary, ...steps].join(" "),
  };
}
