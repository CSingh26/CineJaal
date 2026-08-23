#!/usr/bin/env python3
"""Enrich the CineJaal dataset with additional freely-licensed Wikidata facts.

Layered on top of ``build_data.py``. Reads ``public/data/*.json``, runs extra
no-key Wikidata SPARQL queries, and writes the enriched files back.

Fills the gaps measured on the v1 dataset:
  * production houses (P272) were present on 43% of films
  * playback singers were present on 21% of films
  * only 9 franchises / 21 membership edges existed
  * no imagery, no birth/death years, no Wikidata descriptions on films
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wdq import chunks, qid, run, val  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data"


def load(name: str):
    return json.loads((DATA / f"{name}.json").read_text())


def save(name: str, payload) -> None:
    (DATA / f"{name}.json").write_text(json.dumps(payload, ensure_ascii=False, indent=1))
    print(f"  wrote {name}.json")


def values(qids) -> str:
    return " ".join(f"wd:{q}" for q in qids)


# --------------------------------------------------------------------------
# 1. Film-level facts: studios, series, imagery, descriptions, sequel chains
# --------------------------------------------------------------------------
def enrich_films(movie_qids: list[str]) -> dict:
    out = defaultdict(lambda: defaultdict(set))
    descriptions: dict[str, str] = {}
    for i, batch in enumerate(chunks(movie_qids, 50)):
        q = f"""
SELECT ?film ?studio ?series ?franchise ?image ?follows ?followedBy ?desc WHERE {{
  VALUES ?film {{ {values(batch)} }}
  OPTIONAL {{ ?film wdt:P272 ?studio. }}
  OPTIONAL {{ ?film wdt:P179 ?series. }}
  OPTIONAL {{ ?film wdt:P8345 ?franchise. }}
  OPTIONAL {{ ?film wdt:P18 ?image. }}
  OPTIONAL {{ ?film wdt:P155 ?follows. }}
  OPTIONAL {{ ?film wdt:P156 ?followedBy. }}
  OPTIONAL {{ ?film schema:description ?desc. FILTER(LANG(?desc) = "en") }}
}}"""
        rows = run(q, f"film-facts-{i:02d}")
        for r in rows:
            f = qid(r, "film")
            for key, name in (
                ("studios", "studio"),
                ("series", "series"),
                ("series", "franchise"),
                ("follows", "follows"),
                ("followedBy", "followedBy"),
            ):
                v = qid(r, name)
                if v:
                    out[f][key].add(v)
            img = val(r, "image")
            if img:
                out[f]["images"].add(img)
            d = val(r, "desc")
            if d:
                descriptions[f] = d
        print(f"  films batch {i}: {len(rows)} rows")
    return {"facts": out, "descriptions": descriptions}


# --------------------------------------------------------------------------
# 2. Playback singers — film → song/soundtrack → performer
# --------------------------------------------------------------------------
def enrich_singers(movie_qids: list[str]) -> dict:
    film_singers = defaultdict(set)
    singer_songs = defaultdict(set)
    song_titles: dict[str, str] = {}
    for i, batch in enumerate(chunks(movie_qids, 40)):
        q = f"""
SELECT DISTINCT ?film ?singer ?song ?songLabel WHERE {{
  VALUES ?film {{ {values(batch)} }}
  {{
    ?film wdt:P175 ?singer.
  }} UNION {{
    ?film wdt:P527 ?song.
    ?song wdt:P175 ?singer.
  }} UNION {{
    ?song wdt:P361 ?film.
    ?song wdt:P175 ?singer.
  }} UNION {{
    ?soundtrack wdt:P361 ?film.
    ?soundtrack wdt:P658 ?song.
    ?song wdt:P175 ?singer.
  }} UNION {{
    ?film wdt:P406 ?soundtrack.
    {{ ?soundtrack wdt:P175 ?singer. }} UNION
    {{ ?soundtrack wdt:P658 ?song. ?song wdt:P175 ?singer. }}
  }}
  ?singer wdt:P106/wdt:P279* wd:Q177220.
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}"""
        rows = run(q, f"singers2-{i:02d}")
        for r in rows:
            f, s, song = qid(r, "film"), qid(r, "singer"), qid(r, "song")
            if not (f and s):
                continue
            film_singers[f].add(s)
            if song:
                singer_songs[(f, s)].add(song)
                t = val(r, "songLabel")
                if t and not t.startswith("Q"):
                    song_titles[song] = t
        print(f"  singers batch {i}: {len(rows)} rows, {sum(len(v) for v in film_singers.values())} links so far")
    return {"filmSingers": film_singers, "singerSongs": singer_songs, "songTitles": song_titles}


# --------------------------------------------------------------------------
# 3. People: portraits, life dates, occupations
# --------------------------------------------------------------------------
def enrich_people(person_qids: list[str]) -> dict:
    info = defaultdict(lambda: {"image": "", "birth": "", "death": "", "occupations": set(), "desc": ""})
    for i, batch in enumerate(chunks(person_qids, 120)):
        q = f"""
SELECT ?p ?image ?birth ?death ?occ ?desc WHERE {{
  VALUES ?p {{ {values(batch)} }}
  OPTIONAL {{ ?p wdt:P18 ?image. }}
  OPTIONAL {{ ?p wdt:P569 ?birth. }}
  OPTIONAL {{ ?p wdt:P570 ?death. }}
  OPTIONAL {{ ?p wdt:P106 ?occ. }}
  OPTIONAL {{ ?p schema:description ?desc. FILTER(LANG(?desc) = "en") }}
}}"""
        rows = run(q, f"people-facts-{i:02d}")
        for r in rows:
            p = qid(r, "p")
            rec = info[p]
            if not rec["image"] and val(r, "image"):
                rec["image"] = val(r, "image")
            if not rec["birth"] and val(r, "birth"):
                rec["birth"] = val(r, "birth")
            if not rec["death"] and val(r, "death"):
                rec["death"] = val(r, "death")
            if not rec["desc"] and val(r, "desc"):
                rec["desc"] = val(r, "desc")
            o = qid(r, "occ")
            if o:
                rec["occupations"].add(o)
        print(f"  people batch {i}: {len(rows)} rows")
    return info


# --------------------------------------------------------------------------
# 4. Studios and franchises: labels, inception, logos, membership
# --------------------------------------------------------------------------
def enrich_entities(entity_qids: list[str], tag: str) -> dict:
    info = defaultdict(lambda: {"label": "", "desc": "", "image": "", "inception": "", "country": ""})
    for i, batch in enumerate(chunks(entity_qids, 100)):
        q = f"""
SELECT ?e ?eLabel ?desc ?image ?logo ?inception ?country WHERE {{
  VALUES ?e {{ {values(batch)} }}
  OPTIONAL {{ ?e wdt:P154 ?logo. }}
  OPTIONAL {{ ?e wdt:P18 ?image. }}
  OPTIONAL {{ ?e wdt:P571 ?inception. }}
  OPTIONAL {{ ?e wdt:P17 ?country. }}
  OPTIONAL {{ ?e schema:description ?desc. FILTER(LANG(?desc) = "en") }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}"""
        rows = run(q, f"{tag}-facts-{i:02d}")
        for r in rows:
            e = qid(r, "e")
            rec = info[e]
            lab = val(r, "eLabel")
            if lab and not lab.startswith("Q"):
                rec["label"] = lab
            for k, n in (("desc", "desc"), ("inception", "inception"), ("country", "country")):
                if not rec[k] and val(r, n):
                    rec[k] = val(r, n)
            if not rec["image"]:
                rec["image"] = val(r, "logo") or val(r, "image")
        print(f"  {tag} batch {i}: {len(rows)} rows")
    return info


def series_members(series_qids: list[str], known_films: set[str]) -> dict:
    """Films a series itself declares via P527, restricted to films we ship."""
    members = defaultdict(set)
    for i, batch in enumerate(chunks(series_qids, 60)):
        q = f"""
SELECT ?s ?film WHERE {{
  VALUES ?s {{ {values(batch)} }}
  {{ ?s wdt:P527 ?film. }} UNION {{ ?film wdt:P179 ?s. }} UNION {{ ?film wdt:P8345 ?s. }}
}}"""
        rows = run(q, f"series-members-{i:02d}")
        for r in rows:
            s, f = qid(r, "s"), qid(r, "film")
            if f in known_films:
                members[s].add(f)
        print(f"  series members batch {i}: {len(rows)} rows")
    return members


def main() -> None:
    movies = load("movies")
    people = load("people")
    studios = load("production-houses")
    franchises = load("franchises")

    movie_qids = [m["wikidataId"] for m in movies]
    known_films = set(movie_qids)
    person_qids = [p["wikidataId"] for p in people]

    print("1/5 film facts…")
    film_data = enrich_films(movie_qids)
    print("2/5 playback singers…")
    singer_data = enrich_singers(movie_qids)
    print("3/5 people facts…")
    people_data = enrich_people(person_qids)

    # Collect every studio / series QID discovered, old and new.
    studio_qids = {s["wikidataId"] for s in studios}
    series_qids = {f["wikidataId"] for f in franchises}
    for f, facts in film_data["facts"].items():
        studio_qids |= facts.get("studios", set())
        series_qids |= facts.get("series", set())

    print("4/5 studio + franchise facts…")
    studio_info = enrich_entities(sorted(studio_qids), "studio")
    series_info = enrich_entities(sorted(series_qids), "series")
    print("5/5 series membership…")
    members = series_members(sorted(series_qids), known_films)

    payload = {
        "filmFacts": {k: {kk: sorted(vv) for kk, vv in v.items()} for k, v in film_data["facts"].items()},
        "filmDescriptions": film_data["descriptions"],
        "filmSingers": {k: sorted(v) for k, v in singer_data["filmSingers"].items()},
        "singerSongs": {f"{k[0]}|{k[1]}": sorted(v) for k, v in singer_data["singerSongs"].items()},
        "songTitles": singer_data["songTitles"],
        "people": {k: {**v, "occupations": sorted(v["occupations"])} for k, v in people_data.items()},
        "studios": dict(studio_info),
        "series": dict(series_info),
        "seriesMembers": {k: sorted(v) for k, v in members.items()},
    }
    out = ROOT / "scripts" / ".cache" / "enrichment.json"
    out.write_text(json.dumps(payload, ensure_ascii=False))
    print(f"\nRaw enrichment written to {out} ({out.stat().st_size / 1e6:.1f} MB)")

    # Quick coverage report
    with_studio = sum(1 for m in movie_qids if payload["filmFacts"].get(m, {}).get("studios"))
    with_series = sum(1 for m in movie_qids if payload["filmFacts"].get(m, {}).get("series"))
    with_singer = sum(1 for m in movie_qids if payload["filmSingers"].get(m))
    with_img = sum(1 for p in person_qids if payload["people"].get(p, {}).get("image"))
    print(f"  films with a production house : {with_studio}/{len(movie_qids)}")
    print(f"  films in a series/franchise   : {with_series}/{len(movie_qids)}")
    print(f"  films with playback singers   : {with_singer}/{len(movie_qids)}")
    print(f"  people with a portrait        : {with_img}/{len(person_qids)}")
    print(f"  distinct series discovered    : {len([s for s, m in payload['seriesMembers'].items() if len(m) >= 2])} (>=2 of our films)")


if __name__ == "__main__":
    main()
