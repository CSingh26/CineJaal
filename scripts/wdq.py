#!/usr/bin/env python3
"""Tiny Wikidata SPARQL helper with on-disk caching (no API key needed)."""
from __future__ import annotations
import hashlib, json, os, subprocess, sys, time, urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "scripts" / ".cache" / "enrich"
CACHE.mkdir(parents=True, exist_ok=True)
ENDPOINT = "https://query.wikidata.org/sparql"
UA = "CineJaalDataBuilder/2.0 (https://github.com/CSingh26/CineJaal; local cultural knowledge graph)"


def run(query: str, tag: str = "q", refresh: bool = False, retries: int = 4) -> list[dict]:
    key = hashlib.sha1(query.encode()).hexdigest()[:16]
    path = CACHE / f"{tag}-{key}.json"
    if path.exists() and not refresh:
        return json.loads(path.read_text())["results"]["bindings"]
    url = ENDPOINT + "?" + urllib.parse.urlencode({"query": query, "format": "json"})
    last = None
    for attempt in range(retries):
        try:
            proc = subprocess.run(
                ["curl", "-sSL", "--compressed", "--max-time", "300",
                 "-H", f"User-Agent: {UA}",
                 "-H", "Accept: application/sparql-results+json",
                 url],
                capture_output=True, check=True, text=True,
            )
            raw = proc.stdout
            parsed = json.loads(raw)
            path.write_text(raw)
            return parsed["results"]["bindings"]
        except Exception as exc:  # noqa: BLE001
            last = exc
            wait = 5 * (attempt + 1)
            print(f"  ! {type(exc).__name__}: {exc} — retry in {wait}s", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError(f"SPARQL failed after {retries} tries: {last}")


def qid(binding: dict, name: str) -> str:
    v = binding.get(name, {}).get("value", "")
    return v.rsplit("/", 1)[-1] if v.startswith("http") else v


def val(binding: dict, name: str) -> str:
    return binding.get(name, {}).get("value", "")


def chunks(seq, size):
    seq = list(seq)
    for i in range(0, len(seq), size):
        yield seq[i : i + size]
