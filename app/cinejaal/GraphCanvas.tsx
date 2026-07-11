"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  displayKind,
  hashNumber,
  type CineEdge,
  type CineNode,
} from "./model";

interface GraphCanvasProps {
  nodes: CineNode[];
  edges: CineEdge[];
  selectedId: string | null;
  pathNodeIds?: string[];
  pathEdgeIds?: string[];
  expansionDepth: number;
  onSelect: (id: string) => void;
  onExpand: (id: string) => void;
}

interface Point {
  x: number;
  y: number;
}

interface Camera {
  x: number;
  y: number;
  scale: number;
}

const KIND_COLOR: Record<CineNode["kind"], string> = {
  movie: "accent",
  person: "ink",
  "production-house": "secondary",
  franchise: "trace",
};

function nodeRadius(node: CineNode): number {
  const degree = Math.min(24, Math.sqrt((node.degree || 0) + 1) * 1.35);
  if (node.kind === "movie") return 4.6 + degree * 0.35;
  if (node.kind === "production-house") return 5.6 + degree * 0.32;
  if (node.kind === "franchise") return 6 + degree * 0.36;
  return 3.8 + degree * 0.3;
}

function createInitialPosition(node: CineNode, width: number, height: number): Point {
  const seed = hashNumber(node.id);
  const angle = ((seed % 3600) / 3600) * Math.PI * 2;
  const jitter = ((seed >>> 10) % 1000) / 1000;
  const cx = width > 900 ? width * 0.61 : width / 2;
  const cy = height / 2;
  const minDimension = Math.min(width, height);
  if (node.kind === "movie") {
    const normalizedYear = Math.max(
      0,
      Math.min(1, ((node.year || 1998) - 1970) / 56),
    );
    const radial = minDimension * (0.12 + normalizedYear * 0.29);
    return {
      x: cx + Math.cos(angle + normalizedYear * 4.8) * radial,
      y: cy + Math.sin(angle + normalizedYear * 4.8) * radial * 0.7,
    };
  }
  const rings: Record<CineNode["kind"], number> = {
    person: 0.32,
    "production-house": 0.43,
    franchise: 0.5,
    movie: 0.2,
  };
  const radial = minDimension * (rings[node.kind] + jitter * 0.08);
  return {
    x: cx + Math.cos(angle) * radial,
    y: cy + Math.sin(angle) * radial * 0.72,
  };
}

function relaxPositions(
  nodes: CineNode[],
  edges: CineEdge[],
  positions: Map<string, Point>,
  width: number,
  height: number,
) {
  if (!nodes.length) return;
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const activeEdges = edges.filter(
    (edge) => nodeById.has(edge.source) && nodeById.has(edge.target),
  );
  const iterations = nodes.length > 190 ? 14 : 24;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const movement = new Map(nodes.map((node) => [node.id, { x: 0, y: 0 }]));
    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i];
      const pa = positions.get(a.id);
      if (!pa) continue;
      for (let j = i + 1; j < nodes.length; j += 1) {
        const b = nodes[j];
        const pb = positions.get(b.id);
        if (!pb) continue;
        let dx = pa.x - pb.x;
        let dy = pa.y - pb.y;
        let distanceSquared = dx * dx + dy * dy;
        if (distanceSquared < 1) {
          dx = ((hashNumber(a.id + b.id) % 9) - 4) * 0.5;
          dy = ((hashNumber(b.id + a.id) % 9) - 4) * 0.5;
          distanceSquared = Math.max(1, dx * dx + dy * dy);
        }
        if (distanceSquared > 52000) continue;
        const force = Math.min(4.2, 920 / distanceSquared);
        const distance = Math.sqrt(distanceSquared);
        const moveX = (dx / distance) * force;
        const moveY = (dy / distance) * force;
        const ma = movement.get(a.id);
        const mb = movement.get(b.id);
        if (ma && mb) {
          ma.x += moveX;
          ma.y += moveY;
          mb.x -= moveX;
          mb.y -= moveY;
        }
      }
    }
    for (const edge of activeEdges) {
      const source = positions.get(edge.source);
      const target = positions.get(edge.target);
      const sourceMove = movement.get(edge.source);
      const targetMove = movement.get(edge.target);
      if (!source || !target || !sourceMove || !targetMove) continue;
      const dx = target.x - source.x;
      const dy = target.y - source.y;
      const distance = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const ideal = edge.type === "PART_OF_FRANCHISE" ? 88 : 116;
      const force = (distance - ideal) * 0.0048;
      sourceMove.x += (dx / distance) * force;
      sourceMove.y += (dy / distance) * force;
      targetMove.x -= (dx / distance) * force;
      targetMove.y -= (dy / distance) * force;
    }
    for (const node of nodes) {
      const point = positions.get(node.id);
      const delta = movement.get(node.id);
      if (!point || !delta) continue;
      const centerPull = node.kind === "movie" ? 0.003 : 0.0015;
      const centerX = width > 900 ? width * 0.61 : width / 2;
      point.x += Math.max(-3.5, Math.min(3.5, delta.x)) + (centerX - point.x) * centerPull;
      point.y += Math.max(-3.5, Math.min(3.5, delta.y)) + (height / 2 - point.y) * centerPull;
      point.x = Math.max(36, Math.min(width - 36, point.x));
      point.y = Math.max(36, Math.min(height - 36, point.y));
    }
  }
}

export function GraphCanvas({
  nodes,
  edges,
  selectedId,
  pathNodeIds = [],
  pathEdgeIds = [],
  expansionDepth,
  onSelect,
  onExpand,
}: GraphCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 900, height: 620 });
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [pointer, setPointer] = useState<Point>({ x: 0, y: 0 });
  const dragRef = useRef<{
    startX: number;
    startY: number;
    cameraX: number;
    cameraY: number;
    moved: boolean;
  } | null>(null);
  const nodeById = useMemo(
    () => new Map(nodes.map((node) => [node.id, node])),
    [nodes],
  );
  const connectedToSelection = useMemo(() => {
    if (!selectedId) return new Set<string>();
    const connected = new Set([selectedId]);
    for (const edge of edges) {
      if (edge.source === selectedId) connected.add(edge.target);
      if (edge.target === selectedId) connected.add(edge.source);
    }
    return connected;
  }, [edges, selectedId]);
  const pathNodes = useMemo(() => new Set(pathNodeIds), [pathNodeIds]);
  const pathEdges = useMemo(() => new Set(pathEdgeIds), [pathEdgeIds]);
  const hubLabels = useMemo(
    () =>
      new Set(
        [...nodes]
          .sort((a, b) => (b.degree || 0) - (a.degree || 0))
          .slice(0, size.width < 768 ? 8 : 24)
          .map((node) => node.id),
      ),
    [nodes, size.width],
  );

  useEffect(() => {
    const element = wrapperRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.max(320, Math.round(entry.contentRect.width));
      const height = Math.max(360, Math.round(entry.contentRect.height));
      setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const positions = useMemo(() => {
    const nextPositions = new Map<string, Point>();
    for (const node of nodes) {
      nextPositions.set(
        node.id,
        createInitialPosition(node, size.width, size.height),
      );
    }
    relaxPositions(nodes, edges, nextPositions, size.width, size.height);
    return nextPositions;
  }, [nodes, edges, size]);

  useEffect(() => {
    if (!selectedId) return;
    const point = positions.get(selectedId);
    if (!point) return;
    const frame = window.requestAnimationFrame(() => {
      setCamera((previous) => ({
        ...previous,
        x:
          size.width / 2 -
          point.x * previous.scale -
          (size.width / 2) * (1 - previous.scale),
        y:
          size.height / 2 -
          point.y * previous.scale -
          (size.height / 2) * (1 - previous.scale),
        scale: Math.max(previous.scale, 1.08),
      }));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedId, positions, size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrapper = wrapperRef.current;
    if (!canvas || !wrapper) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size.width * ratio;
    canvas.height = size.height * ratio;
    canvas.style.width = size.width + "px";
    canvas.style.height = size.height + "px";
    const context = canvas.getContext("2d");
    if (!context) return;
    const styles = getComputedStyle(wrapper);
    const palette = {
      ink: styles.getPropertyValue("--era-ink").trim() || "#f4f1ea",
      accent: styles.getPropertyValue("--era-accent").trim() || "#ff3d48",
      secondary: styles.getPropertyValue("--era-secondary").trim() || "#46cde1",
      trace: styles.getPropertyValue("--era-trace").trim() || "#a0aab4",
      bg: styles.getPropertyValue("--era-bg").trim() || "#07090b",
    };
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
    context.save();
    context.translate(size.width / 2 + camera.x, size.height / 2 + camera.y);
    context.scale(camera.scale, camera.scale);
    context.translate(-size.width / 2, -size.height / 2);
    for (const edge of edges) {
      const source = positions.get(edge.source);
      const target = positions.get(edge.target);
      if (!source || !target) continue;
      const isPath = pathEdges.has(edge.id);
      const isConnected =
        selectedId && (edge.source === selectedId || edge.target === selectedId);
      context.beginPath();
      context.moveTo(source.x, source.y);
      const curve = (hashNumber(edge.id) % 19) - 9;
      const midX = (source.x + target.x) / 2 + (target.y - source.y) * curve * 0.003;
      const midY = (source.y + target.y) / 2 - (target.x - source.x) * curve * 0.003;
      context.quadraticCurveTo(midX, midY, target.x, target.y);
      context.strokeStyle = isPath
        ? palette.trace
        : isConnected
          ? palette.ink + "66"
          : palette.ink + (selectedId ? "0A" : "18");
      context.lineWidth = (isPath ? 3 : isConnected ? 1.25 : 0.7) / camera.scale;
      context.stroke();
    }

    const orderedNodes = [...nodes].sort((a, b) => {
      const aActive = a.id === selectedId || pathNodes.has(a.id) ? 1 : 0;
      const bActive = b.id === selectedId || pathNodes.has(b.id) ? 1 : 0;
      return aActive - bActive;
    });
    for (const node of orderedNodes) {
      const point = positions.get(node.id);
      if (!point) continue;
      const radius = nodeRadius(node);
      const selected = node.id === selectedId;
      const hovered = node.id === hoveredId;
      const onPath = pathNodes.has(node.id);
      const related = !selectedId || connectedToSelection.has(node.id) || onPath;
      const color = palette[KIND_COLOR[node.kind] as keyof typeof palette];
      context.save();
      context.globalAlpha = related ? 1 : 0.12;
      if (selected || hovered || onPath) {
        context.beginPath();
        context.arc(point.x, point.y, radius + (selected ? 8 : 5), 0, Math.PI * 2);
        context.fillStyle = (onPath ? palette.trace : palette.accent) + "2F";
        context.fill();
      }
      context.strokeStyle = color;
      context.fillStyle = node.kind === "person" ? palette.bg : color;
      context.lineWidth = (selected || onPath ? 2.2 : 1.2) / camera.scale;
      context.beginPath();
      if (node.kind === "production-house") {
        context.rect(
          point.x - radius * 0.72,
          point.y - radius * 0.72,
          radius * 1.44,
          radius * 1.44,
        );
      } else if (node.kind === "franchise") {
        for (let side = 0; side < 6; side += 1) {
          const angle = (Math.PI / 3) * side - Math.PI / 2;
          const x = point.x + Math.cos(angle) * radius;
          const y = point.y + Math.sin(angle) * radius;
          if (side === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.closePath();
      } else {
        context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      }
      context.fill();
      context.stroke();
      if (node.kind === "person") {
        context.beginPath();
        context.arc(point.x, point.y, radius * 0.48, 0, Math.PI * 2);
        context.fillStyle = color;
        context.fill();
      }
      const shouldLabel =
        selected ||
        hovered ||
        onPath ||
        (hubLabels.has(node.id) && camera.scale > 0.9);
      if (shouldLabel) {
        context.font =
          (selected ? 600 : 500) +
          " " +
          String((selected ? 13 : 10) / camera.scale) +
          "px Arial, sans-serif";
        context.fillStyle = palette.ink;
        context.textAlign = "center";
        context.textBaseline = "top";
        context.fillText(
          node.label.length > 30 ? node.label.slice(0, 28) + "…" : node.label,
          point.x,
          point.y + radius + 7 / camera.scale,
        );
      }
      context.restore();
    }
    context.restore();
  }, [
    camera,
    connectedToSelection,
    edges,
    hoveredId,
    hubLabels,
    nodes,
    pathEdges,
    pathNodes,
    positions,
    selectedId,
    size,
  ]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number): Point => {
      const rect = canvasRef.current?.getBoundingClientRect();
      const localX = clientX - (rect?.left || 0);
      const localY = clientY - (rect?.top || 0);
      return {
        x: (localX - size.width / 2 - camera.x) / camera.scale + size.width / 2,
        y: (localY - size.height / 2 - camera.y) / camera.scale + size.height / 2,
      };
    },
    [camera, size],
  );

  const hitTest = useCallback(
    (clientX: number, clientY: number): string | null => {
      const point = screenToWorld(clientX, clientY);
      let bestId: string | null = null;
      let bestDistance = 18 / camera.scale;
      for (const node of nodes) {
        const position = positions.get(node.id);
        if (!position) continue;
        const distance = Math.hypot(position.x - point.x, position.y - point.y);
        if (distance <= Math.max(nodeRadius(node) + 7 / camera.scale, bestDistance)) {
          bestDistance = distance;
          bestId = node.id;
        }
      }
      return bestId;
    },
    [camera.scale, nodes, positions, screenToWorld],
  );

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      cameraX: camera.x,
      cameraY: camera.y,
      moved: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setPointer({ x: event.clientX - rect.left, y: event.clientY - rect.top });
    if (dragRef.current) {
      const dx = event.clientX - dragRef.current.startX;
      const dy = event.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 3) dragRef.current.moved = true;
      setCamera((previous) => ({
        ...previous,
        x: dragRef.current ? dragRef.current.cameraX + dx : previous.x,
        y: dragRef.current ? dragRef.current.cameraY + dy : previous.y,
      }));
      return;
    }
    setHoveredId(hitTest(event.clientX, event.clientY));
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const dragged = dragRef.current?.moved;
    dragRef.current = null;
    if (!dragged) {
      const id = hitTest(event.clientX, event.clientY);
      if (id) onSelect(id);
    }
  };

  const handleDoubleClick = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const id = hitTest(event.clientX, event.clientY);
    if (id) onExpand(id);
  };

  const handleWheel = (event: ReactWheelEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    const direction = event.deltaY > 0 ? 0.9 : 1.1;
    setCamera((previous) => ({
      ...previous,
      scale: Math.max(0.48, Math.min(2.8, previous.scale * direction)),
    }));
  };

  const hovered = hoveredId ? nodeById.get(hoveredId) : undefined;

  return (
    <div ref={wrapperRef} className="graph-canvas-wrap" data-testid="graph-view">
      <canvas
        ref={canvasRef}
        className="graph-canvas"
        aria-label={
          "Interactive Hindi cinema knowledge graph with " +
          nodes.length +
          " visible entities"
        }
        role="img"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          dragRef.current = null;
          setHoveredId(null);
        }}
        onDoubleClick={handleDoubleClick}
        onWheel={handleWheel}
      />
      <div className="graph-registration graph-registration-left" aria-hidden="true">
        35MM / NETWORK STUDY
      </div>
      <div className="graph-registration graph-registration-right" aria-hidden="true">
        DEPTH {expansionDepth} / {nodes.length} ENTITIES
      </div>
      {hovered ? (
        <div
          className="graph-hover-card"
          style={{
            left: Math.min(size.width - 248, pointer.x + 18),
            top: Math.max(20, Math.min(size.height - 132, pointer.y - 30)),
          }}
        >
          <span>{displayKind(hovered)}</span>
          <strong>{hovered.label}</strong>
          <small>
            {hovered.kind === "movie"
              ? [hovered.year, hovered.genres[0]].filter(Boolean).join(" · ")
              : (hovered.degree || 0) + " verified connections"}
          </small>
          <em>Click to focus · double-click to expand</em>
        </div>
      ) : null}
      <div className="graph-zoom-controls" aria-label="Graph zoom controls">
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() =>
            setCamera((previous) => ({
              ...previous,
              scale: Math.min(2.8, previous.scale * 1.18),
            }))
          }
        >
          +
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() =>
            setCamera((previous) => ({
              ...previous,
              scale: Math.max(0.48, previous.scale / 1.18),
            }))
          }
        >
          −
        </button>
        <button
          type="button"
          aria-label="Reset graph camera"
          onClick={() => setCamera({ x: 0, y: 0, scale: 1 })}
        >
          ⌾
        </button>
      </div>
    </div>
  );
}
