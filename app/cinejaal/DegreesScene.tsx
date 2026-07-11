"use client";

import { useEffect, useMemo, useState } from "react";
import {
  buildIndexes,
  displayKind,
  pathSentence,
  shortestPath,
  type CineEdge,
  type CineGraph,
  type CineNode,
} from "./model";

export interface DegreesPath {
  nodeIds: string[];
  edges: CineEdge[];
}

interface DegreesSceneProps {
  graph: CineGraph;
  sourceId: string | null;
  targetId: string | null;
  onSourceChange: (id: string) => void;
  onTargetChange: (id: string) => void;
  onPathChange: (path: DegreesPath | null, revealed: number) => void;
  onLocatePath: () => void;
}

function EntityPicker({
  label,
  value,
  nodes,
  onChange,
}: {
  label: string;
  value: string | null;
  nodes: CineNode[];
  onChange: (id: string) => void;
}) {
  const selected = nodes.find((node) => node.id === value);
  const [query, setQuery] = useState(selected?.label || "");
  const [open, setOpen] = useState(false);
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) {
      return [...nodes]
        .sort((a, b) => (b.degree || 0) - (a.degree || 0))
        .slice(0, 7);
    }
    return nodes
      .filter((node) => {
        const haystack =
          node.label.toLowerCase() +
          " " +
          node.professions.join(" ").toLowerCase() +
          " " +
          displayKind(node).toLowerCase();
        return haystack.includes(term);
      })
      .sort((a, b) => (b.degree || 0) - (a.degree || 0))
      .slice(0, 7);
  }, [nodes, query]);

  return (
    <div className="entity-picker">
      <label>
        <span>{label}</span>
        <input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          placeholder="Search a person, film, studio…"
          autoComplete="off"
        />
      </label>
      {open ? (
        <div className="entity-picker-results" role="listbox">
          {matches.map((node) => (
            <button
              type="button"
              key={node.id}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(node.id);
                setQuery(node.label);
                setOpen(false);
              }}
              role="option"
              aria-selected={node.id === value}
            >
              <span>{node.label}</span>
              <em>{displayKind(node)}</em>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function DegreesScene({
  graph,
  sourceId,
  targetId,
  onSourceChange,
  onTargetChange,
  onPathChange,
  onLocatePath,
}: DegreesSceneProps) {
  const indexes = useMemo(() => buildIndexes(graph), [graph]);
  const [path, setPath] = useState<DegreesPath | null>(null);
  const [revealed, setRevealed] = useState(0);
  const [status, setStatus] = useState(
    "Choose two entities to uncover their shortest verified path.",
  );
  const nodeById = indexes.nodeById;

  useEffect(() => {
    if (!path) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      const timer = window.setTimeout(() => {
        setRevealed(path.nodeIds.length);
        onPathChange(path, path.nodeIds.length);
      }, 0);
      return () => window.clearTimeout(timer);
    }
    let current = 1;
    const timer = window.setInterval(() => {
      current += 1;
      setRevealed(Math.min(path.nodeIds.length, current));
      onPathChange(path, Math.min(path.nodeIds.length, current));
      if (current >= path.nodeIds.length) window.clearInterval(timer);
    }, 360);
    return () => window.clearInterval(timer);
  }, [path, onPathChange]);

  const runTrace = () => {
    if (!sourceId || !targetId) {
      setStatus("Select both endpoints before tracing a connection.");
      setPath(null);
      onPathChange(null, 0);
      return;
    }
    const result = shortestPath(sourceId, targetId, indexes, 8);
    if (!result) {
      setStatus("No verified path was found within eight relationships.");
      setPath(null);
      onPathChange(null, 0);
      return;
    }
    setPath(result);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const initialReveal = reduced ? result.nodeIds.length : 1;
    setRevealed(initialReveal);
    onPathChange(result, initialReveal);
    setStatus(
      result.edges.length +
        (result.edges.length === 1 ? " relationship" : " relationships") +
        " · shortest path",
    );
  };

  return (
    <section className="degrees-scene" data-testid="six-degrees-view">
      <div className="degrees-intro">
        <span className="eyebrow">Connection study 06</span>
        <h2>Six Degrees of Bollywood</h2>
        <p>
          Pick any two people, films, production houses, or franchises. CineJaal
          traces only relationships present in the local, sourced archive.
        </p>
      </div>
      <div className="degrees-composer">
        <EntityPicker
          label="From"
          value={sourceId}
          nodes={graph.nodes}
          onChange={onSourceChange}
        />
        <div className="degrees-thread" aria-hidden="true">
          <span />
          <em>to</em>
          <span />
        </div>
        <EntityPicker
          label="To"
          value={targetId}
          nodes={graph.nodes}
          onChange={onTargetChange}
        />
        <button
          type="button"
          className="primary-action trace-action"
          onClick={runTrace}
          data-testid="trace-connection"
        >
          Trace connection
          <span aria-hidden="true">↗</span>
        </button>
      </div>

      <div className="path-stage" aria-live="polite">
        <div className="path-status">
          <span>{status}</span>
          {path ? (
            <button type="button" onClick={onLocatePath}>
              See path in graph <span aria-hidden="true">→</span>
            </button>
          ) : null}
        </div>
        {path ? (
          <>
            <div className="path-constellation">
              {path.nodeIds.map((id, index) => {
                const node = nodeById.get(id);
                const edge = index > 0 ? path.edges[index - 1] : undefined;
                if (!node) return null;
                const visible = index < revealed;
                return (
                  <div
                    className={"path-hop" + (visible ? " is-revealed" : "")}
                    key={id + ":" + index}
                  >
                    {index > 0 ? (
                      <div className="path-verb">
                        <span />
                        <em>{edge ? edge.type.replaceAll("_", " ") : ""}</em>
                      </div>
                    ) : null}
                    <div className={"path-node path-node-" + node.kind}>
                      <span>{String(index + 1).padStart(2, "0")}</span>
                      <strong>{node.label}</strong>
                      <small>{displayKind(node)}</small>
                    </div>
                  </div>
                );
              })}
            </div>
            <ol className="path-narration">
              {path.edges.map((edge, index) => {
                const first = nodeById.get(path.nodeIds[index]);
                const second = nodeById.get(path.nodeIds[index + 1]);
                if (!first || !second) return null;
                return (
                  <li
                    key={edge.id}
                    className={index + 1 < revealed ? "is-revealed" : ""}
                  >
                    <span>{String(index + 1).padStart(2, "0")}</span>
                    <p>{pathSentence(first, second, edge)}.</p>
                  </li>
                );
              })}
            </ol>
          </>
        ) : (
          <div className="path-empty" aria-hidden="true">
            <span />
            <span />
            <span />
            <i />
            <i />
          </div>
        )}
      </div>
    </section>
  );
}
