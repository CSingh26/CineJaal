"use client";

import { useMemo } from "react";
import type { GraphIndex } from "@/lib/cinejaal/graph";
import { buildPosterSpec } from "@/lib/cinejaal/poster";
import {
  formatLifespan, formatMoney, formatRating, formatRuntime, formatVotes, formatYearRange,
} from "@/lib/cinejaal/format";
import {
  ENTITY_LABEL, ROLE_LABEL, isFranchise, isMovie, isPerson, isProductionHouse,
  type Movie, type Person,
} from "@/lib/cinejaal/types";
import { Poster } from "./Poster";
import { Close, EntityMark } from "./Marks";

interface Props {
  index: GraphIndex;
  id: string;
  /** Set only while the timeline is scrubbing, so posters otherwise keep their own era. */
  posterYear?: number;
  onSelect: (id: string) => void;
  onClose: () => void;
  onLocate: (id: string) => void;
  onTrace: (id: string) => void;
  onToggleDepth: () => void;
  /** 1 = immediate connections, 2 = two hops out. */
  depth: number;
}

function Section({
  title, count, children,
}: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="rail-section">
      <div className="rail-section-head">
        <h4 className="rail-section-title">{title}</h4>
        {count != null && <span className="rail-section-count">{count}</span>}
      </div>
      {children}
    </section>
  );
}

function CreditList({
  index, ids, onSelect, meta,
}: {
  index: GraphIndex; ids: string[]; onSelect: (id: string) => void;
  meta?: (id: string) => string;
}) {
  return (
    <div>
      {ids.map((id) => {
        const node = index.nodeById.get(id);
        if (!node) return null;
        return (
          <button key={id} type="button" className="credit-row" onClick={() => onSelect(id)}>
            <span className="credit-row-name">{node.label}</span>
            <span className="credit-row-meta">{meta ? meta(id) : ""}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Films connected to a person or house, newest first, with their role. */
function Filmography({
  index, entityId, onSelect, limit = 40,
}: { index: GraphIndex; entityId: string; onSelect: (id: string) => void; limit?: number }) {
  const rows = useMemo(() => {
    const seen = new Map<string, Set<string>>();
    for (const entry of index.adjacency.get(entityId) ?? []) {
      const node = index.nodeById.get(entry.nodeId);
      if (node?.type !== "movie") continue;
      const set = seen.get(node.id) ?? new Set<string>();
      set.add(
        entry.type === "ACTED_IN" ? "acted"
          : entry.type === "DIRECTED" ? "directed"
            : entry.type === "COMPOSED_FOR" ? "music"
              : entry.type === "SANG_FOR" ? "sang"
                : "produced",
      );
      seen.set(node.id, set);
    }
    return [...seen.entries()]
      .map(([id, roles]) => ({ id, roles: [...roles], node: index.nodeById.get(id)! }))
      .sort((a, b) => (b.node.year ?? 0) - (a.node.year ?? 0))
      .slice(0, limit);
  }, [index, entityId, limit]);

  return (
    <div>
      {rows.map((row) => (
        <button key={row.id} type="button" className="credit-row" onClick={() => onSelect(row.id)}>
          <span className="credit-row-name">{row.node.label}</span>
          <span className="credit-row-meta">{row.node.year} · {row.roles.join(" · ")}</span>
        </button>
      ))}
    </div>
  );
}

export function DetailRail({
  index, id, posterYear, onSelect, onClose, onLocate, onTrace, onToggleDepth, depth,
}: Props) {
  const entity = index.entityById.get(id);
  const node = index.nodeById.get(id);

  const posterSpec = useMemo(() => {
    if (!isMovie(entity)) return null;
    const name = (entityId?: string) => (entityId ? index.nodeById.get(entityId)?.label : undefined);
    return buildPosterSpec(entity as Movie, {
      directorName: name(entity.directorIds[0]),
      musicName: name(entity.musicDirectorIds[0]),
      leadName: name(entity.castIds[0]),
      houseName: name(entity.productionHouseIds[0]),
      franchiseName: name(entity.franchiseIds[0]),
      connections: {
        nodes: index.adjacency.get(entity.id)?.length ?? 0,
        edges: index.adjacency.get(entity.id)?.length ?? 0,
      },
      yearOverride: posterYear,
    });
  }, [entity, index, posterYear]);

  if (!entity || !node) return null;

  const sources = Object.entries(entity.sourceUrls ?? {});

  return (
    <aside className="rail" aria-label={`${ENTITY_LABEL[node.type]} detail`}>
      <header className="rail-head">
        <span className="label" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <EntityMark type={node.type} size={9} />
          CineJaal {isMovie(entity) ? "film dossier" : isPerson(entity) ? "artist file" : ENTITY_LABEL[node.type]}
        </span>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close detail panel">
          <Close />
        </button>
      </header>

      <div className="rail-body">
        <div className="rail-hero">
          {isMovie(entity) && posterSpec && (
            <div style={{ marginBottom: 18 }}>
              <Poster spec={posterSpec} interactive />
            </div>
          )}
          {isPerson(entity) && entity.image && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className="rail-portrait"
              src={entity.image.large ?? entity.image.thumb}
              alt={`Portrait of ${entity.name}`}
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          )}
          <div className="eyebrow">
            {isMovie(entity)
              ? entity.genres.join(" · ")
              : isPerson(entity)
                ? entity.roles.map((r) => ROLE_LABEL[r]).join(" · ")
                : ENTITY_LABEL[node.type]}
          </div>
          <h2 className="rail-title">{node.label}</h2>
          {isPerson(entity) && formatLifespan(entity.birthYear, entity.deathYear) && (
            <p className="rail-sub numeral">{formatLifespan(entity.birthYear, entity.deathYear)}</p>
          )}
          {"description" in entity && entity.description && (
            <p className="rail-sub" style={{ marginTop: 6 }}>{entity.description}</p>
          )}
        </div>

        {isMovie(entity) && (
          <>
            <dl className="stat-grid">
              <div className="stat"><dt>Year</dt><dd>{entity.year}</dd></div>
              <div className="stat"><dt>Runtime</dt><dd>{formatRuntime(entity.runtimeMinutes)}</dd></div>
              <div className="stat"><dt>IMDb rating</dt><dd>{formatRating(entity.rating)}</dd></div>
              <div className="stat"><dt>Votes</dt><dd>{formatVotes(entity.voteCount)}</dd></div>
              {entity.budget != null && (
                <div className="stat"><dt>Budget</dt><dd>{formatMoney(entity.budget)}</dd></div>
              )}
              {entity.gross != null && (
                <div className="stat"><dt>Gross</dt><dd>{formatMoney(entity.gross)}</dd></div>
              )}
            </dl>

            {entity.directorIds.length > 0 && (
              <Section title="Directed by">
                <CreditList index={index} ids={entity.directorIds} onSelect={onSelect} />
              </Section>
            )}
            {entity.castIds.length > 0 && (
              <Section title="Cast" count={entity.castIds.length}>
                <div className="chip-list">
                  {entity.castIds.map((personId) => (
                    <button key={personId} type="button" className="chip" onClick={() => onSelect(personId)}>
                      {index.nodeById.get(personId)?.label ?? personId}
                    </button>
                  ))}
                </div>
              </Section>
            )}
            {entity.musicDirectorIds.length > 0 && (
              <Section title="Music by">
                <CreditList index={index} ids={entity.musicDirectorIds} onSelect={onSelect} />
              </Section>
            )}
            {entity.songs && entity.songs.length > 0 && (
              <Section title="Songs" count={entity.songs.length}>
                {entity.songs.map((song, i) => (
                  <div className="song-row" key={`${song.title}-${i}`}>
                    <span className="song-index">{String(i + 1).padStart(2, "0")}</span>
                    <span>
                      {song.title || "Untitled"}
                      <span className="song-singers">
                        {song.singerIds
                          .map((sid) => index.nodeById.get(sid)?.label)
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </div>
                ))}
              </Section>
            )}
            {entity.singerIds.length > 0 && !entity.songs?.length && (
              <Section title="Playback singers" count={entity.singerIds.length}>
                <div className="chip-list">
                  {entity.singerIds.map((sid) => (
                    <button key={sid} type="button" className="chip" onClick={() => onSelect(sid)}>
                      {index.nodeById.get(sid)?.label ?? sid}
                    </button>
                  ))}
                </div>
              </Section>
            )}
            {entity.productionHouseIds.length > 0 && (
              <Section title="Produced by">
                <div className="chip-list">
                  {entity.productionHouseIds.map((sid) => (
                    <button key={sid} type="button" className="chip" onClick={() => onSelect(sid)}>
                      {index.nodeById.get(sid)?.label ?? sid}
                    </button>
                  ))}
                </div>
              </Section>
            )}
            {entity.franchiseIds.length > 0 && (
              <Section title="Franchise">
                <div className="chip-list">
                  {entity.franchiseIds.map((fid) => (
                    <button key={fid} type="button" className="chip" data-tone="accent" onClick={() => onSelect(fid)}>
                      {index.nodeById.get(fid)?.label ?? fid}
                    </button>
                  ))}
                </div>
              </Section>
            )}
          </>
        )}

        {isPerson(entity) && (
          <>
            <dl className="stat-grid">
              <div className="stat"><dt>Credits</dt><dd>{entity.creditCount ?? 0}</dd></div>
              <div className="stat"><dt>Active</dt><dd>{formatYearRange(entity.firstYear, entity.lastYear)}</dd></div>
              <div className="stat"><dt>Peak decade</dt><dd>{entity.peakDecade ? `${entity.peakDecade}s` : "—"}</dd></div>
              <div className="stat"><dt>Connections</dt><dd>{node.degree}</dd></div>
            </dl>
            {entity.roles.length > 1 && (
              <Section title="One person, many roles">
                <div className="chip-list">
                  {entity.roles.map((role) => (
                    <span key={role} className="chip" data-tone="accent">
                      {ROLE_LABEL[role]} · {(entity as Person).roleCounts?.[role] ?? 0}
                    </span>
                  ))}
                </div>
              </Section>
            )}
            {entity.topGenres && entity.topGenres.length > 0 && (
              <Section title="Signature genres">
                <div className="chip-list">
                  {entity.topGenres.map((genre) => <span key={genre} className="chip">{genre}</span>)}
                </div>
              </Section>
            )}
            <Section title="Filmography" count={entity.creditCount ?? 0}>
              <Filmography index={index} entityId={entity.id} onSelect={onSelect} />
            </Section>
          </>
        )}

        {isProductionHouse(entity) && (
          <>
            <dl className="stat-grid">
              <div className="stat"><dt>Films</dt><dd>{entity.filmCount ?? 0}</dd></div>
              <div className="stat"><dt>Active</dt><dd>{formatYearRange(entity.firstYear, entity.lastYear)}</dd></div>
              {entity.foundedYear && (
                <div className="stat"><dt>Founded</dt><dd>{entity.foundedYear}</dd></div>
              )}
              <div className="stat"><dt>Connections</dt><dd>{node.degree}</dd></div>
            </dl>
            <Section title="Slate" count={entity.filmCount ?? 0}>
              <Filmography index={index} entityId={entity.id} onSelect={onSelect} />
            </Section>
          </>
        )}

        {isFranchise(entity) && (
          <>
            <dl className="stat-grid">
              <div className="stat"><dt>Films</dt><dd>{entity.filmCount}</dd></div>
              <div className="stat"><dt>Span</dt><dd className="numeral">{entity.startYear}–{entity.endYear}</dd></div>
            </dl>
            <Section title="Instalments" count={entity.movieIds.length}>
              <CreditList
                index={index}
                ids={entity.movieIds}
                onSelect={onSelect}
                meta={(mid) => String(index.nodeById.get(mid)?.year ?? "")}
              />
            </Section>
          </>
        )}

        <div className="rail-actions">
          <button type="button" className="action" data-primary="true" onClick={() => onLocate(id)}>
            Locate in graph <span aria-hidden="true">↗</span>
          </button>
          <button type="button" className="action" onClick={() => onTrace(id)}>
            Trace a link <span aria-hidden="true">→</span>
          </button>
          <button
            type="button"
            className="action"
            style={{ gridColumn: "1 / -1" }}
            aria-pressed={depth > 1}
            onClick={onToggleDepth}
          >
            {depth > 1 ? "Collapse to direct links" : "Expand to two degrees"}
            <span aria-hidden="true">{depth > 1 ? "−" : "+"}</span>
          </button>
        </div>

        {sources.length > 0 && (
          <div className="rail-sources">
            <div style={{ marginBottom: 4 }}>SOURCES</div>
            {sources.map(([name, url]) => (
              <div key={name}>
                <a href={url} target="_blank" rel="noreferrer noopener">{name}</a>
              </div>
            ))}
            {isPerson(entity) && entity.image && (
              <div style={{ marginTop: 8, lineHeight: 1.7 }}>
                Portrait:{" "}
                <a href={entity.image.page} target="_blank" rel="noreferrer noopener">
                  {entity.image.file}
                </a>{" "}
                via Wikimedia Commons
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
