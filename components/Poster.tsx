"use client";

import { useId, useMemo } from "react";
import { withAlpha } from "@/lib/cinejaal/era";
import { fitLines } from "@/lib/cinejaal/typemetrics";
import type { PosterSpec } from "@/lib/cinejaal/poster";

const W = 600;
const H = 900;
const MARGIN = 46;
/** Height of the credit register at the foot of every plate. */
const FOOTER = 118;
const PLATE = W - MARGIN * 2;

interface TitleFit {
  size: number;
  widths: number[];
  leading: number;
  /** Height of the whole type block, used to size the clear register behind it. */
  height: number;
}

function titleFit(spec: PosterSpec, width: number, maxSize: number): TitleFit {
  const { size, widths } = fitLines(spec.lines, width, maxSize);
  const leading = size * 0.87;
  return { size, widths, leading, height: leading * (spec.lines.length - 1) + size };
}

/** A clear register sized to the type it sits behind, never a fixed slab. */
function Register({
  fit, y, fill, full = true, pad = 46,
}: { fit: TitleFit; y: number; fill: string; full?: boolean; pad?: number }) {
  return (
    <rect
      x={full ? 0 : MARGIN}
      y={y - fit.size * 0.86 - pad}
      width={full ? W : PLATE}
      height={fit.height + pad * 2}
      fill={fill}
    />
  );
}

interface Props {
  spec: PosterSpec;
  interactive?: boolean;
  onClick?: () => void;
  className?: string;
}

/**
 * Display type set to a measured width.
 *
 * `textLength` pins each line to the width the metrics table predicted, so a
 * title can never spill off the plate no matter how the face resolves.
 */
function TitleBlock({
  spec, x, y, fit, color, anchor = "start", italic = false,
}: {
  spec: PosterSpec; x: number; y: number; fit: TitleFit; color: string;
  anchor?: "start" | "middle" | "end"; italic?: boolean;
}) {
  const { size, widths, leading } = fit;
  return (
    <g className="poster-shift">
      {spec.lines.map((line, i) => (
        <text
          key={`${line}-${i}`}
          x={x}
          y={y + i * leading}
          textAnchor={anchor}
          textLength={widths[i]}
          lengthAdjust="spacingAndGlyphs"
          fill={color}
          style={{
            fontFamily: "var(--font-display)",
            fontSize: size,
            fontWeight: 500,
            fontStyle: italic ? "italic" : "normal",
          }}
        >
          {line}
        </text>
      ))}
    </g>
  );
}

function FranchiseGlyph({ glyph, color, rotation }: { glyph: number; color: string; rotation: number }) {
  const shapes = [
    <path key="0" d="M0-19 15 0 0 19-15 0Z" />,
    <path key="1" d="M-16-16h32v32h-32Z M-7-7h14v14h-14Z" fillRule="evenodd" />,
    <path key="2" d="M0-18A18 18 0 1 1 0 18A18 18 0 1 1 0-18Z M0-8A8 8 0 1 0 0 8A8 8 0 1 0 0-8Z" fillRule="evenodd" />,
    <path key="3" d="M-17 9 0-17 17 9Z" />,
    <path key="4" d="M-18-3.5h36v7h-36Z M-3.5-18v36h7v-36Z" />,
    <path key="5" d="M-15-15 15 15M15-15-15 15" stroke="currentColor" strokeWidth="6" fill="none" strokeLinecap="round" />,
  ];
  return <g transform={`rotate(${rotation})`} color={color} fill={color}>{shapes[glyph % shapes.length]}</g>;
}

export function Poster({ spec, interactive = false, onClick, className }: Props) {
  const uid = useId().replace(/:/g, "");
  const k = spec.k;
  const ink = spec.ink;
  const soft = withAlpha(ink, 0.62);

  /** An abstract web whose density comes from the film's real connection count. */
  const web = useMemo(() => {
    const count = Math.max(9, Math.min(30, spec.motifs.connections.nodes || 14));
    const nodes = Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2 + k[i % k.length] * 1.6;
      const r = 110 + k[(i * 3) % k.length] * 230;
      return { x: 300 + Math.cos(a) * r, y: 470 + Math.sin(a) * r * 0.94 };
    });
    const links: Array<[number, number]> = [];
    for (let i = 0; i < nodes.length; i += 1) {
      links.push([i, (i + 1 + Math.floor(k[i % k.length] * 4)) % nodes.length]);
    }
    return { nodes, links };
  }, [spec.motifs.connections.nodes, k]);

  // One fit for the whole poster: the archetype only decides where the block
  // sits, never whether it fits.
  const MAX_SIZE: Record<string, number> = {
    solar: 150, strata: 130, monolith: 116, grid: 126,
    orbit: 122, split: 134, halftone: 126, constellation: 124,
  };
  const fit = titleFit(spec, PLATE, MAX_SIZE[spec.archetype] ?? 126);

  const body = (() => {
    switch (spec.archetype) {
      case "solar": {
        // A sun the size of the plate, cropped by the edges.
        const cy = 620 + k[0] * 150;
        const r = 330 + k[1] * 190;
        return (
          <>
            <circle cx={300 + (k[2] - 0.5) * 130} cy={cy} r={r} fill={spec.accent} />
            <circle cx={300 + (k[2] - 0.5) * 130} cy={cy} r={r * 0.58} fill={spec.accent2} opacity={0.9} />
            <circle cx={300 + (k[2] - 0.5) * 130} cy={cy} r={r * 0.24} fill={spec.paper} opacity={0.92} />
            <g>
              {Array.from({ length: 6 }, (_, i) => (
                <rect key={i} x={MARGIN} y={150 + i * 13} width={PLATE * (1 - i * 0.13)} height={3} fill={ink} opacity={0.5 - i * 0.06} />
              ))}
            </g>
            <TitleBlock spec={spec} x={MARGIN} y={300} fit={fit} color={ink} />
          </>
        );
      }
      case "strata": {
        // Full-bleed bands, the title knocked into a clear register.
        const bands = 7 + Math.floor(k[0] * 4);
        let y = 120;
        const rects = [];
        for (let i = 0; i < bands && y < H; i += 1) {
          const h = 20 + k[(i + 2) % k.length] * 130;
          rects.push(
            <rect key={i} x={0} y={y} width={W} height={h}
              fill={i % 3 === 0 ? spec.accent : i % 3 === 1 ? spec.accent2 : ink}
              opacity={0.2 + (i / bands) * 0.75} />,
          );
          y += h + 4;
        }
        const clearY = 300 + k[3] * 120;
        return (
          <>
            {rects}
            <Register fit={fit} y={clearY + 96} fill={spec.paper} />
            <TitleBlock spec={spec} x={MARGIN} y={clearY + 96} fit={fit} color={ink} />
          </>
        );
      }
      case "monolith": {
        const x = 40 + k[0] * 90;
        const width = 250 + k[1] * 160;
        return (
          <>
            <rect x={x} y={0} width={width} height={H} fill={spec.accent} />
            <rect x={x + width * 0.24} y={0} width={width * 0.1} height={H} fill={spec.accent2} opacity={0.85} />
            <g fill={spec.paper} opacity={0.28}>
              {Array.from({ length: 14 }, (_, i) => (
                <rect key={i} x={x + 16} y={60 + i * 58} width={width - 32} height={2} />
              ))}
            </g>
            <g className="poster-shift">
              {(() => {
                const { size, widths } = fitLines([spec.movie.title], H - 160, 108);
                return (
                  <text
                    transform={`translate(${W - 78} ${H - 74}) rotate(-90)`}
                    fill={ink}
                    textLength={widths[0]}
                    lengthAdjust="spacingAndGlyphs"
                    style={{ fontFamily: "var(--font-display)", fontSize: size, fontWeight: 500 }}
                  >
                    {spec.movie.title}
                  </text>
                );
              })()}
            </g>
          </>
        );
      }
      case "grid": {
        const cols = 4;
        const rows = 5;
        const cellW = PLATE / cols;
        const cellH = 560 / rows;
        return (
          <>
            <g>
              {Array.from({ length: cols * rows }, (_, i) => {
                const v = k[i % k.length];
                const on = v > 0.4;
                const round = v > 0.82;
                const cx = MARGIN + (i % cols) * cellW;
                const cy = 190 + Math.floor(i / cols) * cellH;
                if (!on) return null;
                const fill = i % 3 === 0 ? spec.accent : i % 3 === 1 ? spec.accent2 : ink;
                return round ? (
                  <circle key={i} cx={cx + cellW / 2} cy={cy + cellH / 2}
                    r={Math.min(cellW, cellH) / 2 - 2} fill={fill} opacity={0.55 + v * 0.45} />
                ) : (
                  <rect key={i} x={cx} y={cy} width={cellW - 3} height={cellH - 3}
                    fill={fill} opacity={0.45 + v * 0.55} />
                );
              })}
              {Array.from({ length: rows + 1 }, (_, i) => (
                <line key={`h${i}`} x1={MARGIN} x2={W - MARGIN} y1={190 + i * cellH - 1.5} y2={190 + i * cellH - 1.5}
                  stroke={spec.paper} strokeWidth={3} />
              ))}
            </g>
            <Register fit={fit} y={480} fill={spec.paper} pad={34} />
            <TitleBlock spec={spec} x={MARGIN} y={480} fit={fit} color={ink} />
          </>
        );
      }
      case "orbit": {
        return (
          <>
            <g transform={`translate(300 ${520 + k[4] * 70})`}>
              {Array.from({ length: 7 }, (_, i) => (
                <ellipse key={i} rx={64 + i * 52} ry={(64 + i * 52) * (0.42 + k[i % k.length] * 0.55)}
                  fill="none" stroke={i % 2 ? spec.accent : spec.accent2}
                  strokeWidth={i === 2 ? 4 : 1.4} opacity={0.3 + i * 0.09}
                  transform={`rotate(${k[i % k.length] * 70 - 35})`} />
              ))}
              <circle r={38 + k[3] * 34} fill={spec.accent} />
              <circle r={(38 + k[3] * 34) * 0.42} fill={spec.paper} />
            </g>
            <Register fit={fit} y={236} fill={spec.paper} pad={40} />
            <TitleBlock spec={spec} x={300} y={236} fit={fit} color={ink} anchor="middle" />
          </>
        );
      }
      case "split": {
        const cut = 0.3 + k[0] * 0.32;
        const skew = (k[1] - 0.5) * 220;
        return (
          <>
            <path d={`M0 0 H${W} V${H * cut + skew} L0 ${H * cut - skew} Z`} fill={spec.accent} />
            <path d={`M0 ${H * cut - skew} L${W} ${H * cut + skew} V${H} H0 Z`} fill={ink} opacity={0.9} />
            <g>
              {Array.from({ length: 7 }, (_, i) => (
                <line key={i} x1={0} x2={W}
                  y1={H * cut - skew + 26 + i * 30} y2={H * cut + skew + 26 + i * 30}
                  stroke={spec.accent2} strokeWidth={2} opacity={0.5 - i * 0.06} />
              ))}
            </g>
            <TitleBlock
              spec={spec}
              x={MARGIN}
              y={Math.max(fit.size, Math.min(H * cut - Math.abs(skew) - fit.height + fit.size - 40, 320))}
              fit={fit}
              color={spec.paper}
            />
          </>
        );
      }
      case "halftone": {
        const cols = 15;
        const rows = 26;
        const stepX = PLATE / (cols - 1);
        const stepY = 700 / rows;
        return (
          <>
            <g>
              {Array.from({ length: cols * rows }, (_, i) => {
                const col = i % cols;
                const row = Math.floor(i / cols);
                const t = row / rows;
                const wobble = 0.4 + k[(col + row) % k.length] * 0.9;
                const r = 1 + t * (stepX / 2) * wobble;
                if (r < 0.6) return null;
                return <circle key={i} cx={MARGIN + col * stepX} cy={140 + row * stepY} r={r}
                  fill={t > 0.6 ? spec.accent : spec.accent2} opacity={0.25 + t * 0.75} />;
              })}
            </g>
            <Register fit={fit} y={432} fill={spec.paper} />
            <TitleBlock spec={spec} x={MARGIN} y={432} fit={fit} color={ink} />
          </>
        );
      }
      case "constellation":
      default: {
        return (
          <>
            <g className="poster-web">
              {web.links.map(([a, b], i) => (
                <line key={i} x1={web.nodes[a].x} y1={web.nodes[a].y}
                  x2={web.nodes[b].x} y2={web.nodes[b].y}
                  stroke={ink} strokeWidth={1.1} opacity={0.36} />
              ))}
              {web.nodes.map((n, i) => (
                <circle key={i} cx={n.x} cy={n.y} r={3 + k[i % k.length] * 12}
                  fill={i % 4 === 0 ? spec.accent2 : spec.accent} />
              ))}
            </g>
            <Register fit={fit} y={452} fill={spec.paper} />
            <line x1={0} y1={452 - fit.size * 0.86 - 46} x2={W} y2={452 - fit.size * 0.86 - 46} stroke={ink} strokeWidth={2} />
            <line x1={0} y1={452 - fit.size * 0.86 + fit.height + 46} x2={W} y2={452 - fit.size * 0.86 + fit.height + 46} stroke={ink} strokeWidth={2} />
            <TitleBlock spec={spec} x={MARGIN} y={452} fit={fit} color={ink} />
          </>
        );
      }
    }
  })();

  const houseRule = spec.motifs.house?.rule ?? 0;

  return (
    <div
      className={`poster${interactive ? " poster-interactive" : ""}${className ? ` ${className}` : ""}`}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={onClick ? `Open ${spec.movie.title}` : undefined}
      onKeyDown={onClick ? (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); }
      } : undefined}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" role="img"
        aria-label={`CineJaal poster for ${spec.movie.title}, ${spec.movie.year}`}>
        <defs>
          <filter id={`grain-${uid}`} x="0" y="0" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" seed={spec.seed % 100} />
            <feColorMatrix type="saturate" values="0" />
          </filter>
          <clipPath id={`plate-${uid}`}><rect width={W} height={H} /></clipPath>
        </defs>

        <g clipPath={`url(#plate-${uid})`}>
          <rect width={W} height={H} fill={spec.paper} />
          {body}

          <g style={{ fontFamily: "var(--font-mono)", fontSize: 14, letterSpacing: "0.26em" }} fill={soft}>
            <text x={MARGIN} y={64}>CINEJAAL</text>
            <text x={W - MARGIN} y={64} textAnchor="end">{spec.movie.year}</text>
          </g>
          <line className="poster-rule" x1={MARGIN} y1={84} x2={W - MARGIN} y2={84} stroke={ink} strokeWidth={2.5} />

          {/* Credit register. A print-style colophon band, on stock, so the
              billing block stays legible whichever composition bleeds into it. */}
          <g>
            <rect x={0} y={H - FOOTER} width={W} height={FOOTER} fill={spec.paper} />
            <line x1={0} y1={H - FOOTER} x2={W} y2={H - FOOTER} stroke={ink} strokeWidth={2} />
            <g style={{ fontFamily: "var(--font-mono)", fontSize: 13.5, letterSpacing: "0.14em" }} fill={soft}>
              {spec.credits.director && <text x={MARGIN} y={H - FOOTER + 34}>DIR. {spec.credits.director.toUpperCase()}</text>}
              {spec.credits.music && <text x={MARGIN} y={H - FOOTER + 56}>MUSIC {spec.credits.music.toUpperCase()}</text>}
              {spec.credits.house && <text x={MARGIN} y={H - FOOTER + 78}>{spec.credits.house.toUpperCase()}</text>}
              <text x={W - MARGIN} y={H - FOOTER + 34} textAnchor="end">
                {spec.movie.genres.slice(0, 2).join(" · ").toUpperCase()}
              </text>
              {spec.credits.franchise && (
                <text x={W - MARGIN} y={H - FOOTER + 56} textAnchor="end">
                  {spec.credits.franchise.toUpperCase()}
                </text>
              )}
              {spec.movie.runtimeMinutes ? (
                <text x={W - MARGIN} y={H - FOOTER + 78} textAnchor="end">
                  {spec.movie.runtimeMinutes} MIN
                </text>
              ) : null}
            </g>
          </g>

          {/* Production-house design language: a recurring rule at the foot */}
          {houseRule === 0 && <rect x={0} y={H - 22} width={W} height={7} fill={spec.accent} />}
          {houseRule === 1 && (
            <g fill={spec.accent}>{Array.from({ length: 11 }, (_, i) => (
              <rect key={i} x={MARGIN + i * 46} y={H - 22} width={24} height={7} />
            ))}</g>
          )}
          {houseRule === 2 && <rect x={MARGIN} y={H - 22} width={180} height={7} fill={spec.accent} />}
          {houseRule === 3 && (
            <g stroke={spec.accent} strokeWidth={3} fill="none">
              <line x1={MARGIN} y1={H - 20} x2={W - MARGIN} y2={H - 20} />
              <line x1={MARGIN} y1={H - 11} x2={330} y2={H - 11} />
            </g>
          )}
          {houseRule === 4 && <circle cx={W - MARGIN} cy={H - 18} r={10} fill={spec.accent} />}

          {spec.motifs.franchise && (
            <g transform={`translate(${W - 82} 148)`}>
              <FranchiseGlyph
                glyph={spec.motifs.franchise.glyph}
                rotation={spec.motifs.franchise.rotation}
                color={spec.accent}
              />
            </g>
          )}

          <rect className="poster-grain" width={W} height={H}
            filter={`url(#grain-${uid})`} opacity={0.05 + spec.grain * 0.14} />
        </g>
      </svg>
    </div>
  );
}
