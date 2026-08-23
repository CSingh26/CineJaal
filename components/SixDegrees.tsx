"use client";

import { useMemo, useRef, useState } from "react";
import type { GraphIndex, PathResult } from "@/lib/cinejaal/graph";
import { shortestPath, suggestedPairs } from "@/lib/cinejaal/graph";
import { searchEntities } from "@/lib/cinejaal/search";
import { ENTITY_LABEL, RELATIONSHIP_SHORT, ROLE_LABEL, isPerson, type GraphNode } from "@/lib/cinejaal/types";
import { EntityMark, SwapIcon } from "./Marks";

interface Props {
  index: GraphIndex;
  fromId: string | null;
  toId: string | null;
  path: PathResult | null;
  onPick: (side: "from" | "to", id: string | null) => void;
  onSwap: () => void;
  onSelect: (id: string) => void;
  onShowInGraph: () => void;
}

function EntityPicker({
  index, label, value, onPick,
}: {
  index: GraphIndex; label: string; value: string | null;
  onPick: (id: string | null) => void;
}) {
  const node = value ? index.nodeById.get(value) : null;
  // `draft` is what the reader has typed; null means "show the current pick".
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const query = draft ?? node?.label ?? "";

  const hits = useMemo(
    () => (draft !== null && draft.trim().length >= 1 && open ? searchEntities(index, draft, 10) : []),
    [index, draft, open],
  );

  const commit = (id: string) => {
    onPick(id);
    setDraft(null);
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="picker">
      <label className="picker-label" htmlFor={`picker-${label}`}>{label}</label>
      <div className="picker-field">
        {node && <EntityMark type={node.type} size={10} />}
        <input
          id={`picker-${label}`}
          ref={inputRef}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          placeholder="Any film, person, house or franchise"
          value={query}
          aria-expanded={open && hits.length > 0}
          aria-controls={`picker-list-${label}`}
          onChange={(event) => { setDraft(event.target.value); setOpen(true); setActive(0); }}
          onFocus={(event) => { setOpen(true); event.currentTarget.select(); }}
          onBlur={() => window.setTimeout(() => { setOpen(false); setDraft(null); }, 140)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") { event.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
            if (event.key === "ArrowUp") { event.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            if (event.key === "Enter" && hits[active]) { event.preventDefault(); commit(hits[active].node.id); }
            if (event.key === "Escape") { setDraft(null); setOpen(false); inputRef.current?.blur(); }
          }}
        />
      </div>
      {open && hits.length > 0 && (
        <div className="search-results" role="listbox" id={`picker-list-${label}`}>
          {hits.map((hit, i) => (
            <button
              key={hit.node.id}
              type="button"
              role="option"
              aria-selected={i === active}
              data-active={i === active}
              className="search-result"
              onMouseEnter={() => setActive(i)}
              onPointerDown={(event) => {
                event.preventDefault();
                commit(hit.node.id);
              }}
            >
              <EntityMark type={hit.node.type} size={11} />
              <span className="search-result-name">{hit.node.label}</span>
              <span className="search-result-meta">{hit.meta}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function nodeMeta(index: GraphIndex, node: GraphNode): string {
  const entity = index.entityById.get(node.id);
  if (node.type === "movie") return `Film · ${node.year}`;
  if (isPerson(entity)) return entity.roles.map((r) => ROLE_LABEL[r]).join(" · ");
  return ENTITY_LABEL[node.type];
}

export function SixDegrees({
  index, fromId, toId, path, onPick, onSwap, onSelect, onShowInGraph,
}: Props) {
  const suggestions = useMemo(() => suggestedPairs(index).slice(0, 4), [index]);
  const noPath = fromId && toId && fromId !== toId && !path;

  return (
    <div className="degrees">
      <div className="degrees-inner">
        <header className="degrees-head">
          <div>
            <div className="eyebrow">Connection study</div>
            <h2>Six Degrees of <em>Hindi Cinema</em></h2>
          </div>
          <p>
            Pick any two entities. CineJaal walks only the relationships in this
            archive — no invented links — and returns the shortest real chain
            between them.
          </p>
        </header>

        <div className="degrees-form">
          <EntityPicker index={index} label="From" value={fromId} onPick={(id) => onPick("from", id)} />
          <button type="button" className="degrees-swap" onClick={onSwap} aria-label="Swap endpoints">
            <SwapIcon />
          </button>
          <EntityPicker index={index} label="To" value={toId} onPick={(id) => onPick("to", id)} />
          <button
            type="button"
            className="action"
            data-primary="true"
            style={{ height: 44 }}
            disabled={!path}
            onClick={onShowInGraph}
          >
            See it in the graph <span aria-hidden="true">↗</span>
          </button>
        </div>

        <div className="degrees-suggestions">
          <span className="eyebrow" style={{ marginRight: 4 }}>Try</span>
          {suggestions.map(([a, b]) => (
            <button
              key={`${a}-${b}`}
              type="button"
              className="chip"
              onClick={() => { onPick("from", a); onPick("to", b); }}
            >
              {index.nodeById.get(a)?.label} → {index.nodeById.get(b)?.label}
            </button>
          ))}
        </div>

        {path ? (
          <>
            <div className="label" style={{ marginBottom: 14 }}>
              {path.degrees} {path.degrees === 1 ? "relationship" : "relationships"} · shortest path
            </div>

            <div className="path-strip">
              {path.nodes.map((node, i) => (
                <div key={node.id} style={{ display: "contents" }}>
                  {i > 0 && (
                    <div className="path-link" style={{ animationDelay: `${i * 160 - 80}ms` }}>
                      <span className="path-link-label">
                        {RELATIONSHIP_SHORT[path.steps[i - 1].type]}
                      </span>
                      <span className="path-link-rule" />
                      {path.steps[i - 1].credits?.[0] && (
                        <span className="path-link-credit">“{path.steps[i - 1].credits![0]}”</span>
                      )}
                    </div>
                  )}
                  <button
                    type="button"
                    className="path-node"
                    data-endpoint={i === 0 || i === path.nodes.length - 1}
                    style={{ animationDelay: `${i * 160}ms` }}
                    onClick={() => onSelect(node.id)}
                  >
                    <div className="path-node-index">{String(i + 1).padStart(2, "0")}</div>
                    <div className="path-node-name">{node.label}</div>
                    <div className="path-node-meta">{nodeMeta(index, node)}</div>
                  </button>
                </div>
              ))}
            </div>

            <div className="path-prose">
              {path.steps.map((step, i) => {
                const subject = step.forward ? step.from : step.to;
                const object = step.forward ? step.to : step.from;
                const credit = step.credits?.length
                  ? ` — ${step.credits.slice(0, 2).map((c) => `“${c}”`).join(", ")}`
                  : "";
                return (
                  <p className="path-sentence" key={step.edgeId} style={{ animationDelay: `${400 + i * 140}ms` }}>
                    <span className="path-sentence-index">{String(i + 1).padStart(2, "0")}</span>
                    <span>
                      <b>{subject.label}</b> <em>{RELATIONSHIP_SHORT[step.type]}</em>{" "}
                      <b>{object.label}</b>
                      {credit}.
                    </span>
                  </p>
                );
              })}
            </div>
          </>
        ) : noPath ? (
          <p className="degrees-empty">
            No route exists between these two in the archive. Try a more
            widely-credited person or film.
          </p>
        ) : (
          <p className="degrees-empty">
            Choose two entities above, or start from one of the suggestions.
          </p>
        )}
      </div>
    </div>
  );
}

/** Convenience wrapper so the parent can compute a path without importing the algorithm. */
export function computePath(index: GraphIndex, fromId: string | null, toId: string | null): PathResult | null {
  if (!fromId || !toId || fromId === toId) return null;
  return shortestPath(index, fromId, toId);
}
