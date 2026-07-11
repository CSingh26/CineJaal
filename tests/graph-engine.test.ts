import assert from "node:assert/strict";
import test from "node:test";

import {
  buildGraphIndex,
  buildTimelineBuckets,
  createGraphIndex,
  deriveNodeYearRange,
  explainPath,
  filterGraph,
  findShortestPath,
  findShortestPathDetailed,
  getEntityTimeline,
  normalizeGraphDataWithDiagnostics,
  selectInitialGraph,
} from "../lib/graph/index";
import type { GraphData } from "../lib/graph/index";

const rawGraph = {
  movies: [
    {
      id: "movie:q1",
      title: "Deewar",
      year: 1975,
      genres: ["Action", "Drama"],
      rating: 8.0,
      votes: 45_000,
    },
    {
      id: "movie:q2",
      title: "Dil Chahta Hai",
      year: 2001,
      genres: ["Comedy", "Drama"],
      rating: 8.1,
      votes: 78_000,
    },
    {
      id: "movie:q3",
      title: "Dhoom",
      year: 2004,
      genres: ["Action", "Thriller"],
      rating: 6.6,
      votes: 32_000,
    },
  ],
  people: [
    { id: "person:p1", name: "Asha", roles: ["actor", "playback singer"] },
    { id: "person:p1", name: "Asha", profession: "director" },
    { id: "person:p2", name: "Kabir", profession: "director" },
    { id: "person:p3", name: "Ravi", profession: "actor" },
  ],
  productionHouses: [{ id: "studio:s1", name: "Cine House" }],
  franchises: [{ id: "franchise:f1", name: "Dhoom Universe" }],
  edges: [
    // Deliberately reversed; normalization makes person -> movie canonical.
    { id: "e1", source: "movie:q1", target: "person:p1", type: "ACTED_IN" },
    { id: "e2", source: "person:p2", target: "movie:q1", type: "DIRECTED" },
    { id: "e3", source: "studio:s1", target: "movie:q1", type: "PRODUCED" },
    { id: "e4", source: "studio:s1", target: "movie:q2", type: "PRODUCED" },
    { id: "e5", source: "person:p3", target: "movie:q2", type: "ACTED_IN" },
    { id: "e6", source: "person:p1", target: "movie:q3", type: "SANG_FOR" },
    { id: "e7", source: "person:p3", target: "movie:q3", type: "ACTED_IN" },
    { id: "e8", source: "movie:q2", target: "franchise:f1", type: "PART_OF_FRANCHISE" },
    { id: "e9", source: "movie:q3", target: "franchise:f1", type: "PART_OF_FRANCHISE" },
  ],
};

test("normalizes split collections, roles, directions, and graph indexes", () => {
  const normalized = normalizeGraphDataWithDiagnostics(rawGraph);
  assert.equal(normalized.data.nodes.length, 8);
  assert.deepEqual(normalized.diagnostics.duplicateNodeIds, ["person:p1"]);
  assert.deepEqual(normalized.diagnostics.flippedEdgeIds, ["e1"]);

  const index = createGraphIndex(rawGraph);
  const person = index.nodeById.get("person:p1");
  assert.equal(person?.type, "person");
  if (person?.type === "person") {
    assert.deepEqual(person.professions, ["actor", "singer", "director"]);
  }
  assert.equal(index.nodeById.get("studio:s1")?.type, "production-house");
  assert.deepEqual(index.movieIdsByFranchise.get("franchise:f1"), [
    "movie:q2",
    "movie:q3",
  ]);
  assert.deepEqual(index.movieIdsByProductionHouse.get("studio:s1"), [
    "movie:q1",
    "movie:q2",
  ]);
});

test("filters temporal movie context and direct entity matches", () => {
  const index = createGraphIndex(rawGraph);
  const result = filterGraph(
    index,
    {
      decade: "2000s",
      genre: "Action",
      entity: "person",
    },
    { includeContext: "movies" },
  );

  assert.deepEqual(result.matchingMovieIds, ["movie:q3"]);
  assert.deepEqual(result.matchedNodeIds, ["person:p1", "person:p3"]);
  assert.deepEqual(result.contextNodeIds, ["movie:q3"]);

  const franchiseResult = filterGraph(
    index,
    { franchise: "Dhoom Universe", entity: "movie" },
    { includeContext: false },
  );
  assert.deepEqual(franchiseResult.matchedNodeIds, ["movie:q2", "movie:q3"]);
});

test("initial selection and neighborhood expansion are deterministic and budgeted", () => {
  const index = createGraphIndex(rawGraph);
  const options = { maxNodes: 6, movieRootCount: 2, maxDepth: 1 } as const;
  const first = selectInitialGraph(index, options);
  const second = selectInitialGraph(index, options);

  assert.deepEqual(first.rootIds, second.rootIds);
  assert.deepEqual(first.nodeIds, second.nodeIds);
  assert.ok(first.nodeIds.length <= 6);
  assert.equal(new Set(first.nodeIds).size, first.nodeIds.length);
});

test("bidirectional BFS returns a shortest deterministic path and explanation", () => {
  const index = createGraphIndex(rawGraph);
  const path = findShortestPath(index, "person:p1", "person:p3");
  assert.ok(path);
  assert.equal(path.length, 2);
  assert.deepEqual(path.nodeIds, ["person:p1", "movie:q3", "person:p3"]);

  const explanation = explainPath(index, path);
  assert.match(explanation.summary, /connected in 2 steps/);
  assert.match(explanation.steps[0], /sang for Dhoom \(2004\)/);
  assert.match(explanation.steps[1], /features Ravi/);

  const tooShallow = findShortestPathDetailed(
    index,
    "person:p1",
    "person:p3",
    { maxDepth: 1 },
  );
  assert.equal(tooShallow.status, "max-depth");
  assert.equal(tooShallow.path, null);

  const directed = findShortestPath(index, "person:p1", "person:p3", {
    direction: "forward",
  });
  assert.equal(directed, null);
});

test("timeline ranges and career buckets derive from connected movies", () => {
  const index = createGraphIndex(rawGraph);
  const range = deriveNodeYearRange(index, "franchise:f1");
  assert.ok(range);
  assert.equal(range.startYear, 2001);
  assert.equal(range.endYear, 2004);
  assert.deepEqual(range.observedYears, [2001, 2004]);

  assert.deepEqual(
    getEntityTimeline(index, "person:p3").map((entry) => entry.year),
    [2001, 2004],
  );
  assert.deepEqual(
    buildTimelineBuckets(index, "franchise:f1").map((bucket) => bucket.year),
    [2001, 2004],
  );
});

test("bidirectional BFS agrees with a baseline BFS across deterministic random graphs", () => {
  let state = 0xC1E0;
  const random = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };

  for (let graphNumber = 0; graphNumber < 30; graphNumber += 1) {
    const nodeCount = 10;
    const nodes: GraphData["nodes"] = Array.from({ length: nodeCount }, (_, i) => ({
      id: `p${i}`,
      type: "person" as const,
      label: `Person ${i}`,
      name: `Person ${i}`,
      professions: [],
    }));
    const edges: Array<GraphData["edges"][number]> = [];
    for (let source = 0; source < nodeCount; source += 1) {
      for (let target = source + 1; target < nodeCount; target += 1) {
        if (random() < 0.18) {
          edges.push({
            id: `g${graphNumber}:${source}:${target}`,
            source: `p${source}`,
            target: `p${target}`,
            type: "LINK",
          });
        }
      }
    }
    const index = buildGraphIndex({ nodes, edges });

    const baseline = (start: string, end: string) => {
      const queue: Array<[string, number]> = [[start, 0]];
      const seen = new Set([start]);
      for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const [current, distance] = queue[cursor];
        if (current === end) return distance;
        for (const entry of index.adjacency.get(current) ?? []) {
          if (seen.has(entry.neighborId)) continue;
          seen.add(entry.neighborId);
          queue.push([entry.neighborId, distance + 1]);
        }
      }
      return null;
    };

    const baselineDirected = (start: string, end: string) => {
      const queue: Array<[string, number]> = [[start, 0]];
      const seen = new Set([start]);
      for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const [current, distance] = queue[cursor];
        if (current === end) return distance;
        for (const entry of index.outgoing.get(current) ?? []) {
          if (seen.has(entry.neighborId)) continue;
          seen.add(entry.neighborId);
          queue.push([entry.neighborId, distance + 1]);
        }
      }
      return null;
    };

    for (let start = 0; start < nodeCount; start += 1) {
      for (let end = 0; end < nodeCount; end += 1) {
        assert.equal(
          findShortestPath(index, `p${start}`, `p${end}`)?.length ?? null,
          baseline(`p${start}`, `p${end}`),
        );
        assert.equal(
          findShortestPath(index, `p${start}`, `p${end}`, {
            direction: "forward",
          })?.length ?? null,
          baselineDirected(`p${start}`, `p${end}`),
        );
      }
    }
  }
});
