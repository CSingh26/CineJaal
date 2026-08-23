import type { GraphIndex } from "./graph";
import type { EntityType, GraphNode } from "./types";
import { isMovie, isPerson } from "./types";

export interface SearchHit {
  node: GraphNode;
  score: number;
  meta: string;
}

const TYPE_ORDER: Record<EntityType, number> = {
  movie: 0, person: 1, "production-house": 2, franchise: 3,
};

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Ranked search across every entity type.
 *
 * Scoring is prefix > word-start > substring, then weighted by how central the
 * entity is, so typing "raj" surfaces Raj Kapoor before a bit-part namesake.
 */
export function searchEntities(
  index: GraphIndex,
  query: string,
  limit = 24,
  types?: EntityType[],
): SearchHit[] {
  const term = normalize(query);
  if (term.length < 1) return [];
  const allowed = types ? new Set(types) : null;
  const hits: SearchHit[] = [];

  for (const node of index.nodes) {
    if (allowed && !allowed.has(node.type)) continue;
    const label = normalize(node.label);
    let score = 0;
    if (label === term) score = 1000;
    else if (label.startsWith(term)) score = 700 - label.length;
    else {
      const at = label.indexOf(term);
      if (at === 0) score = 600;
      else if (at > 0) score = (label[at - 1] === " " ? 420 : 200) - at;
      else {
        const entity = index.entityById.get(node.id);
        // Fall back to alternate titles and Wikidata descriptions.
        const extra = isMovie(entity)
          ? `${entity.originalTitle ?? ""} ${entity.genres.join(" ")}`
          : isPerson(entity)
            ? `${entity.description ?? ""} ${entity.roles.join(" ")}`
            : (entity as { description?: string } | undefined)?.description ?? "";
        if (extra && normalize(extra).includes(term)) score = 70;
      }
    }
    if (score <= 0) continue;
    score += node.weight * 260 - TYPE_ORDER[node.type] * 4;
    hits.push({ node, score, meta: describe(index, node) });
  }

  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

export function describe(index: GraphIndex, node: GraphNode): string {
  const entity = index.entityById.get(node.id);
  if (isMovie(entity)) {
    return `${entity.year} · ${entity.genres.slice(0, 2).join(", ") || "Film"}`;
  }
  if (isPerson(entity)) {
    const roles = entity.roles.map((r) => (r === "music-director" ? "music" : r)).join(" · ");
    const span = entity.firstYear ? ` · ${entity.firstYear}–${entity.lastYear}` : "";
    return `${roles}${span}`;
  }
  if (entity?.entityType === "production-house") {
    return `Production house · ${entity.filmCount ?? 0} films`;
  }
  if (entity?.entityType === "franchise") {
    return `Franchise · ${entity.filmCount} films`;
  }
  return "";
}

/** Groups hits for the command palette, preserving rank inside each group. */
export function groupHits(hits: SearchHit[]): Array<{ type: EntityType; label: string; hits: SearchHit[] }> {
  const labels: Record<EntityType, string> = {
    movie: "Films",
    person: "People",
    "production-house": "Production houses",
    franchise: "Franchises",
  };
  const order: EntityType[] = ["movie", "person", "production-house", "franchise"];
  return order
    .map((type) => ({ type, label: labels[type], hits: hits.filter((h) => h.node.type === type) }))
    .filter((group) => group.hits.length > 0);
}
