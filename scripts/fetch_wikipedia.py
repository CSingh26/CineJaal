#!/usr/bin/env python3
"""Download the English Wikipedia article source for every CineJaal film.

Wikipedia is the practical home of Hindi-film production-company, franchise and
playback-singer data — Wikidata only carries P272 for ~43% of these titles.
Article wikitext is cached locally so the parsing pass can be re-run offline.
Text is CC BY-SA 4.0; attribution is recorded in DATA_SOURCES.md and the app footer.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wdq import chunks, qid, run, val  # noqa: E402
from wiki import api  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data"
OUT = ROOT / "scripts" / ".cache" / "wikipedia-films.json"


def main() -> None:
    movies = json.loads((DATA / "movies.json").read_text())
    qids = [m["wikidataId"] for m in movies]

    # 1. Wikidata QID -> enwiki article title
    title_by_qid: dict[str, str] = {}
    for i, batch in enumerate(chunks(qids, 100)):
        vals = " ".join(f"wd:{q}" for q in batch)
        q = f"""
SELECT ?film ?article WHERE {{
  VALUES ?film {{ {vals} }}
  ?article schema:about ?film ; schema:isPartOf <https://en.wikipedia.org/> .
}}"""
        for r in run(q, f"enwiki-title-{i:02d}"):
            url = val(r, "article")
            title_by_qid[qid(r, "film")] = __import__("urllib.parse", fromlist=["unquote"]).unquote(
                url.rsplit("/", 1)[-1]
            ).replace("_", " ")
        print(f"  titles batch {i}: {len(title_by_qid)} resolved")
    print(f"enwiki articles found for {len(title_by_qid)}/{len(qids)} films")

    # 2. Fetch wikitext + categories, 40 titles per request
    pages: dict[str, dict] = {}
    titles = sorted(set(title_by_qid.values()))
    for i, batch in enumerate(chunks(titles, 40)):
        res = api(
            "en.wikipedia.org",
            {
                "action": "query",
                "prop": "revisions|categories",
                "rvprop": "content",
                "rvslots": "main",
                "cllimit": "max",
                "clshow": "!hidden",
                "redirects": "1",
                "titles": "|".join(batch),
            },
            f"film-src-{i:02d}",
        )
        query = res.get("query", {})
        normalized = {n["from"]: n["to"] for n in query.get("normalized", [])}
        redirects = {r["from"]: r["to"] for r in query.get("redirects", [])}
        for page in query.get("pages", []):
            if "revisions" not in page:
                continue
            pages[page["title"]] = {
                "wikitext": page["revisions"][0]["slots"]["main"]["content"],
                "categories": [c["title"] for c in page.get("categories", [])],
            }
        pages.setdefault("__alias__", {})
        pages["__alias__"].update(normalized)
        pages["__alias__"].update(redirects)
        print(f"  source batch {i}: {len(pages) - 1} pages")

    payload = {"titleByQid": title_by_qid, "pages": pages}
    OUT.write_text(json.dumps(payload, ensure_ascii=False))
    print(f"\nWrote {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
