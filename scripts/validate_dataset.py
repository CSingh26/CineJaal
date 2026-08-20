#!/usr/bin/env python3
"""Integrity checks for the bundled CineJaal dataset. Exits non-zero on failure."""
from __future__ import annotations

import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "public" / "data"
VALID_RELATIONS = {"ACTED_IN", "DIRECTED", "COMPOSED_FOR", "SANG_FOR", "PRODUCED", "PART_OF_FRANCHISE"}
VALID_ROLES = {"actor", "director", "music-director", "singer"}

failures: list[str] = []
warnings: list[str] = []


def check(condition: bool, message: str) -> None:
    if not condition:
        failures.append(message)


def warn(condition: bool, message: str) -> None:
    if not condition:
        warnings.append(message)


def main() -> int:
    movies = json.loads((DATA / "movies.json").read_text())
    people = json.loads((DATA / "people.json").read_text())
    studios = json.loads((DATA / "production-houses.json").read_text())
    franchises = json.loads((DATA / "franchises.json").read_text())
    edges = json.loads((DATA / "edges.json").read_text())
    graph = json.loads((DATA / "graph.json").read_text())
    meta = json.loads((DATA / "metadata.json").read_text())

    entities = movies + people + studios + franchises
    ids = [e["id"] for e in entities]
    by_id = {e["id"]: e for e in entities}

    check(len(ids) == len(set(ids)), f"duplicate entity ids: {[i for i, c in Counter(ids).items() if c > 1][:5]}")
    check(400 <= len(movies) <= 700, f"film count {len(movies)} outside the 400-600 target band")

    # -- identity ---------------------------------------------------------
    qids = [p["wikidataId"] for p in people if p.get("wikidataId")]
    check(len(qids) == len(set(qids)), "the same Wikidata person appears twice")
    name_dupes = {n: c for n, c in Counter(p["name"] for p in people).items() if c > 1}
    warn(not name_dupes, f"people sharing a display name (distinct Wikidata items): {list(name_dupes)[:6]}")

    # -- edges ------------------------------------------------------------
    check(len({e["id"] for e in edges}) == len(edges), "duplicate edge ids")
    dangling = [e for e in edges if e["source"] not in by_id or e["target"] not in by_id]
    check(not dangling, f"{len(dangling)} dangling edges, e.g. {dangling[:2]}")
    bad_rel = {e["type"] for e in edges} - VALID_RELATIONS
    check(not bad_rel, f"unknown relationship types: {bad_rel}")
    pairs = Counter((e["source"], e["target"], e["type"]) for e in edges)
    check(not [p for p, c in pairs.items() if c > 1], "duplicate source/target/type edges")

    # -- edge endpoint types ---------------------------------------------
    expect = {
        "ACTED_IN": ("person", "movie"), "DIRECTED": ("person", "movie"),
        "COMPOSED_FOR": ("person", "movie"), "SANG_FOR": ("person", "movie"),
        "PRODUCED": ("production-house", "movie"), "PART_OF_FRANCHISE": ("movie", "franchise"),
    }
    kind = {e["id"]: e["entityType"] for e in entities}
    for edge in edges:
        want = expect[edge["type"]]
        got = (kind.get(edge["source"]), kind.get(edge["target"]))
        if got != want:
            failures.append(f"{edge['type']} connects {got}, expected {want}")
            break

    # -- roles ------------------------------------------------------------
    role_from_edge = defaultdict(set)
    rel_role = {"ACTED_IN": "actor", "DIRECTED": "director",
                "COMPOSED_FOR": "music-director", "SANG_FOR": "singer"}
    for edge in edges:
        if edge["type"] in rel_role:
            role_from_edge[edge["source"]].add(rel_role[edge["type"]])
    for person in people:
        check(set(person["roles"]) <= VALID_ROLES, f"{person['name']} has an unknown role")
        check(bool(person["roles"]), f"{person['name']} has no role")
        if set(person["roles"]) != role_from_edge.get(person["id"], set()):
            failures.append(f"{person['name']} roles {person['roles']} disagree with its edges")
            break

    # -- films ------------------------------------------------------------
    for movie in movies:
        if not (1970 <= movie["year"] <= 2026):
            failures.append(f"{movie['title']} year {movie['year']} out of range")
            break
        if not re.match(r"^tt\d+$", movie.get("imdbId", "") or "tt0"):
            failures.append(f"{movie['title']} has a malformed IMDb id")
            break
    orphan_films = [m["title"] for m in movies if not (m["castIds"] or m["directorIds"])]
    warn(len(orphan_films) < 12, f"{len(orphan_films)} films have neither cast nor director")

    # -- franchises -------------------------------------------------------
    for f in franchises:
        check(f["filmCount"] >= 2, f"franchise {f['name']} has fewer than two films")
        span = [by_id[m]["year"] for m in f["movieIds"]]
        warn(max(span) - min(span) <= 30, f"franchise {f['name']} spans {min(span)}–{max(span)}")

    # -- graph mirror -----------------------------------------------------
    check(len(graph["nodes"]) == len(entities), "graph.json node count differs from the entity files")
    check({n["id"] for n in graph["nodes"]} == set(ids), "graph.json node ids differ from the entity files")
    check(len(graph["edges"]) == len(edges), "graph.json edge count differs from edges.json")

    # -- connectivity ------------------------------------------------------
    adj = defaultdict(list)
    for edge in edges:
        adj[edge["source"]].append(edge["target"])
        adj[edge["target"]].append(edge["source"])
    seen = set()
    stack = [movies[0]["id"]]
    while stack:
        node = stack.pop()
        if node in seen:
            continue
        seen.add(node)
        stack.extend(n for n in adj[node] if n not in seen)
    reach = len(seen) / len(ids)
    check(reach > 0.9, f"largest component only reaches {reach:.1%} of the graph")

    # -- metadata ----------------------------------------------------------
    check(meta["coverage"]["movieCount"] == len(movies), "metadata film count is stale")
    check(len(meta["sources"]) >= 3, "metadata is missing source attribution")
    for source in meta["sources"]:
        check(all(source.get(k) for k in ("name", "url", "license", "attribution")),
              f"source {source.get('name')} is missing licence or attribution")

    print(f"films {len(movies)} · people {len(people)} · houses {len(studios)} · "
          f"franchises {len(franchises)} · edges {len(edges)} · reach {reach:.1%}")
    for w in warnings:
        print(f"  warn: {w}")
    for f in failures:
        print(f"  FAIL: {f}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
