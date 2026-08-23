"use client";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  type RefObject,
} from "react";
import type { GraphIndex } from "@/lib/cinejaal/graph";
import type { Scene } from "@/lib/cinejaal/scene";
import { withAlpha, type EraPalette } from "@/lib/cinejaal/era";
import type { GraphNode, Relationship } from "@/lib/cinejaal/types";

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface GraphCanvasHandle {
  flyTo: (nodeId: string, zoom?: number) => void;
  frame: (nodeIds: string[], padding?: number) => void;
  zoomBy: (factor: number) => void;
  reset: () => void;
}

interface Props {
  index: GraphIndex;
  scene: Scene;
  palette: EraPalette;
  focusId: string | null;
  hoverId: string | null;
  /** Path node ids in order; animated as a travelling highlight. */
  pathIds: string[];
  /** 0–1 progress of the path reveal. */
  pathProgress: number;
  onHover: (id: string | null, point: { x: number; y: number } | null) => void;
  onSelect: (id: string) => void;
  onExpand: (id: string) => void;
  onBackgroundClick: () => void;
  handleRef: RefObject<GraphCanvasHandle | null>;
  showClusterLabels: boolean;
  /** Reserve the upper-left for the overlay headline. */
  keepOut: boolean;
}

/**
 * Edge styling.
 *
 * Only the relationships that give the map its structure carry colour. Cast and
 * playback credits are the bulk of the edges, so they are drawn as faint ink —
 * they read as the weave holding the map together rather than as thousands of
 * competing coloured threads.
 */
const EDGE_STYLE: Record<Relationship, { key: "ink" | "accent" | "accent2" | "accent3"; alpha: number; width: number }> = {
  ACTED_IN: { key: "ink", alpha: 0.052, width: 0.55 },
  SANG_FOR: { key: "ink", alpha: 0.042, width: 0.5 },
  COMPOSED_FOR: { key: "ink", alpha: 0.075, width: 0.6 },
  DIRECTED: { key: "accent", alpha: 0.17, width: 0.85 },
  PRODUCED: { key: "accent2", alpha: 0.12, width: 0.75 },
  PART_OF_FRANCHISE: { key: "accent3", alpha: 0.34, width: 1.3 },
};

/**
 * Memoised `rgba()` strings.
 *
 * The draw loop asks for a colour at an alpha thousands of times per frame, and
 * `withAlpha` re-parses the hex each time. Caching on a quantised alpha turns
 * that into a map lookup, which is most of the difference between a 14 ms and a
 * 4 ms frame at this node count.
 */
const rgbaCache = new Map<string, string>();
function rgba(hex: string, alpha: number): string {
  const bucket = Math.round(Math.min(1, Math.max(0, alpha)) * 100);
  const key = `${hex}${bucket}`;
  let value = rgbaCache.get(key);
  if (value === undefined) {
    value = withAlpha(hex, bucket / 100);
    rgbaCache.set(key, value);
  }
  return value;
}

/**
 * Measured label widths, keyed on text and font.
 *
 * Setting `ctx.font` invalidates the browser's shaping cache, so measuring each
 * label after a font change is the dominant cost of the label pass. Labels and
 * their sizes are stable between frames, so measuring once is enough.
 */
const textWidthCache = new Map<string, number>();
function measure(ctx: CanvasRenderingContext2D, text: string, font: string): number {
  const key = `${font}\u0000${text}`;
  let width = textWidthCache.get(key);
  if (width === undefined) {
    ctx.font = font;
    width = ctx.measureText(text).width;
    textWidthCache.set(key, width);
  }
  return width;
}

/** Fixed ladder of cluster-label sizes, so the display face rasterises once each. */
const CLUSTER_LABEL_SIZES = [13, 16, 19, 23, 27, 32, 38, 44, 51, 58];

const MIN_ZOOM = 0.14;
const MAX_ZOOM = 7;
const HIT_RADIUS = 15;

function nodeRadius(node: GraphNode): number {
  const base =
    node.type === "movie" ? 2.1 + node.weight * 30
    : node.type === "franchise" ? 3.8 + node.weight * 24
    : node.type === "production-house" ? 2.8 + node.weight * 24
    : 1.9 + node.weight * 27;
  return Math.min(base, node.type === "movie" ? 9.5 : 8);
}

/** Squared-distance hit testing over a coarse spatial grid. */
class HitGrid {
  private cells = new Map<number, GraphNode[]>();
  private size: number;

  constructor(nodes: GraphNode[], size = 64) {
    this.size = size;
    for (const node of nodes) {
      const key = this.key(node.x, node.y);
      const list = this.cells.get(key);
      if (list) list.push(node);
      else this.cells.set(key, [node]);
    }
  }

  private key(x: number, y: number): number {
    return (Math.floor(x / this.size) & 0xffff) * 65536 + (Math.floor(y / this.size) & 0xffff);
  }

  nearest(x: number, y: number, radius: number): GraphNode | null {
    let best: GraphNode | null = null;
    let bestDist = radius * radius;
    const span = Math.ceil(radius / this.size);
    const cx = Math.floor(x / this.size);
    const cy = Math.floor(y / this.size);
    for (let ix = cx - span; ix <= cx + span; ix += 1) {
      for (let iy = cy - span; iy <= cy + span; iy += 1) {
        const list = this.cells.get((ix & 0xffff) * 65536 + (iy & 0xffff));
        if (!list) continue;
        for (const node of list) {
          const dx = node.x - x;
          const dy = node.y - y;
          const dist = dx * dx + dy * dy;
          if (dist < bestDist) {
            bestDist = dist;
            best = node;
          }
        }
      }
    }
    return best;
  }
}

export function GraphCanvas({
  index, scene, palette, focusId, hoverId, pathIds, pathProgress,
  onHover, onSelect, onExpand, onBackgroundClick, handleRef, showClusterLabels, keepOut,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: 0.42 });
  const fittedRef = useRef(false);
  const lastFrameRef = useRef(0);
  const keepOutRef = useRef(keepOut);
  const targetRef = useRef<Camera | null>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const dirtyRef = useRef(true);
  const rafRef = useRef(0);

  /** Per-node opacity, eased toward 1 when in scene and 0 when it leaves. */
  const alphaRef = useRef(new Map<string, number>());
  const sceneRef = useRef(scene);
  const paletteRef = useRef(palette);
  const stateRef = useRef({ focusId, hoverId, pathIds, pathProgress, showClusterLabels, keepOut });

  // The draw loop reads the latest props through refs rather than re-subscribing
  // on every change. Writing them in a layout effect keeps render pure.
  useLayoutEffect(() => {
    sceneRef.current = scene;
    paletteRef.current = palette;
    stateRef.current = { focusId, hoverId, pathIds, pathProgress, showClusterLabels, keepOut };
    keepOutRef.current = keepOut;
  });

  const markDirty = useCallback(() => { dirtyRef.current = true; }, []);

  const hitGrid = useMemo(() => new HitGrid(scene.nodes), [scene.nodes]);

  /**
   * Bounds of the drawn map.
   *
   * Taken at the 2nd/98th percentile rather than the true extremes: a handful of
   * outlying islands would otherwise force an opening zoom at which the dense
   * middle — the part worth looking at — is unreadably small.
   */
  const extent = useMemo(() => {
    const xs = index.nodes.map((n) => n.x).sort((a, b) => a - b);
    const ys = index.nodes.map((n) => n.y).sort((a, b) => a - b);
    const at = (list: number[], q: number) => list[Math.floor((list.length - 1) * q)];
    const minX = at(xs, 0.02), maxX = at(xs, 0.98);
    const minY = at(ys, 0.02), maxY = at(ys, 0.98);
    return { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
  }, [index.nodes]);

  const fitAll = useCallback((immediate = false) => {
    const { w, h } = sizeRef.current;
    if (!w || !h) return;
    // The editorial overlay owns the upper-left on wide screens, so the map is
    // fitted into — and centred on — what is actually left over.
    const inset = keepOutRef.current && w > 900 ? Math.min(400, w * 0.3) : 0;
    const available = w - inset - 90;
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.min(
      available / Math.max(extent.maxX - extent.minX, 1),
      (h - 56) / Math.max(extent.maxY - extent.minY, 1),
    )));
    const targetScreenX = inset + available / 2 + 45;
    const next = {
      x: extent.cx - (targetScreenX - w / 2) / zoom,
      y: extent.cy,
      zoom,
    };
    if (immediate) cameraRef.current = next;
    else targetRef.current = next;
    markDirty();
  }, [extent, markDirty]);
  const pathSet = useMemo(() => new Set(pathIds), [pathIds]);
  const pathIndex = useMemo(() => new Map(pathIds.map((id, i) => [id, i])), [pathIds]);


  // -- camera ---------------------------------------------------------------

  const toWorld = useCallback((sx: number, sy: number) => {
    const cam = cameraRef.current;
    const { w, h } = sizeRef.current;
    return { x: (sx - w / 2) / cam.zoom + cam.x, y: (sy - h / 2) / cam.zoom + cam.y };
  }, []);

  useImperativeHandle(handleRef, () => ({
    flyTo(nodeId, zoom) {
      const node = index.nodeById.get(nodeId);
      if (!node) return;
      targetRef.current = { x: node.x, y: node.y, zoom: zoom ?? Math.max(cameraRef.current.zoom, 1.15) };
      markDirty();
    },
    frame(nodeIds, padding = 130) {
      const nodes = nodeIds.map((id) => index.nodeById.get(id)).filter(Boolean) as GraphNode[];
      if (!nodes.length) return;
      const xs = nodes.map((n) => n.x);
      const ys = nodes.map((n) => n.y);
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      const { w, h } = sizeRef.current;
      const zoom = Math.min(
        (w - padding * 2) / Math.max(maxX - minX, 60),
        (h - padding * 2) / Math.max(maxY - minY, 60),
      );
      targetRef.current = {
        x: (minX + maxX) / 2,
        y: (minY + maxY) / 2,
        zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom)),
      };
      markDirty();
    },
    zoomBy(factor) {
      const cam = targetRef.current ?? cameraRef.current;
      targetRef.current = {
        ...cam,
        zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.zoom * factor)),
      };
      markDirty();
    },
    reset() {
      fitAll();
    },
  }), [index, markDirty, fitAll]);

  // -- sizing ---------------------------------------------------------------

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      sizeRef.current = { w: rect.width, h: rect.height, dpr };
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      if (!fittedRef.current && rect.width > 0) {
        fittedRef.current = true;
        fitAll(true);
      }
      markDirty();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [markDirty, fitAll]);

  useEffect(markDirty, [scene, palette, focusId, hoverId, pathProgress, showClusterLabels, keepOut, markDirty]);

  // -- render loop ----------------------------------------------------------

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const styles = getComputedStyle(document.documentElement);
    const displayFont = styles.getPropertyValue("--font-display").trim() || "Georgia, serif";
    const sansFont = styles.getPropertyValue("--font-sans").trim() || "system-ui, sans-serif";
    const monoFont = styles.getPropertyValue("--font-mono").trim() || "monospace";

    // Opt-in draw timing. Frame *intervals* measured from outside the page are
    // dominated by automation latency; the honest number is how long a single
    // draw takes, so the end-to-end tests switch this on and read it back.
    const perf = window as unknown as { __cinejaalPerf?: boolean; __cinejaalDraws?: number[] };

    const draw = () => {
      const drawStarted = perf.__cinejaalPerf ? performance.now() : 0;
      const cam = cameraRef.current;
      const target = targetRef.current;
      const { w, h, dpr } = sizeRef.current;
      const p = paletteRef.current;
      const s = sceneRef.current;
      const { focusId: fid, hoverId: hid, pathProgress: progress, showClusterLabels: clusters } = stateRef.current;

      // Ease the camera toward its target, framerate-independently. A fixed
      // per-frame fraction makes a fly-to take twice as long on a device
      // running at 30fps; deriving the fraction from elapsed time means the
      // move lands in the same wall-clock time everywhere.
      const now = performance.now();
      const dt = Math.min(64, now - (lastFrameRef.current || now - 16.7));
      lastFrameRef.current = now;

      let animating = false;
      if (target) {
        const ease = reduceMotion ? 1 : 1 - Math.pow(1 - 0.12, dt / 16.7);
        cam.x += (target.x - cam.x) * ease;
        cam.y += (target.y - cam.y) * ease;
        cam.zoom += (target.zoom - cam.zoom) * ease;
        if (
          Math.abs(target.x - cam.x) < 0.6 &&
          Math.abs(target.y - cam.y) < 0.6 &&
          Math.abs(target.zoom - cam.zoom) < 0.003
        ) {
          cameraRef.current = { ...target };
          targetRef.current = null;
        } else {
          animating = true;
        }
      }

      // Ease node opacity so filtering reads as a dissolve, not a cut — again
      // on elapsed time, so the dissolve is the same length on any device.
      const alphas = alphaRef.current;
      const step = reduceMotion ? 1 : 1 - Math.pow(1 - 0.14, dt / 16.7);
      for (const node of s.nodes) {
        const current = alphas.get(node.id) ?? 0;
        if (current < 1) {
          const next = current + (1 - current) * step;
          alphas.set(node.id, next > 0.995 ? 1 : next);
          if (next < 0.995) animating = true;
        }
      }
      for (const [id, value] of alphas) {
        if (s.visible.has(id)) continue;
        const next = value - value * step;
        if (next < 0.01) alphas.delete(id);
        else { alphas.set(id, next); animating = true; }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = p.bg;
      ctx.fillRect(0, 0, w, h);

      const project = (x: number, y: number) => ({
        x: (x - cam.x) * cam.zoom + w / 2,
        y: (y - cam.y) * cam.zoom + h / 2,
      });
      const margin = 90;
      const onScreen = (x: number, y: number) => x > -margin && x < w + margin && y > -margin && y < h + margin;

      // --- neighbourhood names -------------------------------------------
      // Each Louvain island is named after its strongest member and set at the
      // island's own scale. Labels are laid down largest-first and any that
      // would collide with one already placed is dropped, which is what keeps
      // the map readable instead of a pile of overlapping ghost type.
      const placedLabels: Array<{ x: number; y: number; w: number; h: number }> = [];
      const collides = (x: number, y: number, bw: number, bh: number) =>
        placedLabels.some((box) =>
          Math.abs(box.x - x) < (box.w + bw) / 2 && Math.abs(box.y - y) < (box.h + bh) / 2);

      if (clusters && cam.zoom < 2.2) {
        const fade = Math.min(1, Math.max(0, (2.2 - cam.zoom) / 1.1));
        ctx.save();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        // The intro copy occupies the upper-left; treat it as already placed.
        if (stateRef.current.keepOut) {
          placedLabels.push({ x: 210, y: 150, w: 500, h: 300 });
        }
        for (const cluster of index.clusters) {
          const pt = project(cluster.x, cluster.y);
          if (!onScreen(pt.x, pt.y)) continue;
          const screenRadius = (cluster.radius ?? Math.sqrt(cluster.size) * 12) * cam.zoom;
          if (screenRadius < 46) continue;
          const label = cluster.label.toUpperCase();
          // Snap to a size ladder. Every distinct font size makes the browser
          // shape and rasterise the display face again, and asking for a new
          // one on each zoom step cost 60–75 ms frames; a dozen sizes rasterise
          // once and then stay warm.
          const raw = Math.max(13, Math.min(58, (screenRadius * 1.7) / Math.max(label.length * 0.44, 3)));
          const size = CLUSTER_LABEL_SIZES.reduce(
            (best, candidate) => (Math.abs(candidate - raw) < Math.abs(best - raw) ? candidate : best),
            CLUSTER_LABEL_SIZES[0],
          );
          const font = `italic 500 ${size}px ${displayFont}`;
          const boxW = measure(ctx, label, font);
          ctx.font = font;
          const boxH = size * 1.9;
          if (collides(pt.x, pt.y, boxW, boxH)) continue;
          placedLabels.push({ x: pt.x, y: pt.y, w: boxW, h: boxH });
          ctx.fillStyle = rgba(p.ink, 0.1 * fade);
          ctx.fillText(label, pt.x, pt.y);
          ctx.font = `400 ${Math.max(8, size * 0.2)}px ${monoFont}`;
          ctx.fillStyle = rgba(p.accent, 0.34 * fade);
          ctx.fillText(
            `${cluster.filmCount} FILMS${cluster.medianYear ? ` · ${cluster.medianYear}` : ""}`,
            pt.x, pt.y + size * 0.78,
          );
        }
        ctx.restore();
      }

      const dimmed = Boolean(fid) || pathSet.size > 0;
      const ring = s.focusRing;

      // --- edges ----------------------------------------------------------
      // Edges are bucketed by resolved style and stroked one path per bucket:
      // the geometry cost is unchanged but the per-edge context state changes
      // collapse from thousands to a handful.
      const revealed = Math.floor(progress * Math.max(pathIds.length - 1, 0));
      ctx.lineCap = "round";
      const buckets = new Map<string, { color: string; width: number; path: Path2D }>();
      const highlights: Array<{ color: string; width: number; path: Path2D }> = [];

      for (const i of s.edges) {
        const edge = index.edges[i];
        const a = index.nodeById.get(edge.source)!;
        const b = index.nodeById.get(edge.target)!;
        const pa = project(a.x, a.y);
        const pb = project(b.x, b.y);
        if (!onScreen(pa.x, pa.y) && !onScreen(pb.x, pb.y)) continue;

        const style = EDGE_STYLE[edge.type];
        const inPath =
          pathSet.has(edge.source) && pathSet.has(edge.target) &&
          Math.abs((pathIndex.get(edge.source) ?? -9) - (pathIndex.get(edge.target) ?? -9)) === 1;
        const pathStep = inPath
          ? Math.min(pathIndex.get(edge.source)!, pathIndex.get(edge.target)!)
          : -1;

        let alpha = style.alpha;
        let color = p[style.key];
        let width = style.width;
        const revealedEdge = inPath && pathStep <= revealed;

        if (revealedEdge) {
          alpha = 0.95;
          color = p.accent;
          width = 2.2;
        } else if (dimmed) {
          const touches =
            (fid && (edge.source === fid || edge.target === fid)) ||
            (ring.get(edge.source) === 1 && ring.get(edge.target) === 1);
          alpha = touches ? style.alpha * 4.2 : style.alpha * 0.28;
          if (touches) width *= 1.5;
        }
        const fadeA = alphas.get(edge.source) ?? 0;
        const fadeB = alphas.get(edge.target) ?? 0;
        alpha *= Math.min(fadeA, fadeB);
        if (alpha < 0.008) continue;

        // A slight arc keeps parallel credits from stacking into one line.
        const mx = (pa.x + pb.x) / 2;
        const my = (pa.y + pb.y) / 2;
        const dx = pb.x - pa.x;
        const dy = pb.y - pa.y;
        const bow = 0.055;

        const stroke = rgba(color, Math.min(1, alpha));
        const target = revealedEdge
          ? (() => {
              const entry = { color: stroke, width, path: new Path2D() };
              highlights.push(entry);
              return entry;
            })()
          : (() => {
              const key = `${stroke}|${width.toFixed(2)}`;
              let entry = buckets.get(key);
              if (!entry) {
                entry = { color: stroke, width, path: new Path2D() };
                buckets.set(key, entry);
              }
              return entry;
            })();

        target.path.moveTo(pa.x, pa.y);
        target.path.quadraticCurveTo(mx - dy * bow, my + dx * bow, pb.x, pb.y);
      }

      for (const bucket of buckets.values()) {
        ctx.strokeStyle = bucket.color;
        ctx.lineWidth = bucket.width;
        ctx.stroke(bucket.path);
      }
      // Path edges last, so the traced connection always sits on top.
      for (const highlight of highlights) {
        ctx.strokeStyle = highlight.color;
        ctx.lineWidth = highlight.width;
        ctx.stroke(highlight.path);
      }

      // --- nodes ----------------------------------------------------------
      const zoomScale = Math.max(0.55, Math.min(1.9, cam.zoom * 1.5));
      for (const node of s.nodes) {
        const pt = project(node.x, node.y);
        if (!onScreen(pt.x, pt.y)) continue;
        const fade = alphas.get(node.id) ?? 0;
        if (fade < 0.02) continue;

        const isFocus = node.id === fid;
        const isHover = node.id === hid;
        const inPath = pathSet.has(node.id);
        const pathPos = pathIndex.get(node.id) ?? -1;
        const pathRevealed = inPath && pathPos <= revealed + 1;

        let alpha = fade;
        if (dimmed && !isFocus && !isHover) {
          const r = ring.get(node.id);
          alpha *= pathRevealed ? 1 : inPath ? 0.5 : r === 1 ? 0.92 : r === 2 ? 0.3 : 0.14;
        }

        const r = nodeRadius(node) * zoomScale * (isFocus ? 1.5 : isHover ? 1.28 : 1);

        // Halo behind anything the user is attending to.
        if (isFocus || isHover || pathRevealed) {
          const glow = ctx.createRadialGradient(pt.x, pt.y, r * 0.6, pt.x, pt.y, r * 5.5);
          glow.addColorStop(0, rgba(p.accent, 0.42 * alpha));
          glow.addColorStop(1, rgba(p.accent, 0));
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r * 5.5, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.globalAlpha = alpha;
        if (node.type === "movie") {
          ctx.fillStyle = pathRevealed ? p.accent : p.accent;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.fill();
          if (node.rating && node.rating >= 8 && cam.zoom > 0.8) {
            ctx.strokeStyle = rgba(p.accent2, 0.85);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, r + 2.6, 0, Math.PI * 2);
            ctx.stroke();
          }
        } else if (node.type === "person") {
          ctx.strokeStyle = pathRevealed ? p.accent : rgba(p.ink, 0.85);
          ctx.lineWidth = Math.max(1, r * 0.34);
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.stroke();
          // The centre dot marks a person who holds more than one role — the
          // data model made visible.
          if ((node.roles?.length ?? 0) > 1) {
            ctx.fillStyle = pathRevealed ? p.accent : rgba(p.ink, 0.92);
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, Math.max(0.9, r * 0.3), 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (node.type === "production-house") {
          const size = r * 1.55;
          ctx.fillStyle = pathRevealed ? p.accent : p.accent2;
          ctx.fillRect(pt.x - size / 2, pt.y - size / 2, size, size);
        } else {
          // Franchises are hollow diamonds: they are containers, not credits,
          // and a filled mark at this size reads louder than the films inside it.
          const size = r * 1.5;
          ctx.strokeStyle = pathRevealed ? p.accent : p.accent3;
          ctx.lineWidth = Math.max(1.2, r * 0.32);
          ctx.beginPath();
          ctx.moveTo(pt.x, pt.y - size);
          ctx.lineTo(pt.x + size, pt.y);
          ctx.lineTo(pt.x, pt.y + size);
          ctx.lineTo(pt.x - size, pt.y);
          ctx.closePath();
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      // --- labels ---------------------------------------------------------
      // A coarse occupancy grid is enough to stop labels colliding, and it is
      // what keeps a dense region from turning into a wall of overlapping text.
      const occupied = new Set<number>();
      const cell = 34;
      const reserve = (x: number, y: number, width: number): boolean => {
        const x0 = Math.floor((x - width / 2) / cell);
        const x1 = Math.floor((x + width / 2) / cell);
        const y0 = Math.floor((y - 9) / cell);
        const y1 = Math.floor((y + 9) / cell);
        for (let ix = x0; ix <= x1; ix += 1) {
          for (let iy = y0; iy <= y1; iy += 1) {
            if (occupied.has(ix * 4096 + iy)) return false;
          }
        }
        for (let ix = x0; ix <= x1; ix += 1) {
          for (let iy = y0; iy <= y1; iy += 1) occupied.add(ix * 4096 + iy);
        }
        return true;
      };

      const labelIds = [
        ...(hid ? [hid] : []),
        ...(fid ? [fid] : []),
        ...pathIds,
        ...s.labelOrder,
      ];
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      let drawn = 0;
      const budget = cam.zoom > 1.4 ? 120 : cam.zoom > 0.7 ? 76 : 46;
      for (const id of labelIds) {
        if (drawn >= budget) break;
        const node = index.nodeById.get(id);
        if (!node) continue;
        const fade = alphas.get(node.id) ?? 0;
        if (fade < 0.4) continue;
        const pt = project(node.x, node.y);
        if (pt.x < 0 || pt.x > w || pt.y < 0 || pt.y > h) continue;

        const isFocus = node.id === fid;
        const isHover = node.id === hid;
        const inPath = pathSet.has(node.id);
        const prominent = isFocus || isHover || inPath;
        const size = prominent ? 13.5 : node.type === "movie" ? 11.5 : 11;
        const font = node.type === "movie"
          ? `italic 500 ${size}px ${displayFont}`
          : `400 ${size}px ${sansFont}`;

        const text = node.label.length > 30 ? `${node.label.slice(0, 29)}…` : node.label;
        const width = measure(ctx, text, font);
        ctx.font = font;
        const r = nodeRadius(node) * zoomScale;
        const lx = pt.x + r + 7;
        const ly = pt.y;
        if (!prominent && !reserve(lx + width / 2, ly, width)) continue;
        if (prominent) reserve(lx + width / 2, ly, width);

        let alpha = fade * (prominent ? 1 : 0.72);
        if (dimmed && !prominent) {
          const rr = ring.get(node.id);
          alpha *= rr === 1 ? 0.85 : 0.22;
        }
        if (alpha < 0.06) continue;

        if (prominent) {
          ctx.fillStyle = rgba(p.bg, 0.72);
          ctx.fillRect(lx - 4, ly - 9, width + 8, 18);
        }
        ctx.fillStyle = rgba(p.ink, alpha);
        ctx.fillText(text, lx, ly);
        drawn += 1;
      }

      if (drawStarted) {
        if (!perf.__cinejaalDraws) perf.__cinejaalDraws = [];
        perf.__cinejaalDraws.push(performance.now() - drawStarted);
      }
      // Expose camera settling so the rest of the app — and the end-to-end
      // tests — can wait for a fly-to instead of guessing at a delay.
      const settled = targetRef.current ? "moving" : "settled";
      if (wrapRef.current && wrapRef.current.dataset.camera !== settled) {
        wrapRef.current.dataset.camera = settled;
      }
      dirtyRef.current = animating;
      rafRef.current = requestAnimationFrame(tick);
    };

    const tick = () => {
      if (dirtyRef.current) draw();
      else rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [index, pathIds, pathIndex, pathSet]);

  // -- interaction ----------------------------------------------------------

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    let dragging = false;
    let moved = false;
    let lastX = 0;
    let lastY = 0;
    let pointerId: number | null = null;
    let pinchDistance = 0;
    const pointers = new Map<number, { x: number; y: number }>();

    const localPoint = (event: PointerEvent | WheelEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };

    const pick = (sx: number, sy: number) => {
      const world = toWorld(sx, sy);
      return hitGrid.nearest(world.x, world.y, HIT_RADIUS / cameraRef.current.zoom);
    };

    const onPointerDown = (event: PointerEvent) => {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
        dragging = false;
        return;
      }
      canvas.setPointerCapture(event.pointerId);
      pointerId = event.pointerId;
      dragging = true;
      moved = false;
      lastX = event.clientX;
      lastY = event.clientY;
      wrap.dataset.grabbing = "true";
    };

    const onPointerMove = (event: PointerEvent) => {
      if (pointers.has(event.pointerId)) {
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      }
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDistance > 0) {
          const cam = cameraRef.current;
          const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.zoom * (distance / pinchDistance)));
          cameraRef.current = { ...cam, zoom };
          targetRef.current = null;
          markDirty();
        }
        pinchDistance = distance;
        return;
      }
      if (dragging && event.pointerId === pointerId) {
        const dx = event.clientX - lastX;
        const dy = event.clientY - lastY;
        if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
        const cam = cameraRef.current;
        cameraRef.current = { ...cam, x: cam.x - dx / cam.zoom, y: cam.y - dy / cam.zoom };
        targetRef.current = null;
        lastX = event.clientX;
        lastY = event.clientY;
        markDirty();
        return;
      }
      const point = localPoint(event);
      const node = pick(point.x, point.y);
      wrap.dataset.hover = node ? "true" : "false";
      onHover(node?.id ?? null, node ? { x: event.clientX, y: event.clientY } : null);
    };

    const endPointer = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      if (pointers.size < 2) pinchDistance = 0;
      if (event.pointerId !== pointerId) return;
      dragging = false;
      pointerId = null;
      wrap.dataset.grabbing = "false";
      if (moved) return;
      const point = localPoint(event);
      const node = pick(point.x, point.y);
      if (node) onSelect(node.id);
      else onBackgroundClick();
    };

    const onDoubleClick = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const node = pick(event.clientX - rect.left, event.clientY - rect.top);
      if (node) onExpand(node.id);
    };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const point = localPoint(event);
      const before = toWorld(point.x, point.y);
      const cam = cameraRef.current;
      const factor = Math.exp(-event.deltaY * 0.0016);
      const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.zoom * factor));
      cameraRef.current = { ...cam, zoom };
      const after = toWorld(point.x, point.y);
      cameraRef.current = {
        x: cam.x + (before.x - after.x),
        y: cam.y + (before.y - after.y),
        zoom,
      };
      targetRef.current = null;
      markDirty();
    };

    const onLeave = () => {
      wrap.dataset.hover = "false";
      onHover(null, null);
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", endPointer);
    canvas.addEventListener("pointercancel", endPointer);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("dblclick", onDoubleClick);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", endPointer);
      canvas.removeEventListener("pointercancel", endPointer);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("dblclick", onDoubleClick);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [hitGrid, markDirty, onBackgroundClick, onExpand, onHover, onSelect, toWorld]);

  return (
    <div className="canvas-wrap" ref={wrapRef} data-hover="false" data-grabbing="false" data-camera="settled">
      <canvas
        ref={canvasRef}
        role="application"
        aria-label="CineJaal relationship graph. Use the search field to jump to an entity, or the filters to narrow what is shown."
      />
    </div>
  );
}
