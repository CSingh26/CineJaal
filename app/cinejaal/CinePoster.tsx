"use client";

import type { CSSProperties } from "react";
import { hashNumber, type CineNode } from "./model";
import { eraForYear } from "./theme";

interface CinePosterProps {
  movie: CineNode;
  compact?: boolean;
  interactive?: boolean;
}

export function CinePoster({
  movie,
  compact = false,
  interactive = true,
}: CinePosterProps) {
  const seed = hashNumber(movie.id);
  const era = eraForYear(movie.year || 2020);
  const geometry = seed % 6;
  const layout = (seed >>> 4) % 6;
  const lineCount = 3 + ((seed >>> 8) % 7);
  const titleSize =
    movie.label.length <= 12
      ? "clamp(1.15rem, 2.4vw, 2.8rem)"
      : movie.label.length <= 26
        ? "clamp(.9rem, 1.9vw, 2.1rem)"
        : "clamp(.72rem, 1.45vw, 1.55rem)";
  const style = {
    "--poster-bg": era.panel,
    "--poster-ink": era.ink,
    "--poster-accent": era.accent,
    "--poster-secondary": era.secondary,
    "--poster-trace": era.trace,
    "--poster-rotation": String((seed % 17) - 8) + "deg",
    "--poster-offset": String((seed >>> 12) % 38) + "%",
    "--poster-title-size": titleSize,
  } as CSSProperties;

  return (
    <article
      className={
        "cine-poster poster-geometry-" +
        geometry +
        " poster-layout-" +
        layout +
        (compact ? " is-compact" : "") +
        (interactive ? " is-interactive" : "")
      }
      style={style}
      aria-label={"Original CineJaal interpretation for " + movie.label}
    >
      <div className="poster-grid" aria-hidden="true" />
      <div className="poster-orbit poster-orbit-a" aria-hidden="true" />
      <div className="poster-orbit poster-orbit-b" aria-hidden="true" />
      <div className="poster-block poster-block-a" aria-hidden="true" />
      <div className="poster-block poster-block-b" aria-hidden="true" />
      <div className="poster-lines" aria-hidden="true">
        {Array.from({ length: lineCount }).map((_, index) => (
          <span key={index} style={{ "--line": index } as CSSProperties} />
        ))}
      </div>
      <div className="poster-index">
        <span>CJ/{String(movie.year || "—").slice(-2)}</span>
        <span>{movie.genres[0] || "Hindi cinema"}</span>
      </div>
      <div className="poster-title-wrap">
        <h3>{movie.label}</h3>
        {movie.originalTitle && movie.originalTitle !== movie.label ? (
          <p>{movie.originalTitle}</p>
        ) : null}
      </div>
      <div className="poster-credit">
        <span>{movie.year || "Year unknown"}</span>
        <span>{movie.runtime ? movie.runtime + " min" : "CineJaal study"}</span>
      </div>
      <div className="poster-registration" aria-hidden="true">
        <span />
        <span />
      </div>
    </article>
  );
}
