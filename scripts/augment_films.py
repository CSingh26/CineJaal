#!/usr/bin/env python3
"""Pull franchise sibling films into the CineJaal film set.

The v1 selection was a decade-quota over IMDb notability, which left most
franchises with a single member — so PART_OF_FRANCHISE paths barely existed.
This pass walks every Wikipedia article Wikidata classifies as a film series,
media franchise, trilogy or shared universe, and admits the sibling films that
pass the same Hindi-cinema gate as the original build.
"""
from __future__ import annotations

import gzip
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wdq import chunks, qid, run, val  # noqa: E402
from wiki import api  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data"
CACHE = ROOT / "scripts" / ".cache"
IMDB_CACHE = CACHE / "cinejaal"
OUT = CACHE / "franchise-films.json"

LINK_RE = re.compile(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]")
SERIES_HINT_RE = re.compile(r"\((?:film series|franchise|film franchise|series|trilogy)\)|trilogy$|universe$", re.I)
YEAR_MIN, YEAR_MAX = 1970, 2026

EXCLUDED_LANGUAGE_QIDS = {
    "Q5885", "Q8097", "Q58635", "Q1571", "Q9610", "Q36236",
    "Q33673", "Q33268", "Q33810", "Q29401", "Q5137",
}



FILM_TABLE_RE = re.compile(r"\{\|.*?\n\|\}", re.S)
TABLE_HEADER_RE = re.compile(r"(Film|Title|Release date|Year)", re.I)


def membership_zone_links(wikitext: str) -> list[str]:
    """Article links that actually denote series membership.

    Series articles name their films either in a films table or, for short
    articles, in the lead. Prose elsewhere is full of comparisons ("outgrossed
    *Sholay*") that would otherwise be read as membership, so a table — when the
    article has one — wins outright and the lead is only a fallback.
    """
    tables = [t for t in FILM_TABLE_RE.findall(wikitext) if TABLE_HEADER_RE.search(t[:900])]
    if tables:
        zones = tables
    else:
        zones = [re.split(r"\n==[^=]", wikitext, maxsplit=1)[0]]
    targets: list[str] = []
    for zone in zones:
        for target, _ in LINK_RE.findall(zone):
            target = target.split("#")[0].strip()
            if not target or target.startswith(("File:", "Category:", "Image:", "Template:", "List of")):
                continue
            if target not in targets:
                targets.append(target)
    return targets[:120]


def candidate_series() -> dict[str, dict]:
    """Every discovered candidate page that Wikidata calls a series/franchise."""
    candidates: set[str] = set()
    for path in ("series-candidates.json", "series-search.json"):
        p = CACHE / path
        if p.exists():
            loaded = json.loads(p.read_text())
            candidates |= set(loaded if isinstance(loaded, list) else loaded.keys())
    for cat in ("Category:Indian film series", "Category:Indian film franchises"):
        res = api(
            "en.wikipedia.org",
            {"action": "query", "list": "categorymembers", "cmtitle": cat, "cmlimit": "500", "cmtype": "page"},
            "series-cat",
        )
        for m in res.get("query", {}).get("categorymembers", []):
            candidates.add(m["title"])
    candidates = {c for c in candidates if not c.startswith(("List of", "Category:", "Template:", "Portal:"))}

    # Resolve to Wikidata items, keep only genuine series classes.
    item_by_title: dict[str, str] = {}
    for i, batch in enumerate(chunks(sorted(candidates), 50)):
        res = api(
            "en.wikipedia.org",
            {"action": "query", "prop": "pageprops", "redirects": "1", "titles": "|".join(batch)},
            f"series-props-{i:02d}",
        )
        for p in res.get("query", {}).get("pages", []):
            item = p.get("pageprops", {}).get("wikibase_item")
            if item:
                item_by_title[p["title"]] = item
    keep_items: set[str] = set()
    for i, batch in enumerate(chunks(sorted(set(item_by_title.values())), 150)):
        vals = " ".join(f"wd:{q}" for q in batch)
        rows = run(
            f"""SELECT ?e WHERE {{ VALUES ?e {{ {vals} }}
                 ?e wdt:P31/wdt:P279* ?cls.
                 VALUES ?cls {{ wd:Q24856 wd:Q196600 wd:Q1200657 wd:Q7302866 }} }}""",
            f"series-class-{i:02d}",
        )
        for r in rows:
            keep_items.add(qid(r, "e"))
    series = {
        title: {"wikidataId": item}
        for title, item in item_by_title.items()
        if item in keep_items or SERIES_HINT_RE.search(title)
    }
    print(f"  {len(series)} series/franchise articles to walk")
    return series


def series_film_links(series: dict[str, dict]) -> dict[str, list[str]]:
    """Article titles each series article links to (film candidates)."""
    linked: dict[str, list[str]] = {}
    for i, batch in enumerate(chunks(sorted(series), 40)):
        res = api(
            "en.wikipedia.org",
            {
                "action": "query", "prop": "revisions|pageprops", "rvprop": "content",
                "rvslots": "main", "redirects": "1", "titles": "|".join(batch),
            },
            f"series-body-{i:02d}",
        )
        for p in res.get("query", {}).get("pages", []):
            if "revisions" not in p:
                continue
            text = p["revisions"][0]["slots"]["main"]["content"]
            linked[p["title"]] = membership_zone_links(text)
    return linked


def resolve_titles(titles: set[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    for i, batch in enumerate(chunks(sorted(titles), 50)):
        res = api(
            "en.wikipedia.org",
            {"action": "query", "prop": "pageprops", "redirects": "1", "titles": "|".join(batch)},
            f"link-item-{i:03d}",
        )
        query = res.get("query", {})
        back: dict[str, str] = {}
        for n in query.get("normalized", []) + query.get("redirects", []):
            back.setdefault(n["to"], []) if False else None
        alias = defaultdict(list)
        for n in query.get("normalized", []):
            alias[n["to"]].append(n["from"])
        for n in query.get("redirects", []):
            alias[n["to"]].append(n["from"])
        for p in query.get("pages", []):
            item = p.get("pageprops", {}).get("wikibase_item")
            if not item:
                continue
            out[p["title"]] = item
            for src in alias.get(p["title"], []):
                out[src] = item
        if i % 10 == 0:
            print(f"    resolved {len(out)} titles…")
    return out


def validate_films(qids: set[str]) -> dict[str, dict]:
    """Keep only Hindi Indian feature films inside the year range with an IMDb id."""
    ok: dict[str, dict] = {}
    for i, batch in enumerate(chunks(sorted(qids), 90)):
        vals = " ".join(f"wd:{q}" for q in batch)
        rows = run(
            f"""
SELECT ?f ?fLabel ?imdb ?date ?lang ?country ?dur WHERE {{
  VALUES ?f {{ {vals} }}
  ?f wdt:P31/wdt:P279* wd:Q11424.
  ?f wdt:P345 ?imdb.
  OPTIONAL {{ ?f wdt:P577 ?date. }}
  OPTIONAL {{ ?f wdt:P364 ?lang. }}
  OPTIONAL {{ ?f wdt:P495 ?country. }}
  OPTIONAL {{ ?f wdt:P2047 ?dur. }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}""",
            f"franchise-validate-{i:02d}",
        )
        agg: dict[str, dict] = defaultdict(lambda: {"langs": set(), "countries": set(), "dates": set()})
        for r in rows:
            f = qid(r, "f")
            rec = agg[f]
            rec["label"] = val(r, "fLabel")
            rec["imdb"] = val(r, "imdb")
            if val(r, "date"):
                rec["dates"].add(val(r, "date")[:4])
            if qid(r, "lang"):
                rec["langs"].add(qid(r, "lang"))
            if qid(r, "country"):
                rec["countries"].add(qid(r, "country"))
            if val(r, "dur"):
                rec["runtime"] = int(float(val(r, "dur")))
        for f, rec in agg.items():
            years = sorted(int(y) for y in rec["dates"] if y.isdigit())
            if not years:
                continue
            year = years[0]
            if not (YEAR_MIN <= year <= YEAR_MAX):
                continue
            if "Q1568" not in rec["langs"]:          # must be Hindi
                continue
            if rec["langs"] & EXCLUDED_LANGUAGE_QIDS:  # not a regional co-language release
                continue
            if rec["countries"] and "Q668" not in rec["countries"]:
                continue
            ok[f] = {
                "title": rec["label"], "imdbId": rec["imdb"], "year": year,
                "runtimeMinutes": rec.get("runtime"),
            }
        print(f"  validate batch {i}: {len(ok)} eligible so far")
    return ok


def imdb_signals(imdb_ids: set[str]) -> dict[str, dict]:
    """Rating, votes and genres from the cached IMDb non-commercial TSVs."""
    ratings: dict[str, tuple[float, int]] = {}
    with gzip.open(IMDB_CACHE / "title.ratings.tsv.gz", "rt", encoding="utf-8") as fh:
        next(fh)
        for line in fh:
            tconst, rating, votes = line.rstrip("\n").split("\t")
            if tconst in imdb_ids:
                ratings[tconst] = (float(rating), int(votes))
    basics: dict[str, dict] = {}
    with gzip.open(IMDB_CACHE / "title.basics.tsv.gz", "rt", encoding="utf-8") as fh:
        header = next(fh).rstrip("\n").split("\t")
        idx = {name: i for i, name in enumerate(header)}
        for line in fh:
            parts = line.rstrip("\n").split("\t")
            tconst = parts[idx["tconst"]]
            if tconst not in imdb_ids:
                continue
            genres = parts[idx["genres"]]
            runtime = parts[idx["runtimeMinutes"]]
            basics[tconst] = {
                "primaryTitle": parts[idx["primaryTitle"]],
                "originalTitle": parts[idx["originalTitle"]],
                "genres": [g for g in genres.split(",") if g and g != r"\N"],
                "runtimeMinutes": int(runtime) if runtime.isdigit() else None,
                "titleType": parts[idx["titleType"]],
                "isAdult": parts[idx["isAdult"]],
            }
    return {
        t: {**basics.get(t, {}), "rating": ratings.get(t, (None, None))[0], "voteCount": ratings.get(t, (None, None))[1]}
        for t in imdb_ids
    }


def main() -> None:
    movies = json.loads((CACHE / "base" / "movies.json").read_text())
    have = {m["wikidataId"] for m in movies}

    print("1/5 classifying series articles…")
    series = candidate_series()
    print("2/5 reading series article bodies…")
    linked = series_film_links(series)
    all_titles = {t for targets in linked.values() for t in targets}
    print(f"  {len(all_titles)} distinct linked articles")
    print("3/5 resolving article titles to Wikidata items…")
    item_by_title = resolve_titles(all_titles)
    print(f"  {len(item_by_title)} resolved")

    new_qids = {q for q in item_by_title.values() if q not in have}
    print(f"4/5 validating {len(new_qids)} unseen items as Hindi films…")
    eligible = validate_films(new_qids)
    print(f"  {len(eligible)} eligible new Hindi films")

    signals = imdb_signals({rec["imdbId"] for rec in eligible.values()})
    for q, rec in eligible.items():
        rec.update({k: v for k, v in signals.get(rec["imdbId"], {}).items() if v is not None})

    # Series membership, expressed in QIDs, keeping only real multi-film series.
    membership: dict[str, dict] = {}
    for title, targets in linked.items():
        members = []
        for t in targets:
            q = item_by_title.get(t)
            if q and (q in have or q in eligible) and q not in members:
                members.append(q)
        if len(members) >= 2:
            membership[title] = {"wikidataId": series.get(title, {}).get("wikidataId", ""), "members": members}

    OUT.write_text(json.dumps({"eligible": eligible, "series": membership}, ensure_ascii=False, indent=1))
    print(f"\n5/5 wrote {OUT}")
    print(f"  {len(membership)} multi-film series after admitting siblings")
    for name, rec in sorted(membership.items(), key=lambda kv: -len(kv[1]["members"]))[:30]:
        print(f"   {len(rec['members']):2d}  {name}")


if __name__ == "__main__":
    main()
