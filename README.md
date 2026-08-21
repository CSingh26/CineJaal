# CineJaal

**The interconnected universe of Hindi cinema.**

An explorable knowledge graph of Hindi cinema from 1970 to 2026 — films, actors,
directors, music directors, playback singers, production houses and franchises
as one navigable web, with a synchronised timeline, a shortest-path finder, and
an original generative poster system.

Built entirely from freely licensed, key-free sources. Ships as a static dataset;
nothing is fetched from a third party at request time.

```
569 films · 1,938 people · 214 production houses · 35 franchises
7,652 relationships · 989 credited songs · 1,415 portraits
```

---

## What's in it

### The graph

A baked map, not a live simulation. Layout is computed at build time
(`scripts/build-layout.mjs`): Louvain communities, ForceAtlas2 per community,
then a chronologically-biased packing of the resulting islands. The browser only
draws — so the map is identical on every visit, filtering dissolves nodes in and
out rather than re-flowing the scene, and 2,756 nodes never collapse into a
hairball.

- **Films** are discs, sized by weighted degree; a ring marks a rating of 8+.
- **People** are hollow circles. A centre dot means the person holds more than
  one role — the data model made visible.
- **Production houses** are squares, **franchises** are hollow diamonds.
- Each island is named after its strongest member, set at the island's own scale,
  with collision-dropped labels.

Click focuses a neighbourhood, double-click widens it to two hops, hover opens an
editorial card, and search flies the camera to any entity.

### The timeline

A scrubbable 1970–2026 track with a per-year film histogram and era bands. Three
modes: the whole archive, a moving window, or everything up to a year — the last
of which lets you watch the network accumulate. Selecting an entity marks its
working years on the track. The **Timeline** view expands this into a chronicle:
era cards, a career strip for the selected entity, a shelf of generated posters
for the scrubbed year, and every year's films.

### Six Degrees

Pick any two entities of any type. A bidirectional breadth-first search returns
the shortest real chain, animated into the graph and explained in prose, one
sentence per relationship. Song titles ride along on `SANG_FOR` edges, so a hop
can read *"Lata Mangeshkar sang for Silsila — 'Dekha Ek Khwab'."*

### The poster system

Every film gets an original poster, composed from its own facts — title, year,
genre, runtime, credits, franchise, house, and its shape in the graph — through a
deterministic seed. Eight compositional archetypes, chosen by genre affinity.
Films in a franchise share a sigil; films from a house share a rule treatment.
Type is measured against a Bodoni metrics table and pinned with `textLength`, so
a title never overruns its plate.

These are **original editorial interpretations**. No theatrical artwork is
reproduced or referenced.

### The era system

Six visual identities — Vintage Grit, Masala Energy, Romantic Bollywood, Glossy
Multiplex, Modern Cinematic, Digital Streaming — each with a full token set
covering page ground, panels, graph marks, hover cards, posters, timeline and
grain. Adjacent eras cross-fade symmetrically over a five-year window,
interpolated in Oklab so a burnt orange crossing into magenta keeps its chroma
instead of passing through mud. Scrubbing 1978 → 1982 is a continuous slide, not
a theme switch.

---

## Running it

```bash
npm install
npm run dev
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run build` | Production build |
| `npm test` | Engine unit tests (graph, scene, posters, era) |
| `npm run test:e2e` | Playwright end-to-end suite + screenshots |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run data:validate` | Dataset integrity gate |
| `npm run data:layout` | Recompute communities and the baked layout |

---

## Architecture

```
app/
  layout.tsx          fonts, metadata
  page.tsx            server shell — inlines metadata only (3 KB)
  globals.css         the design system
components/
  CineJaal.tsx        state orchestration; owns era, filters, focus, path
  GraphCanvas.tsx     Canvas2D renderer, camera, hit-testing, label placement
  Poster.tsx          generative SVG poster renderer
  TimelineBar.tsx     scrubber, histogram, era bands
  Chronicle.tsx       the Timeline view
  SixDegrees.tsx      path finder and prose explanation
  DetailRail.tsx      film dossiers and artist files
  FiltersPanel.tsx    type / profession / relationship / decade / genre / house
lib/cinejaal/
  types.ts            domain model
  graph.ts            index, adjacency, neighbourhoods, bidirectional BFS
  scene.ts            what is visible: filters, focus rings, legibility caps
  era.ts              era palettes and Oklab interpolation
  poster.ts           poster specs — archetype, palette, motifs, seed
  typemetrics.ts      Bodoni advance widths for display type fitting
  search.ts           ranked search across every entity type
public/data/          the bundled dataset
scripts/              the data pipeline (see DATA_SOURCES.md)
```

The server renders the shell with metadata only; the browser fetches the five
data files after first paint behind a progress sequence. The dataset is
`no-store` in development and edge-cached in production.

**Why a custom canvas renderer rather than Sigma.** Graphology models the graph
and runs the layout at build time, which is where a graph library earns its keep.
For the view itself, a hand-written Canvas2D pass is what makes the era system,
the halo and dimming behaviour, the label collision grid, and the path animation
possible without fighting a renderer built for a different aesthetic.

---

## Testing

`npm test` covers the engine — including a property check that the bidirectional
search returns a genuinely shortest path, verified against a reference BFS across
120 node pairs, and a continuity check on the era palettes across every decade
boundary.

`npm run test:e2e` drives the built app in Chromium at desktop and phone sizes.
Point it at any deployment with `E2E_BASE_URL=https://… npm run test:e2e`.
It covers:
dataset integrity, search across all four entity types, focus and expansion,
filters, timeline scrubbing and graph/timeline synchronisation, era transitions,
shortest-path correctness (re-derived in the page against a plain BFS), path
animation, poster rendering, attribution visibility, Commons image credit,
keyboard navigation, the error state, a draw-cost budget, and a tiled structure
check that the graph still reads as a map — ink spread across a real area, clear
ground surviving between neighbourhoods, no region packed solid. Screenshots land
in `artifacts/screenshots/`.

Interaction tests dispatch their own pointer events inside the page rather than
going through the automation channel, and wait on the renderer's own
camera-settled signal instead of fixed delays, so they measure the app rather
than the harness.

Measured on the deployed build, drawing all 460 marks and ~1,700 edges:

| | median | p95 | max |
| --- | --- | --- | --- |
| pan | 1.3 ms | 4.2 ms | 6.6 ms |
| zoom | 1.2 ms | 3.4 ms | 4.0 ms |

---

## Data

See **[DATA_SOURCES.md](DATA_SOURCES.md)** for sources, licences, attribution
requirements, scope rules, selection method, and caveats. Attribution is visible
in the app footer, and the full colophon is one click away.

Sources: IMDb non-commercial datasets · Wikidata (CC0) · English Wikipedia
(CC BY-SA 4.0) · Wikimedia Commons (per-file licences).
