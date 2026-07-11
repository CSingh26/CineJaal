"use client";

import { useMemo } from "react";
import { CinePoster } from "./CinePoster";
import {
  displayKind,
  rankNode,
  type CineEdge,
  type CineNode,
} from "./model";

interface TimelineSceneProps {
  nodes: CineNode[];
  edges: CineEdge[];
  selectedId: string | null;
  activeYear: number;
  onSelect: (id: string) => void;
  onLocate: (id: string) => void;
}

export function TimelineScene({
  nodes,
  edges,
  selectedId,
  activeYear,
  onSelect,
  onLocate,
}: TimelineSceneProps) {
  const nodeById = useMemo(
    () => new Map(nodes.map((node) => [node.id, node])),
    [nodes],
  );
  const movies = useMemo(
    () => nodes.filter((node) => node.kind === "movie" && node.year),
    [nodes],
  );
  const selected = selectedId ? nodeById.get(selectedId) : undefined;
  const relatedMovies = useMemo(() => {
    if (!selected) return [];
    if (selected.kind === "movie") return [selected];
    const ids = new Set<string>();
    for (const edge of edges) {
      if (edge.source === selected.id) ids.add(edge.target);
      if (edge.target === selected.id) ids.add(edge.source);
    }
    return movies
      .filter((movie) => ids.has(movie.id))
      .sort((a, b) => (a.year || 0) - (b.year || 0));
  }, [edges, movies, selected]);
  const yearCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const movie of movies) {
      if (movie.year) counts.set(movie.year, (counts.get(movie.year) || 0) + 1);
    }
    return counts;
  }, [movies]);
  const maxCount = Math.max(1, ...yearCounts.values());
  const years = Array.from({ length: 57 }, (_, index) => 1970 + index);
  const spotlight = useMemo(() => {
    const source = relatedMovies.length
      ? relatedMovies
      : movies.filter(
          (movie) =>
            (movie.year || 0) >= activeYear - 4 &&
            (movie.year || 0) <= activeYear + 1,
        );
    return [...source]
      .sort((a, b) => rankNode(b) - rankNode(a))
      .slice(0, 10);
  }, [activeYear, movies, relatedMovies]);

  return (
    <section className="timeline-scene" data-testid="timeline-view">
      <header className="timeline-scene-header">
        <div>
          <span className="eyebrow">Chronological cut</span>
          <h2>
            {selected
              ? selected.label + " through time"
              : "A network written across decades"}
          </h2>
        </div>
        <p>
          {selected
            ? selected.kind === "movie"
              ? "Selected film · one archive entry"
              : displayKind(selected) +
                " · " +
                relatedMovies.length +
                " connected films in this archive"
            : "Scrub the master timeline to recolor the exhibition and reveal a moving five-year window."}
        </p>
      </header>

      <div className="career-line" aria-label="Film activity by year">
        <div className="career-line-axis">
          {years.map((year) => {
            const count = yearCounts.get(year) || 0;
            const selectedCount = relatedMovies.filter((movie) => movie.year === year).length;
            return (
              <button
                type="button"
                className={
                  "career-year" +
                  (Math.abs(year - activeYear) <= 2 ? " is-in-window" : "") +
                  (year === activeYear ? " is-active" : "")
                }
                key={year}
                onClick={() => {
                  const movie = movies
                    .filter((item) => item.year === year)
                    .sort((a, b) => rankNode(b) - rankNode(a))[0];
                  if (movie) onSelect(movie.id);
                }}
                aria-label={
                  year +
                  ": " +
                  count +
                  " films" +
                  (selectedCount ? ", " + selectedCount + " connected to selection" : "")
                }
              >
                <span
                  className="career-year-bar"
                  style={{
                    height:
                      String(Math.max(3, (count / maxCount) * 64)) + "px",
                  }}
                />
                {selectedCount ? (
                  <span
                    className="career-year-selected"
                    style={{
                      height:
                        String(Math.max(4, Math.min(58, selectedCount * 7))) +
                        "px",
                    }}
                  />
                ) : null}
                {year % 10 === 0 ? <em>{year}</em> : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="timeline-editorial-grid">
        <div className="timeline-ledger">
          <span className="eyebrow">
            {relatedMovies.length ? "Selected career ledger" : "Era ledger"}
          </span>
          <ol>
            {(relatedMovies.length
              ? relatedMovies.slice(-12)
              : [...movies]
                  .filter(
                    (movie) =>
                      (movie.year || 0) >= activeYear - 2 &&
                      (movie.year || 0) <= activeYear + 2,
                  )
                  .sort((a, b) => (a.year || 0) - (b.year || 0))
                  .slice(0, 12)
            ).map((movie) => (
              <li key={movie.id}>
                <button type="button" onClick={() => onSelect(movie.id)}>
                  <time>{movie.year}</time>
                  <span>{movie.label}</span>
                  <em>{movie.genres[0] || "Hindi film"}</em>
                </button>
              </li>
            ))}
          </ol>
        </div>
        <div className="timeline-poster-strip">
          {spotlight.map((movie) => (
            <button
              type="button"
              className="timeline-poster-button"
              key={movie.id}
              onClick={() => {
                onSelect(movie.id);
                onLocate(movie.id);
              }}
              aria-label={"Open " + movie.label + " in the graph"}
            >
              <CinePoster movie={movie} compact />
              <span>
                <strong>{movie.label}</strong>
                <small>{movie.year}</small>
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
