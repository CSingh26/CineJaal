export type NodeKind = "movie" | "person" | "production-house" | "franchise";

export type RelationType =
  | "ACTED_IN"
  | "DIRECTED"
  | "COMPOSED_FOR"
  | "SANG_FOR"
  | "PRODUCED"
  | "PART_OF_FRANCHISE";

export interface CineNode {
  id: string;
  label: string;
  kind: NodeKind;
  wikidataId?: string;
  imdbId?: string;
  originalTitle?: string;
  year?: number;
  runtime?: number;
  rating?: number;
  votes?: number;
  genres: string[];
  professions: string[];
  description?: string;
  degree?: number;
  raw: Record<string, unknown>;
}

export interface CineEdge {
  id: string;
  source: string;
  target: string;
  type: RelationType;
}

export interface CineGraph {
  nodes: CineNode[];
  edges: CineEdge[];
}

export interface GraphIndexes {
  nodeById: Map<string, CineNode>;
  edgesByNode: Map<string, CineEdge[]>;
  neighbors: Map<string, Set<string>>;
}

const VALID_RELATIONS = new Set<RelationType>([
  "ACTED_IN",
  "DIRECTED",
  "COMPOSED_FOR",
  "SANG_FOR",
  "PRODUCED",
  "PART_OF_FRANCHISE",
]);

export function normalizeKind(value: unknown, id = ""): NodeKind {
  const text = String(value || "").toLowerCase().replaceAll("_", "-");
  if (text.includes("movie") || text.includes("film") || id.startsWith("movie:")) {
    return "movie";
  }
  if (
    text.includes("studio") ||
    text.includes("production") ||
    text.includes("company") ||
    id.startsWith("studio:")
  ) {
    return "production-house";
  }
  if (
    text.includes("franchise") ||
    text.includes("series") ||
    id.startsWith("franchise:")
  ) {
    return "franchise";
  }
  return "person";
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return [...new Set(value.map(String).map((item) => item.trim()).filter(Boolean))];
  }
  if (typeof value === "string" && value.trim()) {
    return [...new Set(value.split(/[,|]/).map((item) => item.trim()).filter(Boolean))];
  }
  return [];
}

function numberOrUndefined(value: unknown): number | undefined {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

export function normalizeNode(input: unknown): CineNode | null {
  if (!input || typeof input !== "object") return null;
  const outer = input as Record<string, unknown>;
  const nested =
    outer.data && typeof outer.data === "object"
      ? (outer.data as Record<string, unknown>)
      : {};
  const record = { ...nested, ...outer };
  const id = String(record.id || record.wikidataId || "");
  if (!id) return null;
  const label = String(
    record.label ||
      record.name ||
      record.title ||
      record.primaryTitle ||
      record.originalTitle ||
      id,
  );
  const kind = normalizeKind(record.kind || record.type || record.entityType, id);
  const rawProfessions = [
    ...stringList(record.professions),
    ...stringList(record.roles),
    ...stringList(record.profession),
  ];
  return {
    id,
    label,
    kind,
    wikidataId: record.wikidataId ? String(record.wikidataId) : undefined,
    imdbId: record.imdbId ? String(record.imdbId) : undefined,
    originalTitle: record.originalTitle ? String(record.originalTitle) : undefined,
    year: numberOrUndefined(record.year || record.startYear || record.releaseYear),
    runtime: numberOrUndefined(record.runtime || record.runtimeMinutes),
    rating: numberOrUndefined(record.rating || record.averageRating),
    votes: numberOrUndefined(record.votes || record.numVotes || record.voteCount),
    genres: stringList(record.genres || record.genre),
    professions: [...new Set(rawProfessions.map(normalizeProfession))],
    description: record.description ? String(record.description) : undefined,
    raw: record,
  };
}

export function normalizeEdge(input: unknown, index: number): CineEdge | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const sourceValue =
    typeof record.source === "object" && record.source
      ? (record.source as Record<string, unknown>).id
      : record.source;
  const targetValue =
    typeof record.target === "object" && record.target
      ? (record.target as Record<string, unknown>).id
      : record.target;
  const source = String(sourceValue || "");
  const target = String(targetValue || "");
  const type = String(record.type || record.relation || record.label || "")
    .toUpperCase()
    .replaceAll(" ", "_") as RelationType;
  if (!source || !target || !VALID_RELATIONS.has(type)) return null;
  return {
    id: String(record.id || "edge:" + index + ":" + source + ":" + target),
    source,
    target,
    type,
  };
}

export function normalizeGraph(raw: unknown): CineGraph {
  const record =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const nodes = (Array.isArray(record.nodes) ? record.nodes : [])
    .map(normalizeNode)
    .filter((node): node is CineNode => Boolean(node));
  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = (Array.isArray(record.edges) ? record.edges : [])
    .map(normalizeEdge)
    .filter(
      (edge): edge is CineEdge =>
        Boolean(edge && nodeIds.has(edge.source) && nodeIds.has(edge.target)),
    );
  const degrees = new Map<string, number>();
  for (const edge of edges) {
    degrees.set(edge.source, (degrees.get(edge.source) || 0) + 1);
    degrees.set(edge.target, (degrees.get(edge.target) || 0) + 1);
  }
  return {
    nodes: nodes.map((node) => ({ ...node, degree: degrees.get(node.id) || 0 })),
    edges,
  };
}

export async function loadCineGraph(): Promise<CineGraph> {
  const paths = [
    "/data/graph.json",
    "/data/movies.json",
    "/data/people.json",
    "/data/production-houses.json",
    "/data/franchises.json",
    "/data/edges.json",
  ];
  const responses = await Promise.all(
    paths.map((path) => fetch(path, { cache: "force-cache" })),
  );
  if (!responses[0].ok) {
    throw new Error("The cinema archive could not be loaded.");
  }
  const [graphRaw, movies, people, houses, franchises, edges] = await Promise.all(
    responses.map((response) => response.json()),
  );
  const unwrap = (value: unknown, key: string): unknown[] => {
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object") {
      const candidate = (value as Record<string, unknown>)[key];
      return Array.isArray(candidate) ? candidate : [];
    }
    return [];
  };
  const graph = normalizeGraph(graphRaw);
  const enrichedNodes = [
    ...unwrap(movies, "movies"),
    ...unwrap(people, "people"),
    ...unwrap(houses, "productionHouses"),
    ...unwrap(franchises, "franchises"),
  ]
    .map(normalizeNode)
    .filter((node): node is CineNode => Boolean(node));
  if (graph.nodes.length && graph.edges.length) {
    const enrichedById = new Map(enrichedNodes.map((node) => [node.id, node]));
    return {
      nodes: graph.nodes.map((node) => {
        const enriched = enrichedById.get(node.id);
        return enriched
          ? {
              ...node,
              ...enriched,
              degree: node.degree,
              raw: { ...node.raw, ...enriched.raw },
            }
          : node;
      }),
      edges: graph.edges,
    };
  }
  if (responses.slice(1).some((response) => !response.ok)) {
    throw new Error("The cinema archive could not be loaded.");
  }
  return normalizeGraph({ nodes: enrichedNodes, edges: unwrap(edges, "edges") });
}

export function buildIndexes(graph: CineGraph): GraphIndexes {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const edgesByNode = new Map<string, CineEdge[]>();
  const neighbors = new Map<string, Set<string>>();
  for (const node of graph.nodes) {
    edgesByNode.set(node.id, []);
    neighbors.set(node.id, new Set());
  }
  for (const edge of graph.edges) {
    edgesByNode.get(edge.source)?.push(edge);
    edgesByNode.get(edge.target)?.push(edge);
    neighbors.get(edge.source)?.add(edge.target);
    neighbors.get(edge.target)?.add(edge.source);
  }
  return { nodeById, edgesByNode, neighbors };
}

export function normalizeProfession(value: string): string {
  const normalized = value.toLowerCase().replaceAll("_", " ").replaceAll("-", " ");
  if (normalized.includes("music") || normalized.includes("composer")) {
    return "Music director";
  }
  if (normalized.includes("sing")) return "Singer";
  if (normalized.includes("direct")) return "Director";
  if (normalized.includes("act")) return "Actor";
  return value.trim();
}

export function displayKind(node: CineNode): string {
  if (node.kind === "production-house") return "Production house";
  if (node.kind === "movie") return "Film";
  if (node.kind === "franchise") return "Franchise";
  return node.professions.length ? node.professions.join(" · ") : "Person";
}

export function relationLabel(type: RelationType): string {
  const labels: Record<RelationType, string> = {
    ACTED_IN: "acted in",
    DIRECTED: "directed",
    COMPOSED_FOR: "composed for",
    SANG_FOR: "sang for",
    PRODUCED: "produced",
    PART_OF_FRANCHISE: "belongs to",
  };
  return labels[type];
}

export function pathSentence(
  first: CineNode,
  second: CineNode,
  edge: CineEdge,
): string {
  let subject = first;
  let object = second;
  if (edge.source === second.id) {
    subject = second;
    object = first;
  }
  if (edge.type === "PART_OF_FRANCHISE" && subject.kind === "franchise") {
    return object.label + " belongs to " + subject.label;
  }
  if (edge.type === "PRODUCED" && subject.kind === "movie") {
    return object.label + " produced " + subject.label;
  }
  return subject.label + " " + relationLabel(edge.type) + " " + object.label;
}

export function shortestPath(
  source: string,
  target: string,
  indexes: GraphIndexes,
  maxDepth = 8,
): { nodeIds: string[]; edges: CineEdge[] } | null {
  if (source === target) return { nodeIds: [source], edges: [] };
  const queue: Array<{ id: string; path: string[]; pathEdges: CineEdge[] }> = [
    { id: source, path: [source], pathEdges: [] },
  ];
  const visited = new Set([source]);
  while (queue.length) {
    const current = queue.shift();
    if (!current || current.path.length > maxDepth + 1) continue;
    for (const edge of indexes.edgesByNode.get(current.id) || []) {
      const next = edge.source === current.id ? edge.target : edge.source;
      if (visited.has(next)) continue;
      const path = [...current.path, next];
      const pathEdges = [...current.pathEdges, edge];
      if (next === target) return { nodeIds: path, edges: pathEdges };
      visited.add(next);
      queue.push({ id: next, path, pathEdges });
    }
  }
  return null;
}

export function formatVotes(votes?: number): string {
  if (!votes) return "Unrated";
  return new Intl.NumberFormat("en-IN", {
    notation: votes > 9999 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(votes);
}

export function hashNumber(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function rankNode(node: CineNode): number {
  const voteSignal = Math.log10((node.votes || 0) + 1) * 18;
  const ratingSignal = (node.rating || 0) * 3;
  const relationSignal = Math.min(node.degree || 0, 80) * 2;
  const movieBoost = node.kind === "movie" ? 20 : 0;
  return voteSignal + ratingSignal + relationSignal + movieBoost;
}
