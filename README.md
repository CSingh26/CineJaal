# CineJaal

**The interconnected universe of Hindi cinema.**

CineJaal is a browser-based cultural archive for exploring Hindi cinema through
films, actors, directors, music directors, singers, production houses, and
franchises. It combines a progressive force-directed canvas, a synchronized
1970–2026 timeline, shortest-path exploration, and a deterministic generative
poster system.

## Archive snapshot

- 500 real Hindi-language films from 1970–2026
- 2,096 deduplicated entities
- 4,953 sourced relationships
- 1,503 people and creative collectives
- 84 production houses
- 9 explicit source-backed franchises

The deployed app reads the bundled JSON in `public/data/`; it makes no
upstream data calls at runtime.

## Run and verify

```bash
npm install
npm run dev
npm test
npm run lint
python3 scripts/validate_data.py
```

## Rebuild the data

```bash
# Reuse cached upstream files and query responses
python3 scripts/build_data.py

# Reproduce the committed snapshot without network access
python3 scripts/build_data.py --offline

# Refresh all upstream inputs
python3 scripts/build_data.py --refresh
```

See [DATA_SOURCES.md](./DATA_SOURCES.md) for the inclusion rules, relationship
semantics, attribution, licenses, and known coverage limitations.

## Source notes

Wikidata structured data is CC0. IMDb fields come from IMDb's non-commercial
datasets and are limited to personal, non-commercial use. Information courtesy
of IMDb (https://www.imdb.com). No theatrical posters, film stills, celebrity
likenesses, or third-party images are bundled; CineJaal's poster system is
original, deterministic CSS geometry generated from factual movie metadata.
