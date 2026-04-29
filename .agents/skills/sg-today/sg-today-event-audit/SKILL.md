---
name: sg-today-event-audit
description: Run the unified SG Today event data-quality audit — date/time + category + price accuracy verified in a single pass over every active event. Use when the user wants a comprehensive health check, says "run audit", "full audit", "audit events", "check everything", or wants to verify event data after major changes.
---

# SG Today — Event Data Audit

> **Warning:** Most token-intensive skill. Spawns up to 5 parallel subagents that fetch every event's source URL and judge date/time + category + price in one pass. Expect 10–20 minutes of runtime and significant token usage.

Three audits in one pass — each event is fetched once and that single fetch produces date/time, category, AND price verdicts. Avoids scanning every event three times.

E2E frontend tests are **not** part of this skill — run `/sg-today-e2e-audit` separately.

## Audit Components

| Audit | What it checks |
|-------|----------------|
| **Date/Time** | Stored `start_time` / `end_time` vs source URL |
| **Category** | Stored `category[]` vs title + description + price/free flag (with optional source-page context) |
| **Price** | Stored `price_min` / `price_max` / `currency` / `is_free` vs source URL (±1 SGD tolerance) |

## Valid Categories

| Category | Description |
|----------|-------------|
| music | Concerts, live music, DJ sets, comedy shows, musicals |
| arts | Exhibitions, galleries, theatre, heritage tours, book clubs, film |
| food | Food festivals, dining, cooking classes, pub crawls |
| sports | Running, yoga, fitness, martial arts, tai chi, esports |
| family | Kids events, storytelling, playground, toddler activities |
| workshops | Workshops, seminars, conferences, craft sessions, courses |
| free | `is_free=true` OR both `price_min` and `price_max` are null |
| others | Fallback — no specific category fits |

An event can have multiple categories (e.g. `["workshops", "family", "free"]`).

## Price Verdict Rules

- `price_correct` — DB matches source within **±1 SGD** on `price_min` and `price_max`, and `is_free` agrees.
- `price_missing` — Source page shows a numeric price but DB has `price_min`/`price_max` null.
- `price_wrong` — Both DB and source have prices, but they differ by more than ±1 SGD.
- `is_free_mismatch` — DB `is_free` flag disagrees with source page (e.g. DB says free, page lists fee; or DB has price but `is_free=true`).
- `price_unverifiable` — Source page returns no clear price signal (SPA shell, dynamic ticket widget, fetch failed). Excluded from accuracy denominator.

Currency: DB stores `SGD` for everything; flag any source page that quotes a non-SGD currency (rare — surfaced in 2026-04-29 audit only for one Eventbrite USD event).

## Workflow

### Phase 1: Scrape + Snapshot

Run the audit pipeline to scrape all sources and snapshot active events into SQLite (the snapshot now includes `price_min`, `price_max`, `currency`, `ticket_url` alongside the existing fields):

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper audit
```

Wait for completion. Confirm `apps/scraper/audit.db` exists. Read per-source counts:

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm tsx -e "
import Database from 'better-sqlite3';
const db = new Database('audit.db');
const sources = db.prepare('SELECT source, COUNT(*) as count FROM events GROUP BY source ORDER BY count DESC').all();
console.log(JSON.stringify(sources, null, 2));
const total = db.prepare('SELECT COUNT(*) as total FROM events').get();
console.log('Total:', JSON.stringify(total));
db.close();
"
```

### Phase 2: Combined Verification (single iteration per event)

**Goal:** every event in `audit.db` is verified once. That single check produces THREE verdicts: date/time, category, price.

#### Partitioning

Hard limit: **at most 5 agents** (parallel subagent dispatch beyond this risks API stream timeouts and significant token cost).

- `num_agents = min(5, ceil(total_events / 275))`
- Minimum 3 agents, **maximum 5 agents**
- Greedy bin-packing: sort sources by event count desc, assign each to the bin with the smallest current total
- Sources >300 events (e.g. nlb, sistic): split across multiple agents via `apps/scraper/unchecked-{source}-{a|b|...}.json`. Each agent reads only its assigned IDs.

Example partitioning for ~1300 events across 13 sources (sistic 350, nlb 243, natgallery 192, eventbrite 178, meetup 156, onepa 79, nparks 46, visitsg 34, gbtb 26, sportshub 24, ...):

- Agent 1: sistic batch A (175)
- Agent 2: sistic batch B (175) + sportshub (24) ≈ 199
- Agent 3: nlb (243)
- Agent 4: natgallery (192) + onepa (79) ≈ 271
- Agent 5: eventbrite (178) + meetup (156) + nparks (46) + visitsg (34) + gbtb (26) ≈ 440

#### Reuse existing extractors

Per-source price extraction already lives in `apps/scraper/scripts/audit-prices.ts`. Tell agents to read that file and call into its helpers (`extractEventbrite`, `extractSistic`, `extractNatGallery`, `extractNparks`, `extractMeetup`, `extractGenericFromHtml`, `findJsonLdOffers`, etc.) rather than re-implementing the logic. Per-source HTML/API patterns are already encoded there.

For SISTIC: prefer the detail API for date/time (`https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}` → parse `event_date_notes` for EXPLICIT/RECURRING/GROUPED schedules) AND for price (the API response includes `tickets[].price`). The static HTML reader from `audit-prices.ts` will return UNKNOWN for SISTIC — accept that for price unless you wire in headless rendering.

For OnePA: detail-page inline JSON (`"minPrice":N,"maxPrice":N`) is the trustworthy price signal — the list API returns 0 for everything. The on-event scraper already lifts this; verify the same path.

#### Implementation hint for each agent

Loading hundreds of events into LLM context per call is wasteful. Tell each agent to write a small `mjs`/`tsx` script that:

1. Reads its assigned event slice from `audit.db` (or from `apps/scraper/unchecked-{source}-{slice}.json` for split sources)
2. For each event: fetches source URL once, applies source-specific extractors for date/time + price, and applies category rules in code
3. Writes its output JSON in one pass

Agents that loop with per-event LLM calls will time out.

#### Spawn all subagents in a single message

Each agent gets its event slice and writes one combined output JSON. Use this prompt template (fill in `AGENT_ID`, `SOURCES_LIST`, `SOURCES_SQL_LIST`, `SOURCES_JSON_ARRAY`):

````
You are event-audit agent AGENT_ID for the SG Today project.

Your task: for EVERY event assigned to you, produce THREE verdicts in a single
pass — (a) date/time vs source URL, (b) category vs title + description + price,
(c) price vs source URL. Fetch each source URL ONCE and judge all three.

**Setup:**
Read events from /Users/huili/Projects/sg-today/apps/scraper/audit.db:

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm tsx -e "
import Database from 'better-sqlite3';
const db = new Database('audit.db');
const events = db.prepare(\"SELECT * FROM events WHERE source IN (SOURCES_SQL_LIST)\").all();
console.log(JSON.stringify(events));
db.close();
"
```

(If you were assigned a split-source ID list, read `unchecked-{source}-{slice}.json`
and filter by those IDs instead.)

The DB has these columns relevant to your verdicts:
- date/time: `start_time`, `end_time`, `raw_date_text`, `is_recurring` (look up via `event_occurrences` if needed)
- category: `category` (JSON-encoded string array), `title`, `description`
- price: `price_min`, `price_max`, `currency`, `is_free`, `ticket_url`

---

**Per-source date/time strategy:**

- **SISTIC** — WebFetch returns CSR shell. Extract alias from `source_url` and fetch
  `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`.
  Parse `event_date_notes` (EXPLICIT date+time list / RECURRING weekday pattern /
  GROUPED date groups). Compare with stored `start_time`/`end_time`. Sanity-check
  `raw_date_text`.
- **Eventbrite** — fetch source_url; for series events extract `recurrenceDescription`
  and verify against EXPLICIT/RECURRING/GROUPED schedule formats.
- **Meetup** — fetch source_url; check JSON-LD or `recurrenceDescription`.
- **OnePA** — fetch source_url; look for "Date & Time" section and recurring patterns
  ("Every Wednesday", "Last Friday of the month", "Excluding 1 May").
- **GBTB** — fetch source_url; look for schedule spans like "Every Sat & Sun".
- **SportHub** — fetch source_url; look for per-day "DOORS OPEN" / "Event Time" sections.
- **VisitSG** — date-only storage (midnight UTC). Verify the date via WebFetch and
  classify time as `no_time_on_page` (expected, not an error).
- **All other HTML sources** (nlb, natgallery, sentosa, esplanade, mandai, activesg, nparks):
  extract date/time from page text, JSON-LD, meta tags, or visible date elements.

For recurring events (`is_recurring = true`): verify individual occurrence dates match
the source schedule, not just the overall range. If `is_recurring = true` but
`event_occurrences` is empty, flag for investigation.

Date/time classification:
- `correct` — dates match (1-day tolerance for recurring/multi-session)
- `wrong_date` — date differs
- `wrong_time` — date matches but time differs by > 30 min
- `unverifiable` — page has no clear date info
- `fetch_failed` — HTTP error
- `no_source_url` — source_url was null

---

**Per-source price strategy** (reuse the helpers in
`apps/scraper/scripts/audit-prices.ts` — do NOT re-implement):

- **Eventbrite** — `extractEventbrite()`: prefers the per-event API
  (`https://www.eventbriteapi.com/v3/events/{source_id}/?expand=ticket_availability`,
  `Authorization: Bearer ${EVENTBRITE_API_KEY}`) which returns
  `ticket_availability.minimum_ticket_price` / `maximum_ticket_price`. HTML JSON-LD
  fallback if the API key is missing or the call fails.
- **Meetup** — `extractMeetup()`: JSON-LD offers first, then `feeSettings` inline JSON.
- **SISTIC** — for price, use the detail API's `tickets[].price` (the static HTML reader
  in `extractSistic()` does NOT see the SPA-rendered prices and will return UNKNOWN —
  expected, see prices-2026-04-29 audit notes). Take min/max across all tickets.
- **OnePA** — fetch source_url and look for inline `"minPrice":N,"maxPrice":N` JSON.
  This is the canonical price; the list API returns 0 for everything. Static HTML
  often returns UNKNOWN — accept that classification when the inline JSON is absent.
- **NatGallery** — `extractNatGallery()`: parses the visible "Ticket Information:" block.
- **NParks** — `extractNparks()`: reads the first `event-card-type-cost` pill.
- **GBTB / SportHub / VisitSG / NLB / Mandai / Sentosa / Esplanade / ActiveSG** —
  `extractGeneric()` → `extractGenericFromHtml()`: JSON-LD `offers` first, then
  `<meta product:price:amount>`, then context-anchored "$X" / "S$X" matches in body
  text (skipping noise phrases like "minimum spending of $50").

Price classification:
- `price_correct` — DB equals observed within ±1 SGD on both min/max AND `is_free` agrees
- `price_missing` — DB price_min/max null; source has a numeric price
- `price_wrong` — both have prices but differ beyond ±1 SGD
- `is_free_mismatch` — `is_free` flag disagrees with source
- `price_unverifiable` — observed null, no free signal, fetch_failed, or SPA shell

When `is_free` is `true` in DB AND source page has no $ AND no free signal AND
both DB price fields are null → classify as `price_correct` (both agree there is no fee).
This matches the existing `audit-prices.ts` `classify()` rule.

---

**Category verdict** — judge the stored `category[]` using:
- The event title (primary signal)
- The event description (secondary; may be null)
- `is_free` / `price_min` / `price_max` for the `free` flag
- Any extra context discovered while fetching the source URL (e.g. the source page
  reveals the event is actually a comedy show, not a generic "others")

Common-sense rules:
- "Stretch Band Workout" → sports, not music
- "Comedy Show" → music or arts, not others
- "Book Club" → arts, not others
- `free` is correct only if the event is genuinely free (`is_free=true` AND/OR both
  `price_min` and `price_max` are null AND no source-side price signal)
- `others` is acceptable for genuinely uncategorizable events (networking, social
  meetups, flea markets) — do NOT flag those
- DO flag clear errors (paid event tagged `free`; comedy tagged `others`; tai chi
  tagged `others`; sistic/sportshub event with only `arts` when it's clearly music)
- Don't flag minor multi-tag ambiguity (a dance fitness class as both `sports` and
  `arts` is fine)

Category classification:
- `category_correct` — stored array is acceptable
- `category_wrong` — stored array has a clearly wrong tag, or is missing one
- `category_missing` — stored array is just `["others"]` but a specific category fits
- `category_wrong_free` — `free` tag is wrong (paid event tagged free, or vice-versa)

Note: when the price verdict is `price_missing` / `is_free_mismatch`, the category
verdict for `free` should reflect the SOURCE truth, not the DB truth (otherwise both
verdicts will drift the same way). Use the observed price to judge the `free` tag.

---

**Rate limiting:** process events in batches of 10. Run `sleep 2` between batches.
Never exceed 1 request per second to the same domain. Pre-warm the response cache
where helpful by reusing the same fetched HTML for date AND price extraction.

---

**Output:**
Write one combined JSON to /Users/huili/Projects/sg-today/apps/scraper/audit-result-AGENT_ID.json:

```json
{
  "agent_id": AGENT_ID,
  "sources": SOURCES_JSON_ARRAY,
  "completed_at": "<ISO timestamp>",
  "total_checked": <number>,
  "datetime": {
    "correct": <number>,
    "wrong": <number>,
    "unverifiable": <number>
  },
  "category": {
    "correct": <number>,
    "wrong": <number>
  },
  "price": {
    "correct": <number>,
    "missing": <number>,
    "wrong": <number>,
    "is_free_mismatch": <number>,
    "unverifiable": <number>
  },
  "results": [
    {
      "event_id": "<uuid>",
      "title": "<title>",
      "source": "<source>",
      "source_url": "<url>",

      "stored_start": "<ISO>",
      "stored_end": "<ISO or null>",
      "actual_start": "<ISO or null>",
      "actual_end": "<ISO or null>",
      "datetime_issue": "correct|wrong_date|wrong_time|unverifiable|no_source_url|fetch_failed",
      "datetime_detail": "<explanation, or null if correct>",

      "current_category": ["..."],
      "suggested_category": ["..."],
      "category_issue": "category_correct|category_wrong|category_missing|category_wrong_free",
      "category_reason": "<brief explanation, or null if correct>",

      "stored_price_min": <number|null>,
      "stored_price_max": <number|null>,
      "stored_currency": "<SGD|null>",
      "stored_is_free": <boolean>,
      "actual_price_min": <number|null>,
      "actual_price_max": <number|null>,
      "actual_currency": "<currency code|null>",
      "actual_is_free": <boolean|null>,
      "price_issue": "price_correct|price_missing|price_wrong|is_free_mismatch|price_unverifiable",
      "price_detail": "<short note from extractor, or null if correct>"
    }
  ]
}
```

Process ALL assigned events — no sampling, no caps. Every event must appear once in
`results` with `datetime_issue`, `category_issue`, AND `price_issue` fields.
````

### Phase 3: Merge + Coverage Check

After all subagents finish, read every `apps/scraper/audit-result-*.json`. Use the audit DB as the source of truth for the `source` field (some agents mis-set it). Resolve `source_url` from DB so report tables can use clickable markdown links.

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm tsx -e "
import { readFileSync, readdirSync, writeFileSync } from 'fs';
import Database from 'better-sqlite3';

const db = new Database('audit.db');
const allEvents = db.prepare('SELECT id, source, source_url FROM events').all();
const idMap = new Map(allEvents.map(e => [e.id, e]));
db.close();

const files = readdirSync('.').filter(f => f.startsWith('audit-result-') && f.endsWith('.json') && !f.includes('retry')).sort();
const resultMap = new Map();
for (const f of files) {
  const data = JSON.parse(readFileSync(f, 'utf8'));
  for (const r of data.results || []) {
    const ev = idMap.get(r.event_id);
    if (!ev) continue;
    resultMap.set(r.event_id, {
      ...r,
      source: ev.source,
      source_url: r.source_url || ev.source_url || null,
    });
  }
}

const unchecked = allEvents.filter(e => !resultMap.has(e.id));
console.log('Total DB:', allEvents.length, 'Checked:', resultMap.size, 'Unchecked:', unchecked.length);

writeFileSync('audit-merged.json', JSON.stringify({ results: [...resultMap.values()], unchecked: unchecked.map(e => e.id) }, null, 2));
"
```

If `unchecked > 0`, spawn additional agents for the missing IDs before continuing.

### Phase 4: Retry Unverifiable (date/time + price)

Events whose `datetime_issue` is `unverifiable` / `fetch_failed` OR whose `price_issue` is `price_unverifiable` get a single retry pass with alternative strategies:

1. **fetch_failed**: retry the same URL after `sleep 5`
2. **SISTIC** (CSR): skip WebFetch — fetch the detail API
   (`https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`)
   and parse `event_date_notes` for date/time + `tickets[].price` for price
3. **No date on page**: re-fetch and look for `<script type="application/ld+json">`,
   `<meta property="og:*">`, `<time datetime="...">`
4. **Eventbrite "Multiple dates"**: check `raw_date_text` in DB OR call
   `https://www.eventbrite.sg/api/v3/destination/events/?event_ids={id}`
5. **Eventbrite price_unverifiable**: refetch via `extractEventbrite()` with the
   API key to recover `ticket_availability` (search-API responses often drop it)
6. **Instagram / social URLs**: mark as `permanently_unverifiable` — no retry
7. **Redirect / empty**: retry with longer timeout

Spawn a single retry agent. It writes `apps/scraper/audit-result-retry.json`. Merge into `audit-merged.json`. Events still failing become `confirmed_unverifiable` for date/time and/or price.

Category verdicts do not need a retry pass (no fetching dependency).

### Phase 5: Unified Report

Generate `docs/audits/event/YYYY-MM-DD.md` (use today's date — today is 2026-04-29).

```markdown
# SG Today Event Audit Report — DD Mon YYYY

**Method:** /sg-today-event-audit skill — single-pass verification of date/time +
category + price across N subagents. Date/time and price unverifiable events were
retried with alternative methods; category verdicts are first-pass only. Price
tolerance: ±1 SGD.

**Total DB events:** N active
**Events verified:** N/N — 100% coverage

---

## Date/Time Accuracy

| Source | DB Count | Correct | Wrong Date | Wrong Time | Unverifiable | Accuracy |
| ------ | -------- | ------- | ---------- | ---------- | ------------ | -------- |

(One row per source, sorted by accuracy ascending — worst first.)

### Issues by Source

(For each source with errors: title as a markdown link to source_url, DB start_time,
actual start, error detail. List ALL wrong/unverifiable events individually — never
summarize with "N more". Every title MUST be a clickable link.)

### Confirmed Unverifiable Events (N total)

(Events that failed both the initial pass AND the retry. List individually with what
was tried on each attempt.)

---

## Category Accuracy

| Source | DB Count | Correct | Wrong | Accuracy |
| ------ | -------- | ------- | ----- | -------- |

(One row per source, worst first.)

### Wrong Categories

Group by issue type:
- **Missing category** — stored as `["others"]` but a specific category fits
- **Wrong category** — has a specific tag but it's wrong
- **Wrong `free`** — marked free with prices, or paid but should be free

For each group: a table with title (markdown link to source_url),
current → suggested category, and reason. List ALL wrong events individually.

### Suggested keyword updates

If patterns emerge (e.g. "many comedy shows tagged `others`"), suggest concrete
additions to `apps/scraper/src/lib/categorize.ts`.

---

## Price Accuracy

| Source | DB Count | Correct | Missing | Wrong | is_free Mismatch | Unverifiable | Accuracy |
| ------ | -------- | ------- | ------- | ----- | ---------------- | ------------ | -------- |

(Accuracy denominator excludes `Unverifiable` rows. One row per source, worst first.)

### Issues by Source

For each source with errors: title (markdown link), DB price (`min–max SGD` or `null`),
DB `is_free`, observed price, observed notes (the extractor's `notes` field). Group
by issue type (`price_missing` / `price_wrong` / `is_free_mismatch`). List ALL events
individually.

### Suggested fixes

Common patterns from prior audits:
- DB_MISSING clusters → the source needs a price-extraction handler. Reference the
  per-source handlers added in commits like `8bb1d4f` (GBTB), `a1dc0f3` (NParks),
  `2f65d9a` (SportsHub), `902e83d` (Eventbrite per-event API), `c508179` (OnePA),
  `9abafc5` (NatGallery).
- IS_FREE_MISMATCH on Meetup → the per-event description scraper is missing the
  `feeSettings` block; review `lib/handlers/` and the scraper's price path.
- All-UNKNOWN sources (sistic, onepa) → expected when verifying via static HTML; the
  on-event scrapers use API/inline-JSON paths that the audit emulates.

---

## Sources with 100% Accuracy

| Source | Verified | Notes |
| ------ | -------- | ----- |

(Sources where date/time, category, AND price all hit 100% on the verifiable subset.)

---

## Summary

- Total events: N
- Date/time correct: N (X%) | wrong: N | confirmed unverifiable: N
- Category correct: N (X%) | wrong: N
- Price correct: N (X%) | missing: N | wrong: N | is_free mismatch: N | unverifiable: N
- Sources with date issues: M / total
- Sources with category issues: M / total
- Sources with price issues: M / total
- Overall health: Good / Issues Found / Critical
```

### Phase 6: Suggest Fixes

Print a short summary to the terminal (full detail lives in the Markdown report). Then suggest concrete fixes:

- **Date/time errors** — usually live in `apps/scraper/src/lib/handlers/{source}.ts` or `apps/scraper/src/sources/{source}.ts`. Investigate per-source.
- **Category errors** — update keywords in `apps/scraper/src/lib/categorize.ts` per the report's "Suggested keyword updates" section.
- **Price errors** — extend the per-source price extraction in `apps/scraper/src/sources/{source}.ts` and/or add detail-page enrichment matching the patterns in `audit-prices.ts`.

After applying fixes, re-run the scraper to recalculate categories and prices on upsert (no DB migration needed):

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper start:local
```
