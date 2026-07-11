"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
} from "react";
import { CinePoster } from "./cinejaal/CinePoster";
import {
  DegreesScene,
  type DegreesPath,
} from "./cinejaal/DegreesScene";
import { GraphCanvas } from "./cinejaal/GraphCanvas";
import { TimelineScene } from "./cinejaal/TimelineScene";
import {
  buildIndexes,
  displayKind,
  formatVotes,
  loadCineGraph,
  rankNode,
  relationLabel,
  type CineEdge,
  type CineGraph,
  type CineNode,
  type NodeKind,
} from "./cinejaal/model";
import { ERA_THEMES, eraForYear, eraStyleForYear } from "./cinejaal/theme";

type ViewMode = "graph" | "timeline" | "degrees";

interface Filters {
  kinds: Set<NodeKind>;
  genre: string;
  profession: string;
  productionHouse: string;
  franchise: string;
  decade: string;
}

const ALL_KINDS = new Set<NodeKind>([
  "movie",
  "person",
  "production-house",
  "franchise",
]);

const KIND_LABELS: Array<{ kind: NodeKind; label: string }> = [
  { kind: "movie", label: "Films" },
  { kind: "person", label: "People" },
  { kind: "production-house", label: "Production houses" },
  { kind: "franchise", label: "Franchises" },
];

function SearchBox({
  nodes,
  onSelect,
}: {
  nodes: CineNode[];
  onSelect: (node: CineNode) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const results = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (term.length < 2) return [];
    return nodes
      .filter((node) => {
        const haystack =
          node.label.toLowerCase() +
          " " +
          node.originalTitle?.toLowerCase() +
          " " +
          node.professions.join(" ").toLowerCase() +
          " " +
          node.genres.join(" ").toLowerCase();
        return haystack.includes(term);
      })
      .sort((a, b) => rankNode(b) - rankNode(a))
      .slice(0, 8);
  }, [nodes, query]);
  return (
    <div className="global-search">
      <span className="search-mark" aria-hidden="true" />
      <input
        type="search"
        aria-label="Search CineJaal"
        placeholder="Search films, people, studios…"
        value={query}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 140)}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && results[0]) {
            onSelect(results[0]);
            setQuery(results[0].label);
            setOpen(false);
          }
        }}
      />
      <kbd>⌘ K</kbd>
      {open && results.length ? (
        <div className="global-search-results" role="listbox">
          {results.map((node) => (
            <button
              type="button"
              key={node.id}
              role="option"
              aria-selected="false"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onSelect(node);
                setQuery(node.label);
                setOpen(false);
              }}
            >
              <span>
                <strong>{node.label}</strong>
                <small>
                  {displayKind(node)}
                  {node.year ? " · " + node.year : ""}
                </small>
              </span>
              <em>Locate ↗</em>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ArchiveHeader({
  mode,
  onModeChange,
  graph,
  activeFilterCount,
  onFilterOpen,
  onAboutOpen,
  onSearchSelect,
}: {
  mode: ViewMode;
  onModeChange: (mode: ViewMode) => void;
  graph: CineGraph;
  activeFilterCount: number;
  onFilterOpen: () => void;
  onAboutOpen: () => void;
  onSearchSelect: (node: CineNode) => void;
}) {
  return (
    <header className="archive-header">
      <button
        type="button"
        className="wordmark"
        aria-label="CineJaal home"
        onClick={() => onModeChange("graph")}
      >
        <span>CINE</span>
        <i aria-hidden="true" />
        <span>JAAL</span>
        <em>The interconnected universe of Hindi cinema.</em>
      </button>
      <SearchBox nodes={graph.nodes} onSelect={onSearchSelect} />
      <nav className="mode-switch" aria-label="CineJaal views">
        {(["graph", "timeline", "degrees"] as ViewMode[]).map((item) => (
          <button
            type="button"
            key={item}
            className={mode === item ? "is-active" : ""}
            onClick={() => onModeChange(item)}
            aria-pressed={mode === item}
            data-testid={"mode-" + item}
          >
            {item === "degrees" ? "Six degrees" : item}
          </button>
        ))}
      </nav>
      <div className="header-actions">
        <button type="button" onClick={onFilterOpen} className="filter-trigger">
          Filters
          {activeFilterCount ? <span>{activeFilterCount}</span> : null}
        </button>
        <button
          type="button"
          className="about-trigger"
          onClick={onAboutOpen}
          aria-label="About CineJaal and data sources"
        >
          i
        </button>
      </div>
    </header>
  );
}

function FilterSheet({
  open,
  filters,
  genres,
  productionHouses,
  franchises,
  onChange,
  onClose,
  onReset,
}: {
  open: boolean;
  filters: Filters;
  genres: string[];
  productionHouses: CineNode[];
  franchises: CineNode[];
  onChange: (filters: Filters) => void;
  onClose: () => void;
  onReset: () => void;
}) {
  if (!open) return null;
  const updateSelect =
    (key: keyof Omit<Filters, "kinds">) =>
    (event: ChangeEvent<HTMLSelectElement>) =>
      onChange({ ...filters, [key]: event.target.value });
  return (
    <div className="sheet-backdrop" role="presentation" onMouseDown={onClose}>
      <aside
        className="filter-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Graph filters"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <span className="eyebrow">Refine the archive</span>
            <h2>Filters</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close filters">
            ×
          </button>
        </header>
        <fieldset>
          <legend>Entity types</legend>
          <div className="filter-checkbox-grid">
            {KIND_LABELS.map(({ kind, label }) => (
              <label key={kind}>
                <input
                  type="checkbox"
                  checked={filters.kinds.has(kind)}
                  onChange={() => {
                    const kinds = new Set(filters.kinds);
                    if (kinds.has(kind)) kinds.delete(kind);
                    else kinds.add(kind);
                    onChange({ ...filters, kinds });
                  }}
                />
                <span className={"kind-symbol kind-symbol-" + kind} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="filter-select-grid">
          <label>
            <span>Decade</span>
            <select value={filters.decade} onChange={updateSelect("decade")}>
              <option value="">All decades</option>
              {ERA_THEMES.map((era) => (
                <option key={era.key} value={String(era.start)}>
                  {era.key}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Genre</span>
            <select value={filters.genre} onChange={updateSelect("genre")}>
              <option value="">All genres</option>
              {genres.map((genre) => (
                <option key={genre} value={genre}>
                  {genre}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Profession</span>
            <select
              value={filters.profession}
              onChange={updateSelect("profession")}
            >
              <option value="">All professions</option>
              <option value="Actor">Actors</option>
              <option value="Director">Directors</option>
              <option value="Music director">Music directors</option>
              <option value="Singer">Singers</option>
            </select>
          </label>
          <label>
            <span>Production house</span>
            <select
              value={filters.productionHouse}
              onChange={updateSelect("productionHouse")}
            >
              <option value="">All production houses</option>
              {productionHouses.map((house) => (
                <option key={house.id} value={house.id}>
                  {house.label}
                </option>
              ))}
            </select>
          </label>
          <label className="filter-wide">
            <span>Franchise</span>
            <select
              value={filters.franchise}
              onChange={updateSelect("franchise")}
            >
              <option value="">All franchises</option>
              {franchises.map((franchise) => (
                <option key={franchise.id} value={franchise.id}>
                  {franchise.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <footer>
          <button type="button" onClick={onReset}>
            Reset all
          </button>
          <button type="button" className="primary-action" onClick={onClose}>
            Apply filters
          </button>
        </footer>
      </aside>
    </div>
  );
}

function EntityLegend() {
  return (
    <div className="entity-legend" aria-label="Entity legend">
      {KIND_LABELS.map(({ kind, label }) => (
        <span key={kind}>
          <i className={"kind-symbol kind-symbol-" + kind} />
          {label}
        </span>
      ))}
    </div>
  );
}

function SelectionPreview({
  node,
  edges,
  onClear,
  onExpand,
  onOpenDetail,
  onTimeline,
  onTrace,
}: {
  node: CineNode;
  edges: CineEdge[];
  onClear: () => void;
  onExpand: () => void;
  onOpenDetail: () => void;
  onTimeline: () => void;
  onTrace: () => void;
}) {
  return (
    <aside className="selection-preview" data-testid="selection-preview">
      {node.kind === "movie" ? (
        <div className="selection-poster">
          <CinePoster movie={node} compact />
        </div>
      ) : (
        <div className={"selection-glyph selection-glyph-" + node.kind}>
          <span>{node.label.slice(0, 2).toUpperCase()}</span>
          <i />
        </div>
      )}
      <div className="selection-copy">
        <span className="eyebrow">{displayKind(node)}</span>
        <h2>{node.label}</h2>
        <p>
          {node.kind === "movie"
            ? [
                node.year,
                node.genres.slice(0, 2).join(" · "),
                node.rating ? node.rating.toFixed(1) + " rating" : "",
              ]
                .filter(Boolean)
                .join(" · ")
            : edges.length + " verified relationships in the archive"}
        </p>
        <div className="selection-actions">
          {node.kind === "movie" ? (
            <button type="button" onClick={onOpenDetail}>
              Open film dossier
            </button>
          ) : (
            <button type="button" onClick={onTimeline}>
              View career
            </button>
          )}
          <button type="button" onClick={onExpand}>
            Expand
          </button>
          <button type="button" onClick={onTrace}>
            Trace
          </button>
        </div>
      </div>
      <button
        type="button"
        className="selection-close"
        onClick={onClear}
        aria-label="Clear graph selection"
      >
        ×
      </button>
    </aside>
  );
}

function MovieDetailDrawer({
  movie,
  graph,
  onClose,
  onLocate,
  onTrace,
}: {
  movie: CineNode;
  graph: CineGraph;
  onClose: () => void;
  onLocate: () => void;
  onTrace: () => void;
}) {
  const indexes = useMemo(() => buildIndexes(graph), [graph]);
  const connected = (indexes.edgesByNode.get(movie.id) || [])
    .map((edge) => {
      const otherId = edge.source === movie.id ? edge.target : edge.source;
      return { edge, node: indexes.nodeById.get(otherId) };
    })
    .filter(
      (item): item is { edge: CineEdge; node: CineNode } => Boolean(item.node),
    );
  const groups = new Map<string, CineNode[]>();
  for (const item of connected) {
    const label = relationLabel(item.edge.type);
    groups.set(label, [...(groups.get(label) || []), item.node]);
  }
  return (
    <div className="drawer-backdrop" role="presentation" onMouseDown={onClose}>
      <aside
        className="movie-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="movie-drawer-title"
        data-testid="movie-detail-view"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <span className="eyebrow">CineJaal film dossier</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close movie detail"
          >
            ×
          </button>
        </header>
        <div className="drawer-hero">
          <CinePoster movie={movie} />
          <div>
            <span className="drawer-index">
              {movie.wikidataId || movie.id} / {movie.imdbId || "LOCAL"}
            </span>
            <h2 id="movie-drawer-title">{movie.label}</h2>
            {movie.originalTitle && movie.originalTitle !== movie.label ? (
              <p className="drawer-original-title">{movie.originalTitle}</p>
            ) : null}
            <dl>
              <div>
                <dt>Year</dt>
                <dd>{movie.year || "—"}</dd>
              </div>
              <div>
                <dt>Runtime</dt>
                <dd>{movie.runtime ? movie.runtime + " min" : "—"}</dd>
              </div>
              <div>
                <dt>Rating</dt>
                <dd>{movie.rating ? movie.rating.toFixed(1) + " / 10" : "—"}</dd>
              </div>
              <div>
                <dt>Votes</dt>
                <dd>{formatVotes(movie.votes)}</dd>
              </div>
            </dl>
            <div className="genre-row">
              {movie.genres.map((genre) => (
                <span key={genre}>{genre}</span>
              ))}
            </div>
          </div>
        </div>
        <div className="drawer-credits">
          {[...groups.entries()].map(([label, values]) => (
            <section key={label}>
              <span>{label}</span>
              <div>
                {values.slice(0, 12).map((node) => (
                  <strong key={node.id}>{node.label}</strong>
                ))}
              </div>
            </section>
          ))}
        </div>
        <footer>
          <button type="button" className="primary-action" onClick={onLocate}>
            Locate in graph <span aria-hidden="true">↗</span>
          </button>
          <button type="button" onClick={onTrace}>
            Trace a connection
          </button>
        </footer>
      </aside>
    </div>
  );
}

function TimelineDock({
  year,
  allEras,
  onYearChange,
  onAllEras,
}: {
  year: number;
  allEras: boolean;
  onYearChange: (year: number) => void;
  onAllEras: () => void;
}) {
  const era = eraForYear(year);
  return (
    <section className="timeline-dock" aria-label="Hindi cinema timeline">
      <div className="timeline-dock-copy">
        <span className="eyebrow">{allEras ? "All eras" : era.key}</span>
        <strong>{allEras ? "1970 — 2026" : String(year)}</strong>
        <small>{allEras ? "Complete archive view" : era.label}</small>
      </div>
      <div className="timeline-range-wrap">
        <div className="timeline-ticks" aria-hidden="true">
          {ERA_THEMES.map((theme) => (
            <span
              key={theme.key}
              style={{ left: ((theme.start - 1970) / 56) * 100 + "%" }}
            >
              {theme.start}
            </span>
          ))}
          <span style={{ left: "100%" }}>2026</span>
        </div>
        <input
          type="range"
          min="1970"
          max="2026"
          step="1"
          value={year}
          aria-label="Cinema year"
          onInput={(event) =>
            onYearChange(Number((event.currentTarget as HTMLInputElement).value))
          }
        />
        <div className="timeline-window" aria-hidden="true">
          <span>Five-year window</span>
        </div>
      </div>
      <button
        type="button"
        className={allEras ? "is-active" : ""}
        onClick={onAllEras}
      >
        All eras
      </button>
    </section>
  );
}

function AboutOverlay({ onClose }: { onClose: () => void }) {
  return (
    <div className="sheet-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="about-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <span className="eyebrow">Archive notes</span>
            <h2 id="about-title">About CineJaal</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close about panel">
            ×
          </button>
        </header>
        <div className="about-lede">
          <p>
            CineJaal is a living digital exhibition of Hindi cinema: films,
            artists, composers, singers, production houses, and franchises
            connected through sourced relationships.
          </p>
          <p>
            The graph intentionally focuses on Hindi-language cinema. It does not
            collapse India&apos;s many distinct film industries into one label.
          </p>
        </div>
        <div className="source-ledger">
          <article>
            <span>01</span>
            <h3>Wikidata</h3>
            <p>
              Structured entity identities, Hindi-language classification,
              credits, production companies, and series relationships. Wikidata
              structured data is available under CC0; attribution is appreciated.
            </p>
            <a href="https://www.wikidata.org/" target="_blank" rel="noreferrer">
              Visit source ↗
            </a>
          </article>
          <article>
            <span>02</span>
            <h3>IMDb datasets</h3>
            <p>
              Title identifiers, ratings, vote counts, runtime, and selection
              signals are drawn from IMDb&apos;s non-commercial datasets where
              present. For personal, non-commercial use only.
            </p>
            <a
              href="https://developer.imdb.com/non-commercial-datasets/"
              target="_blank"
              rel="noreferrer"
            >
              Dataset terms ↗
            </a>
          </article>
          <article>
            <span>03</span>
            <h3>Original poster system</h3>
            <p>
              Every image-like film card is generated from factual metadata using
              original typography and geometry. No theatrical poster, film still,
              celebrity likeness, or studio logo is copied.
            </p>
          </article>
        </div>
        <footer>
          <p>
            Information courtesy of IMDb (https://www.imdb.com). Used with
            permission.
          </p>
          <button type="button" className="primary-action" onClick={onClose}>
            Return to the graph
          </button>
        </footer>
      </section>
    </div>
  );
}

function LoadingExhibition() {
  return (
    <main className="loading-exhibition" aria-label="Loading CineJaal">
      <div className="loading-wordmark">
        <span>CINE</span>
        <i />
        <span>JAAL</span>
      </div>
      <div className="loading-network" aria-hidden="true">
        {Array.from({ length: 18 }).map((_, index) => (
          <span key={index} style={{ "--node-index": index } as React.CSSProperties} />
        ))}
      </div>
      <p>Threading five decades of Hindi cinema…</p>
    </main>
  );
}

export function CineJaalApp() {
  const [graph, setGraph] = useState<CineGraph | null>(null);
  const [loadError, setLoadError] = useState("");
  const [mode, setMode] = useState<ViewMode>("graph");
  const [activeYear, setActiveYear] = useState(2024);
  const [allEras, setAllEras] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expansionDepth, setExpansionDepth] = useState(1);
  const [filters, setFilters] = useState<Filters>({
    kinds: new Set(ALL_KINDS),
    genre: "",
    profession: "",
    productionHouse: "",
    franchise: "",
    decade: "",
  });
  const [filterOpen, setFilterOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [degreesPath, setDegreesPath] = useState<DegreesPath | null>(null);
  const [pathRevealed, setPathRevealed] = useState(0);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    let cancelled = false;
    loadCineGraph()
      .then((data) => {
        if (cancelled) return;
        setGraph(data);
        const hubs = data.nodes
          .filter((node) => node.kind === "person")
          .sort((a, b) => (b.degree || 0) - (a.degree || 0));
        if (hubs[0]) setSourceId(hubs[0].id);
        if (hubs[1]) setTargetId(hubs[1].id);
        const maxYear = Math.max(
          1970,
          ...data.nodes
            .filter((node) => node.kind === "movie" && node.year)
            .map((node) => node.year || 1970),
        );
        setActiveYear(Math.min(2026, maxYear));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(
          error instanceof Error
            ? error.message
            : "The cinema archive could not be loaded.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFilterOpen(false);
        setAboutOpen(false);
        setDetailOpen(false);
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const search = document.querySelector<HTMLInputElement>(
          '.global-search input[type="search"]',
        );
        search?.focus();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  const indexes = useMemo(() => (graph ? buildIndexes(graph) : null), [graph]);
  const genres = useMemo(
    () =>
      graph
        ? [
            ...new Set(
              graph.nodes
                .filter((node) => node.kind === "movie")
                .flatMap((node) => node.genres),
            ),
          ].sort()
        : [],
    [graph],
  );
  const productionHouses = useMemo(
    () =>
      graph
        ? graph.nodes
            .filter((node) => node.kind === "production-house")
            .sort((a, b) => (b.degree || 0) - (a.degree || 0))
        : [],
    [graph],
  );
  const franchises = useMemo(
    () =>
      graph
        ? graph.nodes
            .filter((node) => node.kind === "franchise")
            .sort((a, b) => (b.degree || 0) - (a.degree || 0))
        : [],
    [graph],
  );

  const selected = selectedId && indexes ? indexes.nodeById.get(selectedId) : null;
  const selectedEdges =
    selectedId && indexes ? indexes.edgesByNode.get(selectedId) || [] : [];

  const movieMatchesFilters = useCallback(
    (movie: CineNode): boolean => {
      if (movie.kind !== "movie") return false;
      if (!allEras) {
        const year = movie.year || 0;
        if (year < activeYear - 4 || year > activeYear) return false;
      }
      if (
        filters.decade &&
        ((movie.year || 0) < Number(filters.decade) ||
          (movie.year || 0) >= Number(filters.decade) + 10)
      ) {
        return false;
      }
      if (filters.genre && !movie.genres.includes(filters.genre)) return false;
      if (filters.productionHouse || filters.franchise) {
        const neighbors = indexes?.neighbors.get(movie.id) || new Set<string>();
        if (filters.productionHouse && !neighbors.has(filters.productionHouse)) {
          return false;
        }
        if (filters.franchise && !neighbors.has(filters.franchise)) return false;
      }
      return true;
    },
    [activeYear, allEras, filters, indexes],
  );

  const visibleGraph = useMemo(() => {
    if (!graph || !indexes) return { nodes: [], edges: [] };
    const include = new Set<string>();
    const movies = graph.nodes
      .filter(movieMatchesFilters)
      .sort((a, b) => rankNode(b) - rankNode(a));

    if (selectedId) {
      include.add(selectedId);
      let frontier = new Set([selectedId]);
      for (let depth = 0; depth < expansionDepth; depth += 1) {
        const next = new Set<string>();
        for (const id of frontier) {
          for (const neighbor of indexes.neighbors.get(id) || []) {
            const node = indexes.nodeById.get(neighbor);
            if (!node) continue;
            if (
              node.kind === "movie" &&
              !movieMatchesFilters(node) &&
              neighbor !== selectedId
            ) {
              continue;
            }
            include.add(neighbor);
            next.add(neighbor);
          }
        }
        frontier = next;
      }
    } else if (allEras && !filters.decade) {
      for (const era of ERA_THEMES) {
        movies
          .filter(
            (movie) =>
              (movie.year || 0) >= era.start &&
              (movie.year || 0) < era.start + 10,
          )
          .slice(0, 10)
          .forEach((movie) => include.add(movie.id));
      }
    } else {
      movies.slice(0, 92).forEach((movie) => include.add(movie.id));
    }

    const pathIds = degreesPath?.nodeIds.slice(0, pathRevealed) || [];
    pathIds.forEach((id) => include.add(id));

    const relatedCandidates = new Map<string, number>();
    for (const edge of graph.edges) {
      if (include.has(edge.source)) {
        relatedCandidates.set(
          edge.target,
          (relatedCandidates.get(edge.target) || 0) + 1,
        );
      }
      if (include.has(edge.target)) {
        relatedCandidates.set(
          edge.source,
          (relatedCandidates.get(edge.source) || 0) + 1,
        );
      }
    }
    [...relatedCandidates.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, selectedId ? 160 : 72)
      .forEach(([id]) => include.add(id));

    const isMobile =
      typeof window !== "undefined" && window.innerWidth < 768;
    const maxVisible = isMobile ? 78 : selectedId ? 220 : 150;
    let nodes = graph.nodes.filter((node) => include.has(node.id));
    nodes = nodes.filter((node) => {
      if (node.id === selectedId || pathIds.includes(node.id)) return true;
      if (!filters.kinds.has(node.kind)) return false;
      if (
        node.kind === "person" &&
        filters.profession &&
        !node.professions.includes(filters.profession)
      ) {
        return false;
      }
      return true;
    });
    if (nodes.length > maxVisible) {
      const protectedIds = new Set([selectedId || "", ...pathIds]);
      nodes = [
        ...nodes.filter((node) => protectedIds.has(node.id)),
        ...nodes
          .filter((node) => !protectedIds.has(node.id))
          .sort((a, b) => rankNode(b) - rankNode(a)),
      ].slice(0, maxVisible);
    }
    const ids = new Set(nodes.map((node) => node.id));
    const edges = graph.edges.filter(
      (edge) => ids.has(edge.source) && ids.has(edge.target),
    );
    return { nodes, edges };
  }, [
    degreesPath,
    expansionDepth,
    filters,
    graph,
    indexes,
    movieMatchesFilters,
    pathRevealed,
    selectedId,
    allEras,
  ]);

  const activeFilterCount =
    (filters.kinds.size === ALL_KINDS.size ? 0 : 1) +
    [
      filters.genre,
      filters.profession,
      filters.productionHouse,
      filters.franchise,
      filters.decade,
    ].filter(Boolean).length +
    (allEras ? 0 : 1);

  const selectNode = useCallback((node: CineNode) => {
    setSelectedId(node.id);
    setExpansionDepth(1);
    if (node.year) setActiveYear(node.year);
    setAnnouncement(node.label + " selected. " + displayKind(node) + ".");
  }, []);

  const selectById = useCallback(
    (id: string) => {
      const node = indexes?.nodeById.get(id);
      if (node) selectNode(node);
    },
    [indexes, selectNode],
  );

  const expandNode = useCallback(
    (id: string) => {
      setSelectedId(id);
      setExpansionDepth(2);
      const count = indexes?.neighbors.get(id)?.size || 0;
      setAnnouncement(count + " immediate connections expanded.");
    },
    [indexes],
  );

  const handlePathChange = useCallback(
    (path: DegreesPath | null, revealed: number) => {
      setDegreesPath(path);
      setPathRevealed(revealed);
    },
    [],
  );

  if (loadError) {
    return (
      <main className="error-exhibition">
        <span className="eyebrow">Archive interruption</span>
        <h1>The cinematic web is temporarily out of frame.</h1>
        <p>{loadError}</p>
        <button type="button" onClick={() => window.location.reload()}>
          Reload the archive
        </button>
      </main>
    );
  }
  if (!graph || !indexes) return <LoadingExhibition />;

  const currentEra = eraForYear(activeYear);
  const visiblePathIds = degreesPath?.nodeIds.slice(0, pathRevealed) || [];
  const visiblePathEdgeIds =
    degreesPath?.edges.slice(0, Math.max(0, pathRevealed - 1)).map((edge) => edge.id) ||
    [];

  return (
    <main
      className={"cinejaal-app era-" + currentEra.key}
      style={eraStyleForYear(activeYear)}
    >
      <div className="era-wash" aria-hidden="true" />
      <div className="grain-overlay" aria-hidden="true" />
      <ArchiveHeader
        mode={mode}
        onModeChange={setMode}
        graph={graph}
        activeFilterCount={activeFilterCount}
        onFilterOpen={() => setFilterOpen(true)}
        onAboutOpen={() => setAboutOpen(true)}
        onSearchSelect={(node) => {
          selectNode(node);
          setMode("graph");
        }}
      />

      <section className={"main-stage main-stage-" + mode}>
        {mode === "graph" ? (
          <>
            <div className="graph-stage-copy">
              <span className="eyebrow">
                {allEras ? "Hindi cinema / 1970—2026" : "Five-year exposure"}
              </span>
              <h1>
                Every film leaves
                <br />a trail.
              </h1>
              <p>
                A curated view of {visibleGraph.nodes.length.toLocaleString("en-IN")}{" "}
                entities. Click to focus, double-click to expand, scroll to move
                through the web.
              </p>
            </div>
            <EntityLegend />
            <GraphCanvas
              nodes={visibleGraph.nodes}
              edges={visibleGraph.edges}
              selectedId={selectedId}
              pathNodeIds={visiblePathIds}
              pathEdgeIds={visiblePathEdgeIds}
              expansionDepth={expansionDepth}
              onSelect={selectById}
              onExpand={expandNode}
            />
          </>
        ) : null}
        {mode === "timeline" ? (
          <TimelineScene
            nodes={graph.nodes}
            edges={graph.edges}
            selectedId={selectedId}
            activeYear={activeYear}
            onSelect={selectById}
            onLocate={(id) => {
              setSelectedId(id);
              setMode("graph");
            }}
          />
        ) : null}
        {mode === "degrees" ? (
          <DegreesScene
            graph={graph}
            sourceId={sourceId}
            targetId={targetId}
            onSourceChange={setSourceId}
            onTargetChange={setTargetId}
            onPathChange={handlePathChange}
            onLocatePath={() => {
              setAllEras(true);
              setMode("graph");
              if (degreesPath?.nodeIds[0]) {
                setSelectedId(degreesPath.nodeIds[0]);
                setExpansionDepth(2);
              }
            }}
          />
        ) : null}
      </section>

      {selected && mode === "graph" ? (
        <SelectionPreview
          node={selected}
          edges={selectedEdges}
          onClear={() => {
            setSelectedId(null);
            setExpansionDepth(1);
          }}
          onExpand={() => expandNode(selected.id)}
          onOpenDetail={() => setDetailOpen(true)}
          onTimeline={() => setMode("timeline")}
          onTrace={() => {
            setSourceId(selected.id);
            setMode("degrees");
          }}
        />
      ) : null}

      <TimelineDock
        year={activeYear}
        allEras={allEras}
        onYearChange={(year) => {
          setActiveYear(year);
          setAllEras(false);
          setFilters((previous) => ({ ...previous, decade: "" }));
          setAnnouncement(
            "Timeline moved to " + year + ". Showing a five-year window.",
          );
        }}
        onAllEras={() => {
          setAllEras(true);
          setFilters((previous) => ({ ...previous, decade: "" }));
          setAnnouncement("All eras are visible.");
        }}
      />

      <footer className="attribution-footer">
        <span>
          {graph.nodes.filter((node) => node.kind === "movie").length} films ·{" "}
          {graph.nodes.filter((node) => node.kind === "person").length} people ·{" "}
          {graph.edges.length.toLocaleString("en-IN")} sourced relationships
        </span>
        <p>
          Data:{" "}
          <a href="https://www.wikidata.org/" target="_blank" rel="noreferrer">
            Wikidata CC0
          </a>{" "}
          +{" "}
          <a
            href="https://developer.imdb.com/non-commercial-datasets/"
            target="_blank"
            rel="noreferrer"
          >
            IMDb non-commercial datasets
          </a>
          . Information courtesy of IMDb. Used with permission.
        </p>
        <button type="button" onClick={() => setAboutOpen(true)}>
          Sources &amp; method
        </button>
      </footer>

      <FilterSheet
        open={filterOpen}
        filters={filters}
        genres={genres}
        productionHouses={productionHouses}
        franchises={franchises}
        onChange={(next) => {
          setFilters(next);
          if (next.decade) {
            setActiveYear(Number(next.decade) + 9);
            setAllEras(true);
          }
        }}
        onClose={() => setFilterOpen(false)}
        onReset={() => {
          setFilters({
            kinds: new Set(ALL_KINDS),
            genre: "",
            profession: "",
            productionHouse: "",
            franchise: "",
            decade: "",
          });
          setAllEras(true);
        }}
      />
      {aboutOpen ? <AboutOverlay onClose={() => setAboutOpen(false)} /> : null}
      {detailOpen && selected?.kind === "movie" ? (
        <MovieDetailDrawer
          movie={selected}
          graph={graph}
          onClose={() => setDetailOpen(false)}
          onLocate={() => {
            setDetailOpen(false);
            setMode("graph");
          }}
          onTrace={() => {
            setDetailOpen(false);
            setSourceId(selected.id);
            setMode("degrees");
          }}
        />
      ) : null}
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
    </main>
  );
}
