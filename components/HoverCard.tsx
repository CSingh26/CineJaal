"use client";

import { useMemo } from "react";
import type { GraphIndex } from "@/lib/cinejaal/graph";
import { formatRating, formatRuntime, formatVotes, formatYearRange } from "@/lib/cinejaal/format";
import { ENTITY_LABEL, ROLE_LABEL, isFranchise, isMovie, isPerson, isProductionHouse } from "@/lib/cinejaal/types";

interface Props {
  index: GraphIndex;
  id: string;
  point: { x: number; y: number };
}

export function HoverCard({ index, id, point }: Props) {
  const entity = index.entityById.get(id);
  const node = index.nodeById.get(id);

  const position = useMemo(() => {
    const width = 296;
    const height = 250;
    const pad = 16;
    const x = point.x + width + pad * 2 > window.innerWidth ? point.x - width - pad : point.x + pad;
    const y = point.y + height + pad > window.innerHeight ? window.innerHeight - height - pad : point.y + pad;
    return { left: Math.max(pad, x), top: Math.max(pad, y) };
  }, [point]);

  if (!entity || !node) return null;

  const stats: Array<[string, string]> = [];
  let kicker = ENTITY_LABEL[node.type];
  let description = "";
  let portrait: string | undefined;

  if (isMovie(entity)) {
    kicker = entity.genres.slice(0, 2).join(" · ") || "Film";
    description = entity.description ?? "";
    stats.push(["Year", String(entity.year)]);
    stats.push(["Rating", formatRating(entity.rating)]);
    stats.push(["Votes", formatVotes(entity.voteCount)]);
    stats.push(["Runtime", formatRuntime(entity.runtimeMinutes)]);
  } else if (isPerson(entity)) {
    kicker = entity.roles.map((r) => ROLE_LABEL[r]).join(" · ");
    description = entity.description ?? "";
    portrait = entity.image?.thumb;
    stats.push(["Credits", String(entity.creditCount ?? 0)]);
    stats.push(["Active", formatYearRange(entity.firstYear, entity.lastYear)]);
  } else if (isProductionHouse(entity)) {
    description = entity.description ?? "";
    stats.push(["Films", String(entity.filmCount ?? 0)]);
    stats.push(["Active", formatYearRange(entity.firstYear, entity.lastYear)]);
  } else if (isFranchise(entity)) {
    description = entity.description ?? "";
    stats.push(["Films", String(entity.filmCount)]);
    stats.push(["Span", `${entity.startYear}–${entity.endYear}`]);
  }

  return (
    <div className="hover-card" style={position} role="tooltip">
      <div className="hover-card-top">
        {portrait && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="hover-card-portrait" src={portrait} alt="" loading="lazy" referrerPolicy="no-referrer" />
        )}
        <div style={{ minWidth: 0 }}>
          <div className="hover-card-kind">{kicker}</div>
          <h3>{node.label}</h3>
        </div>
      </div>
      {description && <p className="hover-card-desc">{description}</p>}
      <dl className="hover-card-stats">
        {stats.slice(0, 4).map(([term, value]) => (
          <div className="hover-card-stat" key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="hover-card-hint">
        {node.degree} connections · click to focus · double-click to expand
      </div>
    </div>
  );
}
