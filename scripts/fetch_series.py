#!/usr/bin/env python3
"""Discover Hindi film series/franchises from English Wikipedia series articles.

Wikidata's P179 covers only ~4% of these films and article categories are
inconsistent, so franchises are derived from the dedicated series articles that
Wikipedia does maintain. A series is only kept when at least two films that
CineJaal actually ships are linked from it, which also drops regional series.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wdq import chunks, qid, run  # noqa: E402
from wiki import api  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "scripts" / ".cache" / "wikipedia-series.json"
LINK_RE = re.compile(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]")

SEED_CATEGORIES = [
    "Category:Indian film series",
    "Category:Indian film franchises",
    "Category:Bollywood",
]
SEED_PAGES = ["List of Indian film series", "List of Hindi film franchises"]
SERIES_HINT_RE = re.compile(r"\((?:film series|franchise|film franchise|series|trilogy)\)|trilogy$|universe$", re.I)


def resolve_series_items(candidates: set[str]) -> set[str]:
    """QIDs among the candidates that Wikidata classifies as a series/franchise."""
    qids: dict[str, str] = {}
    for i, batch in enumerate(chunks(sorted(candidates), 50)):
        res = api(
            "en.wikipedia.org",
            {"action": "query", "prop": "pageprops", "redirects": "1", "titles": "|".join(batch)},
            f"series-props-{i:02d}",
        )
        for p in res.get("query", {}).get("pages", []):
            item = p.get("pageprops", {}).get("wikibase_item")
            if item:
                qids[item] = p["title"]
    if not qids:
        return set()
    keep: set[str] = set()
    # Q24856 film series, Q196600 media franchise, Q1200657 film trilogy,
    # Q7302866 shared fictional universe.
    for i, batch in enumerate(chunks(sorted(qids), 150)):
        vals = " ".join(f"wd:{q}" for q in batch)
        rows = run(
            f"""SELECT ?e WHERE {{ VALUES ?e {{ {vals} }}
                 ?e wdt:P31/wdt:P279* ?cls.
                 VALUES ?cls {{ wd:Q24856 wd:Q196600 wd:Q1200657 wd:Q7302866 }} }}""",
            f"series-class-{i:02d}",
        )
        for r in rows:
            keep.add(qid(r, "e"))
    print(f"  {len(keep)} candidates classified as a series/franchise on Wikidata")
    return keep


def main() -> None:
    src = json.loads((ROOT / "scripts" / ".cache" / "wikipedia-films.json").read_text())
    title_by_qid: dict[str, str] = src["titleByQid"]
    alias = src["pages"].get("__alias__", {})
    # Article title (and its redirect sources) -> film QID
    qid_by_title: dict[str, str] = {}
    for q, t in title_by_qid.items():
        qid_by_title[t] = q
    for frm, to in alias.items():
        if to in qid_by_title:
            qid_by_title[frm] = qid_by_title[to]

    candidates: set[str] = set()
    for cat in SEED_CATEGORIES:
        res = api(
            "en.wikipedia.org",
            {"action": "query", "list": "categorymembers", "cmtitle": cat, "cmlimit": "500", "cmtype": "page"},
            "series-cat",
        )
        for m in res.get("query", {}).get("categorymembers", []):
            candidates.add(m["title"])
        print(f"  {cat}: {len(candidates)} candidates so far")

    for page in SEED_PAGES:
        res = api(
            "en.wikipedia.org",
            {"action": "query", "prop": "revisions", "rvprop": "content", "rvslots": "main", "titles": page},
            "series-list",
        )
        for p in res.get("query", {}).get("pages", []):
            if "revisions" not in p:
                continue
            text = p["revisions"][0]["slots"]["main"]["content"]
            for target, _ in LINK_RE.findall(text):
                target = target.split("#")[0].strip()
                if SERIES_HINT_RE.search(target):
                    candidates.add(target)
        print(f"  {page}: {len(candidates)} candidates so far")

    # Two more discovery passes: title-derived guesses ("<Base> (film series)")
    # and a full-text Wikipedia search. Precision does not matter here — the
    # >=2-member filter below is what decides whether a series is real.
    for path in ("series-candidates.json", "series-search.json"):
        extra = ROOT / "scripts" / ".cache" / path
        if extra.exists():
            loaded = json.loads(extra.read_text())
            candidates |= set(loaded if isinstance(loaded, list) else loaded.keys())

    bases = {re.sub(r"\s*\([^)]*\)\s*$", "", t).strip() for t in title_by_qid.values()}
    bases |= {re.sub(r"\s*(?:\d+|II|III|IV|Returns|Again|Reloaded)$", "", b).strip() for b in list(bases)}
    for base in bases:
        if len(base) > 2:
            candidates |= {f"{base} (film series)", f"{base} (franchise)"}

    candidates = {c for c in candidates if not c.startswith(("List of", "Category:", "Template:", "Portal:"))}
    print(f"fetching {len(candidates)} series articles…")

    series_items = resolve_series_items(candidates)
    series: dict[str, dict] = {}
    for i, batch in enumerate(chunks(sorted(candidates), 40)):
        res = api(
            "en.wikipedia.org",
            {
                "action": "query",
                "prop": "revisions|pageprops",
                "rvprop": "content",
                "rvslots": "main",
                "redirects": "1",
                "titles": "|".join(batch),
            },
            f"series-src-{i:02d}",
        )
        for p in res.get("query", {}).get("pages", []):
            if "revisions" not in p:
                continue
            text = p["revisions"][0]["slots"]["main"]["content"]
            members: list[str] = []
            for target, _ in LINK_RE.findall(text):
                target = target.split("#")[0].strip()
                q = qid_by_title.get(target)
                if q and q not in members:
                    members.append(q)
            # Strict gate: the page must actually be a series/franchise article.
            # Full-text search drags in actor pages and filmographies that link
            # plenty of films but are not franchises.
            title = p["title"]
            props = p.get("pageprops", {})
            is_series_title = bool(SERIES_HINT_RE.search(title))
            is_series_item = props.get("wikibase_item", "") in series_items
            if not (is_series_title or is_series_item):
                continue
            if len(members) >= 2:
                series[p["title"]] = {
                    "members": members,
                    "wikidataId": p.get("pageprops", {}).get("wikibase_item", ""),
                    "description": re.sub(
                        r"\s+", " ", re.sub(r"[\[\]']|\{\{[^}]*\}\}|<[^>]+>", "", text[:1200].split("\n\n")[0])
                    )[:280],
                }
        print(f"  batch {i}: {len(series)} qualifying series")

    OUT.write_text(json.dumps(series, ensure_ascii=False, indent=1))
    print(f"\n{len(series)} film series with 2+ CineJaal films → {OUT}")
    for name, rec in sorted(series.items(), key=lambda kv: -len(kv[1]["members"]))[:40]:
        print(f"  {len(rec['members']):2d}  {name}")


if __name__ == "__main__":
    main()
