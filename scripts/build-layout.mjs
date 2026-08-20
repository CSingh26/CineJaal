#!/usr/bin/env node
/**
 * Precompute the CineJaal map: Louvain communities, a layout, and cluster labels.
 *
 * A single global ForceAtlas2 pass on this graph does not work. The structure is
 * near-bipartite (people ↔ films) with an extreme degree skew, so one pass either
 * collapses into a blob or flings its leaves into a crescent. What reads instead
 * is a *map of neighbourhoods*: each community is laid out on its own, packed into
 * an island, and the islands are then arranged so that related ones sit together
 * and the whole thing drifts left-to-right through time.
 *
 * Baking this at build time also means the map never re-flows in the browser —
 * filtering dissolves nodes in and out of a layout that stays put.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";
import louvain from "graphology-communities-louvain";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "public", "data");
const graphData = JSON.parse(readFileSync(join(DATA, "graph.json"), "utf8"));

const WEIGHTS = {
  PART_OF_FRANCHISE: 8,
  DIRECTED: 4,
  PRODUCED: 3,
  COMPOSED_FOR: 2.2,
  ACTED_IN: 1.1,
  SANG_FOR: 1,
};

let seed = 20260820;
const rand = () => {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0;
  return seed / 4294967296;
};

// --- 1. build the weighted graph -------------------------------------------
const graph = new Graph({ type: "undirected", multi: false });
for (const node of graphData.nodes) graph.mergeNode(node.id, { type: node.type });
for (const edge of graphData.edges) {
  if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target)) continue;
  const w = WEIGHTS[edge.type] ?? 1;
  if (graph.hasEdge(edge.source, edge.target)) {
    graph.updateEdgeAttribute(edge.source, edge.target, "weight", (v) => (v ?? 0) + w);
  } else {
    graph.addEdge(edge.source, edge.target, { weight: w });
  }
}
console.log(`graph: ${graph.order} nodes / ${graph.size} edges`);

const strength = new Map();
graph.forEachNode((node) => {
  let total = 0;
  graph.forEachEdge(node, (_e, attrs) => { total += attrs.weight; });
  strength.set(node, total);
});
const maxStrength = Math.max(...strength.values(), 1);

// --- 2. communities ---------------------------------------------------------
const communities = louvain(graph, { getEdgeWeight: "weight", resolution: 1.05, randomWalk: false });
const members = new Map();
for (const [id, community] of Object.entries(communities)) {
  const list = members.get(community) ?? [];
  list.push(id);
  members.set(community, list);
}
// Fold communities too small to be an island into their strongest neighbour.
const MIN_ISLAND = 14;
for (const [community, list] of [...members]) {
  if (list.length >= MIN_ISLAND) continue;
  const votes = new Map();
  for (const id of list) {
    graph.forEachNeighbor(id, (other, _a, attrs) => {
      const target = communities[other];
      if (target === community) return;
      votes.set(target, (votes.get(target) ?? 0) + (attrs?.weight ?? 1));
    });
  }
  const [best] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (best == null) continue;
  for (const id of list) communities[id] = best;
  members.get(best).push(...list);
  members.delete(community);
}
console.log(`communities: ${members.size} islands (min ${MIN_ISLAND} members)`);

const nodeById = new Map(graphData.nodes.map((n) => [n.id, n]));
const medianOf = (values) => {
  const sorted = values.filter((v) => v != null).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};

// --- 3. lay out each island on its own --------------------------------------
const local = new Map();
const islandRadius = new Map();
for (const [community, list] of members) {
  const sub = new Graph({ type: "undirected", multi: false });
  for (const id of list) sub.mergeNode(id, { size: 1 + Math.sqrt((strength.get(id) ?? 1) / maxStrength) * 12 });
  for (const id of list) {
    graph.forEachEdge(id, (_e, attrs, source, target) => {
      if (!sub.hasNode(source) || !sub.hasNode(target) || sub.hasEdge(source, target)) return;
      sub.addEdge(source, target, { weight: attrs.weight });
    });
  }
  sub.forEachNode((id) => {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * 40;
    sub.setNodeAttribute(id, "x", Math.cos(a) * r);
    sub.setNodeAttribute(id, "y", Math.sin(a) * r);
  });
  forceAtlas2.assign(sub, {
    iterations: 700,
    getEdgeWeight: "weight",
    settings: {
      barnesHutOptimize: sub.order > 220,
      gravity: 1.6,
      scalingRatio: 5,
      slowDown: 5,
      outboundAttractionDistribution: true,
      adjustSizes: true,
      linLogMode: true,
      edgeWeightInfluence: 0.9,
    },
  });

  // Normalise the island to a disc whose area scales with its membership.
  const pts = [];
  sub.forEachNode((id, a) => pts.push([id, a.x, a.y]));
  const cx = medianOf(pts.map((p) => p[1])) ?? 0;
  const cy = medianOf(pts.map((p) => p[2])) ?? 0;
  const dists = pts.map(([, x, y]) => Math.hypot(x - cx, y - cy)).sort((a, b) => a - b);
  const p92 = dists[Math.floor(dists.length * 0.92)] || 1;
  const target = 26 + Math.sqrt(list.length) * 20;
  for (const [id, x, y] of pts) {
    const dx = x - cx;
    const dy = y - cy;
    const r = Math.hypot(dx, dy);
    // Compress the island's own tail so a couple of leaves cannot inflate it.
    const k = r > p92 ? (p92 * Math.pow(r / p92, 0.4)) / r : 1;
    local.set(id, { x: (dx * k / p92) * target, y: (dy * k / p92) * target });
  }
  islandRadius.set(community, target * 1.18);
}

// --- 4. arrange the islands -------------------------------------------------
const meta = new Graph({ type: "undirected", multi: false });
for (const [community, list] of members) {
  meta.addNode(String(community), {
    size: islandRadius.get(community),
    members: list.length,
    year: medianOf(list.map((id) => nodeById.get(id)?.year)) ?? 2000,
  });
}
graph.forEachEdge((_e, attrs, source, target) => {
  const a = String(communities[source]);
  const b = String(communities[target]);
  if (a === b || !meta.hasNode(a) || !meta.hasNode(b)) return;
  if (meta.hasEdge(a, b)) meta.updateEdgeAttribute(a, b, "weight", (v) => v + attrs.weight);
  else meta.addEdge(a, b, { weight: attrs.weight });
});

// Seed islands along a time axis so the finished map drifts from the 1970s on
// the left to the 2020s on the right, then let the meta-layout resolve overlap
// while keeping strongly-linked neighbourhoods adjacent.
const years = meta.mapNodes((_n, a) => a.year);
const minYear = Math.min(...years);
const maxYear = Math.max(...years);
meta.forEachNode((node, a) => {
  const t = (a.year - minYear) / Math.max(1, maxYear - minYear);
  meta.setNodeAttribute(node, "x", (t - 0.5) * 2400);
  meta.setNodeAttribute(node, "y", (rand() - 0.5) * 1500);
});
forceAtlas2.assign(meta, {
  iterations: 1400,
  getEdgeWeight: "weight",
  settings: {
    barnesHutOptimize: false,
    gravity: 0.9,
    scalingRatio: 260,
    slowDown: 14,
    outboundAttractionDistribution: false,
    adjustSizes: true,
    linLogMode: false,
    edgeWeightInfluence: 0.7,
  },
});

// Re-impose the chronological reading: blend each island back toward its time
// position on x, keeping the y the layout found.
const metaXs = meta.mapNodes((_n, a) => a.x);
const metaSpan = Math.max(...metaXs) - Math.min(...metaXs) || 1;
const metaMid = (Math.max(...metaXs) + Math.min(...metaXs)) / 2;
meta.forEachNode((node, a) => {
  const t = (a.year - minYear) / Math.max(1, maxYear - minYear);
  const chronological = (t - 0.5) * metaSpan;
  meta.setNodeAttribute(node, "x", (a.x - metaMid) * 0.62 + chronological * 0.38);
});

// Nudge apart any islands still overlapping after the blend.
for (let pass = 0; pass < 260; pass += 1) {
  const nodes = meta.nodes();
  let moved = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = meta.getNodeAttributes(nodes[i]);
      const b = meta.getNodeAttributes(nodes[j]);
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let d = Math.hypot(dx, dy) || 0.01;
      const want = a.size + b.size + 34;
      if (d >= want) continue;
      const push = (want - d) / 2;
      dx /= d; dy /= d;
      meta.setNodeAttribute(nodes[i], "x", a.x - dx * push);
      meta.setNodeAttribute(nodes[i], "y", a.y - dy * push);
      meta.setNodeAttribute(nodes[j], "x", b.x + dx * push);
      meta.setNodeAttribute(nodes[j], "y", b.y + dy * push);
      moved += 1;
    }
  }
  if (!moved) break;
}

// --- 5. compose final coordinates -------------------------------------------
const positions = new Map();
for (const [community, list] of members) {
  const centre = meta.getNodeAttributes(String(community));
  for (const id of list) {
    const offset = local.get(id) ?? { x: 0, y: 0 };
    positions.set(id, { x: centre.x + offset.x, y: centre.y + offset.y });
  }
}
const allX = [...positions.values()].map((p) => p.x);
const allY = [...positions.values()].map((p) => p.y);
const midX = (Math.max(...allX) + Math.min(...allX)) / 2;
const midY = (Math.max(...allY) + Math.min(...allY)) / 2;
const spanX = Math.max(...allX) - Math.min(...allX);
const spanY = Math.max(...allY) - Math.min(...allY);
const scale = 2600 / Math.max(spanX, spanY * 1.7);

for (const node of graphData.nodes) {
  const p = positions.get(node.id);
  if (p) {
    node.x = Math.round((p.x - midX) * scale * 100) / 100;
    node.y = Math.round((p.y - midY) * scale * 100) / 100;
  }
  node.community = communities[node.id] ?? 0;
  node.strength = Math.round((strength.get(node.id) ?? 0) * 10) / 10;
  node.weight = Math.round(((strength.get(node.id) ?? 0) / maxStrength) * 1000) / 1000;
}

// --- 6. cluster labels ------------------------------------------------------
const clusters = [...members.entries()]
  .map(([community, list]) => {
    const nodes = list.map((id) => nodeById.get(id)).filter(Boolean);
    const ranked = [...nodes].sort((a, b) => b.strength - a.strength);
    const films = nodes.filter((n) => n.type === "movie");
    const centre = meta.getNodeAttributes(String(community));
    return {
      id: community,
      size: nodes.length,
      filmCount: films.length,
      label: ranked[0]?.label ?? `Cluster ${community}`,
      anchors: ranked.slice(0, 6).map((n) => n.label),
      medianYear: medianOf(films.map((f) => f.year)),
      radius: Math.round(islandRadius.get(community) * scale),
      x: Math.round((centre.x - midX) * scale * 100) / 100,
      y: Math.round((centre.y - midY) * scale * 100) / 100,
    };
  })
  .sort((a, b) => b.size - a.size);

graphData.layout = {
  algorithm: "Louvain communities, ForceAtlas2 per island, chronologically-biased island packing",
  iterations: 700,
  extent: 2600,
  generatedAt: new Date().toISOString(),
};
graphData.clusters = clusters;
writeFileSync(join(DATA, "graph.json"), JSON.stringify(graphData));

// --- report -----------------------------------------------------------------
const pts = graphData.nodes.map((n) => [n.x, n.y]);
const cell = 60;
const occupancy = new Map();
for (const [x, y] of pts) {
  const key = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  occupancy.set(key, (occupancy.get(key) ?? 0) + 1);
}
const counts = [...occupancy.values()].sort((a, b) => b - a);
const fx = Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0]));
const fy = Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]));
console.log(`extent ${fx.toFixed(0)} x ${fy.toFixed(0)} (aspect ${(fx / fy).toFixed(2)})`);
console.log(`occupied cells ${occupancy.size}, busiest ${counts[0]}, median ${counts[Math.floor(counts.length / 2)]}`);
console.log(`islands: ${clusters.length}`);
for (const c of clusters.slice(0, 14)) {
  console.log(`  ${String(c.size).padStart(4)} ${String(c.medianYear ?? "—").padStart(5)}  ${c.label.padEnd(26)} [${c.anchors.slice(1, 4).join(", ")}]`);
}
