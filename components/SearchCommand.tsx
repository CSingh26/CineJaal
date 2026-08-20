"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { GraphIndex } from "@/lib/cinejaal/graph";
import { groupHits, searchEntities } from "@/lib/cinejaal/search";
import { EntityMark, SearchIcon } from "./Marks";

interface Props {
  index: GraphIndex | null;
  onSelect: (id: string) => void;
  placeholder?: string;
}

export function SearchCommand({ index, onSelect, placeholder = "Search films, people, studios, franchises…" }: Props) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const hits = useMemo(
    () => (index && query.trim().length >= 1 ? searchEntities(index, query, 18) : []),
    [index, query],
  );
  const groups = useMemo(() => groupHits(hits), [hits]);
  const flat = useMemo(() => groups.flatMap((g) => g.hits), [groups]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setOpen(true);
      }
      if (event.key === "/" && document.activeElement?.tagName !== "INPUT") {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const choose = (id: string, label: string) => {
    onSelect(id);
    setQuery(label);
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="search">
      <div className="search-field">
        <span style={{ color: "var(--ink-faint)", display: "flex" }}><SearchIcon /></span>
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={open && flat.length > 0}
          aria-controls="search-listbox"
          aria-autocomplete="list"
          aria-label="Search CineJaal"
          placeholder={placeholder}
          value={query}
          disabled={!index}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 130)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((a) => Math.min(a + 1, flat.length - 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (event.key === "Enter" && flat[active]) {
              event.preventDefault();
              choose(flat[active].node.id, flat[active].node.label);
            } else if (event.key === "Escape") {
              setOpen(false);
              inputRef.current?.blur();
            }
          }}
        />
        <kbd>⌘K</kbd>
      </div>

      {open && query.trim().length >= 1 && (
        <div className="search-results" id="search-listbox" role="listbox" ref={listRef}>
          {flat.length === 0 ? (
            <p className="search-empty">
              Nothing in the archive matches “{query.trim()}”.
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.type}>
                <div className="search-group-label">{group.label}</div>
                {group.hits.map((hit) => {
                  const position = flat.indexOf(hit);
                  return (
                    <button
                      key={hit.node.id}
                      type="button"
                      role="option"
                      aria-selected={position === active}
                      data-active={position === active}
                      className="search-result"
                      onMouseEnter={() => setActive(position)}
                      // Commit on pointerdown: waiting for click lets the
                      // input's blur close the list out from under the press.
                      onPointerDown={(event) => {
                        event.preventDefault();
                        choose(hit.node.id, hit.node.label);
                      }}
                    >
                      <EntityMark type={hit.node.type} size={11} />
                      <span className="search-result-name">{hit.node.label}</span>
                      <span className="search-result-meta">{hit.meta}</span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
