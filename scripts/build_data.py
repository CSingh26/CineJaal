#!/usr/bin/env python3
"""Build CineJaal's bundled Hindi-cinema knowledge graph.

The pipeline deliberately uses only no-key sources:

* IMDb's daily non-commercial TSV exports for canonical title metadata and
  audience signals.
* Wikidata's public SPARQL/API endpoints for the Hindi/India scope and graph
  relationships.

Run with ``python3 scripts/build_data.py``. Responses are cached under
``scripts/.cache/cinejaal`` so a later ``--offline`` build can reproduce the
same output. Use ``--refresh`` to request a fresh source snapshot.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable


ROOT = Path(__file__).resolve().parents[1]
CACHE_DIR = ROOT / "scripts" / ".cache" / "cinejaal"
OUTPUT_DIR = ROOT / "public" / "data"

WDQS_ENDPOINT = "https://query.wikidata.org/sparql"
IMDB_BASE = "https://datasets.imdbws.com"
USER_AGENT = "CineJaalDataBuilder/1.0 (local cultural knowledge graph)"

MOVIE_TARGET = 500
YEAR_MIN = 1970
YEAR_MAX = 2026

# A deliberate era balance keeps the graph useful as a history explorer.
# A global IMDb-vote sort would make roughly 70% of the result post-2010.
DECADE_QUOTAS = {
    1970: 55,
    1980: 60,
    1990: 80,
    2000: 105,
    2010: 120,
    2020: 80,
}

# Films carrying one of these additional original-language markers are left
# out. English, Urdu, and Hindustani are intentionally allowed because they
# commonly coexist with Hindi on Hindi-cinema records.
EXCLUDED_REGIONAL_LANGUAGE_QIDS = {
    "Q5885",   # Tamil
    "Q8097",   # Telugu
    "Q58635",  # Punjabi
    "Q1571",   # Marathi
    "Q9610",   # Bangla
    "Q36236",  # Malayalam
    "Q33673",  # Kannada
    "Q33268",  # Bhojpuri
    "Q33810",  # Odia
    "Q29401",  # Assamese
    "Q5137",   # Gujarati
}

RELATION_PROPERTIES = {
    "ACTED_IN": "P161",
    "DIRECTED": "P57",
    "COMPOSED_FOR": "P86",
    "PRODUCED": "P272",
    "PART_OF_FRANCHISE": "P179",
    "PART_OF_MEDIA_FRANCHISE": "P8345",
}

ROLE_FOR_RELATION = {
    "ACTED_IN": "actor",
    "DIRECTED": "director",
    "COMPOSED_FOR": "music-director",
    "SANG_FOR": "singer",
}


def log(message: str) -> None:
    print(f"[cinejaal-data] {message}", flush=True)


def cache_key(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()[:16]


def run_curl(
    url: str,
    destination: Path,
    *,
    data: dict[str, str] | None = None,
    headers: dict[str, str] | None = None,
    refresh: bool = False,
    offline: bool = False,
    expected_prefix: bytes | None = None,
) -> Path:
    if destination.exists() and not refresh:
        return destination
    if offline:
        raise RuntimeError(f"Offline cache miss: {destination}")

    destination.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary_name = tempfile.mkstemp(
        prefix=f".{destination.name}.", dir=destination.parent
    )
    os.close(fd)
    temporary = Path(temporary_name)

    command = [
        "curl",
        "--fail",
        "--silent",
        "--show-error",
        "--location",
        "--retry",
        "4",
        "--retry-delay",
        "2",
        "--retry-all-errors",
        "--max-time",
        "300",
        "--user-agent",
        USER_AGENT,
    ]
    if data:
        command.append("--get")
        for key, value in data.items():
            command.extend(["--data-urlencode", f"{key}={value}"])
    for key, value in (headers or {}).items():
        command.extend(["--header", f"{key}: {value}"])
    command.extend(["--output", str(temporary), url])

    try:
        subprocess.run(command, check=True)
        if temporary.stat().st_size == 0:
            raise RuntimeError(f"Empty response from {url}")
        if expected_prefix:
            with temporary.open("rb") as handle:
                prefix = handle.read(len(expected_prefix))
            if prefix != expected_prefix:
                preview = temporary.read_text(errors="replace")[:300]
                raise RuntimeError(f"Unexpected response from {url}: {preview}")
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)
    return destination


def sparql_tsv(
    query: str,
    cache_name: str,
    *,
    refresh: bool,
    offline: bool,
) -> Path:
    path = CACHE_DIR / f"{cache_name}-{cache_key(query)}.tsv"
    return run_curl(
        WDQS_ENDPOINT,
        path,
        data={"query": query},
        headers={"Accept": "text/tab-separated-values"},
        refresh=refresh,
        offline=offline,
        expected_prefix=b"?",
    )


def qid(value: str) -> str | None:
    match = re.search(r"\bQ\d+\b", value)
    return match.group(0) if match else None


def literal(value: str) -> str:
    """Decode the small SPARQL TSV literal subset used by this builder."""
    if not value.startswith('"'):
        return value
    match = re.match(r'^"(.*)"(?:@[A-Za-z-]+|\^\^<[^>]+>)?$', value)
    if not match:
        return value.strip('"')
    encoded = f'"{match.group(1)}"'
    try:
        return json.loads(encoded)
    except json.JSONDecodeError:
        return match.group(1).replace('\\"', '"').replace("\\n", "\n")


def year_from_term(value: str) -> int | None:
    match = re.search(r"(?:\+|-)?(\d{4})-\d{2}-\d{2}", value)
    return int(match.group(1)) if match else None


def read_tsv(path: Path) -> Iterable[dict[str, str]]:
    with path.open("r", encoding="utf-8", newline="") as handle:
        # SPARQL TSV is not RFC CSV: quotes are part of the RDF term and may be
        # followed by @language or ^^datatype. Keep them for ``literal``.
        yield from csv.DictReader(handle, delimiter="\t", quoting=csv.QUOTE_NONE)


def candidate_query() -> str:
    # Pull every language value as well as requiring Hindi. That lets the
    # normalizer reject Tamil/Telugu/etc. bilingual records instead of
    # accidentally treating all Indian cinema as Bollywood.
    return f"""
SELECT ?film ?imdb ?date ?sitelinks ?language WHERE {{
  ?film wdt:P364 wd:Q1568;
        wdt:P364 ?language;
        wdt:P495 wd:Q668;
        wdt:P577 ?date;
        wdt:P345 ?imdb;
        wdt:P31/wdt:P279* wd:Q11424;
        wikibase:sitelinks ?sitelinks.
  FILTER(YEAR(?date) >= {YEAR_MIN - 2} && YEAR(?date) <= {YEAR_MAX + 2})
  FILTER EXISTS {{
    VALUES ?anchorPredicate {{ wdt:P161 wdt:P57 wdt:P86 wdt:P272 }}
    ?film ?anchorPredicate ?anchorEntity.
  }}
}}
""".strip()


def load_candidates(path: Path) -> dict[str, dict[str, Any]]:
    candidates: dict[str, dict[str, Any]] = {}
    for row in read_tsv(path):
        film_qid = qid(row.get("?film", ""))
        imdb_id = literal(row.get("?imdb", ""))
        language_qid = qid(row.get("?language", ""))
        release_year = year_from_term(row.get("?date", ""))
        if not film_qid or not re.fullmatch(r"tt\d+", imdb_id):
            continue
        item = candidates.setdefault(
            film_qid,
            {
                "wikidataId": film_qid,
                "imdbIds": set(),
                "languages": set(),
                "wikidataReleaseYears": set(),
                "sitelinks": 0,
            },
        )
        item["imdbIds"].add(imdb_id)
        if language_qid:
            item["languages"].add(language_qid)
        if release_year:
            item["wikidataReleaseYears"].add(release_year)
        try:
            item["sitelinks"] = max(item["sitelinks"], int(row["?sitelinks"]))
        except (KeyError, ValueError):
            pass
    return candidates


def download_imdb_file(
    name: str, *, refresh: bool, offline: bool
) -> Path:
    return run_curl(
        f"{IMDB_BASE}/{name}",
        CACHE_DIR / name,
        refresh=refresh,
        offline=offline,
        expected_prefix=b"\x1f\x8b",
    )


def load_imdb_basics(
    path: Path, wanted: set[str]
) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    with gzip.open(path, "rt", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle, delimiter="\t")
        for row in reader:
            imdb_id = row["tconst"]
            if imdb_id not in wanted:
                continue
            if row["titleType"] != "movie" or row["isAdult"] != "0":
                continue
            if row["startYear"] == "\\N":
                continue
            try:
                year = int(row["startYear"])
            except ValueError:
                continue
            if not YEAR_MIN <= year <= YEAR_MAX:
                continue
            runtime = None
            if row["runtimeMinutes"] != "\\N":
                try:
                    runtime = int(row["runtimeMinutes"])
                except ValueError:
                    pass
            genres = [] if row["genres"] == "\\N" else row["genres"].split(",")
            result[imdb_id] = {
                "title": row["primaryTitle"],
                "originalTitle": row["originalTitle"],
                "year": year,
                "runtimeMinutes": runtime,
                "genres": genres,
            }
    return result


def load_imdb_ratings(
    path: Path, wanted: set[str]
) -> dict[str, dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    with gzip.open(path, "rt", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle, delimiter="\t")
        for row in reader:
            if row["tconst"] not in wanted:
                continue
            result[row["tconst"]] = {
                "rating": float(row["averageRating"]),
                "voteCount": int(row["numVotes"]),
            }
    return result


def normalize_candidates(
    raw: dict[str, dict[str, Any]],
    basics: dict[str, dict[str, Any]],
    ratings: dict[str, dict[str, Any]],
) -> tuple[list[dict[str, Any]], Counter[str]]:
    rejected: Counter[str] = Counter()
    normalized: list[dict[str, Any]] = []
    for film_qid, item in raw.items():
        if item["languages"] & EXCLUDED_REGIONAL_LANGUAGE_QIDS:
            rejected["additionalRegionalLanguage"] += 1
            continue

        choices = []
        for imdb_id in item["imdbIds"]:
            basic = basics.get(imdb_id)
            if not basic:
                continue
            audience = ratings.get(imdb_id, {"rating": None, "voteCount": 0})
            choices.append((audience["voteCount"], imdb_id, basic, audience))
        if not choices:
            rejected["noMatchingImdbMovie"] += 1
            continue

        # Multiple IMDb identifiers are rare. Prefer the one with the strongest
        # live audience signal, then keep that choice stable by identifier.
        _, imdb_id, basic, audience = max(choices, key=lambda row: (row[0], row[1]))
        votes = audience["voteCount"]
        rating = audience["rating"]
        score = (
            math.log10(votes + 1) * 14
            + item["sitelinks"] * 0.25
            + (rating or 0) * 1.5
        )
        normalized.append(
            {
                "wikidataId": film_qid,
                "imdbId": imdb_id,
                **basic,
                **audience,
                "sitelinks": item["sitelinks"],
                "selectionScore": round(score, 4),
            }
        )
    return normalized, rejected


def select_movies(candidates: list[dict[str, Any]]) -> list[dict[str, Any]]:
    selected: list[dict[str, Any]] = []
    selected_qids: set[str] = set()
    for decade, quota in DECADE_QUOTAS.items():
        pool = [movie for movie in candidates if movie["year"] // 10 * 10 == decade]
        pool.sort(
            key=lambda movie: (
                movie["selectionScore"],
                movie["voteCount"],
                movie["wikidataId"],
            ),
            reverse=True,
        )
        for movie in pool[:quota]:
            selected.append(movie)
            selected_qids.add(movie["wikidataId"])

    if len(selected) < MOVIE_TARGET:
        remaining = [
            movie for movie in candidates if movie["wikidataId"] not in selected_qids
        ]
        remaining.sort(
            key=lambda movie: (movie["selectionScore"], movie["wikidataId"]),
            reverse=True,
        )
        selected.extend(remaining[: MOVIE_TARGET - len(selected)])
    selected = selected[:MOVIE_TARGET]
    selected.sort(key=lambda movie: (movie["year"], movie["title"], movie["wikidataId"]))
    if len(selected) != MOVIE_TARGET:
        raise RuntimeError(
            f"Only {len(selected)} eligible movies; expected {MOVIE_TARGET}."
        )
    return selected


def chunks(values: list[str], size: int) -> Iterable[list[str]]:
    for index in range(0, len(values), size):
        yield values[index : index + size]


def relation_query(movie_qids: list[str]) -> str:
    values = " ".join(f"wd:{item}" for item in movie_qids)
    relation_values = "\n".join(
        f'    ("{name}" wdt:{prop})' for name, prop in RELATION_PROPERTIES.items()
    )
    return f"""
SELECT DISTINCT ?film ?relationship ?value ?valueImdb ?kind WHERE {{
  VALUES ?film {{ {values} }}
  VALUES (?relationship ?predicate) {{
{relation_values}
  }}
  ?film ?predicate ?value.
  OPTIONAL {{ ?value wdt:P345 ?valueImdb. }}
  OPTIONAL {{ ?value wdt:P31 ?kind. }}
}}
""".strip()


def singer_query(movie_qids: list[str]) -> str:
    values = " ".join(f"wd:{item}" for item in movie_qids)
    return f"""
SELECT DISTINCT ?film ?singer ?singerImdb ?kind WHERE {{
  VALUES ?film {{ {values} }}
  {{
    ?film wdt:P175 ?singer.
  }} UNION {{
    ?film wdt:P406 ?soundtrack.
    {{ ?soundtrack wdt:P175 ?singer. }} UNION {{
      ?soundtrack wdt:P658 ?track.
      ?track wdt:P175 ?singer.
    }}
  }}
  ?singer wdt:P106/wdt:P279* wd:Q177220.
  OPTIONAL {{ ?singer wdt:P345 ?singerImdb. }}
  OPTIONAL {{ ?singer wdt:P31 ?kind. }}
}}
""".strip()


def load_relationships(
    movies: list[dict[str, Any]], *, refresh: bool, offline: bool
) -> tuple[list[dict[str, str]], dict[str, dict[str, set[str]]]]:
    raw_rows: list[dict[str, str]] = []
    entity_info: dict[str, dict[str, set[str]]] = defaultdict(
        lambda: {"imdbIds": set(), "kinds": set()}
    )
    movie_qids = [movie["wikidataId"] for movie in movies]

    for batch_index, batch in enumerate(chunks(movie_qids, 75), start=1):
        query = relation_query(batch)
        path = sparql_tsv(
            query,
            f"relations-{batch_index:02d}",
            refresh=refresh,
            offline=offline,
        )
        for row in read_tsv(path):
            film_qid = qid(row.get("?film", ""))
            value_qid = qid(row.get("?value", ""))
            relationship = literal(row.get("?relationship", ""))
            if not film_qid or not value_qid or relationship not in RELATION_PROPERTIES:
                continue
            if relationship == "PART_OF_MEDIA_FRANCHISE":
                relationship = "PART_OF_FRANCHISE"
            raw_rows.append(
                {"film": film_qid, "relationship": relationship, "value": value_qid}
            )
            value_imdb = literal(row.get("?valueImdb", ""))
            if value_imdb:
                entity_info[value_qid]["imdbIds"].add(value_imdb)
            value_kind = qid(row.get("?kind", ""))
            if value_kind:
                entity_info[value_qid]["kinds"].add(value_kind)

    for batch_index, batch in enumerate(chunks(movie_qids, 50), start=1):
        query = singer_query(batch)
        path = sparql_tsv(
            query,
            f"singers-{batch_index:02d}",
            refresh=refresh,
            offline=offline,
        )
        for row in read_tsv(path):
            film_qid = qid(row.get("?film", ""))
            singer_qid = qid(row.get("?singer", ""))
            if not film_qid or not singer_qid:
                continue
            raw_rows.append(
                {"film": film_qid, "relationship": "SANG_FOR", "value": singer_qid}
            )
            singer_imdb = literal(row.get("?singerImdb", ""))
            if singer_imdb:
                entity_info[singer_qid]["imdbIds"].add(singer_imdb)
            singer_kind = qid(row.get("?kind", ""))
            if singer_kind:
                entity_info[singer_qid]["kinds"].add(singer_kind)

    # Optional joins can duplicate a logical fact when an entity has multiple
    # instance-of or IMDb claims. Collapse on the actual graph assertion.
    unique = {
        (row["film"], row["relationship"], row["value"]): row for row in raw_rows
    }
    return sorted(
        unique.values(), key=lambda row: (row["relationship"], row["film"], row["value"])
    ), entity_info


def load_organization_qids(
    entity_qids: set[str], *, refresh: bool, offline: bool
) -> set[str]:
    """Return values that Wikidata classifies under organization (Q43229)."""
    result: set[str] = set()
    ordered = sorted(entity_qids, key=lambda value: int(value[1:]))
    for batch_index, batch in enumerate(chunks(ordered, 150), start=1):
        values = " ".join(f"wd:{item}" for item in batch)
        query = f"""
SELECT DISTINCT ?entity WHERE {{
  VALUES ?entity {{ {values} }}
  ?entity wdt:P31/wdt:P279* wd:Q43229.
}}
""".strip()
        path = sparql_tsv(
            query,
            f"organization-check-{batch_index:02d}",
            refresh=refresh,
            offline=offline,
        )
        result.update(
            item_qid
            for row in read_tsv(path)
            if (item_qid := qid(row.get("?entity", "")))
        )
    return result


def load_wikidata_labels(
    entity_qids: set[str], *, refresh: bool, offline: bool
) -> dict[str, dict[str, str]]:
    result: dict[str, dict[str, str]] = {}
    sorted_qids = sorted(entity_qids, key=lambda value: int(value[1:]))
    # Eight or so batched SPARQL label requests are considerably gentler than
    # dozens of anonymous wbgetentities calls (which are prone to HTTP 429).
    for batch_index, batch in enumerate(chunks(sorted_qids, 200), start=1):
        values = " ".join(f"wd:{item}" for item in batch)
        query = f"""
SELECT ?entity ?entityLabel ?entityDescription WHERE {{
  VALUES ?entity {{ {values} }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en,hi,mul". }}
}}
""".strip()
        path = sparql_tsv(
            query,
            f"labels-sparql-{batch_index:02d}",
            refresh=refresh,
            offline=offline,
        )
        for row in read_tsv(path):
            item_qid = qid(row.get("?entity", ""))
            if not item_qid:
                continue
            result[item_qid] = {
                "name": literal(row.get("?entityLabel", "")) or item_qid,
                "description": literal(row.get("?entityDescription", "")),
            }
    return result


def edge_id(edge_type: str, source: str, target: str) -> str:
    digest = hashlib.sha1(f"{edge_type}|{source}|{target}".encode()).hexdigest()[:14]
    return f"edge:{digest}"


def clean_imdb_id(values: set[str]) -> str | None:
    matches = sorted(value for value in values if re.fullmatch(r"nm\d+", value))
    return matches[0] if matches else None


def build_artifacts(
    selected: list[dict[str, Any]],
    relations: list[dict[str, str]],
    entity_info: dict[str, dict[str, set[str]]],
    labels: dict[str, dict[str, str]],
    rejected: Counter[str],
    generated_at: str,
) -> dict[str, Any]:
    movie_by_qid: dict[str, dict[str, Any]] = {}
    for row in selected:
        film_qid = row["wikidataId"]
        movie_by_qid[film_qid] = {
            "id": f"movie:{film_qid}",
            "entityType": "movie",
            "wikidataId": film_qid,
            "imdbId": row["imdbId"],
            "title": row["title"],
            "originalTitle": row["originalTitle"],
            "year": row["year"],
            "decade": row["year"] // 10 * 10,
            "runtimeMinutes": row["runtimeMinutes"],
            "genres": row["genres"],
            "rating": row["rating"],
            "voteCount": row["voteCount"],
            "wikidataSitelinks": row["sitelinks"],
            "notabilityScore": row["selectionScore"],
            "castIds": [],
            "directorIds": [],
            "musicDirectorIds": [],
            "singerIds": [],
            "productionHouseIds": [],
            "franchiseIds": [],
            "sourceUrls": {
                "wikidata": f"https://www.wikidata.org/wiki/{film_qid}",
                "imdb": f"https://www.imdb.com/title/{row['imdbId']}/",
            },
        }

    person_roles: dict[str, set[str]] = defaultdict(set)
    studio_qids: set[str] = set()
    franchise_qids: set[str] = set()
    graph_edges: list[dict[str, str]] = []
    seen_edges: set[tuple[str, str, str]] = set()

    movie_field = {
        "ACTED_IN": "castIds",
        "DIRECTED": "directorIds",
        "COMPOSED_FOR": "musicDirectorIds",
        "SANG_FOR": "singerIds",
        "PRODUCED": "productionHouseIds",
        "PART_OF_FRANCHISE": "franchiseIds",
    }

    for relation in relations:
        film_qid = relation["film"]
        if film_qid not in movie_by_qid:
            continue
        value_qid = relation["value"]
        relation_type = relation["relationship"]
        movie_id = f"movie:{film_qid}"
        if relation_type in ROLE_FOR_RELATION:
            source = f"person:{value_qid}"
            target = movie_id
            person_roles[value_qid].add(ROLE_FOR_RELATION[relation_type])
        elif relation_type == "PRODUCED":
            source = f"studio:{value_qid}"
            target = movie_id
            studio_qids.add(value_qid)
        elif relation_type == "PART_OF_FRANCHISE":
            source = movie_id
            target = f"franchise:{value_qid}"
            franchise_qids.add(value_qid)
        else:
            continue
        edge_key = (relation_type, source, target)
        if edge_key in seen_edges:
            continue
        seen_edges.add(edge_key)
        graph_edges.append(
            {
                "id": edge_id(relation_type, source, target),
                "source": source,
                "target": target,
                "type": relation_type,
            }
        )
        movie_by_qid[film_qid][movie_field[relation_type]].append(
            source if relation_type != "PART_OF_FRANCHISE" else target
        )

    people: list[dict[str, Any]] = []
    role_order = ["actor", "director", "music-director", "singer"]
    for person_qid, role_set in sorted(
        person_roles.items(), key=lambda row: (labels.get(row[0], {}).get("name", row[0]), row[0])
    ):
        info = entity_info.get(person_qid, {"imdbIds": set(), "kinds": set()})
        imdb_id = clean_imdb_id(info["imdbIds"])
        kinds = sorted(info["kinds"])
        is_collective = bool(kinds and "Q5" not in kinds)
        person = {
            "id": f"person:{person_qid}",
            "entityType": "person",
            "wikidataId": person_qid,
            "name": labels.get(person_qid, {}).get("name", person_qid),
            "description": labels.get(person_qid, {}).get("description", ""),
            "roles": [role for role in role_order if role in role_set],
            "isCollective": is_collective,
            "sourceUrls": {
                "wikidata": f"https://www.wikidata.org/wiki/{person_qid}",
            },
        }
        if imdb_id:
            person["imdbId"] = imdb_id
            person["sourceUrls"]["imdb"] = f"https://www.imdb.com/name/{imdb_id}/"
        people.append(person)

    production_houses = [
        {
            "id": f"studio:{item_qid}",
            "entityType": "production-house",
            "wikidataId": item_qid,
            "name": labels.get(item_qid, {}).get("name", item_qid),
            "description": labels.get(item_qid, {}).get("description", ""),
            "sourceUrls": {"wikidata": f"https://www.wikidata.org/wiki/{item_qid}"},
        }
        for item_qid in sorted(
            studio_qids, key=lambda value: (labels.get(value, {}).get("name", value), value)
        )
    ]
    franchises = [
        {
            "id": f"franchise:{item_qid}",
            "entityType": "franchise",
            "wikidataId": item_qid,
            "name": labels.get(item_qid, {}).get("name", item_qid),
            "description": labels.get(item_qid, {}).get("description", ""),
            "sourceUrls": {"wikidata": f"https://www.wikidata.org/wiki/{item_qid}"},
        }
        for item_qid in sorted(
            franchise_qids, key=lambda value: (labels.get(value, {}).get("name", value), value)
        )
    ]

    movies = list(movie_by_qid.values())
    for movie in movies:
        for field in movie_field.values():
            movie[field] = sorted(set(movie[field]))
    graph_edges.sort(key=lambda edge: (edge["type"], edge["source"], edge["target"]))

    graph_nodes: list[dict[str, Any]] = []
    for movie in movies:
        graph_nodes.append(
            {
                "id": movie["id"],
                "type": "movie",
                "label": movie["title"],
                "year": movie["year"],
                "decade": movie["decade"],
                "genres": movie["genres"],
                "rating": movie["rating"],
                "voteCount": movie["voteCount"],
            }
        )
    graph_nodes.extend(
        {
            "id": person["id"],
            "type": "person",
            "label": person["name"],
            "roles": person["roles"],
        }
        for person in people
    )
    graph_nodes.extend(
        {
            "id": studio["id"],
            "type": "production-house",
            "label": studio["name"],
        }
        for studio in production_houses
    )
    graph_nodes.extend(
        {
            "id": franchise["id"],
            "type": "franchise",
            "label": franchise["name"],
        }
        for franchise in franchises
    )

    edge_counts = Counter(edge["type"] for edge in graph_edges)
    decade_counts = Counter(movie["decade"] for movie in movies)
    role_counts = Counter(role for person in people for role in person["roles"])
    movie_ids = {movie["id"] for movie in movies}
    connected_movies = {
        endpoint
        for edge in graph_edges
        for endpoint in (edge["source"], edge["target"])
        if endpoint in movie_ids
    }
    missing_label_count = sum(
        entity["name"] == entity["wikidataId"]
        for entity in [*people, *production_houses, *franchises]
    )

    metadata = {
        "schemaVersion": "1.0.0",
        "dataset": "CineJaal Hindi Cinema Knowledge Graph",
        "generatedAt": generated_at,
        "coverage": {
            "startYear": min(movie["year"] for movie in movies),
            "endYear": max(movie["year"] for movie in movies),
            "movieCount": len(movies),
            "peopleCount": len(people),
            "productionHouseCount": len(production_houses),
            "franchiseCount": len(franchises),
            "nodeCount": len(graph_nodes),
            "edgeCount": len(graph_edges),
            "decadeCounts": {str(key): decade_counts[key] for key in sorted(decade_counts)},
            "edgeCounts": {
                relation: edge_counts.get(relation, 0)
                for relation in [
                    "ACTED_IN",
                    "DIRECTED",
                    "COMPOSED_FOR",
                    "SANG_FOR",
                    "PRODUCED",
                    "PART_OF_FRANCHISE",
                ]
            },
            "personRoleCounts": {
                role: role_counts.get(role, 0) for role in role_order
            },
        },
        "selection": {
            "targetMovieCount": MOVIE_TARGET,
            "requiredLanguage": "Hindi (Wikidata Q1568)",
            "requiredCountryOfOrigin": "India (Wikidata Q668)",
            "yearRange": [YEAR_MIN, YEAR_MAX],
            "excludedAdditionalRegionalLanguageIds": sorted(
                EXCLUDED_REGIONAL_LANGUAGE_QIDS
            ),
            "decadeQuotas": {str(key): value for key, value in DECADE_QUOTAS.items()},
            "rankingSignals": [
                "IMDb non-commercial dataset vote count",
                "IMDb non-commercial dataset average rating",
                "Wikidata sitelink count",
            ],
            "rankingFormula": "14*log10(voteCount+1) + 1.5*rating + 0.25*wikidataSitelinks",
            "rejectedCandidateCounts": dict(sorted(rejected.items())),
        },
        "quality": {
            "duplicateMovieIds": len(movies) - len({movie["id"] for movie in movies}),
            "duplicatePersonIds": len(people) - len({person["id"] for person in people}),
            "duplicateEdgeFacts": len(graph_edges)
            - len({(edge["type"], edge["source"], edge["target"]) for edge in graph_edges}),
            "danglingEdgeEndpoints": 0,
            "moviesWithAtLeastOneRelationship": len(connected_movies),
            "moviesWithoutCastData": sum(not movie["castIds"] for movie in movies),
            "moviesWithoutDirectorData": sum(not movie["directorIds"] for movie in movies),
            "entitiesMissingEnglishOrHindiLabel": missing_label_count,
            "imagesBundled": 0,
        },
        "sources": [
            {
                "name": "IMDb non-commercial datasets",
                "url": "https://developer.imdb.com/non-commercial-datasets/",
                "files": ["title.basics.tsv.gz", "title.ratings.tsv.gz"],
                "usedFor": [
                    "title",
                    "original title",
                    "year",
                    "runtime",
                    "genre",
                    "average rating",
                    "vote count",
                ],
                "license": "IMDb datasets are limited to personal and non-commercial use; see IMDb terms.",
                "attribution": "Information courtesy of IMDb (https://www.imdb.com).",
            },
            {
                "name": "Wikidata",
                "url": "https://www.wikidata.org/",
                "usedFor": [
                    "Hindi/India scope",
                    "cast",
                    "directors",
                    "composers",
                    "singers where performer evidence exists",
                    "production companies",
                    "film series/franchises",
                    "entity labels",
                ],
                "license": "CC0 1.0 Universal",
                "attribution": "Structured relationship data from Wikidata contributors.",
            },
        ],
        "limitations": [
            "Wikidata relationship coverage is uneven; an absent edge means unavailable source data, not a claim that the relationship does not exist.",
            "SANG_FOR is emitted only when Wikidata marks the entity as a performer on the film, soundtrack, or soundtrack track and classifies the entity as a singer; soundtrack coverage is sparse.",
            "PART_OF_FRANCHISE uses explicit Wikidata part-of-series (P179) and media-franchise (P8345) assertions only; sequel chains without a franchise/series entity are not synthesized.",
            "No copyrighted theatrical posters or Wikimedia Commons images are bundled; the product uses original generative editorial artwork, so per-image attribution is not applicable.",
            "IMDb ratings and vote counts are a point-in-time audience signal and change as IMDb refreshes its daily files.",
        ],
    }

    node_ids = {node["id"] for node in graph_nodes}
    dangling = [
        edge
        for edge in graph_edges
        if edge["source"] not in node_ids or edge["target"] not in node_ids
    ]
    metadata["quality"]["danglingEdgeEndpoints"] = len(dangling)
    if dangling:
        raise RuntimeError(f"Generated {len(dangling)} dangling graph edges")

    return {
        "movies.json": movies,
        "people.json": people,
        "production-houses.json": production_houses,
        "franchises.json": franchises,
        "edges.json": graph_edges,
        "graph.json": {
            "schemaVersion": metadata["schemaVersion"],
            "generatedAt": generated_at,
            "nodes": graph_nodes,
            "edges": graph_edges,
        },
        "metadata.json": metadata,
    }


def write_artifacts(artifacts: dict[str, Any]) -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    for name, payload in artifacts.items():
        destination = OUTPUT_DIR / name
        temporary = destination.with_suffix(destination.suffix + ".tmp")
        temporary.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        os.replace(temporary, destination)
        log(f"wrote {destination.relative_to(ROOT)}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--refresh", action="store_true", help="Ignore cached HTTP responses."
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Require a complete existing cache and make no network requests.",
    )
    parser.add_argument(
        "--clear-cache", action="store_true", help="Remove the local source cache first."
    )
    args = parser.parse_args()
    if args.refresh and args.offline:
        parser.error("--refresh and --offline are mutually exclusive")
    if args.clear_cache:
        shutil.rmtree(CACHE_DIR, ignore_errors=True)

    generated_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    log("fetching Hindi/India film candidates from Wikidata")
    candidate_path = sparql_tsv(
        candidate_query(), "candidates", refresh=args.refresh, offline=args.offline
    )
    raw_candidates = load_candidates(candidate_path)
    wanted_imdb_ids = {
        imdb_id for item in raw_candidates.values() for imdb_id in item["imdbIds"]
    }
    log(f"candidate entities: {len(raw_candidates):,}")

    log("loading IMDb title basics and audience signals")
    basics_path = download_imdb_file(
        "title.basics.tsv.gz", refresh=args.refresh, offline=args.offline
    )
    ratings_path = download_imdb_file(
        "title.ratings.tsv.gz", refresh=args.refresh, offline=args.offline
    )
    basics = load_imdb_basics(basics_path, wanted_imdb_ids)
    ratings = load_imdb_ratings(ratings_path, wanted_imdb_ids)
    candidates, rejected = normalize_candidates(raw_candidates, basics, ratings)
    selected = select_movies(candidates)
    log(
        "selected 500 movies across eras: "
        + ", ".join(
            f"{decade}s={count}"
            for decade, count in sorted(
                Counter(movie["year"] // 10 * 10 for movie in selected).items()
            )
        )
    )

    log("fetching Wikidata graph relationships")
    relations, entity_info = load_relationships(
        selected, refresh=args.refresh, offline=args.offline
    )
    production_values = {
        relation["value"]
        for relation in relations
        if relation["relationship"] == "PRODUCED"
    }
    organization_qids = load_organization_qids(
        production_values, refresh=args.refresh, offline=args.offline
    )
    relations = [
        relation
        for relation in relations
        if not (
            relation["relationship"] in {"ACTED_IN", "DIRECTED"}
            and entity_info[relation["value"]]["kinds"]
            and "Q5" not in entity_info[relation["value"]]["kinds"]
        )
        and not (
            relation["relationship"] == "PRODUCED"
            and relation["value"] not in organization_qids
        )
    ]
    related_qids = {relation["value"] for relation in relations}
    log(f"relationship assertions: {len(relations):,}; related entities: {len(related_qids):,}")

    log("fetching canonical Wikidata labels")
    labels = load_wikidata_labels(
        related_qids, refresh=args.refresh, offline=args.offline
    )
    unlabeled_qids = {
        item_qid
        for item_qid in related_qids
        if labels.get(item_qid, {}).get("name", item_qid) == item_qid
    }
    if unlabeled_qids:
        # WDQS can briefly retain statements pointing at deleted entities.
        # Without a source label the assertion cannot be presented responsibly.
        relations = [
            relation for relation in relations if relation["value"] not in unlabeled_qids
        ]
        log(f"dropped {len(unlabeled_qids)} stale/unlabelled Wikidata entities")
    artifacts = build_artifacts(
        selected, relations, entity_info, labels, rejected, generated_at
    )
    write_artifacts(artifacts)

    counts = artifacts["metadata.json"]["coverage"]
    log(
        f"done: {counts['nodeCount']:,} nodes, {counts['edgeCount']:,} edges, "
        f"{counts['peopleCount']:,} people/creative collectives"
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (RuntimeError, subprocess.CalledProcessError) as error:
        print(f"[cinejaal-data] ERROR: {error}", file=sys.stderr)
        raise SystemExit(1)
