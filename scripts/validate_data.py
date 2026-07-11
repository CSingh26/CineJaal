#!/usr/bin/env python3
"""Validate CineJaal's committed local knowledge-graph snapshot."""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "public" / "data"
EXPECTED_FILES = {
    "movies.json",
    "people.json",
    "production-houses.json",
    "franchises.json",
    "edges.json",
    "graph.json",
    "metadata.json",
}
RELATION_TO_MOVIE_FIELD = {
    "ACTED_IN": "castIds",
    "DIRECTED": "directorIds",
    "COMPOSED_FOR": "musicDirectorIds",
    "SANG_FOR": "singerIds",
    "PRODUCED": "productionHouseIds",
    "PART_OF_FRANCHISE": "franchiseIds",
}


def load(name: str) -> Any:
    return json.loads((DATA_DIR / name).read_text(encoding="utf-8"))


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def main() -> None:
    missing = sorted(name for name in EXPECTED_FILES if not (DATA_DIR / name).is_file())
    require(not missing, f"Missing data files: {', '.join(missing)}")

    movies = load("movies.json")
    people = load("people.json")
    studios = load("production-houses.json")
    franchises = load("franchises.json")
    edges = load("edges.json")
    graph = load("graph.json")
    metadata = load("metadata.json")

    require(400 <= len(movies) <= 600, f"Movie count out of scope: {len(movies)}")
    require(all(1970 <= movie["year"] <= 2026 for movie in movies), "Movie year out of range")
    require(all(movie["wikidataId"].startswith("Q") for movie in movies), "Invalid movie QID")
    require(all(movie["imdbId"].startswith("tt") for movie in movies), "Invalid IMDb title ID")

    entities = [*movies, *people, *studios, *franchises]
    entity_ids = [entity["id"] for entity in entities]
    node_ids = {node["id"] for node in graph["nodes"]}
    require(len(entity_ids) == len(set(entity_ids)), "Duplicate normalized entity ID")
    require(node_ids == set(entity_ids), "graph.json nodes differ from normalized collections")
    require(graph["edges"] == edges, "graph.json and edges.json differ")

    edge_facts = {(edge["type"], edge["source"], edge["target"]) for edge in edges}
    require(len(edge_facts) == len(edges), "Duplicate relationship fact")
    require(
        all(edge["source"] in node_ids and edge["target"] in node_ids for edge in edges),
        "Dangling relationship endpoint",
    )
    require(
        set(RELATION_TO_MOVIE_FIELD).issubset({edge["type"] for edge in edges}),
        "A required relationship type is absent",
    )

    facts_by_movie: dict[str, dict[str, set[str]]] = defaultdict(
        lambda: defaultdict(set)
    )
    for edge in edges:
        if edge["target"].startswith("movie:"):
            movie_id, neighbor = edge["target"], edge["source"]
        elif edge["source"].startswith("movie:"):
            movie_id, neighbor = edge["source"], edge["target"]
        else:
            continue
        facts_by_movie[movie_id][edge["type"]].add(neighbor)

    for movie in movies:
        for relation_type, field in RELATION_TO_MOVIE_FIELD.items():
            require(
                set(movie[field]) == facts_by_movie[movie["id"]][relation_type],
                f"Adjacency mismatch: {movie['title']} / {relation_type}",
            )
        require(
            any(movie[field] for field in RELATION_TO_MOVIE_FIELD.values()),
            f"Isolated movie: {movie['title']}",
        )

    require(
        all(entity["name"] != entity["wikidataId"] for entity in [*people, *studios, *franchises]),
        "Unresolved Wikidata label",
    )
    require(
        all(len(person["roles"]) == len(set(person["roles"])) for person in people),
        "Duplicate role on person",
    )

    edge_counts = Counter(edge["type"] for edge in edges)
    decade_counts = Counter(movie["decade"] for movie in movies)
    coverage = metadata["coverage"]
    require(coverage["movieCount"] == len(movies), "Metadata movie count mismatch")
    require(coverage["nodeCount"] == len(entity_ids), "Metadata node count mismatch")
    require(coverage["edgeCount"] == len(edges), "Metadata edge count mismatch")
    require(
        coverage["edgeCounts"] == {key: edge_counts[key] for key in coverage["edgeCounts"]},
        "Metadata edge totals mismatch",
    )
    require(
        coverage["decadeCounts"]
        == {str(key): decade_counts[key] for key in sorted(decade_counts)},
        "Metadata decade totals mismatch",
    )

    print(
        "CineJaal data QA passed: "
        f"{len(movies)} movies, {len(entity_ids)} nodes, {len(edges)} edges; "
        f"relationship counts {dict(sorted(edge_counts.items()))}"
    )


if __name__ == "__main__":
    main()
