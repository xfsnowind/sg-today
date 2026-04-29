# Price accuracy audit — 2026-04-29 (slice C: mandai + sentosa)

Sampled up to 20 random upcoming events per source from `events`, with the
intent of fetching live HTML with a browser User-Agent, stripping
scripts/styles/nav/footer, and scanning for `$NN` patterns + free-admission
keywords. Tolerance: ±1 SGD.

## Summary

| Source  | Sampled | MATCH | DB_MISSING | DB_WRONG | FREE_MISMATCH | UNKNOWN | Accuracy |
|---------|--------:|------:|-----------:|---------:|--------------:|--------:|---------:|
| mandai  |       0 |     0 |          0 |        0 |             0 |       0 |      n/a |
| sentosa |       0 |     0 |          0 |        0 |             0 |       0 |      n/a |

**Both sources are empty in the production DB.** `SELECT count(*) FROM events
WHERE source IN ('mandai','sentosa')` returns 0. There is nothing to compare
against the live site, so this slice cannot produce a meaningful per-event
verdict table.

**Legend:** MATCH = DB equals observed within ±$1 and `is_free` agrees.
DB_MISSING = DB null but page shows numeric price. DB_WRONG = both have prices
but they differ by >$1. FREE_MISMATCH = `is_free` flag disagrees with observed
signal. UNKNOWN = fetch failed or no extractable signal (excluded from accuracy
denominator).

## Sources actually present in DB (paged scan, all rows)

For context, here is what the `events` table currently contains by source:

| Source     | Rows |
|------------|-----:|
| sistic     |  360 |
| nlb        |  258 |
| natgallery |  196 |
| eventbrite |  184 |
| meetup     |  179 |
| onepa      |   80 |
| nparks     |   46 |
| visitsg    |   38 |
| sportshub  |   27 |
| gbtb       |   26 |

`mandai`, `sentosa`, `esplanade`, `activesg`, and `reddit` do not appear in the
`events` table at all.

## mandai

_No DB rows to sample. Per-event detail table not produced._

Smoke test of the listing URL hard-coded in `apps/scraper/src/sources/mandai.ts`
(`https://www.mandai.com/en/discover-mandai/events.html`):

- HTTP 200, 151 KB of HTML, but the page is a client-rendered React/Next-style
  SPA. After stripping `<script>` / `<style>` / chrome containers, only ~256
  characters of body text remain — no `$NN` matches and no free-admission
  keyword matches.
- This is consistent with the scraper relying on a `data-props=` JSON blob
  embedded in the SSR shell (see `parseDataProps` in `mandai.ts`). The blob
  may currently be empty, malformed, or moved to a different attribute.

## sentosa

_No DB rows to sample. Per-event detail table not produced._

Smoke test of `https://www.sentosa.com.sg/en/whats-on/`:

- HTTP **404**. The page returns a 3 MB HTML error template containing
  essentially no body text. The scraper at `apps/scraper/src/sources/sentosa.ts`
  almost certainly fetches a URL that has been retired by Sentosa, which would
  explain the empty events table.

## Takeaways

### mandai

- Scraper output is empty: 0 rows in production DB, despite the
  `apps/scraper/src/sources/mandai.ts` source file still existing and being
  wired in. The listing page returns 200 but the content is JS-rendered
  beyond the data-props blob the parser expects.
- **Action required (scraper, not price logic):** revisit `parseDataProps` —
  inspect the live HTML for the current data-props location/shape, or move
  to fetching the underlying JSON endpoint Mandai's frontend uses.
- The original price concern (DB hard-codes `is_free: false` with no price) is
  moot until the scraper produces rows again. Once it does, the listing card
  data typically does not include `$NN` directly; the detail pages (`From $XX`
  near booking blocks, e.g. tour pricing $30–$50, workshops $80) would need a
  follow-up fetch to populate `price_min` / `price_max`.

### sentosa

- Scraper output is empty: 0 rows in production DB. The hard-coded
  whats-on listing URL now returns **404**, so the scraper has no entry point
  at all.
- **Action required (scraper, not price logic):** locate Sentosa's current
  events listing (the site moved its events catalogue; possible candidates
  include `https://www.sentosa.com.sg/en/things-to-do/events/` or a region-
  specific subpath) and update `EVENTS_URL` in `sentosa.ts`.
- The current DB schema concern (`is_free` is detected via description
  regex with no `price_min`/`price_max`) cannot be evaluated empirically until
  rows return. Recommended once data flows: parse the description HTML for
  `From S$NN` / `S$NN per pax` patterns and populate `price_min`; keep the
  description regex as a fallback for the "free island access" event class.

## Methodology notes

- Audit script: `apps/scraper/scripts/audit-prices-html-c.ts`
- Run: `cd apps/scraper && pnpm tsx --env-file=../../.env scripts/audit-prices-html-c.ts`
- Concurrency: 3, timeout: 10s, tolerance: ±$1 SGD.
- DB sampling uses `status = active`, `start_time >= now()`, `source_url IS NOT NULL`,
  shuffled to approximate `ORDER BY random() LIMIT 20`.
- Verdict logic mirrors `apps/scraper/scripts/audit-prices.ts` (the existing
  full-scope audit) so future runs can be cross-checked.
