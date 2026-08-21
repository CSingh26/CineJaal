"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildIndex, type GraphIndex, type PathResult } from "@/lib/cinejaal/graph";
import { buildScene, defaultFilters, yearHistogram, type Filters } from "@/lib/cinejaal/scene";
import { paletteForYear, paletteVars } from "@/lib/cinejaal/era";
import type { Dataset, DatasetMetadata, EntityType } from "@/lib/cinejaal/types";
import { GraphCanvas, type GraphCanvasHandle } from "./GraphCanvas";
import { SearchCommand } from "./SearchCommand";
import { HoverCard } from "./HoverCard";
import { DetailRail } from "./DetailRail";
import { FiltersPanel } from "./FiltersPanel";
import { TimelineBar, type YearMode } from "./TimelineBar";
import { Chronicle } from "./Chronicle";
import { SixDegrees, computePath } from "./SixDegrees";
import { Colophon } from "./Colophon";
import { Boot } from "./Boot";
import { EntityMark, FilterIcon, InfoIcon } from "./Marks";

type View = "atlas" | "chronicle" | "degrees";

const VIEWS: Array<{ key: View; label: string }> = [
  { key: "atlas", label: "Graph" },
  { key: "chronicle", label: "Timeline" },
  { key: "degrees", label: "Six Degrees" },
];

const LEGEND: Array<{ type: EntityType; label: string }> = [
  { type: "movie", label: "Films" },
  { type: "person", label: "People" },
  { type: "production-house", label: "Production houses" },
  { type: "franchise", label: "Franchises" },
];

/** A repeatable noise plate, generated once and reused by the grain overlay. */
function grainDataUrl(): string {
  const size = 110;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  const image = ctx.createImageData(size, size);
  for (let i = 0; i < image.data.length; i += 4) {
    const value = 120 + Math.random() * 135;
    image.data[i] = value;
    image.data[i + 1] = value;
    image.data[i + 2] = value;
    image.data[i + 3] = 26 + Math.random() * 44;
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

export function CineJaal({ metadata }: { metadata: DatasetMetadata }) {
  const [index, setIndex] = useState<GraphIndex | null>(null);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("Opening the archive");
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [view, setView] = useState<View>("atlas");
  const [filters, setFilters] = useState<Filters>(() =>
    defaultFilters(metadata.coverage.startYear, metadata.coverage.endYear));
  const [focusId, setFocusId] = useState<string | null>(null);
  const [focusDepth, setFocusDepth] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [hover, setHover] = useState<{ id: string; point: { x: number; y: number } } | null>(null);

  const [year, setYear] = useState(metadata.coverage.endYear);
  const [yearMode, setYearMode] = useState<YearMode>("archive");
  const [showFilters, setShowFilters] = useState(false);
  const [showColophon, setShowColophon] = useState(false);
  const [showClusterLabels, setShowClusterLabels] = useState(true);

  const [pathFrom, setPathFrom] = useState<string | null>(null);
  const [pathTo, setPathTo] = useState<string | null>(null);
  const [pathProgress, setPathProgress] = useState(0);

  const canvasRef = useRef<GraphCanvasHandle | null>(null);
  const grainRef = useRef<string>("");

  // -- data loading ---------------------------------------------------------

  useEffect(() => {
    let cancelled = false;
    // All five files are requested at once — serialising them added a round
    // trip each for no benefit — and progress is reported as each one lands.
    const files = [
      { key: "graph", label: "Reading the relationship graph" },
      { key: "movies", label: "Cataloguing films" },
      { key: "people", label: "Assembling artists" },
      { key: "production-houses", label: "Listing production houses" },
      { key: "franchises", label: "Tracing franchises" },
    ] as const;

    (async () => {
      try {
        setError(null);
        setProgress(0.05);
        setStatus("Opening the archive");
        let landed = 0;
        const parts = await Promise.all(files.map(async (file) => {
          const response = await fetch(`/data/${file.key}.json`);
          if (!response.ok) throw new Error(`${file.key}.json responded ${response.status}`);
          const payload = await response.json();
          if (!cancelled) {
            landed += 1;
            setStatus(file.label);
            setProgress(0.05 + (landed / files.length) * 0.85);
          }
          return [file.key, payload] as const;
        }));
        if (cancelled) return;

        setStatus("Weaving the jaal");
        const byKey = Object.fromEntries(parts) as Record<string, unknown>;
        const dataset: Dataset = {
          graph: byKey.graph as Dataset["graph"],
          movies: byKey.movies as Dataset["movies"],
          people: byKey.people as Dataset["people"],
          productionHouses: byKey["production-houses"] as Dataset["productionHouses"],
          franchises: byKey.franchises as Dataset["franchises"],
          metadata,
        };
        const built = buildIndex(dataset);
        if (cancelled) return;
        setIndex(built);
        setFilters(defaultFilters(built.minYear, built.maxYear));
        setYear(built.maxYear);
        setProgress(1);
        setStatus("Ready");
      } catch (cause) {
        if (cancelled) return;
        setError(
          cause instanceof Error
            ? `The archive could not be loaded — ${cause.message}.`
            : "The archive could not be loaded.",
        );
      }
    })();
    return () => { cancelled = true; };
  }, [metadata, reloadKey]);

  useEffect(() => {
    grainRef.current = grainDataUrl();
    document.documentElement.style.setProperty("--grain-image", `url(${grainRef.current})`);
  }, []);

  // -- era palette ----------------------------------------------------------

  const palette = useMemo(() => paletteForYear(year), [year]);
  const cssVars = useMemo(() => paletteVars(palette), [palette]);

  useEffect(() => {
    const root = document.documentElement;
    for (const [key, value] of Object.entries(cssVars)) root.style.setProperty(key, value);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", palette.bg);
  }, [cssVars, palette.bg]);

  // -- year window drives the film filter ------------------------------------

  const windowSize = 6;
  const effectiveFilters = useMemo<Filters>(() => {
    if (!index || yearMode === "archive") return filters;
    const range: [number, number] = yearMode === "upto"
      ? [index.minYear, year]
      : [Math.max(index.minYear, year - windowSize), Math.min(index.maxYear, year + windowSize)];
    return { ...filters, yearRange: range };
  }, [filters, index, year, yearMode]);

  const scene = useMemo(() => {
    if (!index) return null;
    return buildScene(index, effectiveFilters, {
      focusId,
      focusDepth,
      pinned: [pathFrom, pathTo].filter(Boolean) as string[],
      maxNodes: focusId ? 620 : 460,
      maxLabels: 90,
    });
  }, [index, effectiveFilters, focusId, focusDepth, pathFrom, pathTo]);

  const histogram = useMemo(
    () => (index ? yearHistogram(index, filters) : []),
    [index, filters],
  );

  const activeYears = useMemo(() => {
    if (!index || !focusId) return [];
    return index.yearsByEntity.get(focusId) ?? [];
  }, [index, focusId]);

  // -- path -----------------------------------------------------------------

  const path: PathResult | null = useMemo(
    () => (index ? computePath(index, pathFrom, pathTo) : null),
    [index, pathFrom, pathTo],
  );
  const pathIds = useMemo(() => path?.nodes.map((n) => n.id) ?? [], [path]);

  useEffect(() => {
    // The reveal is driven entirely from the animation frame, so the effect
    // never sets state synchronously and never cascades a render.
    let raf = 0;
    if (!path) {
      raf = requestAnimationFrame(() => setPathProgress(0));
      return () => cancelAnimationFrame(raf);
    }
    const instant = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = instant ? 0 : 420 + path.degrees * 340;
    let started = 0;
    const step = (now: number) => {
      if (!started) started = now;
      const t = duration <= 0 ? 1 : Math.min(1, (now - started) / duration);
      setPathProgress(t);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [path]);

  // -- actions --------------------------------------------------------------

  const select = useCallback((id: string) => {
    setFocusId(id);
    setDetailId(id);
    setFocusDepth(1);
    canvasRef.current?.flyTo(id);
  }, []);

  const jumpTo = useCallback((id: string) => {
    setView("atlas");
    select(id);
  }, [select]);

  const expand = useCallback((id: string) => {
    setFocusId(id);
    setDetailId(id);
    setFocusDepth((depth) => (depth === 1 ? 2 : 1));
  }, []);

  const clearFocus = useCallback(() => {
    setFocusId(null);
    setDetailId(null);
    setFocusDepth(1);
  }, []);

  const trace = useCallback((id: string) => {
    setPathFrom(id);
    setView("degrees");
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (showColophon) setShowColophon(false);
        else if (showFilters) setShowFilters(false);
        else if (detailId) clearFocus();
      }
      if (event.target instanceof HTMLElement &&
          ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)) return;
      if (event.key === "f") setShowFilters((v) => !v);
      if (event.key === "1") setView("atlas");
      if (event.key === "2") setView("chronicle");
      if (event.key === "3") setView("degrees");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clearFocus, detailId, showColophon, showFilters]);

  // Frame the path once it resolves, so "see it in the graph" always lands well.
  const showPathInGraph = useCallback(() => {
    setView("atlas");
    setFocusId(null);
    setDetailId(null);
    window.setTimeout(() => canvasRef.current?.frame(pathIds, 170), 60);
  }, [pathIds]);

  const ready = Boolean(index && scene);

  return (
    <>
      <Boot
        progress={progress}
        status={status}
        error={error}
        done={ready && !error}
        onRetry={() => setReloadKey((k) => k + 1)}
      />

      <div className="app" style={cssVars as React.CSSProperties}>
        <header className="masthead">
          <a className="wordmark" href="#main" aria-label="CineJaal, the interconnected universe of Hindi cinema">
            <span className="wordmark-type">
              CINE<span className="wordmark-jaal">JAAL</span>
            </span>
            <span className="wordmark-tag">The interconnected universe of Hindi cinema</span>
          </a>

          <SearchCommand index={index} onSelect={jumpTo} />

          <nav className="nav" aria-label="Views">
            {VIEWS.map((item) => (
              <button
                key={item.key}
                type="button"
                className="nav-tab"
                aria-current={view === item.key}
                onClick={() => setView(item.key)}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              className="icon-button"
              aria-pressed={showFilters}
              aria-label="Filters"
              title="Filters (f)"
              onClick={() => setShowFilters((v) => !v)}
            >
              <FilterIcon />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-pressed={showColophon}
              aria-label="About the data"
              title="About the data"
              onClick={() => setShowColophon((v) => !v)}
            >
              <InfoIcon />
            </button>
          </nav>
        </header>

        <main className="stage" id="main">
          {index && scene && (
            <>
              <GraphCanvas
                index={index}
                scene={scene}
                palette={palette}
                focusId={focusId}
                hoverId={hover?.id ?? null}
                pathIds={view === "atlas" ? pathIds : []}
                pathProgress={pathProgress}
                onHover={(id, point) => setHover(id && point ? { id, point } : null)}
                onSelect={select}
                onExpand={expand}
                onBackgroundClick={clearFocus}
                handleRef={canvasRef}
                showClusterLabels={showClusterLabels && !focusId}
                keepOut={view === "atlas" && !focusId}
              />

              <div className="vignette" />

              {view === "atlas" && (
                <div className="stage-overlay">
                  <div className="stage-intro">
                    {!focusId && (
                      <>
                        <div className="eyebrow">
                          Hindi cinema · {index.minYear}—{index.maxYear} · {metadata.coverage.nodeCount.toLocaleString()} entities
                        </div>
                        <h1>Every film leaves <em>a trail.</em></h1>
                        <p>
                          {scene.nodes.length} of {scene.matchCount.toLocaleString()} entities are on
                          screen. Click a node to focus its neighbourhood, double-click to widen it,
                          scroll to move through the web.
                        </p>
                      </>
                    )}
                  </div>
                  <div />
                  <div className="stage-legend">
                    <div className="stage-legend-marks">
                    {LEGEND.map((item) => (
                      <button
                        key={item.type}
                        type="button"
                        className="legend-item"
                        data-on={filters.types.includes(item.type)}
                        data-interactive
                        onClick={() => setFilters((f) => {
                          const next = f.types.includes(item.type)
                            ? f.types.filter((t) => t !== item.type)
                            : [...f.types, item.type];
                          return { ...f, types: next.length ? next : [item.type] };
                        })}
                      >
                        <EntityMark type={item.type} size={9} />
                        {item.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="legend-item"
                      data-on={showClusterLabels}
                      data-interactive
                      onClick={() => setShowClusterLabels((v) => !v)}
                    >
                      Cluster names
                    </button>
                    </div>
                    <div className="stage-status">
                      <span><b>{scene.nodes.length}</b> drawn</span>
                      <span><b>{scene.edges.length}</b> links</span>
                      {focusId && <span>depth <b>{focusDepth}</b></span>}
                    </div>
                  </div>
                </div>
              )}

              {view === "atlas" && (
                <>
                  <div className="stage-tools">
                    <button type="button" onClick={() => canvasRef.current?.zoomBy(1.45)} aria-label="Zoom in">+</button>
                    <button type="button" onClick={() => canvasRef.current?.zoomBy(1 / 1.45)} aria-label="Zoom out">−</button>
                    <button type="button" onClick={() => { clearFocus(); canvasRef.current?.reset(); }} aria-label="Reset view">◎</button>
                  </div>
                </>
              )}

              {view === "chronicle" && (
                <Chronicle
                  index={index}
                  palette={palette}
                  filters={effectiveFilters}
                  year={year}
                  focusId={focusId}
                  onSelect={(id) => { setDetailId(id); setFocusId(id); }}
                  onYearChange={setYear}
                  onDecade={(decade) => {
                    setYear(Math.min(decade + 5, index.maxYear));
                    setYearMode("window");
                  }}
                />
              )}

              {view === "degrees" && (
                <SixDegrees
                  index={index}
                  fromId={pathFrom}
                  toId={pathTo}
                  path={path}
                  onPick={(side, id) => (side === "from" ? setPathFrom(id) : setPathTo(id))}
                  onSwap={() => { setPathFrom(pathTo); setPathTo(pathFrom); }}
                  onSelect={(id) => { setDetailId(id); setFocusId(id); }}
                  onShowInGraph={showPathInGraph}
                />
              )}

              {detailId && (
                <DetailRail
                  index={index}
                  id={detailId}
                  posterYear={yearMode === "archive" ? undefined : year}
                  onSelect={select}
                  onClose={clearFocus}
                  onLocate={jumpTo}
                  onTrace={trace}
                  depth={focusDepth}
                  onToggleDepth={() => setFocusDepth((d) => (d === 1 ? 2 : 1))}
                />
              )}

              {showFilters && (
                <FiltersPanel
                  index={index}
                  filters={filters}
                  matchCount={scene.matchCount}
                  onChange={setFilters}
                  onClose={() => setShowFilters(false)}
                />
              )}

              {showColophon && (
                <Colophon metadata={metadata} onClose={() => setShowColophon(false)} />
              )}

              {hover && view === "atlas" && !showFilters && (
                <HoverCard index={index} id={hover.id} point={hover.point} />
              )}
            </>
          )}
        </main>

        <div>
          {index && (
            <TimelineBar
              index={index}
              palette={palette}
              year={year}
              mode={yearMode}
              windowSize={windowSize}
              histogram={histogram}
              activeYears={activeYears}
              onYearChange={setYear}
              onModeChange={setYearMode}
            />
          )}
          <footer className="attribution-bar">
            <span>Data ·</span>
            <a href="https://developer.imdb.com/non-commercial-datasets/" target="_blank" rel="noreferrer noopener">
              IMDb non-commercial datasets
            </a>
            <span className="sep">·</span>
            <a href="https://www.wikidata.org" target="_blank" rel="noreferrer noopener">Wikidata (CC0)</a>
            <span className="sep">·</span>
            <a href="https://en.wikipedia.org" target="_blank" rel="noreferrer noopener">Wikipedia (CC BY-SA 4.0)</a>
            <span className="sep">·</span>
            <a href="https://commons.wikimedia.org" target="_blank" rel="noreferrer noopener">Wikimedia Commons</a>
            <span className="sep">·</span>
            <span>Posters are original CineJaal artwork</span>
            <button
              type="button"
              style={{ marginLeft: "auto", textTransform: "inherit", letterSpacing: "inherit" }}
              onClick={() => setShowColophon(true)}
            >
              Full colophon →
            </button>
          </footer>
        </div>
      </div>

      <div className="grain" aria-hidden="true" />
    </>
  );
}
