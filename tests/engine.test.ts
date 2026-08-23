import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { buildIndex, neighborhood, shortestPath, type GraphIndex } from "../lib/cinejaal/graph";
import { buildScene, defaultFilters, yearHistogram } from "../lib/cinejaal/scene";
import { breakTitle, buildPosterSpec, hashString } from "../lib/cinejaal/poster";
import { ERAS, paletteForYear, mix, lightness } from "../lib/cinejaal/era";
import type { Dataset, Movie } from "../lib/cinejaal/types";

const DATA = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "data");
const read = (name: string) => JSON.parse(readFileSync(join(DATA, `${name}.json`), "utf8"));

const dataset: Dataset = {
  graph: read("graph"),
  movies: read("movies"),
  people: read("people"),
  productionHouses: read("production-houses"),
  franchises: read("franchises"),
  metadata: read("metadata"),
};
const index: GraphIndex = buildIndex(dataset);

test("index covers every entity exactly once", () => {
  const total =
    dataset.movies.length + dataset.people.length +
    dataset.productionHouses.length + dataset.franchises.length;
  assert.equal(index.nodes.length, total);
  assert.equal(index.entityById.size, total);
  assert.equal(index.nodeById.size, total);
});

test("every node has a baked layout position", () => {
  const missing = index.nodes.filter((n) => !Number.isFinite(n.x) || !Number.isFinite(n.y));
  assert.equal(missing.length, 0, `${missing.length} nodes without coordinates`);
});

test("adjacency is symmetric and matches the edge list", () => {
  let entries = 0;
  for (const list of index.adjacency.values()) entries += list.length;
  assert.equal(entries, index.edges.length * 2);
  for (const edge of index.edges.slice(0, 400)) {
    const forward = index.adjacency.get(edge.source)!.some((a) => a.nodeId === edge.target);
    const back = index.adjacency.get(edge.target)!.some((a) => a.nodeId === edge.source);
    assert.ok(forward && back, `edge ${edge.id} is not traversable both ways`);
  }
});

test("people are deduplicated across roles", () => {
  const wikidataIds = dataset.people.map((p) => p.wikidataId);
  assert.equal(new Set(wikidataIds).size, wikidataIds.length);
  const multi = dataset.people.filter((p) => p.roles.length > 1);
  assert.ok(multi.length > 20, "expected people who hold more than one role");
  for (const person of multi.slice(0, 30)) {
    assert.equal(index.nodes.filter((n) => n.id === person.id).length, 1);
  }
});

// --- pathfinding -----------------------------------------------------------

/** Reference implementation the bidirectional search is checked against. */
function bfsDistance(from: string, to: string): number | null {
  if (from === to) return 0;
  const seen = new Set([from]);
  let frontier = [from];
  let depth = 0;
  while (frontier.length && depth < 14) {
    depth += 1;
    const next: string[] = [];
    for (const id of frontier) {
      for (const entry of index.adjacency.get(id) ?? []) {
        if (seen.has(entry.nodeId)) continue;
        if (entry.nodeId === to) return depth;
        seen.add(entry.nodeId);
        next.push(entry.nodeId);
      }
    }
    frontier = next;
  }
  return null;
}

test("bidirectional search returns a genuinely shortest path", () => {
  const ids = index.nodes.map((n) => n.id);
  let checked = 0;
  for (let i = 0; i < 120; i += 1) {
    const a = ids[(i * 7919) % ids.length];
    const b = ids[(i * 104729 + 13) % ids.length];
    if (a === b) continue;
    const found = shortestPath(index, a, b);
    const expected = bfsDistance(a, b);
    if (expected === null) {
      assert.equal(found, null);
      continue;
    }
    assert.ok(found, `no path found for ${a} -> ${b} but BFS says ${expected}`);
    assert.equal(found.degrees, expected, `${a} -> ${b}`);
    checked += 1;
  }
  assert.ok(checked > 80, `only ${checked} pairs were connected`);
});

test("path steps form an unbroken chain of real edges", () => {
  const amitabh = index.nodes.find((n) => n.label === "Amitabh Bachchan")!;
  const alia = index.nodes.find((n) => n.label === "Alia Bhatt")!;
  const result = shortestPath(index, amitabh.id, alia.id)!;
  assert.ok(result.degrees >= 1 && result.degrees <= 6);
  assert.equal(result.nodes[0].id, amitabh.id);
  assert.equal(result.nodes.at(-1)!.id, alia.id);
  assert.equal(result.steps.length, result.nodes.length - 1);
  for (let i = 0; i < result.steps.length; i += 1) {
    const step = result.steps[i];
    assert.equal(step.from.id, result.nodes[i].id);
    assert.equal(step.to.id, result.nodes[i + 1].id);
    const edge = index.edgeById.get(step.edgeId)!;
    const endpoints = new Set([edge.source, edge.target]);
    assert.ok(endpoints.has(step.from.id) && endpoints.has(step.to.id));
  }
});

test("a path exists between every entity type pairing", () => {
  const pickOf = (type: string) =>
    index.nodes.filter((n) => n.type === type).sort((a, b) => b.weight - a.weight)[0];
  const kinds = ["movie", "person", "production-house", "franchise"];
  for (const a of kinds) {
    for (const b of kinds) {
      if (a === b) continue;
      const result = shortestPath(index, pickOf(a).id, pickOf(b).id);
      assert.ok(result, `no ${a} -> ${b} path`);
      assert.ok(result.degrees <= 6, `${a} -> ${b} took ${result.degrees} hops`);
    }
  }
});

test("neighbourhood depth grows monotonically", () => {
  const hub = [...index.nodes].sort((a, b) => b.degree - a.degree)[0];
  const one = neighborhood(index, [hub.id], 1);
  const two = neighborhood(index, [hub.id], 2);
  assert.ok(one.size > 1);
  assert.ok(two.size >= one.size);
  for (const id of one) assert.ok(two.has(id));
});

// --- scene -----------------------------------------------------------------

test("scene never exceeds its legibility cap", () => {
  const filters = defaultFilters(index.minYear, index.maxYear);
  const scene = buildScene(index, filters, {
    focusId: null, focusDepth: 1, pinned: [], maxNodes: 420, maxLabels: 60,
  });
  assert.ok(scene.nodes.length <= 420);
  assert.ok(scene.labelOrder.length <= 60);
  assert.ok(scene.truncated, "the full graph should report as truncated at 420");
  assert.equal(scene.matchCount, index.nodes.length);
});

test("scene edges only connect visible nodes", () => {
  const filters = defaultFilters(index.minYear, index.maxYear);
  const scene = buildScene(index, filters, {
    focusId: null, focusDepth: 1, pinned: [], maxNodes: 500, maxLabels: 60,
  });
  for (const i of scene.edges) {
    const edge = index.edges[i];
    assert.ok(scene.visible.has(edge.source) && scene.visible.has(edge.target));
  }
});

test("year window filters films and the people who only worked outside it", () => {
  const filters = { ...defaultFilters(index.minYear, index.maxYear), yearRange: [1970, 1979] as [number, number] };
  const scene = buildScene(index, filters, {
    focusId: null, focusDepth: 1, pinned: [], maxNodes: 4000, maxLabels: 60,
  });
  for (const node of scene.nodes) {
    if (node.type !== "movie") continue;
    assert.ok(node.year! >= 1970 && node.year! <= 1979, `${node.label} (${node.year}) leaked in`);
  }
  const arijit = index.nodes.find((n) => n.label === "Arijit Singh");
  if (arijit) assert.ok(!scene.visible.has(arijit.id), "a 2010s singer should not appear in the 1970s");
  const bachchan = index.nodes.find((n) => n.label === "Amitabh Bachchan")!;
  assert.ok(scene.visible.has(bachchan.id), "Amitabh Bachchan worked in the 1970s");
});

test("focusing keeps the whole first ring regardless of the cap", () => {
  const filters = defaultFilters(index.minYear, index.maxYear);
  const hub = index.nodes.find((n) => n.label === "Sholay")!;
  const scene = buildScene(index, filters, {
    focusId: hub.id, focusDepth: 1, pinned: [], maxNodes: 400, maxLabels: 40,
  });
  assert.ok(scene.visible.has(hub.id));
  for (const entry of index.adjacency.get(hub.id) ?? []) {
    assert.ok(scene.visible.has(entry.nodeId), `${entry.nodeId} missing from the focus ring`);
  }
  assert.equal(scene.focusRing.get(hub.id), 0);
});

test("genre filter admits only films carrying that genre", () => {
  const filters = { ...defaultFilters(index.minYear, index.maxYear), genres: ["Horror"] };
  const scene = buildScene(index, filters, {
    focusId: null, focusDepth: 1, pinned: [], maxNodes: 4000, maxLabels: 40,
  });
  const films = scene.nodes.filter((n) => n.type === "movie");
  assert.ok(films.length > 4);
  for (const film of films) assert.ok(film.genres?.includes("Horror"));
});

test("histogram totals the film count", () => {
  const counts = yearHistogram(index, defaultFilters(index.minYear, index.maxYear));
  assert.equal(counts.reduce((a, b) => a + b, 0), dataset.movies.length);
});

// --- posters ---------------------------------------------------------------

test("poster specs are deterministic", () => {
  const movie = dataset.movies.find((m) => m.title === "Sholay")! as Movie;
  const a = buildPosterSpec(movie);
  const b = buildPosterSpec(movie);
  assert.equal(a.archetype, b.archetype);
  assert.deepEqual(a.k, b.k);
  assert.deepEqual(a.lines, b.lines);
  assert.equal(hashString(movie.id), a.seed);
});

test("every film produces a renderable poster", () => {
  const archetypes = new Set<string>();
  for (const movie of dataset.movies as Movie[]) {
    const spec = buildPosterSpec(movie);
    archetypes.add(spec.archetype);
    assert.ok(spec.lines.length >= 1 && spec.lines.length <= 3, `${movie.title} broke into ${spec.lines.length} lines`);
    assert.ok(spec.lines.join(" ").length > 0);
    assert.ok(spec.scale > 0.3 && spec.scale <= 1.3);
    assert.match(spec.paper, /^#[0-9a-f]{6}$/i);
    assert.match(spec.accent, /^#[0-9a-f]{6}$/i);
  }
  assert.ok(archetypes.size >= 6, `only ${archetypes.size} archetypes in use`);
});

test("title breaking never splits a word", () => {
  for (const movie of dataset.movies as Movie[]) {
    const lines = breakTitle(movie.title);
    assert.equal(
      lines.join(" ").replace(/\s+/g, " "),
      movie.title.replace(/\s+/g, " ").trim(),
      `${movie.title} lost characters`,
    );
  }
});

test("franchise films share a franchise motif", () => {
  const franchise = dataset.franchises.find((f) => f.filmCount >= 3)!;
  const films = franchise.movieIds.map((id) => index.entityById.get(id) as Movie);
  const glyphs = films.map((m) => buildPosterSpec(m).motifs.franchise?.glyph);
  assert.ok(glyphs.every((g) => g === glyphs[0] && g !== undefined));
});

// --- era system ------------------------------------------------------------

test("era palettes interpolate continuously across boundaries", () => {
  for (const era of ERAS.slice(1)) {
    let previous = paletteForYear(era.decade - 4).accent;
    for (let y = era.decade - 4; y <= era.decade + 4; y += 0.5) {
      const next = paletteForYear(y).accent;
      const delta = Math.abs(lightness(next) - lightness(previous));
      assert.ok(delta < 0.09, `accent jumps ${delta.toFixed(3)} at ${y}`);
      previous = next;
    }
  }
});

test("era palettes are readable", () => {
  for (const era of ERAS) {
    const contrast = lightness(era.ink) - lightness(era.bg);
    assert.ok(contrast > 0.55, `${era.key} ink/bg contrast is only ${contrast.toFixed(2)}`);
    const paperContrast = lightness(era.paper) - lightness(era.paperInk);
    assert.ok(paperContrast > 0.55, `${era.key} paper contrast is only ${paperContrast.toFixed(2)}`);
  }
});

test("mix is stable at both ends", () => {
  assert.equal(mix("#ff0000", "#00ff00", 0), "#ff0000");
  assert.equal(mix("#ff0000", "#00ff00", 1), "#00ff00");
  assert.match(mix("#ff0000", "#00ff00", 0.5), /^#[0-9a-f]{6}$/);
});
