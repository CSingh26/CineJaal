"use client";

import { useMemo, useRef, useEffect } from "react";
import type { GraphIndex } from "@/lib/cinejaal/graph";
import { ERAS, withAlpha, type EraPalette } from "@/lib/cinejaal/era";
import { formatRating } from "@/lib/cinejaal/format";
import { ROLE_LABEL, isFranchise, isPerson, isProductionHouse } from "@/lib/cinejaal/types";
import type { Filters } from "@/lib/cinejaal/scene";
import { buildPosterSpec } from "@/lib/cinejaal/poster";
import { Poster } from "./Poster";

interface Props {
  index: GraphIndex;
  palette: EraPalette;
  filters: Filters;
  year: number;
  focusId: string | null;
  onSelect: (id: string) => void;
  onYearChange: (year: number) => void;
  onDecade: (decade: number) => void;
}

/** A career as a strip of years: one tick per credit, sized by the film's reach. */
function CareerStrip({
  index, entityId, palette, onSelect,
}: { index: GraphIndex; entityId: string; palette: EraPalette; onSelect: (id: string) => void }) {
  const entity = index.entityById.get(entityId);
  const films = useMemo(() => {
    const ids = index.filmsByEntity.get(entityId) ?? [];
    return ids
      .map((id) => index.nodeById.get(id)!)
      .filter(Boolean)
      .sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
  }, [index, entityId]);

  if (!entity || films.length === 0) return null;
  const min = index.minYear;
  const max = index.maxYear;
  const span = max - min;
  const peak = Math.max(...films.map((f) => f.voteCount ?? 1), 1);

  const title = isPerson(entity)
    ? `${entity.name} · ${entity.roles.map((r) => ROLE_LABEL[r]).join(" · ")}`
    : isProductionHouse(entity) || isFranchise(entity)
      ? entity.name
      : entity.title;

  return (
    <div className="career-strip">
      <div className="rail-section-head">
        <h4 className="rail-section-title">Career on the timeline</h4>
        <span className="rail-section-count">{films.length} credits</span>
      </div>
      <div style={{ fontSize: 15, marginBottom: 12 }}>{title}</div>
      <svg viewBox="0 0 1000 84" preserveAspectRatio="none" style={{ height: 84 }} role="img"
        aria-label={`${films.length} credits between ${films[0].year} and ${films.at(-1)!.year}`}>
        <line x1={0} y1={70} x2={1000} y2={70} stroke={withAlpha(palette.ink, 0.2)} strokeWidth={1} />
        {ERAS.map((era, i) => {
          const from = Math.max(min, era.decade);
          const to = i + 1 < ERAS.length ? ERAS[i + 1].decade : max + 1;
          const x = ((from - min) / span) * 1000;
          const w = ((Math.min(to, max + 1) - from) / span) * 1000;
          return <rect key={era.key} x={x} y={0} width={Math.max(0, w)} height={70}
            fill={withAlpha(era.accent, 0.07)} />;
        })}
        {films.map((film) => {
          const x = ((film.year! - min) / span) * 1000;
          const h = 10 + ((film.voteCount ?? 1) / peak) * 54;
          return (
            <g key={film.id} onClick={() => onSelect(film.id)} style={{ cursor: "pointer" }}>
              <rect x={x - 5} y={0} width={10} height={70} fill="transparent" />
              <line x1={x} y1={70} x2={x} y2={70 - h} stroke={palette.accent} strokeWidth={2.4} />
              <circle cx={x} cy={70 - h} r={3} fill={palette.accent} />
              <title>{film.label} ({film.year})</title>
            </g>
          );
        })}
        {[1970, 1980, 1990, 2000, 2010, 2020].map((tick) => (
          <text key={tick} x={((tick - min) / span) * 1000} y={82}
            fill={withAlpha(palette.ink, 0.4)}
            style={{ fontFamily: "var(--font-mono)", fontSize: 9 }}>
            {tick}
          </text>
        ))}
      </svg>
    </div>
  );
}

/**
 * The films of the scrubbed year, as CineJaal posters.
 *
 * Posters here are drawn in the year's own era palette, which is the clearest
 * demonstration of the era system: scrub from 1975 to 2015 and the whole shelf
 * changes stock, colour and grain.
 */
function YearShelf({
  index, year, onSelect,
}: { index: GraphIndex; year: number; onSelect: (id: string) => void }) {
  const films = useMemo(
    () => index.movies
      .filter((movie) => movie.year === year)
      .sort((a, b) => (b.voteCount ?? 0) - (a.voteCount ?? 0))
      .slice(0, 6),
    [index.movies, year],
  );

  const specs = useMemo(() => films.map((movie) => buildPosterSpec(movie, {
    directorName: index.nodeById.get(movie.directorIds[0])?.label,
    musicName: index.nodeById.get(movie.musicDirectorIds[0])?.label,
    houseName: index.nodeById.get(movie.productionHouseIds[0])?.label,
    franchiseName: index.nodeById.get(movie.franchiseIds[0])?.label,
    connections: { nodes: index.adjacency.get(movie.id)?.length ?? 0, edges: 0 },
  })), [films, index]);

  if (!films.length) return null;

  return (
    <section className="year-shelf">
      <div className="rail-section-head">
        <h4 className="rail-section-title">{year} · CineJaal poster interpretations</h4>
        <span className="rail-section-count">
          {index.movies.filter((m) => m.year === year).length} films that year
        </span>
      </div>
      <div className="shelf-grid">
        {specs.map((spec, i) => (
          <figure key={spec.id}>
            <Poster spec={spec} interactive onClick={() => onSelect(films[i].id)} />
            <figcaption>
              <span className="shelf-title">{films[i].title}</span>
              <span className="shelf-meta">{spec.archetype}</span>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

export function Chronicle({
  index, palette, filters, year, focusId, onSelect, onYearChange, onDecade,
}: Props) {
  const rowRefs = useRef(new Map<number, HTMLDivElement>());

  const years = useMemo(() => {
    const list: Array<{ year: number; films: typeof index.movies }> = [];
    for (let y = index.maxYear; y >= index.minYear; y -= 1) {
      const films = index.movies
        .filter((movie) => movie.year === y)
        .filter((movie) => !filters.genres.length || movie.genres.some((g) => filters.genres.includes(g)))
        .filter((movie) => !filters.franchiseId || movie.franchiseIds.includes(filters.franchiseId))
        .filter((movie) => !filters.productionHouseId || movie.productionHouseIds.includes(filters.productionHouseId))
        .sort((a, b) => (b.voteCount ?? 0) - (a.voteCount ?? 0));
      if (films.length) list.push({ year: y, films });
    }
    return list;
  }, [index, filters]);

  const decadeCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const movie of index.movies) counts.set(movie.decade, (counts.get(movie.decade) ?? 0) + 1);
    return counts;
  }, [index.movies]);

  // Follow the scrubber, but not on first paint — otherwise opening this view
  // jumps straight past its own header and era rail.
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    rowRefs.current.get(year)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [year]);

  return (
    <div className="chronicle">
      <div className="chronicle-inner">
        <header className="chronicle-head">
          <div>
            <div className="eyebrow">1970 — 2026 · {index.movies.length} films</div>
            <h2>Fifty-six years, <em>year by year</em></h2>
          </div>
          <p className="prose" style={{ maxWidth: 320 }}>
            Scrub the timeline below or pick an era. The graph, the palette and
            this chronicle stay in step with one another.
          </p>
        </header>

        <div className="era-rail">
          {ERAS.map((era) => (
            <button
              key={era.key}
              type="button"
              className="era-cell"
              style={{ ["--era-accent" as string]: era.accent }}
              aria-pressed={palette.decade === era.decade}
              onClick={() => onDecade(era.decade)}
            >
              <div className="era-cell-decade">{era.label}</div>
              <div className="era-cell-title">{era.title}</div>
              <div className="era-cell-mood">{era.mood.slice(0, 3).join(" · ")}</div>
              <div className="era-cell-count">{decadeCounts.get(era.decade) ?? 0} films</div>
            </button>
          ))}
        </div>

        {focusId && (
          <CareerStrip index={index} entityId={focusId} palette={palette} onSelect={onSelect} />
        )}

        <YearShelf index={index} year={year} onSelect={onSelect} />

        <div className="year-river">
          {years.map(({ year: rowYear, films }) => (
            <div
              key={rowYear}
              className="year-row"
              data-active={rowYear === year}
              ref={(el) => { if (el) rowRefs.current.set(rowYear, el); }}
            >
              <button
                type="button"
                className="year-label numeral"
                onClick={() => onYearChange(rowYear)}
                aria-label={`Move the timeline to ${rowYear}`}
              >
                {rowYear}
              </button>
              <div className="year-films">
                {films.map((film) => (
                  <button
                    key={film.id}
                    type="button"
                    className="film-pill"
                    onClick={() => onSelect(film.id)}
                  >
                    <span className="film-pill-dot" />
                    {film.title}
                    <span className="film-pill-rating">{formatRating(film.rating)}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
