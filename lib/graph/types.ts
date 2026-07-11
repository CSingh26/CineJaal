/** A stable, globally unique identifier inside a CineJaal graph. */
export type NodeId = string;

export const ENTITY_TYPES = [
  "movie",
  "person",
  "production-house",
  "franchise",
] as const;

export type EntityType = (typeof ENTITY_TYPES)[number];

export const CORE_PROFESSIONS = [
  "actor",
  "director",
  "music-director",
  "singer",
] as const;

export type CoreProfession = (typeof CORE_PROFESSIONS)[number];

/**
 * Core professions are strongly typed, while the open string tail lets the
 * dataset add credits such as writer or lyricist without duplicating people.
 */
export type Profession = CoreProfession | (string & {});

export const CORE_RELATIONSHIPS = [
  "ACTED_IN",
  "DIRECTED",
  "COMPOSED_FOR",
  "SANG_FOR",
  "PRODUCED",
  "PART_OF_FRANCHISE",
] as const;

export type CoreRelationship = (typeof CORE_RELATIONSHIPS)[number];

/** Unknown future credit types remain traversable and get a generic label. */
export type RelationshipType = CoreRelationship | (string & {});

export interface SourceReference {
  name: string;
  url?: string;
  license?: string;
  attribution?: string;
  retrievedAt?: string;
}

export interface BaseGraphNode {
  id: NodeId;
  type: EntityType;
  /** A common display field, regardless of the entity's concrete type. */
  label: string;
  aliases?: readonly string[];
  description?: string;
  image?: string;
  imdbId?: string;
  wikidataId?: string;
  sources?: readonly SourceReference[];
  metadata?: Readonly<Record<string, unknown>>;
}

export interface MovieNode extends BaseGraphNode {
  type: "movie";
  title: string;
  year: number;
  genres: readonly string[];
  originalTitle?: string;
  runtimeMinutes?: number;
  rating?: number;
  voteCount?: number;
  language?: string;
}

export interface PersonNode extends BaseGraphNode {
  type: "person";
  name: string;
  professions: readonly Profession[];
  birthYear?: number;
  deathYear?: number;
}

export interface ProductionHouseNode extends BaseGraphNode {
  type: "production-house";
  name: string;
  foundedYear?: number;
}

export interface FranchiseNode extends BaseGraphNode {
  type: "franchise";
  name: string;
  startYear?: number;
}

export type GraphNode =
  | MovieNode
  | PersonNode
  | ProductionHouseNode
  | FranchiseNode;

export interface GraphEdge {
  id: string;
  /** Canonical relationship field used by the bundled graph.json. */
  type: RelationshipType;
  source: NodeId;
  target: NodeId;
  label?: string;
  /** Character names, song titles, or other compact credit details. */
  credits?: readonly string[];
  order?: number;
  sources?: readonly SourceReference[];
  metadata?: Readonly<Record<string, unknown>>;
}

export type ActedInEdge = GraphEdge & { type: "ACTED_IN" };
export type DirectedEdge = GraphEdge & { type: "DIRECTED" };
export type ComposedForEdge = GraphEdge & { type: "COMPOSED_FOR" };
export type SangForEdge = GraphEdge & { type: "SANG_FOR" };
export type ProducedEdge = GraphEdge & { type: "PRODUCED" };
export type PartOfFranchiseEdge = GraphEdge & {
  type: "PART_OF_FRANCHISE";
};
export type CoreGraphEdge =
  | ActedInEdge
  | DirectedEdge
  | ComposedForEdge
  | SangForEdge
  | ProducedEdge
  | PartOfFranchiseEdge;

export interface GraphMetadata {
  title?: string;
  description?: string;
  generatedAt?: string;
  minYear?: number;
  maxYear?: number;
  sources?: readonly SourceReference[];
  [key: string]: unknown;
}

export interface GraphData {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  metadata?: Readonly<GraphMetadata>;
}

export interface AdjacencyEntry {
  edgeId: string;
  neighborId: NodeId;
  relationship: RelationshipType;
  /** Direction relative to the node whose adjacency list owns this entry. */
  direction: "outgoing" | "incoming";
}

export interface DanglingEdgeDiagnostic {
  edgeId: string;
  source: NodeId;
  target: NodeId;
  missing: readonly NodeId[];
}

export interface GraphIndexDiagnostics {
  duplicateNodeIds: readonly NodeId[];
  duplicateEdgeIds: readonly string[];
  danglingEdges: readonly DanglingEdgeDiagnostic[];
}

export interface GraphIndex {
  /** The validated/deduplicated data represented by this index. */
  data: GraphData;
  nodeById: ReadonlyMap<NodeId, GraphNode>;
  edgeById: ReadonlyMap<string, GraphEdge>;
  adjacency: ReadonlyMap<NodeId, readonly AdjacencyEntry[]>;
  outgoing: ReadonlyMap<NodeId, readonly AdjacencyEntry[]>;
  incoming: ReadonlyMap<NodeId, readonly AdjacencyEntry[]>;
  nodeIdsByType: ReadonlyMap<EntityType, readonly NodeId[]>;
  nodeIdsByLabel: ReadonlyMap<string, readonly NodeId[]>;
  personIdsByProfession: ReadonlyMap<string, readonly NodeId[]>;
  movieIdsByYear: ReadonlyMap<number, readonly NodeId[]>;
  movieIdsByDecade: ReadonlyMap<number, readonly NodeId[]>;
  movieIdsByGenre: ReadonlyMap<string, readonly NodeId[]>;
  movieIdsByEntity: ReadonlyMap<NodeId, readonly NodeId[]>;
  franchiseIdsByMovie: ReadonlyMap<NodeId, readonly NodeId[]>;
  productionHouseIdsByMovie: ReadonlyMap<NodeId, readonly NodeId[]>;
  movieIdsByFranchise: ReadonlyMap<NodeId, readonly NodeId[]>;
  movieIdsByProductionHouse: ReadonlyMap<NodeId, readonly NodeId[]>;
  diagnostics: GraphIndexDiagnostics;
}

export function isMovieNode(node: GraphNode | undefined): node is MovieNode {
  return node?.type === "movie";
}

export function isPersonNode(node: GraphNode | undefined): node is PersonNode {
  return node?.type === "person";
}

export function isProductionHouseNode(
  node: GraphNode | undefined,
): node is ProductionHouseNode {
  return node?.type === "production-house";
}

export function isFranchiseNode(
  node: GraphNode | undefined,
): node is FranchiseNode {
  return node?.type === "franchise";
}

export function decadeForYear(year: number): number {
  return Math.floor(year / 10) * 10;
}

/** Case/spacing-insensitive key used by all human-facing filters. */
export function normalizeLookupKey(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLocaleLowerCase("en")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-");
}

export function compareStableStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function getEdgeRelationship(edge: GraphEdge): RelationshipType {
  return edge.type;
}
