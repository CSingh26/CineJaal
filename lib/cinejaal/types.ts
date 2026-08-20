/** Domain model for the CineJaal Hindi-cinema knowledge graph. */

export const ENTITY_TYPES = ["movie", "person", "production-house", "franchise"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

/**
 * A person is one node. Roles are facets of that node, never separate entities,
 * so Kishore Kumar is a single person who both acted and sang.
 */
export const ROLES = ["actor", "director", "music-director", "singer"] as const;
export type Role = (typeof ROLES)[number];

export const RELATIONSHIPS = [
  "ACTED_IN",
  "DIRECTED",
  "COMPOSED_FOR",
  "SANG_FOR",
  "PRODUCED",
  "PART_OF_FRANCHISE",
] as const;
export type Relationship = (typeof RELATIONSHIPS)[number];

export interface CommonsImage {
  thumb: string;
  large?: string;
  file: string;
  page: string;
}

export interface Song {
  title: string;
  singerIds: string[];
}

export interface Movie {
  id: string;
  entityType: "movie";
  wikidataId: string;
  imdbId: string;
  title: string;
  originalTitle?: string;
  year: number;
  decade: number;
  runtimeMinutes?: number | null;
  genres: string[];
  rating?: number | null;
  voteCount?: number | null;
  notabilityScore?: number;
  description?: string;
  budget?: number;
  gross?: number;
  castIds: string[];
  directorIds: string[];
  musicDirectorIds: string[];
  singerIds: string[];
  productionHouseIds: string[];
  franchiseIds: string[];
  songs?: Song[];
  sourceUrls: Record<string, string>;
}

export interface Person {
  id: string;
  entityType: "person";
  wikidataId: string;
  imdbId?: string;
  name: string;
  description?: string;
  roles: Role[];
  roleCounts?: Partial<Record<Role, number>>;
  isCollective?: boolean;
  birthYear?: number;
  deathYear?: number;
  creditCount?: number;
  firstYear?: number;
  lastYear?: number;
  topGenres?: string[];
  peakDecade?: number | null;
  image?: CommonsImage;
  sourceUrls: Record<string, string>;
}

export interface ProductionHouse {
  id: string;
  entityType: "production-house";
  wikidataId: string;
  name: string;
  description?: string;
  foundedYear?: number;
  filmCount?: number;
  firstYear?: number;
  lastYear?: number;
  topGenres?: string[];
  image?: CommonsImage;
  sourceUrls: Record<string, string>;
}

export interface Franchise {
  id: string;
  entityType: "franchise";
  wikidataId: string;
  name: string;
  description?: string;
  startYear: number;
  endYear: number;
  filmCount: number;
  movieIds: string[];
  sourceUrls: Record<string, string>;
}

export type Entity = Movie | Person | ProductionHouse | Franchise;

export interface GraphEdge {
  id: string;
  type: Relationship;
  source: string;
  target: string;
  /** Song titles for SANG_FOR, character names where known. */
  credits?: string[];
}

/** The compact node record the canvas renders; heavy fields live in the entity files. */
export interface GraphNode {
  id: string;
  type: EntityType;
  label: string;
  degree: number;
  /** Baked ForceAtlas2 coordinates, centred on a 2000-unit extent. */
  x: number;
  y: number;
  community: number;
  /** Weighted degree, 0–1, drives node size and the core-graph cut. */
  weight: number;
  strength: number;
  year?: number;
  decade?: number;
  genres?: string[];
  rating?: number | null;
  voteCount?: number | null;
  roles?: Role[];
  firstYear?: number;
  lastYear?: number;
  peakDecade?: number | null;
  hasImage?: boolean;
}

export interface Cluster {
  id: number;
  size: number;
  filmCount: number;
  label: string;
  anchors: string[];
  medianYear: number | null;
  /** Island radius in layout units; the canvas scales its name to match. */
  radius: number;
  x: number;
  y: number;
}

export interface DatasetSource {
  name: string;
  url: string;
  license: string;
  usage: string;
  attribution: string;
}

export interface DatasetMetadata {
  schemaVersion: string;
  dataset: string;
  tagline: string;
  generatedAt: string;
  coverage: {
    startYear: number;
    endYear: number;
    movieCount: number;
    peopleCount: number;
    productionHouseCount: number;
    franchiseCount: number;
    nodeCount: number;
    edgeCount: number;
    decadeCounts: Record<string, number>;
    edgeCounts: Record<string, number>;
    personRoleCounts: Record<string, number>;
    songCount: number;
    filmsWithProductionHouse: number;
    filmsWithSingers: number;
    filmsInFranchise: number;
    peopleWithPortrait: number;
  };
  selection: Record<string, unknown>;
  sources: DatasetSource[];
  caveats: string[];
}

export interface GraphPayload {
  schemaVersion: string;
  generatedAt: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  clusters: Cluster[];
  layout: { algorithm: string; iterations: number; extent: number; generatedAt: string };
}

/** Everything the client needs, assembled once on the server. */
export interface Dataset {
  graph: GraphPayload;
  movies: Movie[];
  people: Person[];
  productionHouses: ProductionHouse[];
  franchises: Franchise[];
  metadata: DatasetMetadata;
}

export const RELATIONSHIP_LABEL: Record<Relationship, string> = {
  ACTED_IN: "acted in",
  DIRECTED: "directed",
  COMPOSED_FOR: "composed the music for",
  SANG_FOR: "sang for",
  PRODUCED: "produced",
  PART_OF_FRANCHISE: "is part of",
};

export const RELATIONSHIP_SHORT: Record<Relationship, string> = {
  ACTED_IN: "acted in",
  DIRECTED: "directed",
  COMPOSED_FOR: "scored",
  SANG_FOR: "sang for",
  PRODUCED: "produced",
  PART_OF_FRANCHISE: "part of",
};

export const ROLE_LABEL: Record<Role, string> = {
  actor: "Actor",
  director: "Director",
  "music-director": "Music director",
  singer: "Playback singer",
};

export const ENTITY_LABEL: Record<EntityType, string> = {
  movie: "Film",
  person: "Person",
  "production-house": "Production house",
  franchise: "Franchise",
};

/** Plural forms, used wherever a type names a set rather than one entity. */
export const ENTITY_LABEL_PLURAL: Record<EntityType, string> = {
  movie: "Films",
  person: "People",
  "production-house": "Production houses",
  franchise: "Franchises",
};

export function isMovie(entity: Entity | undefined): entity is Movie {
  return entity?.entityType === "movie";
}
export function isPerson(entity: Entity | undefined): entity is Person {
  return entity?.entityType === "person";
}
export function isProductionHouse(entity: Entity | undefined): entity is ProductionHouse {
  return entity?.entityType === "production-house";
}
export function isFranchise(entity: Entity | undefined): entity is Franchise {
  return entity?.entityType === "franchise";
}
