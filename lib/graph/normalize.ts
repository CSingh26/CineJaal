import type {
  EntityType,
  FranchiseNode,
  GraphData,
  GraphEdge,
  GraphMetadata,
  GraphNode,
  MovieNode,
  PersonNode,
  ProductionHouseNode,
  Profession,
  RelationshipType,
  SourceReference,
} from "./types";
import { normalizeLookupKey } from "./types";

type UnknownRecord = Record<string, unknown>;

export interface NormalizeGraphOptions {
  /** Throw on invalid records instead of retaining the usable portion. */
  strict?: boolean;
  /** Keep non-core relationship names after canonicalizing their spelling. */
  keepUnknownRelationships?: boolean;
}

export interface NormalizeGraphDiagnostics {
  invalidNodes: readonly string[];
  invalidEdges: readonly string[];
  duplicateNodeIds: readonly string[];
  duplicateEdges: readonly string[];
  generatedNodeIds: readonly string[];
  flippedEdgeIds: readonly string[];
}

export interface NormalizeGraphResult {
  data: GraphData;
  diagnostics: NormalizeGraphDiagnostics;
}

interface RawNodeCandidate {
  value: unknown;
  hintedType?: EntityType;
  fallbackId?: string;
}

interface RawEdgeCandidate {
  value: unknown;
  fallbackId?: string;
}

interface MutableDiagnostics {
  invalidNodes: string[];
  invalidEdges: string[];
  duplicateNodeIds: string[];
  duplicateEdges: string[];
  generatedNodeIds: string[];
  flippedEdgeIds: string[];
}

const ENTITY_TYPE_ALIASES: Readonly<Record<string, EntityType>> = {
  movie: "movie",
  movies: "movie",
  film: "movie",
  films: "movie",
  title: "movie",
  person: "person",
  people: "person",
  actor: "person",
  actress: "person",
  director: "person",
  singer: "person",
  composer: "person",
  "music-director": "person",
  "production-house": "production-house",
  "production-houses": "production-house",
  "production-company": "production-house",
  "production-companies": "production-house",
  studio: "production-house",
  studios: "production-house",
  franchise: "franchise",
  franchises: "franchise",
  series: "franchise",
};

const RELATIONSHIP_ALIASES: Readonly<Record<string, RelationshipType>> = {
  ACTED: "ACTED_IN",
  ACTED_IN: "ACTED_IN",
  ACTEDIN: "ACTED_IN",
  ACTOR: "ACTED_IN",
  ACTRESS: "ACTED_IN",
  CAST: "ACTED_IN",
  CAST_MEMBER: "ACTED_IN",
  FEATURED_IN: "ACTED_IN",
  STARRED_IN: "ACTED_IN",
  DIRECTED: "DIRECTED",
  DIRECTED_BY: "DIRECTED",
  DIRECTOR: "DIRECTED",
  DIRECTOR_OF: "DIRECTED",
  COMPOSED: "COMPOSED_FOR",
  COMPOSED_FOR: "COMPOSED_FOR",
  COMPOSER: "COMPOSED_FOR",
  MUSIC: "COMPOSED_FOR",
  MUSIC_BY: "COMPOSED_FOR",
  MUSIC_DIRECTOR: "COMPOSED_FOR",
  SANG: "SANG_FOR",
  SANG_FOR: "SANG_FOR",
  SINGER: "SANG_FOR",
  VOCALS: "SANG_FOR",
  PLAYBACK_SINGER: "SANG_FOR",
  PRODUCED: "PRODUCED",
  PRODUCED_BY: "PRODUCED",
  PRODUCER: "PRODUCED",
  PRODUCTION: "PRODUCED",
  PART_OF: "PART_OF_FRANCHISE",
  PART_OF_FRANCHISE: "PART_OF_FRANCHISE",
  BELONGS_TO_FRANCHISE: "PART_OF_FRANCHISE",
  FRANCHISE: "PART_OF_FRANCHISE",
  IN_FRANCHISE: "PART_OF_FRANCHISE",
};

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function flattenRecord(value: unknown): UnknownRecord | undefined {
  if (!isRecord(value)) return undefined;

  const attributes = isRecord(value.attributes) ? value.attributes : {};
  const data = isRecord(value.data) ? value.data : {};
  return { ...data, ...attributes, ...value };
}

function firstValue(record: UnknownRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed && trimmed !== "\\N" ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && value !== "\\N") {
    const parsed = Number(value.replace(/,/g, ""));
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asYear(value: unknown): number | undefined {
  const direct = asNumber(value);
  if (direct !== undefined) {
    const year = Math.trunc(direct);
    if (year >= 1800 && year <= 2200) return year;
  }

  const stringValue = asString(value);
  const match = stringValue?.match(/(?:^|\D)(18\d{2}|19\d{2}|20\d{2}|21\d{2})(?:\D|$)/);
  return match ? Number(match[1]) : undefined;
}

function asStringList(value: unknown): string[] {
  const rawValues = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,|;]/)
      : value === undefined || value === null
        ? []
        : [value];

  const values: string[] = [];
  for (const item of rawValues) {
    const text = asString(
      isRecord(item)
        ? firstValue(item, ["name", "label", "title", "value", "id"])
        : item,
    );
    if (text && !values.includes(text)) values.push(text);
  }
  return values;
}

function asSources(value: unknown): SourceReference[] | undefined {
  const raw = Array.isArray(value) ? value : value === undefined ? [] : [value];
  const sources: SourceReference[] = [];

  for (const item of raw) {
    if (typeof item === "string") {
      sources.push({ name: item });
      continue;
    }
    if (!isRecord(item)) continue;
    const name = asString(firstValue(item, ["name", "source", "label", "title"]));
    if (!name) continue;
    sources.push({
      name,
      url: asString(firstValue(item, ["url", "href"])),
      license: asString(item.license),
      attribution: asString(item.attribution),
      retrievedAt: asString(firstValue(item, ["retrievedAt", "retrieved_at"])),
    });
  }

  return sources.length ? sources : undefined;
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function slugify(value: string): string {
  const slug = normalizeLookupKey(value)
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || "entity";
}

function normalizeEntityType(value: unknown): EntityType | undefined {
  const text = asString(value);
  return text ? ENTITY_TYPE_ALIASES[normalizeLookupKey(text)] : undefined;
}

export function normalizeProfession(value: string): Profession {
  const key = normalizeLookupKey(value);
  if (["actor", "actress", "acting", "cast", "performer"].includes(key)) {
    return "actor";
  }
  if (["director", "film-director", "directing"].includes(key)) {
    return "director";
  }
  if (
    [
      "music-director",
      "composer",
      "music-composer",
      "film-composer",
      "music-direction",
    ].includes(key)
  ) {
    return "music-director";
  }
  if (["singer", "playback-singer", "vocalist", "vocals"].includes(key)) {
    return "singer";
  }
  return key;
}

export function normalizeRelationship(
  value: unknown,
  keepUnknown = true,
): RelationshipType | undefined {
  const text = asString(value);
  if (!text) return undefined;
  const key = text
    .trim()
    .replace(/([a-z\d])([A-Z])/g, "$1_$2")
    .replace(/[^a-zA-Z\d]+/g, "_")
    .replace(/^_|_$/g, "")
    .toUpperCase();
  return RELATIONSHIP_ALIASES[key] ?? (keepUnknown && key ? key : undefined);
}

function inferEntityType(record: UnknownRecord, fallbackId?: string): EntityType | undefined {
  const explicit = normalizeEntityType(
    firstValue(record, ["entityType", "entity_type", "nodeType", "node_type", "kind", "category", "type"]),
  );
  if (explicit) return explicit;

  const id = asString(firstValue(record, ["id", "key", "nodeId", "node_id"])) ?? fallbackId;
  const idPrefix = id ? normalizeLookupKey(id).split(/[:-]/)[0] : undefined;
  if (idPrefix && ENTITY_TYPE_ALIASES[idPrefix]) return ENTITY_TYPE_ALIASES[idPrefix];

  if (firstValue(record, ["professions", "profession", "roles", "primaryProfession"])) {
    return "person";
  }
  if (firstValue(record, ["year", "releaseYear", "release_year", "startYear"]) && firstValue(record, ["title", "primaryTitle", "originalTitle"])) {
    return "movie";
  }
  return undefined;
}

function commonNodeFields(record: UnknownRecord, label: string) {
  const aliases = asStringList(firstValue(record, ["aliases", "alternateNames", "alternate_names", "aka"]));
  const metadata = isRecord(record.metadata) ? record.metadata : undefined;
  const explicitWikidataId = asString(firstValue(record, ["wikidataId", "wikidata_id", "qid"]));
  const nodeId = asString(firstValue(record, ["id", "key", "nodeId", "node_id"]));
  const inferredWikidataId = nodeId?.match(/(?:^|:)(Q\d+)$/i)?.[1]?.toUpperCase();
  return {
    label,
    aliases: aliases.length ? aliases : undefined,
    description: asString(firstValue(record, ["description", "summary", "bio", "overview"])),
    image: asString(firstValue(record, ["image", "imageUrl", "image_url", "poster", "posterUrl", "photo"])),
    imdbId: asString(firstValue(record, ["imdbId", "imdb_id", "nconst", "tconst"])),
    wikidataId: explicitWikidataId ?? inferredWikidataId,
    sources: asSources(firstValue(record, ["sources", "source"])),
    metadata,
  };
}

function normalizeNode(
  candidate: RawNodeCandidate,
): { node: GraphNode; generatedId: boolean } | undefined {
  const record = flattenRecord(candidate.value);
  if (!record) return undefined;

  const type = candidate.hintedType ?? inferEntityType(record, candidate.fallbackId);
  if (!type) return undefined;

  const label = asString(
    firstValue(record, ["label", "title", "name", "primaryTitle", "primary_title", "displayName"]),
  );
  if (!label) return undefined;

  const explicitId = asString(
    firstValue(record, ["id", "key", "nodeId", "node_id", "uid"]),
  ) ?? candidate.fallbackId;
  const externalId = asString(
    firstValue(record, ["imdbId", "imdb_id", "nconst", "tconst", "wikidataId", "wikidata_id", "qid", "slug"]),
  );
  const id = explicitId ?? externalId ?? `${type}:${slugify(label)}`;
  const generatedId = !explicitId && !externalId;
  const common = commonNodeFields(record, label);

  if (type === "movie") {
    const title = asString(firstValue(record, ["title", "primaryTitle", "primary_title", "name", "label"])) ?? label;
    const year = asYear(
      firstValue(record, ["year", "releaseYear", "release_year", "startYear", "start_year", "releaseDate", "release_date"]),
    );
    if (year === undefined) return undefined;
    const genres = uniqueStrings(asStringList(firstValue(record, ["genres", "genre"])))
      .filter((genre) => genre.toLocaleLowerCase("en") !== "n/a");
    const movie: MovieNode = {
      id,
      type,
      ...common,
      title,
      year,
      genres,
      originalTitle: asString(firstValue(record, ["originalTitle", "original_title"])),
      runtimeMinutes: asNumber(firstValue(record, ["runtimeMinutes", "runtime_minutes", "runtime"])),
      rating: asNumber(firstValue(record, ["rating", "averageRating", "average_rating", "imdbRating"])),
      voteCount: asNumber(firstValue(record, ["voteCount", "vote_count", "numVotes", "num_votes", "votes"])),
      language: asString(firstValue(record, ["language", "primaryLanguage", "primary_language"])),
    };
    return { node: movie, generatedId };
  }

  if (type === "person") {
    let rawProfessions = asStringList(
      firstValue(record, ["professions", "profession", "roles", "primaryProfession", "primary_profession"]),
    );
    if (!rawProfessions.length) {
      const roleFromType = normalizeLookupKey(
        asString(firstValue(record, ["type", "kind", "category"])) ?? "",
      );
      if (["actor", "actress", "director", "singer", "composer", "music-director"].includes(roleFromType)) {
        rawProfessions = [roleFromType];
      }
    }
    const professions = uniqueStrings(rawProfessions.map(normalizeProfession));
    const person: PersonNode = {
      id,
      type,
      ...common,
      name: asString(firstValue(record, ["name", "primaryName", "primary_name", "label"])) ?? label,
      professions,
      birthYear: asYear(firstValue(record, ["birthYear", "birth_year", "birthDate", "birth_date"])),
      deathYear: asYear(firstValue(record, ["deathYear", "death_year", "deathDate", "death_date"])),
    };
    return { node: person, generatedId };
  }

  if (type === "production-house") {
    const productionHouse: ProductionHouseNode = {
      id,
      type,
      ...common,
      name: asString(firstValue(record, ["name", "title", "label"])) ?? label,
      foundedYear: asYear(firstValue(record, ["foundedYear", "founded_year", "founded"])),
    };
    return { node: productionHouse, generatedId };
  }

  const franchise: FranchiseNode = {
    id,
    type: "franchise",
    ...common,
    name: asString(firstValue(record, ["name", "title", "label"])) ?? label,
    startYear: asYear(firstValue(record, ["startYear", "start_year", "year"])),
  };
  return { node: franchise, generatedId };
}

function mergeSources(
  left: readonly SourceReference[] | undefined,
  right: readonly SourceReference[] | undefined,
): readonly SourceReference[] | undefined {
  if (!left?.length) return right;
  if (!right?.length) return left;
  const seen = new Set<string>();
  return [...left, ...right].filter((source) => {
    const key = `${source.name}\u0000${source.url ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function mergeNodes(left: GraphNode, right: GraphNode): GraphNode {
  if (left.type !== right.type) return left;
  const common = {
    ...left,
    aliases: uniqueStrings([...(left.aliases ?? []), ...(right.aliases ?? [])]),
    sources: mergeSources(left.sources, right.sources),
    metadata: { ...(right.metadata ?? {}), ...(left.metadata ?? {}) },
  };

  if (left.type === "movie" && right.type === "movie") {
    return {
      ...right,
      ...common,
      type: "movie",
      title: left.title,
      year: left.year,
      genres: uniqueStrings([...left.genres, ...right.genres]),
      voteCount: Math.max(left.voteCount ?? 0, right.voteCount ?? 0) || undefined,
      rating: left.rating ?? right.rating,
    };
  }
  if (left.type === "person" && right.type === "person") {
    return {
      ...right,
      ...common,
      type: "person",
      name: left.name,
      professions: uniqueStrings([...left.professions, ...right.professions]),
    };
  }
  if (left.type === "production-house" && right.type === "production-house") {
    return { ...right, ...common, type: "production-house", name: left.name };
  }
  if (left.type === "franchise" && right.type === "franchise") {
    return { ...right, ...common, type: "franchise", name: left.name };
  }
  return left;
}

function endpointId(value: unknown): string | undefined {
  if (isRecord(value)) {
    return asString(firstValue(value, ["id", "key", "nodeId", "node_id", "value"]));
  }
  return asString(value);
}

function canonicalizeDirection(
  relationship: RelationshipType,
  source: string,
  target: string,
  nodeById: ReadonlyMap<string, GraphNode>,
): { source: string; target: string; flipped: boolean } {
  const sourceType = nodeById.get(source)?.type;
  const targetType = nodeById.get(target)?.type;
  let shouldFlip = false;

  if (["ACTED_IN", "DIRECTED", "COMPOSED_FOR", "SANG_FOR"].includes(relationship)) {
    shouldFlip = sourceType === "movie" && targetType === "person";
  } else if (relationship === "PRODUCED") {
    shouldFlip = sourceType === "movie" && targetType === "production-house";
  } else if (relationship === "PART_OF_FRANCHISE") {
    shouldFlip = sourceType === "franchise" && targetType === "movie";
  }

  return shouldFlip
    ? { source: target, target: source, flipped: true }
    : { source, target, flipped: false };
}

function normalizeEdge(
  candidate: RawEdgeCandidate,
  nodeById: ReadonlyMap<string, GraphNode>,
  keepUnknownRelationships: boolean,
): { edge: GraphEdge; flipped: boolean } | undefined {
  const record = flattenRecord(candidate.value);
  if (!record) return undefined;

  const endpoints = Array.isArray(record.nodes) ? record.nodes : undefined;
  const rawSource = firstValue(record, ["source", "from", "sourceId", "source_id", "fromId", "from_id"])
    ?? endpoints?.[0];
  const rawTarget = firstValue(record, ["target", "to", "targetId", "target_id", "toId", "to_id"])
    ?? endpoints?.[1];
  const source = endpointId(rawSource);
  const target = endpointId(rawTarget);
  const relationship = normalizeRelationship(
    firstValue(record, ["relationship", "relation", "edgeType", "edge_type", "predicate", "role", "type", "kind"]),
    keepUnknownRelationships,
  );
  if (!source || !target || !relationship) return undefined;

  const canonical = canonicalizeDirection(relationship, source, target, nodeById);
  const id = asString(firstValue(record, ["id", "key", "edgeId", "edge_id"]))
    ?? candidate.fallbackId
    ?? `edge:${relationship.toLocaleLowerCase("en")}:${canonical.source}:${canonical.target}`;
  const credits = uniqueStrings(
    asStringList(firstValue(record, ["credits", "characters", "character", "songs", "song", "credit"])),
  );
  return {
    edge: {
      id,
      type: relationship,
      source: canonical.source,
      target: canonical.target,
      label: asString(record.label),
      credits: credits.length ? credits : undefined,
      order: asNumber(firstValue(record, ["order", "billingOrder", "billing_order"])),
      sources: asSources(firstValue(record, ["sources", "sourceInfo", "source_info"])),
      metadata: isRecord(record.metadata) ? record.metadata : undefined,
    },
    flipped: canonical.flipped,
  };
}

function addNodeCollection(
  candidates: RawNodeCandidate[],
  collection: unknown,
  hintedType?: EntityType,
): void {
  if (Array.isArray(collection)) {
    for (const value of collection) candidates.push({ value, hintedType });
    return;
  }
  if (!isRecord(collection)) return;

  const groupedCollections: Array<[readonly string[], EntityType]> = [
    [["movies", "films", "titles"], "movie"],
    [["people", "persons"], "person"],
    [["productionHouses", "production_houses", "production-houses", "studios"], "production-house"],
    [["franchises", "series"], "franchise"],
  ];
  if (!hintedType && groupedCollections.some(([keys]) => keys.some((key) => collection[key] !== undefined))) {
    for (const [keys, type] of groupedCollections) {
      for (const key of keys) {
        if (collection[key] !== undefined) addNodeCollection(candidates, collection[key], type);
      }
    }
    return;
  }

  const looksLikeNode = ["id", "key", "label", "title", "name"].some(
    (key) => collection[key] !== undefined,
  );
  if (looksLikeNode) {
    candidates.push({ value: collection, hintedType });
    return;
  }

  for (const [fallbackId, value] of Object.entries(collection)) {
    candidates.push({ value, hintedType, fallbackId });
  }
}

function addEdgeCollection(candidates: RawEdgeCandidate[], collection: unknown): void {
  if (Array.isArray(collection)) {
    for (const value of collection) candidates.push({ value });
    return;
  }
  if (!isRecord(collection)) return;
  const looksLikeEdge = ["source", "from", "sourceId", "target", "to", "targetId"].some(
    (key) => collection[key] !== undefined,
  );
  if (looksLikeEdge) {
    candidates.push({ value: collection });
    return;
  }
  for (const [fallbackId, value] of Object.entries(collection)) {
    candidates.push({ value, fallbackId });
  }
}

function collectRawRecords(raw: unknown): {
  nodes: RawNodeCandidate[];
  edges: RawEdgeCandidate[];
  metadata?: Readonly<GraphMetadata>;
} {
  const nodes: RawNodeCandidate[] = [];
  const edges: RawEdgeCandidate[] = [];

  if (Array.isArray(raw)) {
    addNodeCollection(nodes, raw);
    return { nodes, edges };
  }
  if (!isRecord(raw)) return { nodes, edges };

  const nestedGraph = isRecord(raw.graph) ? raw.graph : undefined;
  const container = nestedGraph ?? raw;
  addNodeCollection(nodes, container.nodes);

  const splitCollections: Array<[readonly string[], EntityType]> = [
    [["movies", "films", "titles"], "movie"],
    [["people", "persons"], "person"],
    [["productionHouses", "production_houses", "production-houses", "studios"], "production-house"],
    [["franchises", "series"], "franchise"],
  ];
  for (const [keys, type] of splitCollections) {
    for (const key of keys) {
      if (container[key] !== undefined) addNodeCollection(nodes, container[key], type);
    }
  }

  addEdgeCollection(edges, container.edges ?? container.links ?? container.relationships);
  const nestedMetadata = isRecord(container.metadata) ? container.metadata : {};
  const rootMetadata = isRecord(raw.metadata) ? raw.metadata : {};
  const metadataValue: GraphMetadata = {
    ...nestedMetadata,
    ...rootMetadata,
    ...(asString(raw.schemaVersion) ? { schemaVersion: asString(raw.schemaVersion) } : {}),
    ...(asString(raw.generatedAt) ? { generatedAt: asString(raw.generatedAt) } : {}),
  };
  return {
    nodes,
    edges,
    metadata: Object.keys(metadataValue).length ? metadataValue : undefined,
  };
}

function failOrRecord(
  strict: boolean,
  bucket: string[],
  message: string,
): void {
  if (strict) throw new Error(message);
  bucket.push(message);
}

/**
 * Convert graph.json, a Graphology-style export, or split entity arrays into
 * the single normalized GraphData contract used by all graph utilities.
 */
export function normalizeGraphDataWithDiagnostics(
  raw: unknown,
  options: NormalizeGraphOptions = {},
): NormalizeGraphResult {
  const strict = options.strict ?? false;
  const keepUnknownRelationships = options.keepUnknownRelationships ?? true;
  const diagnostics: MutableDiagnostics = {
    invalidNodes: [],
    invalidEdges: [],
    duplicateNodeIds: [],
    duplicateEdges: [],
    generatedNodeIds: [],
    flippedEdgeIds: [],
  };
  const collected = collectRawRecords(raw);
  const nodeById = new Map<string, GraphNode>();
  const nodeOrder: string[] = [];

  collected.nodes.forEach((candidate, index) => {
    const normalized = normalizeNode(candidate);
    if (!normalized) {
      failOrRecord(strict, diagnostics.invalidNodes, `Invalid node at index ${index}`);
      return;
    }

    let { node } = normalized;
    if (normalized.generatedId) {
      const baseId = node.id;
      let suffix = 2;
      while (nodeById.has(node.id)) node = { ...node, id: `${baseId}-${suffix++}` };
      diagnostics.generatedNodeIds.push(node.id);
    }

    const existing = nodeById.get(node.id);
    if (existing) {
      diagnostics.duplicateNodeIds.push(node.id);
      if (existing.type !== node.type) {
        failOrRecord(
          strict,
          diagnostics.invalidNodes,
          `Node id ${node.id} is used for both ${existing.type} and ${node.type}`,
        );
        return;
      }
      nodeById.set(node.id, mergeNodes(existing, node));
    } else {
      nodeById.set(node.id, node);
      nodeOrder.push(node.id);
    }
  });

  const edgeById = new Map<string, GraphEdge>();
  const edgeBySignature = new Map<string, GraphEdge>();
  const edgeOrder: string[] = [];
  collected.edges.forEach((candidate, index) => {
    const normalized = normalizeEdge(candidate, nodeById, keepUnknownRelationships);
    if (!normalized) {
      failOrRecord(strict, diagnostics.invalidEdges, `Invalid edge at index ${index}`);
      return;
    }
    let { edge } = normalized;
    if (!nodeById.has(edge.source) || !nodeById.has(edge.target)) {
      failOrRecord(
        strict,
        diagnostics.invalidEdges,
        `Edge ${edge.id} references a missing endpoint (${edge.source}, ${edge.target})`,
      );
      return;
    }
    if (normalized.flipped) diagnostics.flippedEdgeIds.push(edge.id);

    const signature = `${edge.type}\u0000${edge.source}\u0000${edge.target}`;
    const duplicate = edgeBySignature.get(signature);
    if (duplicate) {
      diagnostics.duplicateEdges.push(edge.id);
      const merged: GraphEdge = {
        ...duplicate,
        credits: uniqueStrings([...(duplicate.credits ?? []), ...(edge.credits ?? [])]),
        sources: mergeSources(duplicate.sources, edge.sources),
        metadata: { ...(edge.metadata ?? {}), ...(duplicate.metadata ?? {}) },
      };
      edgeBySignature.set(signature, merged);
      edgeById.set(duplicate.id, merged);
      return;
    }

    if (edgeById.has(edge.id)) {
      diagnostics.duplicateEdges.push(edge.id);
      const baseId = edge.id;
      let suffix = 2;
      while (edgeById.has(edge.id)) edge = { ...edge, id: `${baseId}-${suffix++}` };
    }
    edgeById.set(edge.id, edge);
    edgeBySignature.set(signature, edge);
    edgeOrder.push(edge.id);
  });

  const nodes = nodeOrder.map((id) => nodeById.get(id)!);
  const edges = edgeOrder.map((id) => edgeById.get(id)!);
  const movieYears = nodes
    .filter((node): node is MovieNode => node.type === "movie")
    .map((movie) => movie.year);
  const metadata: GraphMetadata = {
    ...(collected.metadata ?? {}),
    ...(movieYears.length
      ? {
          minYear: collected.metadata?.minYear ?? Math.min(...movieYears),
          maxYear: collected.metadata?.maxYear ?? Math.max(...movieYears),
        }
      : {}),
  };

  return {
    data: {
      nodes,
      edges,
      ...(Object.keys(metadata).length ? { metadata } : {}),
    },
    diagnostics,
  };
}

export function normalizeGraphData(
  raw: unknown,
  options: NormalizeGraphOptions = {},
): GraphData {
  return normalizeGraphDataWithDiagnostics(raw, options).data;
}
