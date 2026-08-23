"use client";

import type { GraphIndex } from "@/lib/cinejaal/graph";
import { ALL_RELATIONSHIPS, ALL_ROLES, ALL_TYPES, type Filters } from "@/lib/cinejaal/scene";
import { ENTITY_LABEL_PLURAL, RELATIONSHIP_SHORT, ROLE_LABEL, type EntityType, type Relationship, type Role } from "@/lib/cinejaal/types";
import { Close, EntityMark } from "./Marks";

interface Props {
  index: GraphIndex;
  filters: Filters;
  onChange: (next: Filters) => void;
  onClose: () => void;
  matchCount: number;
}

function toggleIn<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export function FiltersPanel({ index, filters, onChange, onClose, matchCount }: Props) {
  const decades = [1970, 1980, 1990, 2000, 2010, 2020];
  const activeDecade = decades.find(
    (d) => filters.yearRange[0] === d && filters.yearRange[1] === Math.min(d + 9, index.maxYear),
  );

  const topGenres = index.genres.filter((genre) =>
    index.movies.filter((m) => m.genres.includes(genre)).length >= 8,
  );

  return (
    <aside className="filters" aria-label="Filters">
      <header className="rail-head">
        <span className="label">Filters · {matchCount.toLocaleString()} entities match</span>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close filters">
          <Close />
        </button>
      </header>

      <div className="filters-body">
        <div className="filter-group">
          <h4 className="filter-group-title">Entity type</h4>
          <div className="toggle-grid">
            {ALL_TYPES.map((type: EntityType) => (
              <button
                key={type}
                type="button"
                className="toggle"
                aria-pressed={filters.types.includes(type)}
                onClick={() => {
                  const next = toggleIn(filters.types, type);
                  onChange({ ...filters, types: next.length ? next : [type] });
                }}
              >
                <EntityMark type={type} size={9} />
                {ENTITY_LABEL_PLURAL[type]}
              </button>
            ))}
          </div>
        </div>

        <div className="filter-group">
          <h4 className="filter-group-title">Profession</h4>
          <div className="toggle-grid">
            {ALL_ROLES.map((role: Role) => (
              <button
                key={role}
                type="button"
                className="toggle"
                aria-pressed={filters.roles.includes(role)}
                onClick={() => {
                  const next = toggleIn(filters.roles, role);
                  onChange({ ...filters, roles: next.length ? next : [role] });
                }}
              >
                {ROLE_LABEL[role]}
              </button>
            ))}
          </div>
        </div>

        <div className="filter-group">
          <h4 className="filter-group-title">Relationship</h4>
          <div className="toggle-grid">
            {ALL_RELATIONSHIPS.map((relationship: Relationship) => (
              <button
                key={relationship}
                type="button"
                className="toggle"
                aria-pressed={filters.relationships.includes(relationship)}
                onClick={() => {
                  const next = toggleIn(filters.relationships, relationship);
                  onChange({ ...filters, relationships: next.length ? next : [relationship] });
                }}
              >
                {RELATIONSHIP_SHORT[relationship]}
              </button>
            ))}
          </div>
        </div>

        <div className="filter-group">
          <h4 className="filter-group-title">Decade</h4>
          <div className="toggle-grid">
            <button
              type="button"
              className="toggle"
              aria-pressed={!activeDecade}
              onClick={() => onChange({ ...filters, yearRange: [index.minYear, index.maxYear] })}
            >
              All
            </button>
            {decades.map((decade) => (
              <button
                key={decade}
                type="button"
                className="toggle"
                aria-pressed={activeDecade === decade}
                onClick={() => onChange({
                  ...filters,
                  yearRange: activeDecade === decade
                    ? [index.minYear, index.maxYear]
                    : [decade, Math.min(decade + 9, index.maxYear)],
                })}
              >
                {decade}s
              </button>
            ))}
          </div>
        </div>

        <div className="filter-group">
          <h4 className="filter-group-title">Genre</h4>
          <div className="toggle-grid">
            {topGenres.map((genre) => (
              <button
                key={genre}
                type="button"
                className="toggle"
                aria-pressed={filters.genres.includes(genre)}
                onClick={() => onChange({ ...filters, genres: toggleIn(filters.genres, genre) })}
              >
                {genre}
              </button>
            ))}
          </div>
        </div>

        <div className="filter-group">
          <h4 className="filter-group-title">Franchise</h4>
          <select
            className="select"
            value={filters.franchiseId ?? ""}
            onChange={(event) => onChange({ ...filters, franchiseId: event.target.value || null })}
          >
            <option value="">Any franchise</option>
            {[...index.franchises]
              .sort((a, b) => b.filmCount - a.filmCount)
              .map((franchise) => (
                <option key={franchise.id} value={franchise.id}>
                  {franchise.name} ({franchise.filmCount})
                </option>
              ))}
          </select>
        </div>

        <div className="filter-group">
          <h4 className="filter-group-title">Production house</h4>
          <select
            className="select"
            value={filters.productionHouseId ?? ""}
            onChange={(event) => onChange({ ...filters, productionHouseId: event.target.value || null })}
          >
            <option value="">Any production house</option>
            {[...index.productionHouses]
              .filter((house) => (house.filmCount ?? 0) >= 2)
              .sort((a, b) => (b.filmCount ?? 0) - (a.filmCount ?? 0))
              .map((house) => (
                <option key={house.id} value={house.id}>
                  {house.name} ({house.filmCount})
                </option>
              ))}
          </select>
        </div>

        <div className="filter-group">
          <h4 className="filter-group-title">
            Minimum IMDb votes · {filters.minVotes.toLocaleString()}
          </h4>
          <input
            className="range"
            type="range"
            min={0}
            max={100000}
            step={2500}
            value={filters.minVotes}
            aria-label="Minimum IMDb votes"
            onChange={(event) => onChange({ ...filters, minVotes: Number(event.target.value) })}
          />
        </div>

        <div className="filter-group" style={{ borderBottom: "none" }}>
          <button
            type="button"
            className="action"
            style={{ width: "100%", justifyContent: "center" }}
            onClick={() => onChange({
              types: [...ALL_TYPES],
              roles: [...ALL_ROLES],
              genres: [],
              relationships: [...ALL_RELATIONSHIPS],
              franchiseId: null,
              productionHouseId: null,
              yearRange: [index.minYear, index.maxYear],
              minVotes: 0,
            })}
          >
            Reset all filters
          </button>
        </div>
      </div>
    </aside>
  );
}
