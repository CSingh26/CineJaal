"use client";

import type { DatasetMetadata } from "@/lib/cinejaal/types";
import { Close } from "./Marks";

export function Colophon({ metadata, onClose }: { metadata: DatasetMetadata; onClose: () => void }) {
  const c = metadata.coverage;
  const stats: Array<[string, string]> = [
    ["Films", c.movieCount.toLocaleString()],
    ["People", c.peopleCount.toLocaleString()],
    ["Production houses", c.productionHouseCount.toLocaleString()],
    ["Franchises", String(c.franchiseCount)],
    ["Relationships", c.edgeCount.toLocaleString()],
    ["Songs credited", c.songCount.toLocaleString()],
    ["Portraits", c.peopleWithPortrait.toLocaleString()],
    ["Years covered", `${c.startYear}–${c.endYear}`],
  ];

  return (
    <div className="colophon" role="dialog" aria-modal="true" aria-label="About this dataset">
      <div className="colophon-inner">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
          <div>
            <div className="eyebrow">Colophon</div>
            <h2>Where this <em>archive</em> comes from</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close colophon">
            <Close />
          </button>
        </div>

        <p className="prose" style={{ maxWidth: 640, marginBottom: 30 }}>
          CineJaal is built entirely from freely licensed, key-free sources and
          ships as a static dataset — no live API calls, no scraping at request
          time. Every relationship you can walk in the graph is asserted by one
          of the sources below.
        </p>

        <dl className="stat-grid" style={{ gridTemplateColumns: "repeat(4, 1fr)", borderLeft: "1px solid var(--line)" }}>
          {stats.map(([term, value]) => (
            <div className="stat" key={term} style={{ borderRight: "1px solid var(--line)" }}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>

        <div style={{ marginTop: 34 }}>
          {metadata.sources.map((source) => (
            <div className="source-card" key={source.name}>
              <div>
                <h3>{source.name}</h3>
                <a href={source.url} target="_blank" rel="noreferrer noopener">{source.url.replace(/^https?:\/\//, "")}</a>
                <div className="source-licence">{source.license}</div>
              </div>
              <div>
                <p className="prose">{source.usage}</p>
                <p className="prose" style={{ marginTop: 7, color: "var(--ink-faint)", fontSize: 12.5 }}>
                  {source.attribution}
                </p>
              </div>
            </div>
          ))}
        </div>

        <div className="caveat-list">
          <h3 className="rail-section-title" style={{ marginBottom: 6 }}>What to keep in mind</h3>
          {metadata.caveats.map((caveat, i) => (
            <p className="caveat" key={caveat}>
              <span>{String(i + 1).padStart(2, "0")}</span>
              <span>{caveat}</span>
            </p>
          ))}
        </div>

        <p className="prose" style={{ marginTop: 30, fontSize: 12.5, color: "var(--ink-faint)" }}>
          Dataset generated {new Date(metadata.generatedAt).toLocaleDateString("en-GB", {
            day: "numeric", month: "long", year: "numeric",
          })}
          {" · schema "}{metadata.schemaVersion}
        </p>
      </div>
    </div>
  );
}
