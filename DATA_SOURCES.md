# CineJaal — data sources, licences and attribution

CineJaal ships a static dataset. Nothing is fetched from a third party at request
time, and no source used here needs an API key or a paid plan.

Everything in `public/data/` is produced by the scripts in `scripts/`, from the
four sources below.

---

## 1. IMDb non-commercial datasets

- **Source:** <https://developer.imdb.com/non-commercial-datasets/>
- **Files used:** `title.basics.tsv.gz`, `title.ratings.tsv.gz`
- **Licence:** IMDb non-commercial licence — *personal and non-commercial use only*.
- **Used for:** canonical titles, original titles, release years, runtimes, genre
  tags, IMDb rating and vote count. Vote count and rating are the primary
  notability signals in film selection.
- **Required attribution:** *Information courtesy of IMDb (https://www.imdb.com).
  Used with permission.* — shown in the app footer and colophon.
- **Restrictions honoured:** CineJaal is a non-commercial cultural project. No
  IMDb imagery, plot text or review content is reproduced; only the factual
  fields above are used, and every film links back to its IMDb page.

## 2. Wikidata

- **Source:** <https://www.wikidata.org> (public SPARQL endpoint, no key)
- **Licence:** CC0 1.0 — public domain dedication.
- **Used for:** entity identity and de-duplication (every person, film, house and
  franchise is keyed on its Q-id), the Hindi-cinema scope gate (P364 original
  language = Hindi Q1568, P495 country = India Q668), credits (P161 cast, P57
  director, P86 composer, P272 production company, P175 performer), film series
  membership (P179, P8345, P527), life dates (P569/P570), occupations (P106),
  inception (P571), imagery links (P18, P154) and English descriptions.
- **Attribution:** *Wikidata contributors, CC0 1.0.*

## 3. English Wikipedia

- **Source:** <https://en.wikipedia.org> (MediaWiki Action API, no key)
- **Licence:** CC BY-SA 4.0.
- **Used for:** the facts Wikidata does not carry for Hindi cinema —
  - `{{Infobox film}}` `studio` → production houses (Wikidata's P272 covers only
    ~43% of these films; Wikipedia raises that to 79%),
  - `{{Infobox film}}` `music` and `starring` → gap-filling for music directors
    and thin cast lists,
  - `{{Track listing}}` templates and soundtrack tables → **playback singers with
    the songs they sang** (coverage rises from 21% of films to 49%),
  - film-series articles → franchise membership, cross-checked against Wikidata
    series classes (Q24856, Q196600, Q1200657, Q7302866),
  - infobox `budget` and `gross`.
- **Attribution:** *Wikipedia contributors, CC BY-SA 4.0.* Shown in the footer and
  colophon. No article prose is reproduced in the app; only structured field
  values are extracted.

## 4. Wikimedia Commons

- **Source:** <https://commons.wikimedia.org>
- **Licence:** per file — CC BY-SA, CC BY, or public domain.
- **Used for:** portraits of people (Wikidata P18) and production-house logos
  (P154). 1,415 of 1,938 people have a portrait.
- **How images are served:** through `Special:FilePath`, which returns the current
  file at a requested width. No image is copied into this repository.
- **Per-image attribution:** every portrait in a detail panel is accompanied by a
  link to its Commons file page, which carries the author and the exact licence
  for that file. See the "Portrait:" line under **Sources** in any artist file.

---

## Posters

**CineJaal posters are original generative artwork.** They are composed at render
time from facts about the film — title, year, genre, runtime, director, music
director, production house, franchise, and the film's shape in the graph — using
a deterministic seed derived from the film's Wikidata id.

No theatrical poster design, key art, still, or promotional image is reproduced,
traced, or used as a reference. Films in the same franchise share a generated
sigil, and films from the same production house share a generated rule treatment,
but these marks are CineJaal's own design system, not the rights-holders' marks.

---

## Scope: what counts as Hindi cinema

The dataset is Hindi-language Indian cinema, 1970–2026. A film is admitted only if
Wikidata asserts:

- original language **includes Hindi** (Q1568), and
- country of origin is **India** (Q668) where stated, and
- it carries **none** of these additional original-language markers: Tamil,
  Telugu, Punjabi, Marathi, Bengali, Malayalam, Kannada, Bhojpuri, Odia,
  Assamese, Gujarati.

English, Urdu and Hindustani are allowed alongside Hindi, because Hindi-cinema
records routinely carry them. Pan-Indian releases that are principally a
Tamil/Telugu production are excluded by the language-marker rule rather than by
judgement.

## Selection: which films

569 films, chosen by:

1. a **decade quota** (55/60/80/105/120/80 across the 1970s–2020s) so the graph
   is a history rather than a snapshot of what is popular on IMDb today,
2. **IMDb vote count and rating** within each decade,
3. **Wikidata sitelink breadth** as a proxy for cross-cultural significance,
4. **franchise completion** — once a film series is identified, its sibling films
   are admitted if they pass the same Hindi-cinema gate and clear 400 IMDb votes.
   Without this pass, most franchises had a single member and
   `PART_OF_FRANCHISE` paths did not exist.

## Caveats

- `SANG_FOR` reflects documented soundtracks. A 1970s film with no soundtrack
  section on Wikipedia will show no singers even though it certainly had them.
- `PART_OF_FRANCHISE` keeps only series with two or more films **in this dataset**.
- Budget and gross are as reported in Wikipedia infoboxes, are not
  inflation-adjusted, and USD figures are converted at a flat rate.
- Two people with the same display name (there are four such pairs) are distinct
  Wikidata entities and are deliberately **not** merged.

## Regenerating

```bash
python3 scripts/enrich_data.py        # Wikidata: portraits, life dates, descriptions
python3 scripts/fetch_wikipedia.py    # article source for every film
python3 scripts/parse_wikipedia.py    # infoboxes, track listings, categories
python3 scripts/fetch_series.py       # film-series discovery
python3 scripts/augment_films.py      # franchise sibling admission
python3 scripts/fetch_new_relations.py# credits for admitted films, wikilink → QID
python3 scripts/rebuild_dataset.py    # merge everything into public/data/
node    scripts/build-layout.mjs      # communities + baked ForceAtlas2 layout
python3 scripts/validate_dataset.py   # integrity gate
```

Every network call is cached under `scripts/.cache/`, so re-runs are offline and
reproducible. `scripts/.cache/base/` holds the pristine first-pass dataset that
`rebuild_dataset.py` layers on top of, which is what keeps the pipeline
idempotent.
