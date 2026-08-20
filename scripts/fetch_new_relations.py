#!/usr/bin/env python3
"""Fetch Wikidata credits for the newly admitted franchise films, and resolve
every Wikipedia wikilink harvested from infoboxes/track listings to a Wikidata
item so people and studios dedupe against the entities already in the dataset."""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wdq import chunks, qid, run, val  # noqa: E402
from wiki import api  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "scripts" / ".cache"
OUT = CACHE / "new-relations.json"

RELATIONS = {"ACTED_IN": "P161", "DIRECTED": "P57", "COMPOSED_FOR": "P86", "PRODUCED": "P272"}


def film_credits(film_qids: list[str]) -> dict:
    creds: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    genres: dict[str, list[str]] = defaultdict(list)
    for i, batch in enumerate(chunks(film_qids, 40)):
        vals = " ".join(f"wd:{q}" for q in batch)
        rows = run(
            f"""
SELECT ?f ?cast ?director ?composer ?studio ?series ?image ?desc WHERE {{
  VALUES ?f {{ {vals} }}
  OPTIONAL {{ ?f wdt:P161 ?cast. }}
  OPTIONAL {{ ?f wdt:P57 ?director. }}
  OPTIONAL {{ ?f wdt:P86 ?composer. }}
  OPTIONAL {{ ?f wdt:P272 ?studio. }}
  OPTIONAL {{ ?f wdt:P179 ?series. }}
  OPTIONAL {{ ?f wdt:P18 ?image. }}
  OPTIONAL {{ ?f schema:description ?desc. FILTER(LANG(?desc) = "en") }}
}}""",
            f"newfilm-credits-{i:02d}",
        )
        for r in rows:
            f = qid(r, "f")
            for key, name in (("cast", "cast"), ("directors", "director"),
                              ("composers", "composer"), ("studios", "studio"), ("series", "series")):
                v = qid(r, name)
                if v and v not in creds[f][key]:
                    creds[f][key].append(v)
            if val(r, "desc"):
                creds[f]["description"] = val(r, "desc")
            if val(r, "image"):
                creds[f]["image"] = val(r, "image")
        print(f"  credits batch {i}: {len(rows)} rows")
    return creds


def resolve_links(titles: list[str]) -> dict[str, str]:
    out: dict[str, str] = {}
    for i, batch in enumerate(chunks(titles, 50)):
        res = api(
            "en.wikipedia.org",
            {"action": "query", "prop": "pageprops", "redirects": "1", "titles": "|".join(batch)},
            f"wikilink-item-{i:03d}",
        )
        query = res.get("query", {})
        alias = defaultdict(list)
        for n in query.get("normalized", []) + query.get("redirects", []):
            alias[n["to"]].append(n["from"])
        for p in query.get("pages", []):
            item = p.get("pageprops", {}).get("wikibase_item")
            if not item:
                continue
            out[p["title"]] = item
            for src in alias.get(p["title"], []):
                out[src] = item
        if i % 8 == 0:
            print(f"  wikilinks {i}: {len(out)} resolved")
    return out


def classify(qids: list[str]) -> dict[str, dict]:
    """Label, description, class (human / organisation) and key facts per item."""
    info: dict[str, dict] = defaultdict(
        lambda: {"label": "", "desc": "", "classes": set(), "occupations": set(),
                 "image": "", "birth": "", "death": "", "inception": "", "imdbId": ""}
    )
    for i, batch in enumerate(chunks(qids, 90)):
        vals = " ".join(f"wd:{q}" for q in batch)
        rows = run(
            f"""
SELECT ?e ?eLabel ?desc ?cls ?occ ?image ?logo ?birth ?death ?inception ?imdb WHERE {{
  VALUES ?e {{ {vals} }}
  OPTIONAL {{ ?e wdt:P31 ?cls. }}
  OPTIONAL {{ ?e wdt:P106 ?occ. }}
  OPTIONAL {{ ?e wdt:P18 ?image. }}
  OPTIONAL {{ ?e wdt:P154 ?logo. }}
  OPTIONAL {{ ?e wdt:P569 ?birth. }}
  OPTIONAL {{ ?e wdt:P570 ?death. }}
  OPTIONAL {{ ?e wdt:P571 ?inception. }}
  OPTIONAL {{ ?e wdt:P345 ?imdb. }}
  OPTIONAL {{ ?e schema:description ?desc. FILTER(LANG(?desc) = "en") }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}""",
            f"wikilink-class-{i:03d}",
        )
        for r in rows:
            e = qid(r, "e")
            rec = info[e]
            lab = val(r, "eLabel")
            if lab and not lab.startswith("Q"):
                rec["label"] = lab
            for key, name in (("desc", "desc"), ("birth", "birth"), ("death", "death"),
                              ("inception", "inception"), ("imdbId", "imdb")):
                if not rec[key] and val(r, name):
                    rec[key] = val(r, name)
            if not rec["image"]:
                rec["image"] = val(r, "image") or val(r, "logo")
            if qid(r, "cls"):
                rec["classes"].add(qid(r, "cls"))
            if qid(r, "occ"):
                rec["occupations"].add(qid(r, "occ"))
        print(f"  classify batch {i}: {len(info)} items")
    return {k: {**v, "classes": sorted(v["classes"]), "occupations": sorted(v["occupations"])} for k, v in info.items()}


def main() -> None:
    fr = json.loads((CACHE / "franchise-films.json").read_text())
    parsed = json.loads((CACHE / "wikipedia-parsed.json").read_text())

    new_films = sorted(fr["eligible"])
    print(f"1/3 credits for {len(new_films)} new franchise films…")
    credits = film_credits(new_films)

    print("2/3 resolving Wikipedia wikilinks to Wikidata items…")
    targets = set(parsed["linkTargets"])
    resolved = resolve_links(sorted(targets))
    print(f"  {len(resolved)}/{len(targets)} resolved")

    print("3/3 classifying resolved items…")
    every = sorted(set(resolved.values()) | {q for c in credits.values() for k in ("cast", "directors", "composers", "studios") for q in c.get(k, [])})
    info = classify(every)

    OUT.write_text(json.dumps({
        "credits": {k: dict(v) for k, v in credits.items()},
        "itemByTitle": resolved,
        "items": info,
    }, ensure_ascii=False))
    print(f"\nwrote {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
