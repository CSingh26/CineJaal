#!/usr/bin/env python3
"""Parse cached Wikipedia film articles into CineJaal relationship candidates.

Extracts, per film:
  * production companies + distributors (Infobox film ``studio`` / ``distributor``)
  * music directors and starring cast (fills IMDb/Wikidata gaps)
  * playback singers with the songs they sang (``{{Track listing}}`` extra column
    and soundtrack wikitables)
  * franchise / film-series membership (article categories)
  * budget and worldwide gross

Everything is keyed on wikilink targets so a later pass can resolve them to
Wikidata QIDs and dedupe against entities already in the dataset.
"""
from __future__ import annotations

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "scripts" / ".cache" / "wikipedia-films.json"
OUT = ROOT / "scripts" / ".cache" / "wikipedia-parsed.json"

REF_RE = re.compile(r"<ref[^>]*/>|<ref.*?</ref>", re.S | re.I)
COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
TAG_RE = re.compile(r"<[^>]+>")
LINK_RE = re.compile(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]")
# Non-Hindi soundtrack sections we must not harvest singers from.
OTHER_LANG_RE = re.compile(
    r"(tamil|telugu|malayalam|kannada|bengali|marathi|punjabi|english|international|dubbed)",
    re.I,
)
SERIES_CAT_RE = re.compile(
    r"^Category:(.+?)\s*\((?:film series|franchise|film franchise|series)\)$", re.I
)
SERIES_CAT_SUFFIX_RE = re.compile(r"^Category:(.+?)\s+(?:film series|franchise)$", re.I)


def clean(text: str) -> str:
    text = COMMENT_RE.sub("", text)
    text = REF_RE.sub("", text)
    return text


def find_template(wikitext: str, names: tuple[str, ...], start: int = 0) -> tuple[int, str] | None:
    """Return (end_index, body) for the first template whose name matches."""
    lowered = wikitext.lower()
    for name in names:
        idx = lowered.find("{{" + name.lower(), start)
        if idx == -1:
            continue
        depth = 0
        i = idx
        while i < len(wikitext) - 1:
            pair = wikitext[i : i + 2]
            if pair == "{{":
                depth += 1
                i += 2
                continue
            if pair == "}}":
                depth -= 1
                i += 2
                if depth == 0:
                    return i, wikitext[idx + 2 : i - 2]
                continue
            i += 1
        return len(wikitext), wikitext[idx + 2 :]
    return None


def split_params(body: str) -> dict[str, str]:
    """Split a template body into top-level ``key = value`` pairs."""
    params: dict[str, str] = {}
    depth_c = depth_b = depth_t = 0
    buf: list[str] = []
    chunks: list[str] = []
    i = 0
    while i < len(body):
        pair = body[i : i + 2]
        if pair == "{{":
            depth_c += 1
            buf.append(pair)
            i += 2
            continue
        if pair == "}}":
            depth_c -= 1
            buf.append(pair)
            i += 2
            continue
        if pair == "[[":
            depth_b += 1
            buf.append(pair)
            i += 2
            continue
        if pair == "]]":
            depth_b -= 1
            buf.append(pair)
            i += 2
            continue
        ch = body[i]
        if ch == "{" and body[i : i + 2] == "{|":
            depth_t += 1
        if ch == "|" and body[i : i + 2] == "|}":
            depth_t = max(0, depth_t - 1)
        if ch == "|" and depth_c == 0 and depth_b == 0 and depth_t == 0:
            chunks.append("".join(buf))
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1
    chunks.append("".join(buf))
    for chunk in chunks[1:] if chunks and "=" not in chunks[0] else chunks:
        if "=" not in chunk:
            continue
        key, _, value = chunk.partition("=")
        params[key.strip().lower()] = value.strip()
    return params


def links(value: str) -> list[tuple[str, str]]:
    """Return (article target, display text) for every wikilink in a value."""
    out = []
    for target, display in LINK_RE.findall(value):
        target = target.split("#")[0].strip()
        if not target or target.lower().startswith(("file:", "image:", "category:")):
            continue
        out.append((target, (display or target).strip()))
    return out


def plain_names(value: str) -> list[str]:
    """Names in a list-ish infobox value that carry no wikilink."""
    text = clean(value)
    text = re.sub(r"\{\{(?:plainlist|ubl|unbulleted list|hlist|flatlist)\s*\|", "", text, flags=re.I)
    text = re.sub(r"\{\{[^{}]*\}\}", " ", text)
    text = LINK_RE.sub(lambda m: m.group(2) or m.group(1), text)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.I)
    text = TAG_RE.sub(" ", text)
    parts = re.split(r"[\n*,;]|\band\b", text)
    names = []
    for part in parts:
        part = part.strip(" \t'\"|}{").strip()
        part = re.sub(r"\s+", " ", part)
        if 2 < len(part) <= 48 and not part.lower().startswith(("see ", "songs", "score", "original")):
            names.append(part)
    return names


def parse_money(value: str) -> int | None:
    """Infobox budget/gross → rupees. Handles {{INR}} crore/lakh and US$."""
    text = clean(value)
    text = re.sub(r"\{\{(?:INR|₹|Indian Rupee)\}?\|?", "₹", text, flags=re.I)
    text = LINK_RE.sub(lambda m: m.group(2) or m.group(1), text)
    text = re.sub(r"\{\{[^{}]*\}\}", " ", text)
    text = TAG_RE.sub(" ", text).replace(",", "")
    m = re.search(r"₹\s*([\d.]+)\s*(crore|cr|lakh|billion|million)?", text, re.I)
    if m:
        amount = float(m.group(1))
        unit = (m.group(2) or "").lower()
        mult = {"crore": 1e7, "cr": 1e7, "lakh": 1e5, "billion": 1e9, "million": 1e6}.get(unit, 1)
        return int(amount * mult)
    m = re.search(r"(?:US)?\$\s*([\d.]+)\s*(billion|million)?", text, re.I)
    if m:
        amount = float(m.group(1))
        mult = {"billion": 1e9, "million": 1e6}.get((m.group(2) or "").lower(), 1)
        return int(amount * mult * 83)  # rough USD→INR, flagged as approximate
    return None


def parse_track_listings(wikitext: str) -> list[dict]:
    """Song title + singers from {{Track listing}} templates and soundtrack tables."""
    songs: list[dict] = []
    pos = 0
    while True:
        found = find_template(wikitext, ("track listing", "tracklist", "track list"), pos)
        if not found:
            break
        end, body = found
        # Look back at the nearest heading: skip non-Hindi track lists.
        heading = wikitext[max(0, wikitext.rfind("==", 0, end - len(body)) - 120) : end - len(body)]
        pos = end
        if OTHER_LANG_RE.search(heading[-160:]):
            continue
        params = split_params(body)
        extra_col = params.get("extra_column", "")
        if extra_col and not re.search(r"singer|vocal|artist|performer", extra_col, re.I):
            continue
        for i in range(1, 40):
            title = params.get(f"title{i}")
            extra = params.get(f"extra{i}")
            if not title:
                continue
            singers = []
            if extra:
                for target, display in links(extra):
                    singers.append({"article": target, "name": display})
                if not singers:
                    singers = [{"article": "", "name": n} for n in plain_names(extra)]
            song = re.sub(r"\s+", " ", LINK_RE.sub(lambda m: m.group(2) or m.group(1), clean(title))).strip()
            if song and singers:
                songs.append({"song": song, "singers": singers})
    # Wikitable fallback: a "Singer(s)" column in a soundtrack table.
    for table in re.findall(r"\{\|.*?\|\}", wikitext, re.S):
        header = table[:600]
        if not re.search(r"!\s*Singer", header, re.I):
            continue
        if OTHER_LANG_RE.search(wikitext[max(0, wikitext.find(table) - 200) : wikitext.find(table)]):
            continue
        cols = [h.strip() for h in re.split(r"\n\s*!|!!", header.split("|-")[0]) if h.strip()]
        singer_idx = next((i for i, c in enumerate(cols) if re.search(r"singer", c, re.I)), None)
        title_idx = next((i for i, c in enumerate(cols) if re.search(r"song|title", c, re.I)), None)
        if singer_idx is None:
            continue
        for row in table.split("|-")[1:]:
            cells = [c.strip() for c in re.split(r"\n\s*\|(?!\})|\|\|", row) if c.strip() and not c.strip().startswith("!")]
            if len(cells) <= singer_idx:
                continue
            singer_cell = cells[singer_idx]
            song = ""
            if title_idx is not None and len(cells) > title_idx:
                song = re.sub(r"\s+", " ", LINK_RE.sub(lambda m: m.group(2) or m.group(1), clean(cells[title_idx]))).strip(" '\"")
            singers = [{"article": t, "name": d} for t, d in links(singer_cell)]
            if not singers:
                singers = [{"article": "", "name": n} for n in plain_names(singer_cell)]
            if singers:
                songs.append({"song": song, "singers": singers[:6]})
    return songs


def main() -> None:
    src = json.loads(SRC.read_text())
    pages = {k: v for k, v in src["pages"].items() if k != "__alias__"}
    alias = src["pages"].get("__alias__", {})
    title_by_qid = src["titleByQid"]

    resolved = {}
    for q, title in title_by_qid.items():
        page = pages.get(title) or pages.get(alias.get(title, ""))
        if page:
            resolved[q] = page

    out: dict[str, dict] = {}
    link_targets: set[str] = set()
    stats = defaultdict(int)

    for q, page in resolved.items():
        wikitext = page["wikitext"]
        found = find_template(wikitext, ("infobox film",))
        record: dict = {"categories": page["categories"]}
        if found:
            params = split_params(clean(found[1]))
            for field, key in (
                ("studio", "studios"),
                ("distributor", "distributors"),
                ("music", "music"),
                ("starring", "starring"),
                ("producer", "producers"),
                ("director", "directors"),
            ):
                raw = params.get(field, "")
                if not raw:
                    continue
                linked = links(raw)
                record[key] = [{"article": t, "name": d} for t, d in linked]
                if not linked:
                    record[key] = [{"article": "", "name": n} for n in plain_names(raw)]
                for entry in record[key]:
                    if entry["article"]:
                        link_targets.add(entry["article"])
                stats[key] += 1
            for field in ("budget", "gross"):
                money = parse_money(params.get(field, ""))
                if money:
                    record[field] = money
                    stats[field] += 1

        songs = parse_track_listings(wikitext)
        if songs:
            record["songs"] = songs
            stats["songs"] += 1
            for song in songs:
                for s in song["singers"]:
                    if s["article"]:
                        link_targets.add(s["article"])

        series = []
        for cat in page["categories"]:
            m = SERIES_CAT_RE.match(cat) or SERIES_CAT_SUFFIX_RE.match(cat)
            if m:
                name = m.group(1).strip()
                if name.lower() not in {"indian", "hindi-language", "bollywood"}:
                    series.append({"category": cat, "name": name})
        if series:
            record["series"] = series
            stats["series"] += 1
            for s in series:
                link_targets.add(s["category"])

        out[q] = record

    OUT.write_text(json.dumps({"films": out, "linkTargets": sorted(link_targets)}, ensure_ascii=False))
    print(f"parsed {len(out)} films → {OUT} ({OUT.stat().st_size / 1e6:.1f} MB)")
    for key in ("studios", "distributors", "music", "starring", "producers", "songs", "series", "budget", "gross"):
        print(f"  films with {key:13s}: {stats[key]}")
    print(f"  distinct wikilink targets to resolve: {len(link_targets)}")


if __name__ == "__main__":
    main()
