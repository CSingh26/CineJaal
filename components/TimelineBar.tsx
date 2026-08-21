"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { GraphIndex } from "@/lib/cinejaal/graph";
import type { EraPalette } from "@/lib/cinejaal/era";
import { ERAS, withAlpha } from "@/lib/cinejaal/era";

export type YearMode = "archive" | "window" | "upto";

interface Props {
  index: GraphIndex;
  palette: EraPalette;
  year: number;
  mode: YearMode;
  /** Half-width of the moving window, in years. */
  windowSize: number;
  histogram: number[];
  /** Years the selected entity was active, marked on the track. */
  activeYears: number[];
  onYearChange: (year: number) => void;
  onModeChange: (mode: YearMode) => void;
}

const MODE_LABEL: Record<YearMode, string> = {
  archive: "All years",
  window: "Window",
  upto: "Up to",
};

export function TimelineBar({
  index, palette, year, mode, windowSize, histogram, activeYears, onYearChange, onModeChange,
}: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const span = index.maxYear - index.minYear;
  const peak = Math.max(...histogram, 1);

  const ratio = (value: number) => (value - index.minYear) / span;

  const setFromClientX = useCallback((clientX: number) => {
    // Map against the plot, not the padded track: the handle is positioned
    // inside the plot, so measuring the track made a click land a year or two
    // off from where the reader pressed.
    const plot = plotRef.current;
    if (!plot) return;
    const rect = plot.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    onYearChange(Math.round(index.minYear + t * span));
  }, [index.minYear, onYearChange, span]);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (draggingRef.current) setFromClientX(event.clientX);
    };
    const up = () => { draggingRef.current = false; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [setFromClientX]);

  const bars = useMemo(
    () => histogram.map((count, i) => ({
      year: index.minYear + i,
      count,
      height: (count / peak) * 100,
    })),
    [histogram, index.minYear, peak],
  );

  const activeSet = useMemo(() => new Set(activeYears), [activeYears]);

  const windowStyle = useMemo(() => {
    if (mode === "archive") return null;
    const from = mode === "upto" ? index.minYear : Math.max(index.minYear, year - windowSize);
    const to = mode === "upto" ? year : Math.min(index.maxYear, year + windowSize);
    return {
      left: `${ratio(from) * 100}%`,
      width: `${(ratio(to) - ratio(from)) * 100}%`,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, year, windowSize, index.minYear, index.maxYear, span]);

  return (
    <div className="timeline">
      <div className="timeline-readout">
        <div>
          <div className="eyebrow" style={{ marginBottom: 4 }}>
            {mode === "archive" ? "Complete archive" : mode === "upto" ? `1970 → ${year}` : `${year - windowSize} → ${year + windowSize}`}
          </div>
          <div className="timeline-era">
            {palette.label} <span className="timeline-era-title">{palette.title}</span>
          </div>
        </div>
        <div className="timeline-mood">{palette.mood.join(" · ")}</div>
      </div>

      <div
        className="timeline-track"
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Scrub through Hindi cinema history"
        aria-valuemin={index.minYear}
        aria-valuemax={index.maxYear}
        aria-valuenow={year}
        aria-valuetext={`${year}, ${palette.title}`}
        onPointerDown={(event) => {
          draggingRef.current = true;
          setFromClientX(event.clientX);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") { event.preventDefault(); onYearChange(Math.min(index.maxYear, year + 1)); }
          if (event.key === "ArrowLeft") { event.preventDefault(); onYearChange(Math.max(index.minYear, year - 1)); }
          if (event.key === "PageUp") { event.preventDefault(); onYearChange(Math.min(index.maxYear, year + 10)); }
          if (event.key === "PageDown") { event.preventDefault(); onYearChange(Math.max(index.minYear, year - 10)); }
          if (event.key === "Home") { event.preventDefault(); onYearChange(index.minYear); }
          if (event.key === "End") { event.preventDefault(); onYearChange(index.maxYear); }
        }}
      >
        <div className="timeline-mode">
          {(["archive", "window", "upto"] as YearMode[]).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => { event.stopPropagation(); onModeChange(value); }}
            >
              {MODE_LABEL[value]}
            </button>
          ))}
        </div>

        <div className="timeline-plot" ref={plotRef}>
          {windowStyle && <div className="timeline-window" style={windowStyle} />}
          <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
            {/* Era bands, tinted with each era's own accent */}
            {ERAS.map((era, i) => {
              const from = Math.max(index.minYear, era.decade);
              const to = i + 1 < ERAS.length ? ERAS[i + 1].decade : index.maxYear + 1;
              const x = ratio(from) * 1000;
              const w = (ratio(Math.min(to, index.maxYear + 1)) - ratio(from)) * 1000;
              return (
                <rect key={era.key} x={x} y={0} width={Math.max(0, w)} height={100}
                  fill={withAlpha(era.accent, 0.07)} />
              );
            })}
            {bars.map((bar) => (
              <rect
                key={bar.year}
                x={ratio(bar.year) * 1000}
                y={100 - bar.height}
                width={1000 / (span + 1) - 0.6}
                height={Math.max(bar.height, bar.count ? 1.5 : 0)}
                fill={activeSet.has(bar.year) ? palette.accent : withAlpha(palette.ink, 0.34)}
              />
            ))}
          </svg>
          <div
            className="timeline-handle"
            style={{
              left: `${ratio(year) * 100}%`,
              // Pull the year badge back inside the track at the extremes.
              ["--edge-shift" as string]:
                ratio(year) < 0.05 ? "26px" : ratio(year) > 0.95 ? "-26px" : "0px",
            }}
            data-year={year}
          />
        </div>

        <div className="timeline-axis" aria-hidden="true">
          {[1970, 1980, 1990, 2000, 2010, 2020, 2026].map((tick) => (
            <span key={tick}>{tick}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
