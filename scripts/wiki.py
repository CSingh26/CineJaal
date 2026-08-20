#!/usr/bin/env python3
"""Cached MediaWiki API helper (English Wikipedia + Commons). No API key needed."""
from __future__ import annotations
import hashlib, json, subprocess, sys, time, urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "scripts" / ".cache" / "wiki"
CACHE.mkdir(parents=True, exist_ok=True)
UA = "CineJaalDataBuilder/2.0 (https://github.com/CSingh26/CineJaal; local cultural knowledge graph)"


def api(host: str, params: dict, tag: str = "w", refresh: bool = False, retries: int = 4):
    params = {**params, "format": "json", "formatversion": "2"}
    url = f"https://{host}/w/api.php?" + urllib.parse.urlencode(params)
    key = hashlib.sha1(url.encode()).hexdigest()[:16]
    path = CACHE / f"{tag}-{key}.json"
    if path.exists() and not refresh:
        return json.loads(path.read_text())
    last = None
    for attempt in range(retries):
        try:
            proc = subprocess.run(
                ["curl", "-sSL", "--compressed", "--max-time", "120", "-H", f"User-Agent: {UA}", url],
                capture_output=True, check=True, text=True,
            )
            parsed = json.loads(proc.stdout)
            path.write_text(proc.stdout)
            return parsed
        except Exception as exc:  # noqa: BLE001
            last = exc
            print(f"  ! {type(exc).__name__}: {exc} — retry", file=sys.stderr)
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"MediaWiki call failed: {last}")
