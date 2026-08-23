#!/usr/bin/env python3
"""Merge every cached source into the final CineJaal dataset.

Pure merge — no network — so it can be re-run freely. Inputs:

  public/data/*.json                 v1 IMDb + Wikidata core (build_data.py)
  .cache/enrichment.json             Wikidata portraits, life dates, descriptions
  .cache/wikipedia-parsed.json       infobox studios/music/cast, track listings, box office
  .cache/franchise-films.json        franchise sibling films + series membership
  .cache/new-relations.json          credits for those films, wikilink -> QID map

Outputs the bundled dataset the app ships with.
"""
from __future__ import annotations

import json
import math
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data"
CACHE = ROOT / "scripts" / ".cache"

HUMAN = "Q5"
GROUP_CLASSES = {"Q215380", "Q2088357", "Q9212979", "Q7623897"}  # bands / duos / ensembles
SINGER_OCC = {"Q177220", "Q488205", "Q855091", "Q753110", "Q2865819", "Q13219637"}
COMPOSER_OCC = {"Q36834", "Q1259917", "Q486748", "Q158852"}
DIRECTOR_OCC = {"Q2526255", "Q3455803", "Q1053574"}
ACTOR_OCC = {"Q33999", "Q10800557", "Q10798782", "Q2405480"}

YEAR_MIN, YEAR_MAX = 1970, 2026
COMMONS_THUMB = "https://commons.wikimedia.org/wiki/Special:FilePath/{name}?width={w}"


def load_json(path: Path):
    return json.loads(path.read_text())


def year_of(iso: str) -> int | None:
    m = re.match(r"^(-?\d{4})", iso or "")
    if not m:
        return None
    y = int(m.group(1))
    return y if 1850 <= y <= 2035 else None


def commons_url(file_url: str, width: int = 480) -> str:
    """Wikidata P18 gives a Commons file URL; turn it into a stable thumb URL."""
    if not file_url:
        return ""
    name = file_url.rsplit("/", 1)[-1]
    return COMMONS_THUMB.format(name=name, w=width)


def commons_page(file_url: str) -> str:
    if not file_url:
        return ""
    return "https://commons.wikimedia.org/wiki/File:" + file_url.rsplit("/", 1)[-1]


def slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug or "item"


class Builder:
    def __init__(self) -> None:
        base = CACHE / "base"  # pristine build_data.py output, so this stays idempotent
        self.movies = {m["wikidataId"]: m for m in load_json(base / "movies.json")}
        self.people = {p["wikidataId"]: p for p in load_json(base / "people.json")}
        self.studios = {s["wikidataId"]: s for s in load_json(base / "production-houses.json")}
        self.franchises: dict[str, dict] = {}

        self.enrich = load_json(CACHE / "enrichment.json")
        self.wiki = load_json(CACHE / "wikipedia-parsed.json")
        self.fr = load_json(CACHE / "franchise-films.json")
        self.rel = load_json(CACHE / "new-relations.json")

        self.items: dict[str, dict] = self.rel["items"]
        self.item_by_title: dict[str, str] = self.rel["itemByTitle"]
        # Wikidata facts gathered by enrich_data for entities already in the set
        for q, rec in self.enrich["people"].items():
            self.items.setdefault(q, {"label": "", "desc": rec.get("desc", ""), "classes": [HUMAN],
                                      "occupations": rec.get("occupations", []), "image": rec.get("image", ""),
                                      "birth": rec.get("birth", ""), "death": rec.get("death", ""),
                                      "inception": "", "imdbId": ""})
        for bucket in ("studios", "series"):
            for q, rec in self.enrich[bucket].items():
                existing = self.items.setdefault(q, {"label": "", "desc": "", "classes": [], "occupations": [],
                                                     "image": "", "birth": "", "death": "", "inception": "", "imdbId": ""})
                for key in ("label", "desc", "image", "inception"):
                    if not existing.get(key) and rec.get(key):
                        existing[key] = rec[key]

        self.studio_by_name: dict[str, str] = {
            slugify(s["name"]): s["id"] for s in self.studios.values()
        }
        self.edges: list[dict] = []
        self.edge_keys: set[tuple] = set()
        self.notes: list[str] = []

    # -- entity helpers --------------------------------------------------
    def is_person_item(self, q: str) -> bool:
        info = self.items.get(q)
        if not info:
            return False
        classes = set(info.get("classes", []))
        return HUMAN in classes or bool(classes & GROUP_CLASSES)

    def is_org_item(self, q: str) -> bool:
        info = self.items.get(q)
        if not info:
            return False
        classes = set(info.get("classes", []))
        if HUMAN in classes:
            return False
        return bool(classes)

    def ensure_person(self, q: str, role: str) -> str | None:
        if not q:
            return None
        person = self.people.get(q)
        if person is None:
            info = self.items.get(q)
            if not info or not self.is_person_item(q):
                return None
            label = info.get("label") or ""
            if not label or label.startswith("Q"):
                return None
            person = {
                "id": f"person:{q}", "entityType": "person", "wikidataId": q,
                "name": label, "description": info.get("desc", ""), "roles": [],
                "isCollective": bool(set(info.get("classes", [])) & GROUP_CLASSES),
                "imdbId": info.get("imdbId", ""),
                "sourceUrls": {"wikidata": f"https://www.wikidata.org/wiki/{q}"},
            }
            if person["imdbId"]:
                person["sourceUrls"]["imdb"] = f"https://www.imdb.com/name/{person['imdbId']}/"
            self.people[q] = person
        if role and role not in person["roles"]:
            person["roles"].append(role)
        return person["id"]

    def ensure_named_studio(self, name: str) -> str | None:
        """A production house that the infobox names in plain text.

        Older films, and redirects that land on a founder rather than the
        company ("Bhansali Productions" -> Sanjay Leela Bhansali), have no
        usable Wikidata item. Keying on the normalised name still lets the same
        house appear once across every film that credits it.
        """
        name = re.sub(r"\s+", " ", (name or "").strip(" .,'\"")).strip()
        if len(name) < 3 or len(name) > 60:
            return None
        if not re.search(r"(film|production|entertainment|studio|pictures|movies|arts|creation|media|international|enterprise|company|banner|combine|corporation|works|house|chitra|kala)", name, re.I):
            return None
        key = slugify(name)
        existing = self.studio_by_name.get(key)
        if existing:
            return existing
        sid = f"studio:name:{key}"
        self.studios[sid] = {
            "id": sid, "entityType": "production-house", "wikidataId": "",
            "name": name, "description": "",
            "sourceUrls": {"wikipedia": "https://en.wikipedia.org/wiki/Special:Search?search=" + name.replace(" ", "+")},
        }
        self.studio_by_name[key] = sid
        return sid

    def ensure_studio(self, q: str) -> str | None:
        if not q:
            return None
        studio = self.studios.get(q)
        if studio is None:
            info = self.items.get(q)
            if not info or not self.is_org_item(q):
                return None
            label = info.get("label") or ""
            if not label or label.startswith("Q"):
                return None
            studio = {
                "id": f"studio:{q}", "entityType": "production-house", "wikidataId": q,
                "name": label, "description": info.get("desc", ""),
                "sourceUrls": {"wikidata": f"https://www.wikidata.org/wiki/{q}"},
            }
            self.studios[q] = studio
            self.studio_by_name.setdefault(slugify(label), studio["id"])
        return studio["id"]

    def add_edge(self, source: str, target: str, kind: str, credits: list[str] | None = None) -> None:
        if not source or not target or source == target:
            return
        key = (source, target, kind)
        if key in self.edge_keys:
            if credits:
                for edge in self.edges:
                    if (edge["source"], edge["target"], edge["type"]) == key:
                        merged = list(dict.fromkeys([*edge.get("credits", []), *credits]))
                        edge["credits"] = merged[:12]
                        break
            return
        self.edge_keys.add(key)
        edge = {"id": f"e{len(self.edges):05d}", "type": kind, "source": source, "target": target}
        if credits:
            edge["credits"] = list(dict.fromkeys(credits))[:12]
        self.edges.append(edge)

    # -- build passes ----------------------------------------------------
    def add_franchise_films(self) -> None:
        added = 0
        for q, rec in self.fr["eligible"].items():
            if q in self.movies:
                continue
            votes = rec.get("voteCount") or 0
            rating = rec.get("rating")
            title_type = rec.get("titleType", "movie")
            if title_type not in {"movie", "tvMovie"} or rec.get("isAdult") == "1":
                continue
            # A franchise seat is a real notability signal, but keep out the truly obscure.
            if votes < 400:
                continue
            year = rec["year"]
            genres = rec.get("genres") or []
            credits = self.rel["credits"].get(q, {})
            self.movies[q] = {
                "id": f"movie:{q}", "entityType": "movie", "wikidataId": q,
                "imdbId": rec.get("imdbId", ""),
                "title": rec.get("primaryTitle") or rec["title"],
                "originalTitle": rec.get("originalTitle") or rec.get("primaryTitle") or rec["title"],
                "year": year, "decade": (year // 10) * 10,
                "runtimeMinutes": rec.get("runtimeMinutes"),
                "genres": genres, "rating": rating, "voteCount": votes,
                "wikidataSitelinks": 0,
                "notabilityScore": round(math.log10(max(votes, 1)) * 12 + (rating or 0) * 3, 2),
                "description": credits.get("description", ""),
                "castIds": [], "directorIds": [], "musicDirectorIds": [], "singerIds": [],
                "productionHouseIds": [], "franchiseIds": [],
                "sourceUrls": {
                    "wikidata": f"https://www.wikidata.org/wiki/{q}",
                    "imdb": f"https://www.imdb.com/title/{rec.get('imdbId','')}/",
                },
                "_admittedVia": "franchise",
            }
            added += 1
        self.notes.append(f"{added} films admitted through franchise completion")
        print(f"  + {added} franchise films (total {len(self.movies)})")

        # Credits for those films come from Wikidata.
        for q, credits in self.rel["credits"].items():
            movie = self.movies.get(q)
            if not movie or movie.get("_admittedVia") != "franchise":
                continue
            for who in credits.get("cast", [])[:12]:
                pid = self.ensure_person(who, "actor")
                if pid:
                    movie["castIds"].append(pid)
            for who in credits.get("directors", []):
                pid = self.ensure_person(who, "director")
                if pid:
                    movie["directorIds"].append(pid)
            for who in credits.get("composers", []):
                pid = self.ensure_person(who, "music-director")
                if pid:
                    movie["musicDirectorIds"].append(pid)
            for org in credits.get("studios", []):
                sid = self.ensure_studio(org)
                if sid:
                    movie["productionHouseIds"].append(sid)

    def apply_wikipedia(self) -> None:
        stats = Counter()
        for q, record in self.wiki["films"].items():
            movie = self.movies.get(q)
            if not movie:
                continue
            # Production houses from the infobox `studio` field.
            for entry in record.get("studios", []):
                item = self.item_by_title.get(entry.get("article", ""))
                sid = self.ensure_studio(item) if item else None
                if not sid:
                    # No item, or the link redirects to the founder — fall back
                    # to the credited name so the house still shows up once.
                    sid = self.ensure_named_studio(entry.get("name") or entry.get("article", ""))
                if sid and sid not in movie["productionHouseIds"]:
                    movie["productionHouseIds"].append(sid)
                    stats["studio"] += 1
            # Music directors — Wikipedia fills gaps IMDb/Wikidata leave.
            for entry in record.get("music", []):
                item = self.item_by_title.get(entry.get("article", ""))
                if not item or not self.is_person_item(item):
                    continue
                occ = set(self.items.get(item, {}).get("occupations", []))
                if occ and not (occ & (COMPOSER_OCC | SINGER_OCC)):
                    continue
                pid = self.ensure_person(item, "music-director")
                if pid and pid not in movie["musicDirectorIds"]:
                    movie["musicDirectorIds"].append(pid)
                    stats["music"] += 1
            # Cast, only to backfill thin credit lists.
            if len(movie["castIds"]) < 6:
                for entry in record.get("starring", []):
                    item = self.item_by_title.get(entry.get("article", ""))
                    if not item or not self.is_person_item(item):
                        continue
                    pid = self.ensure_person(item, "actor")
                    if pid and pid not in movie["castIds"]:
                        movie["castIds"].append(pid)
                        stats["cast"] += 1
            # Playback singers, with the songs they sang as edge credits.
            songs: list[dict] = []
            for song in record.get("songs", []):
                singer_ids: list[str] = []
                for singer in song["singers"]:
                    item = self.item_by_title.get(singer.get("article", ""))
                    if not item or not self.is_person_item(item):
                        continue
                    occ = set(self.items.get(item, {}).get("occupations", []))
                    if occ and not (occ & (SINGER_OCC | COMPOSER_OCC | ACTOR_OCC)):
                        continue
                    pid = self.ensure_person(item, "singer")
                    if pid:
                        singer_ids.append(pid)
                        if pid not in movie["singerIds"]:
                            movie["singerIds"].append(pid)
                            stats["singer"] += 1
                if singer_ids:
                    songs.append({"title": song["song"], "singerIds": list(dict.fromkeys(singer_ids))})
            if songs:
                movie["songs"] = songs[:24]
            for field in ("budget", "gross"):
                if record.get(field):
                    movie[field] = record[field]
                    stats[field] += 1
        print(f"  wikipedia links: {dict(stats)}")

    def apply_wikidata_enrichment(self) -> None:
        # Films: descriptions and any Wikidata-side studio/series links.
        for q, movie in self.movies.items():
            desc = self.enrich["filmDescriptions"].get(q)
            if desc and not movie.get("description"):
                movie["description"] = desc
            facts = self.enrich["filmFacts"].get(q, {})
            for org in facts.get("studios", []):
                sid = self.ensure_studio(org)
                if sid and sid not in movie["productionHouseIds"]:
                    movie["productionHouseIds"].append(sid)
            for singer in self.enrich["filmSingers"].get(q, []):
                pid = self.ensure_person(singer, "singer")
                if pid and pid not in movie["singerIds"]:
                    movie["singerIds"].append(pid)

        # People: portraits, life dates, better descriptions.
        for q, person in self.people.items():
            info = self.enrich["people"].get(q) or self.items.get(q) or {}
            birth = year_of(info.get("birth", ""))
            death = year_of(info.get("death", ""))
            if birth:
                person["birthYear"] = birth
            if death:
                person["deathYear"] = death
            if not person.get("description") and info.get("desc"):
                person["description"] = info["desc"]
            image = info.get("image", "")
            if image:
                person["image"] = {
                    "thumb": commons_url(image, 480),
                    "large": commons_url(image, 960),
                    "file": image.rsplit("/", 1)[-1].replace("_", " "),
                    "page": commons_page(image),
                }

        # Studios: inception + logo.
        for q, studio in self.studios.items():
            info = self.enrich["studios"].get(q) or self.items.get(q) or {}
            inception = year_of(info.get("inception", ""))
            if inception:
                studio["foundedYear"] = inception
            if not studio.get("description") and info.get("desc"):
                studio["description"] = info["desc"]
            if info.get("image"):
                studio["image"] = {
                    "thumb": commons_url(info["image"], 480),
                    "file": info["image"].rsplit("/", 1)[-1].replace("_", " "),
                    "page": commons_page(info["image"]),
                }

    def build_franchises(self) -> None:
        for movie in self.movies.values():
            movie["franchiseIds"] = []  # v1 ids are re-derived below
        series = self.fr["series"]
        legacy = {f["wikidataId"]: f for f in load_json(CACHE / "base" / "franchises.json")}
        for title, rec in series.items():
            members = [m for m in rec["members"] if m in self.movies]
            if len(members) < 2:
                continue
            q = rec.get("wikidataId") or f"W{slugify(title)}"
            name = re.sub(r"\s*\((?:film series|franchise|film franchise|series)\)$", "", title).strip()
            if name.lower().startswith("production of "):
                name = name[len("production of "):].strip()
            info = self.items.get(q, {})
            years = sorted(self.movies[m]["year"] for m in members)
            fid = f"franchise:{q}"
            self.franchises[q] = {
                "id": fid, "entityType": "franchise", "wikidataId": q if q.startswith("Q") else "",
                "name": name,
                "description": (legacy.get(q, {}).get("description") or info.get("desc") or "").strip(),
                "startYear": years[0], "endYear": years[-1], "filmCount": len(members),
                "sourceUrls": {
                    "wikipedia": "https://en.wikipedia.org/wiki/" + title.replace(" ", "_"),
                    **({"wikidata": f"https://www.wikidata.org/wiki/{q}"} if q.startswith("Q") else {}),
                },
            }
            for m in members:
                if fid not in self.movies[m]["franchiseIds"]:
                    self.movies[m]["franchiseIds"].append(fid)
        print(f"  {len(self.franchises)} franchises, "
              f"{sum(1 for m in self.movies.values() if m['franchiseIds'])} films in one")

    def build_edges(self) -> None:
        for q, movie in self.movies.items():
            mid = movie["id"]
            song_credits: dict[str, list[str]] = defaultdict(list)
            for song in movie.get("songs", []):
                for pid in song["singerIds"]:
                    if song["title"]:
                        song_credits[pid].append(song["title"])
            for pid in dict.fromkeys(movie["castIds"]):
                self.add_edge(pid, mid, "ACTED_IN")
            for pid in dict.fromkeys(movie["directorIds"]):
                self.add_edge(pid, mid, "DIRECTED")
            for pid in dict.fromkeys(movie["musicDirectorIds"]):
                self.add_edge(pid, mid, "COMPOSED_FOR")
            for pid in dict.fromkeys(movie["singerIds"]):
                self.add_edge(pid, mid, "SANG_FOR", song_credits.get(pid))
            for sid in dict.fromkeys(movie["productionHouseIds"]):
                self.add_edge(sid, mid, "PRODUCED")
            for fid in dict.fromkeys(movie["franchiseIds"]):
                self.add_edge(mid, fid, "PART_OF_FRANCHISE")

    def prune(self) -> None:
        """Drop entities with no surviving relationship, and stale role tags."""
        touched = {e["source"] for e in self.edges} | {e["target"] for e in self.edges}
        before = (len(self.people), len(self.studios))
        self.people = {q: p for q, p in self.people.items() if p["id"] in touched and p["roles"]}
        self.studios = {q: s for q, s in self.studios.items() if s["id"] in touched}
        self.studio_by_name = {k: v for k, v in self.studio_by_name.items()
                               if v in {s["id"] for s in self.studios.values()}}
        print(f"  pruned people {before[0]}→{len(self.people)}, studios {before[1]}→{len(self.studios)}")

    def derive(self) -> None:
        """Career spans, credit counts and film counts used by the timeline UI."""
        by_person: dict[str, list[dict]] = defaultdict(list)
        by_studio: dict[str, list[dict]] = defaultdict(list)
        roles_by_person: dict[str, Counter] = defaultdict(Counter)
        for movie in self.movies.values():
            for field, role in (("castIds", "actor"), ("directorIds", "director"),
                                ("musicDirectorIds", "music-director"), ("singerIds", "singer")):
                for pid in movie[field]:
                    by_person[pid].append(movie)
                    roles_by_person[pid][role] += 1
            for sid in movie["productionHouseIds"]:
                by_studio[sid].append(movie)

        role_order = ["actor", "director", "music-director", "singer"]
        for person in self.people.values():
            films = by_person.get(person["id"], [])
            years = sorted({f["year"] for f in films})
            counts = roles_by_person[person["id"]]
            person["roles"] = [r for r in role_order if counts.get(r)]
            person["roleCounts"] = {r: counts[r] for r in person["roles"]}
            person["creditCount"] = len(films)
            if years:
                person["firstYear"], person["lastYear"] = years[0], years[-1]
            genres = Counter(g for f in films for g in f["genres"])
            person["topGenres"] = [g for g, _ in genres.most_common(3)]
            person["peakDecade"] = Counter(f["decade"] for f in films).most_common(1)[0][0] if films else None

        for studio in self.studios.values():
            films = by_studio.get(studio["id"], [])
            years = sorted({f["year"] for f in films})
            studio["filmCount"] = len(films)
            if years:
                studio["firstYear"], studio["lastYear"] = years[0], years[-1]
            studio["topGenres"] = [g for g, _ in Counter(g for f in films for g in f["genres"]).most_common(3)]

        for franchise in self.franchises.values():
            films = [m for m in self.movies.values() if franchise["id"] in m["franchiseIds"]]
            franchise["filmCount"] = len(films)
            franchise["movieIds"] = [m["id"] for m in sorted(films, key=lambda x: x["year"])]

    def graph_payload(self) -> dict:
        degree = Counter()
        for edge in self.edges:
            degree[edge["source"]] += 1
            degree[edge["target"]] += 1
        nodes = []
        for movie in self.movies.values():
            nodes.append({
                "id": movie["id"], "type": "movie", "label": movie["title"],
                "year": movie["year"], "decade": movie["decade"], "genres": movie["genres"],
                "rating": movie["rating"], "voteCount": movie["voteCount"],
                "degree": degree[movie["id"]],
            })
        for person in self.people.values():
            nodes.append({
                "id": person["id"], "type": "person", "label": person["name"],
                "roles": person["roles"], "degree": degree[person["id"]],
                "firstYear": person.get("firstYear"), "lastYear": person.get("lastYear"),
                "peakDecade": person.get("peakDecade"), "hasImage": bool(person.get("image")),
            })
        for studio in self.studios.values():
            nodes.append({
                "id": studio["id"], "type": "production-house", "label": studio["name"],
                "degree": degree[studio["id"]], "firstYear": studio.get("firstYear"),
                "lastYear": studio.get("lastYear"),
            })
        for franchise in self.franchises.values():
            nodes.append({
                "id": franchise["id"], "type": "franchise", "label": franchise["name"],
                "degree": degree[franchise["id"]], "firstYear": franchise.get("startYear"),
                "lastYear": franchise.get("endYear"),
            })
        return {"schemaVersion": "2.0.0", "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "nodes": nodes, "edges": self.edges}

    def write(self) -> None:
        movies = sorted(self.movies.values(), key=lambda m: (m["year"], m["title"]))
        for m in movies:
            m.pop("_admittedVia", None)
        people = sorted(self.people.values(), key=lambda p: p["name"])
        studios = sorted(self.studios.values(), key=lambda s: s["name"])
        franchises = sorted(self.franchises.values(), key=lambda f: f["name"])
        graph = self.graph_payload()

        edge_counts = Counter(e["type"] for e in self.edges)
        role_counts = Counter(r for p in people for r in p["roles"])
        decade_counts = Counter(m["decade"] for m in movies)

        metadata = {
            "schemaVersion": "2.0.0",
            "dataset": "CineJaal — Hindi Cinema Knowledge Graph",
            "tagline": "The interconnected universe of Hindi cinema.",
            "generatedAt": graph["generatedAt"],
            "coverage": {
                "startYear": min(m["year"] for m in movies),
                "endYear": max(m["year"] for m in movies),
                "movieCount": len(movies), "peopleCount": len(people),
                "productionHouseCount": len(studios), "franchiseCount": len(franchises),
                "nodeCount": len(graph["nodes"]), "edgeCount": len(self.edges),
                "decadeCounts": dict(sorted(decade_counts.items())),
                "edgeCounts": dict(edge_counts), "personRoleCounts": dict(role_counts),
                "songCount": sum(len(m.get("songs", [])) for m in movies),
                "filmsWithProductionHouse": sum(1 for m in movies if m["productionHouseIds"]),
                "filmsWithSingers": sum(1 for m in movies if m["singerIds"]),
                "filmsInFranchise": sum(1 for m in movies if m["franchiseIds"]),
                "peopleWithPortrait": sum(1 for p in people if p.get("image")),
            },
            "selection": {
                "requiredLanguage": "Hindi (Wikidata Q1568)",
                "requiredCountryOfOrigin": "India (Wikidata Q668)",
                "yearRange": [YEAR_MIN, YEAR_MAX],
                "excludedRegionalLanguages": [
                    "Tamil", "Telugu", "Punjabi", "Marathi", "Bengali", "Malayalam",
                    "Kannada", "Bhojpuri", "Odia", "Assamese", "Gujarati",
                ],
                "signals": ["IMDb vote count", "IMDb rating", "Wikidata sitelink breadth",
                            "decade balance", "franchise membership"],
                "notes": self.notes,
            },
            "sources": [
                {"name": "IMDb non-commercial datasets", "url": "https://developer.imdb.com/non-commercial-datasets/",
                 "license": "IMDb non-commercial licence",
                 "usage": "Personal and non-commercial use only. Titles, years, runtimes, genres, ratings and vote counts.",
                 "attribution": "Information courtesy of IMDb (https://www.imdb.com). Used with permission."},
                {"name": "Wikidata", "url": "https://www.wikidata.org",
                 "license": "CC0 1.0", "usage": "Entity identity, credits, languages, life dates, imagery links.",
                 "attribution": "Wikidata contributors, CC0 1.0."},
                {"name": "English Wikipedia", "url": "https://en.wikipedia.org",
                 "license": "CC BY-SA 4.0",
                 "usage": "Infobox production companies and music credits, soundtrack track listings, film-series membership, budget and gross.",
                 "attribution": "Wikipedia contributors, CC BY-SA 4.0."},
                {"name": "Wikimedia Commons", "url": "https://commons.wikimedia.org",
                 "license": "Per-file (CC BY-SA / CC BY / public domain)",
                 "usage": "Portraits of people and production-house logos, loaded from Special:FilePath.",
                 "attribution": "Each image links back to its Commons file page, which carries the author and licence."},
            ],
            "caveats": [
                "Posters shown in CineJaal are original generative artwork, not theatrical poster designs.",
                "SANG_FOR comes from Wikipedia soundtrack track listings and Wikidata performer statements; coverage is best for films with a documented soundtrack section.",
                "PART_OF_FRANCHISE uses Wikipedia film-series articles cross-checked against Wikidata series classes; only series with two or more films in this dataset are kept.",
                "Budget and gross are as reported in Wikipedia infoboxes and are not inflation-adjusted; USD figures are converted at a flat rate.",
            ],
        }

        DATA.mkdir(parents=True, exist_ok=True)
        for name, payload in (("movies", movies), ("people", people),
                              ("production-houses", studios), ("franchises", franchises),
                              ("edges", self.edges), ("graph", graph), ("metadata", metadata)):
            (DATA / f"{name}.json").write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
            size = (DATA / f"{name}.json").stat().st_size / 1024
            print(f"  {name + '.json':24s} {size:8.0f} KB")
        return metadata


def main() -> None:
    b = Builder()
    print("1/7 franchise films…")
    b.add_franchise_films()
    print("2/7 wikipedia credits…")
    b.apply_wikipedia()
    print("3/7 wikidata enrichment…")
    b.apply_wikidata_enrichment()
    print("4/7 franchises…")
    b.build_franchises()
    print("5/7 edges…")
    b.build_edges()
    b.prune()
    print("6/7 derived fields…")
    b.derive()
    b.build_edges.__self__.edges  # noqa: B018
    print("7/7 writing…")
    meta = b.write()
    print("\n=== coverage ===")
    for k, v in meta["coverage"].items():
        print(f"  {k:26s} {v}")


if __name__ == "__main__":
    main()
