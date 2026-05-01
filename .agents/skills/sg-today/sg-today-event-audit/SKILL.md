---
name: sg-today-event-audit
description: Run the unified SG Today event data-quality audit — date/time + occurrences + category + price accuracy verified in a single pass over every active event. Use when the user wants a comprehensive health check, says "run audit", "full audit", "audit events", "check everything", or wants to verify event data after major changes.
---

# SG Today — Event Data Audit

> **Warning:** Most token-intensive skill. Spawns up to 5 parallel subagents that fetch every event's source URL and judge date/time + occurrences + category + price in one pass. Expect 10–20 minutes of runtime and significant token usage.

Four audits in one pass — each event is fetched once and that single fetch produces date/time, occurrence (for recurring events), category, AND price verdicts. Avoids scanning every event multiple times.

E2E frontend tests are **not** part of this skill — run `/sg-today-e2e-audit` separately.

## Audit Components

| Audit | What it checks |
|-------|----------------|
| **Date/Time** | Stored `start_time` / `end_time` vs source URL |
| **Occurrences** | For `is_recurring=true` events: stored `event_occurrences` rows (date + start_time + end_time) vs source schedule. Only runs when the date/time verdict is `correct` (otherwise the event itself is wrong and the occurrence comparison is meaningless). |
| **Category** | Stored `category[]` vs title + description + price/free flag (with optional source-page context) |
| **Price** | Stored `price_min` / `price_max` / `currency` / `is_free` vs source URL (±1 SGD tolerance) |

## Guardrails — avoid known false-positive families

The 2026-05-01 audit produced ~150 false positives that were later traced to
audit-side bugs, not scraper bugs. Subagents MUST follow these rules to keep the
report signal high:

1. **Compare dates in SGT, never UTC slices.** The DB stores UTC; converting via
   `iso.slice(0,10)` drifts to the previous day for any SGT 00:00–07:59 event.
   Use `Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore", ... })` for
   both DB and source dates before comparison. Past audits misjudged 11 NParks
   + 1 SportsHub events as `wrong_date` purely because of this.
2. **Detect placeholder JSON-LD ranges.** When source JSON-LD reports
   `endDate − startDate ≥ 365 days` or `endDate.year ≥ 2099`, the source is
   declaring "ongoing", not committing to a moment. Look for the next concrete
   session in `subEvent[]` / "Next session" / "When:" prose; if none, classify
   `unverifiable` (not `wrong_date`). Past audits flagged 4 NatGallery events as
   `wrong_date` because of 5-year placeholder ranges.
3. **Don't trust body-text dates on STB articles.** Bodies often quote the
   announcement / publish date (e.g. "released 14 January 2026"). Trust order
   for VisitSG events: STB API `eventStartDate` → venue JSON-LD via the
   allow-listed `ctaUrl` venues → labelled "Date:" prose only as a last resort.
   Past audits misjudged 2-3 VisitSG events because of this.
4. **Respect source-aware category defaults.** NatGallery/Esplanade/SISTIC art
   venues are correctly `arts`; SportsHub/Kallang are correctly `sports`; Mandai
   exhibits are correctly `family`; Meetup networking/language/boardgame
   defaults to `others`. Don't suggest `music` for a "Curator Tour" or `workshops`
   for a "Sunday Reading" — those are scraper-correct. Past audits over-flagged
   ~190 such events. (Detail rules below in "Category verdict".)
5. **Mark Cloudflare-blocked domains permanently_unverifiable.** Don't retry
   meetup.com 403/503 from the same machine — it will fail again. The scraper
   uses GraphQL, not HTML, so audit-side failure is not a scraper bug.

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

## Occurrence Verdict Rules

Only applies when `is_recurring = true` in the events table. For non-recurring events, set `occurrence_issue = "not_recurring"` and skip.

The verdict is **gated on the date/time verdict**: if `datetime_issue !== "correct"`, set `occurrence_issue = "skipped_datetime_wrong"` and do not bother comparing — fix the parent event first, occurrences will be regenerated.

Compare the set of `event_occurrences` rows (`{date, start_time, end_time}`) for the event against the source-page schedule:

- `occurrence_correct` — every DB occurrence exists on the source schedule, and every source-listed session is in the DB. Times match within ±30 min on `start_time` (and `end_time` when both sides have it). Date match requires exact-date equality.
- `occurrence_missing` — DB has FEWER sessions than the source page lists (e.g. source shows weekly sessions through July, DB only has the next 4). Most common failure mode.
- `occurrence_extra` — DB has sessions that the source page does NOT list (cancelled / removed dates still in DB).
- `occurrence_wrong_time` — dates match but `start_time` / `end_time` differ by > 30 min for one or more sessions.
- `occurrence_empty` — `is_recurring=true` but `event_occurrences` is empty (occurrence generation never ran or failed silently). Critical bug — flag prominently.
- `occurrence_unverifiable` — source page does not list explicit per-session dates (e.g. only "every Saturday" with no end date, or schedule is behind a ticket widget). Excluded from accuracy denominator.
- `not_recurring` — `is_recurring=false`. Do not run this check.
- `skipped_datetime_wrong` — date/time verdict is wrong; occurrence comparison deferred until parent is fixed.

For half-open recurring events ("every Saturday", no explicit end): treat the next 8 weeks (≈8 sessions) as the expected window. If DB has roughly that count and the weekday cadence matches, classify as `occurrence_correct`; if DB has 0–2 sessions only, classify as `occurrence_missing`.

## Workflow

> **Important:**
> - Every command must be run from `apps/scraper/` (committed scripts use relative paths to `../../.env` and to workspace `src/lib/*` extractors). Bare `pnpm audit` triggers `pnpm`'s built-in security audit, NOT the scraper's audit script — always use `pnpm run audit`.
> - **All audit artifacts (audit.db, JSON sidecars, agent results, merged + retry files) live under `<repo-root>/tmp/`** — never write to `apps/scraper/` directly. The committed scripts and `apps/scraper/src/audit.ts` already point there via `apps/scraper/scripts/audit-paths.ts` (`PATHS.auditDb`, `PATHS.merged`, `PATHS.agentResult(id)`, etc.). The skill creates `tmp/` automatically; it is gitignored.

### Phase 1: Scrape + Snapshot

Run the audit pipeline (scrapes all sources and snapshots active events into SQLite — `events` snapshot includes `price_min`, `price_max`, `currency`, `ticket_url`):

```bash
cd apps/scraper && pnpm run audit
```

The script logs per-source counts at the end, e.g.:

```
[audit] Exported 1442 events to <repo-root>/tmp/audit.db
  sistic: 366
  nlb: 310
  ...
```

`audit.db` only snapshots the `events` table (see `apps/scraper/src/lib/audit-db.ts`) — it does NOT include `is_recurring` or any `event_occurrences` rows. Dump both directly from Supabase into JSON sidecar files via the committed orchestration script:

```bash
cd apps/scraper && pnpm tsx --env-file=../../.env scripts/dump-audit-sidecars.ts
```

After this step `<repo-root>/tmp/` contains:
- `audit.db` — events snapshot
- `audit-is-recurring.json` — `{ [event_id]: boolean }`
- `audit-occurrences.json` — `{ [event_id]: [{date, start_time, end_time}, ...] }`

### Phase 2: Combined Verification (single iteration per event)

**Goal:** every event in `audit.db` is verified once. That single check produces FOUR verdicts: date/time, occurrence (for `is_recurring=true`), category, price.

#### Partitioning

Hard limit: **at most 5 agents** (parallel subagent dispatch beyond this risks API stream timeouts and significant token cost).

- `num_agents = min(5, ceil(total_events / 275))`
- Minimum 3 agents, **maximum 5 agents**
- Greedy bin-packing: sort sources by event count desc, assign each to the bin with the smallest current total
- Sources >300 events (e.g. nlb, sistic): split across multiple agents via `tmp/unchecked-{source}-{a|b|...}.json`. Each agent reads only its assigned IDs. For SISTIC there's a committed split helper:

```bash
cd apps/scraper && pnpm tsx scripts/split-sistic.ts
# writes tmp/unchecked-sistic-a.json + tmp/unchecked-sistic-b.json (half each)
```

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

1. Reads its assigned event slice from `tmp/audit.db` (or from `tmp/unchecked-{source}-{slice}.json` for split sources). Easiest is to import `PATHS` from `./audit-paths.js` — `PATHS.auditDb`, `PATHS.uncheckedSlice('sistic', 'a')`, etc.
2. For each event: fetches source URL once, applies source-specific extractors for date/time + price, and applies category rules in code
3. Writes its output JSON in one pass

Agents that loop with per-event LLM calls will time out.

#### Spawn all subagents in a single message

Each agent gets its event slice and writes one combined output JSON. Use this prompt template (fill in `AGENT_ID`, `SOURCES_LIST`, `SOURCES_SQL_LIST`, `SOURCES_JSON_ARRAY`):

````
You are event-audit agent AGENT_ID for the SG Today project.

Your task: for EVERY event assigned to you, produce FOUR verdicts in a single
pass — (a) date/time vs source URL, (b) occurrences vs source schedule (only when
`is_recurring=true` AND date/time verdict is `correct`), (c) category vs title +
description + price, (d) price vs source URL. Fetch each source URL ONCE and judge
all of them from that single fetch.

**Setup:**

Write your agent script to `apps/scraper/scripts/agent-AGENT_ID.ts` (this path is
gitignored — it is throwaway, regenerated each run). Inside the script:

1. Import the shared paths helper to get all artifact locations under `tmp/`:
   ```ts
   import { PATHS } from './audit-paths.js';
   import Database from 'better-sqlite3';
   import { readFileSync, writeFileSync } from 'fs';
   const db = new Database(PATHS.auditDb);
   const events = db.prepare("SELECT * FROM events WHERE source IN ('SOURCE_1','SOURCE_2')").all();
   db.close();
   ```
2. If you were assigned a split-source ID list, read
   `PATHS.uncheckedSlice('sistic', 'a')` (or the appropriate source/slice) and
   filter by those IDs instead.
3. Read the two Phase-1 sidecars synchronously:
   ```ts
   const recurringMap = JSON.parse(readFileSync(PATHS.isRecurring, 'utf8'));
   const occByEvent   = JSON.parse(readFileSync(PATHS.occurrences, 'utf8'));
   ```
4. Annotate each event with `is_recurring = !!recurringMap[ev.id]` and pull
   `occByEvent[ev.id] || []` when you need occurrence rows.
5. At the end, write your combined output JSON to
   `PATHS.agentResult(AGENT_ID)` — i.e. `<repo-root>/tmp/audit-result-<AGENT_ID>.json`.
   **Do NOT write to `apps/scraper/`** — the merge step only reads from `tmp/`.

Run the script with `pnpm tsx --env-file=../../.env scripts/agent-AGENT_ID.ts`
from `apps/scraper/`. Use a top-level async IIFE (`await main()` in module scope
fails under tsx's CJS transform — wrap in `async function main(){...} main()`) or
just use a module-level `await` only via the file (not via `pnpm tsx -e`).

Relevant fields per event for your verdicts:
- date/time: `start_time`, `end_time`, `raw_date_text` (audit.db) + `is_recurring` (merged from `tmp/audit-is-recurring.json`)
- occurrences: `occByEvent[event_id]` — array of `{date, start_time, end_time}` (HH:MM:SS in SGT, may be null). Empty/undefined when the event has no occurrence rows.
- category: `category` (JSON-encoded string array), `title`, `description` (audit.db)
- price: `price_min`, `price_max`, `currency`, `is_free`, `ticket_url` (audit.db)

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

For recurring events (`is_recurring = true`): verify the overall range here. The
per-session occurrence comparison is its own separate verdict (next section).

**Comparison rules — always compare in SGT, never UTC slices.** The DB stores
`start_time` as UTC ISO (e.g. `2025-07-19T01:00:00Z`). That's SGT 19 Jul 09:00.
A naïve `iso.slice(0,10)` gives `2025-07-19` (UTC date) which is the SGT date
when the SGT hour is 08:00–23:59 — but for SGT 00:00–07:59, UTC slice gives the
*previous* day. Source pages always render dates in SGT. Compare like this:

```ts
function toSGTDate(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d); // returns YYYY-MM-DD in SGT
}
const dbDate     = toSGTDate(stored_start);
const sourceDate = toSGTDate(observed_start);
const datetimeIssue = dbDate === sourceDate ? "correct" : "wrong_date";
```

Apply the same rule to occurrence dates. Past audits (2026-05-01) misjudged 11
NParks events + 1 SportsHub event as `wrong_date` purely because the audit
script sliced UTC and the correct SGT-9am storage drifted to "previous UTC day".
That's a pure measurement bug; the scrapers were correct.

**Detect & accept placeholder source dates** — some CMS-driven sources (notably
NatGallery, occasionally STB) emit JSON-LD with year-long or multi-year date
ranges as a "this is open / running" placeholder rather than a real event start.
If the JSON-LD's `endDate − startDate ≥ 365 days`, or `endDate.year ≥ 2099`, or
the JSON-LD start has SGT 00:00 with span > 1 year, treat it as a placeholder:

- Do NOT compare DB `start_time` against the raw JSON-LD `startDate`.
- Look for the next concrete session: visible "When:" / "Next session" prose, or
  a `subEvent[]` array. If the DB matches one of those, mark `correct`.
- Otherwise classify as `unverifiable` (not `wrong_date`) — the source itself
  doesn't commit to a single moment.

**VisitSG (STB) body-text dates are unreliable.** STB articles often reference
the announcement / publish date in body text (e.g. "released 14 January 2026")
that is NOT the event date. Trust order:

1. STB list-API field `eventStartDate` (already what the scraper uses).
2. The venue's JSON-LD `Event.startDate` reachable via the card's `ctaUrl`
   (Esplanade, GBTB, NatGallery, Sentosa, Kempinski, Mandai, MalayHeritage,
   STB media releases). Mirror the same allow-list the scraper uses in
   `enrichFromVenueJsonLd`.
3. Visible labelled date prose on the venue page (`Date:`, `When:`, `Schedule:`).

Never lift a bare "DD Mon YYYY" out of free body text on either the STB article
page or a venue page when (1) above already gave a date — body-text dates are
only a last resort.

Date/time classification:
- `correct` — dates match in SGT (1-day tolerance for recurring/multi-session)
- `wrong_date` — SGT date differs
- `wrong_time` — SGT date matches but time differs by > 30 min
- `unverifiable` — page has no clear date info, or returns a placeholder range
- `fetch_failed` — HTTP error
- `no_source_url` — source_url was null

---

**Occurrence verification** (only when `is_recurring = true`):

This verdict is GATED on the date/time verdict. Apply this decision tree:

1. `is_recurring = false` → `occurrence_issue = "not_recurring"`, skip the rest.
2. `is_recurring = true` AND `datetime_issue !== "correct"` → `occurrence_issue =
   "skipped_datetime_wrong"`, skip the rest. (Fix the parent first.)
3. `is_recurring = true` AND `occByEvent[event_id]` is empty/missing →
   `occurrence_issue = "occurrence_empty"`. Critical bug.
4. Otherwise: from the source page, extract the explicit per-session schedule. The
   same fetch you used for the date/time verdict is enough — re-parse it for the
   full session list, not just the first/next session.

Per-source occurrence extraction:
- **SISTIC** — the detail API's `event_date_notes` field expands EXPLICIT (full
  date+time list), RECURRING (weekday pattern + start/end window), and GROUPED
  (multiple date groups). Use the same parsing helpers as the date/time verdict.
- **Eventbrite series** — fetch the series detail or
  `https://www.eventbrite.sg/api/v3/destination/events/?event_ids={source_id}` to
  get all sessions. `recurrenceDescription` may also list explicit dates.
- **Meetup** — JSON-LD `subEvent[]` if present; otherwise the visible "Upcoming
  events" list on the group page.
- **OnePA / GBTB / SportHub / NParks** — visible schedule blocks on the detail page
  (e.g. "Every Wednesday from 1 May to 31 Aug, excluding 1 May").
- **VisitSG / NLB / NatGallery / Sentosa / Esplanade / Mandai / ActiveSG** —
  JSON-LD `subEvent[]`, recurring schedule prose, or visible date list.

Build the source-side set: `expectedSessions = [{date, start_time?, end_time?}, ...]`.
Build the DB-side set from `occByEvent[event_id]`. Compare:

- All DB dates ⊆ source dates AND all source dates ⊆ DB dates AND for matching
  dates `start_time`/`end_time` agree within ±30 min → `occurrence_correct`.
- |DB| < |source| (DB missing future sessions) → `occurrence_missing`. Note in
  detail how many sessions are missing and when they fall.
- |DB| > |source| (DB has dates the source no longer lists) → `occurrence_extra`.
- Dates align but at least one session has start_time off by > 30 min →
  `occurrence_wrong_time`.
- Source page only says "every Saturday" with no end and DB has 0–2 sessions →
  `occurrence_missing` (project ~8 weeks of sessions as the expected window).
- Source page only says "every Saturday" with no end and DB has ~8 sessions in the
  right cadence → `occurrence_correct`.
- Source page does not list explicit per-session dates and the cadence cannot be
  inferred → `occurrence_unverifiable`.
- Fetch failed → `occurrence_unverifiable` (it shares the date/time fetch — if that
  one failed the verdict is already `skipped_datetime_wrong`).

Occurrence classification (one of):
- `occurrence_correct`
- `occurrence_missing`
- `occurrence_extra`
- `occurrence_wrong_time`
- `occurrence_empty`
- `occurrence_unverifiable`
- `not_recurring`
- `skipped_datetime_wrong`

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

**Source-aware defaults — do NOT flag the following:**

The scraper applies source-aware category defaults (see `apps/scraper/src/lib/categorize.ts` —
e.g. natgallery/esplanade/sistic events default to `arts`, sportshub/kallang to `sports`,
mandai to `family`). Past audits over-flagged these because the audit's title-keyword
heuristic is naïve (e.g. "Curator Tour" matched a generic "tour"→music keyword and
flagged `arts → music` for 90 NatGallery events that were correctly `arts`). To avoid
drowning the report in noise:

- **NatGallery / Esplanade / SISTIC art venues** — `arts` is virtually always correct
  for their guided tours, exhibitions, talks, panels, gallery openings, art jams,
  curator walks. Do NOT suggest `music` for these unless the title literally says
  "concert", "live music", "DJ", "symphony", "orchestra", or names a musician.
- **NatGallery festivals tagged `["arts"]`** — accept; these are art festivals.
- **SportsHub / The Kallang sporting events tagged `["sports"]`** — accept even
  when the title contains words like "music night" or "concert" (those are typically
  half-time entertainment, not the main billing).
- **Mandai exhibits and animal experiences** — `family` is correct; do not suggest
  `music` for "Songbird Discovery" / "Pango-pup" / "Capy Celebration" types just
  because a song or animal name matches a music keyword.
- **Meetup networking / language exchange / boardgame nights / dating / casual
  social meetups** — `others` is the right home; do NOT flag stored `["others"]`
  as `category_missing` and demand `workshops`/`arts`. The 46 false positives in
  the 2026-05-01 audit were almost all from this overreach. Only flag a meetup
  event when the title clearly maps to a specific bucket (e.g. "Spec Coding
  Workshop", "Volleyball Clinic", "Toastmasters Public Speaking" → workshops;
  music gigs → music).

When in doubt, prefer `category_correct` over speculative `category_wrong`. False
positives waste reviewer time and obscure the real misses.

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
Write one combined JSON to `tmp/audit-result-AGENT_ID.json` (use
`PATHS.agentResult(AGENT_ID)` from `./audit-paths.js`):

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
  "occurrence": {
    "recurring_total": <number>,
    "correct": <number>,
    "missing": <number>,
    "extra": <number>,
    "wrong_time": <number>,
    "empty": <number>,
    "unverifiable": <number>,
    "skipped_datetime_wrong": <number>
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

      "is_recurring": <boolean>,
      "stored_occurrences": [{ "date": "YYYY-MM-DD", "start_time": "HH:MM:SS|null", "end_time": "HH:MM:SS|null" }],
      "actual_occurrences": [{ "date": "YYYY-MM-DD", "start_time": "HH:MM:SS|null", "end_time": "HH:MM:SS|null" }],
      "occurrence_issue": "occurrence_correct|occurrence_missing|occurrence_extra|occurrence_wrong_time|occurrence_empty|occurrence_unverifiable|not_recurring|skipped_datetime_wrong",
      "occurrence_detail": "<short note (e.g. 'DB has 4 sessions, source lists 12'), or null if correct/not_recurring>",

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
`results` with `datetime_issue`, `occurrence_issue`, `category_issue`, AND
`price_issue` fields. For non-recurring events, `occurrence_issue` is
`"not_recurring"` and `stored_occurrences` / `actual_occurrences` are empty arrays.
````

### Phase 3: Merge + Coverage Check

After all subagents finish, run the committed merge script. It reads every
`tmp/audit-result-*.json` (excluding the retry file) plus `tmp/audit.db`,
resolves the canonical `source` and `source_url` per event from the DB (some
agents mis-set these), tolerates both wrapped (`{results:[...]}`) and bare-array
result files, and prints any events still missing per source:

```bash
cd apps/scraper && pnpm tsx scripts/merge-audit-results.ts
# writes tmp/audit-merged.json + logs Total/Checked/Unchecked counts
```

If `Unchecked > 0`, spawn additional agents for the missing IDs before continuing.

### Phase 4: Retry Unverifiable (date/time + occurrences + price)

Events whose `datetime_issue` is `unverifiable` / `fetch_failed`, whose
`occurrence_issue` is `occurrence_unverifiable` / `occurrence_empty`, OR whose
`price_issue` is `price_unverifiable` get a single retry pass with alternative
strategies:

1. **fetch_failed**: retry the same URL after `sleep 5`
2. **SISTIC** (CSR): skip WebFetch — fetch the detail API
   (`https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`)
   and parse `event_date_notes` for date/time + the EXPLICIT/RECURRING/GROUPED
   session list for occurrences + `tickets[].price` for price
3. **No date on page**: re-fetch and look for `<script type="application/ld+json">`,
   `<meta property="og:*">`, `<time datetime="...">` and any `subEvent[]` array
4. **Eventbrite "Multiple dates"**: check `raw_date_text` in DB OR call
   `https://www.eventbrite.sg/api/v3/destination/events/?event_ids={id}` —
   the response also enumerates the full session list for the occurrence verdict
5. **Eventbrite price_unverifiable**: refetch via `extractEventbrite()` with the
   API key to recover `ticket_availability` (search-API responses often drop it)
6. **occurrence_empty for recurring**: re-confirm `is_recurring=true` against the
   source page. If the source clearly is recurring, the occurrence-generation step
   in the scraper failed — keep `occurrence_empty` and log this as a critical fix.
7. **Instagram / social URLs**: mark as `permanently_unverifiable` — no retry
8. **Cloudflare-blocked domains** (`meetup.com`, sometimes `eventbrite.com`): if the
   first fetch returned 403/503 with a Cloudflare challenge body, retrying from the
   same machine will fail again. Mark `permanently_unverifiable` immediately — do
   not waste time retrying. The scrapers themselves don't fetch these URLs (they use
   structured APIs), so the audit failure is purely audit-side and not a scraper bug.
9. **Redirect / empty**: retry with longer timeout

Use the committed helper to surface the candidate list:

```bash
cd apps/scraper && pnpm tsx scripts/list-retry-candidates.ts
# writes tmp/audit-retry-candidates.json + logs counts per (datetime/occurrence/price)
# bucket plus a per-source breakdown — feed this into the retry agent's prompt.
```

Spawn a single retry agent (its script lives at `apps/scraper/scripts/agent-retry.ts`,
gitignored). It writes `tmp/audit-result-retry.json` (must be a wrapped
object `{ agent_id, results: [...] }` for the merger to find it). Use
`PATHS.retryResult` from `./audit-paths.js` for the output path.

Merge the retry results into `tmp/audit-merged.json`:

```bash
cd apps/scraper && pnpm tsx scripts/merge-retry.ts
# overrides datetime_issue/occurrence_issue/price_issue per event when the retry
# resolved it, and logs upgrade counts.
```

Events still failing become `permanently_unverifiable` for date/time, occurrences,
and/or price.

Category verdicts do not need a retry pass (no fetching dependency).

### Phase 5: Unified Report

Generate the unified report via the committed script. It reads
`tmp/audit-merged.json`, groups by source, computes per-source accuracy for all
four verdicts (excluding unverifiable rows from each denominator), and writes to
`docs/audits/event/YYYY-MM-DD.md` (today's date is computed at runtime — no
hardcoded values):

```bash
cd apps/scraper && pnpm tsx scripts/generate-audit-report.ts
# logs the output path; ~700 lines of markdown depending on issue count.
```

The resulting report follows this structure:

```markdown
# SG Today Event Audit Report — DD Mon YYYY

**Method:** /sg-today-event-audit skill — single-pass verification of date/time +
occurrences (for recurring events) + category + price across N subagents. Date/time,
occurrence, and price unverifiable events were retried with alternative methods;
category verdicts are first-pass only. Price tolerance: ±1 SGD. Occurrence time
tolerance: ±30 min.

**Total DB events:** N active (R recurring, N-R non-recurring)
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

## Occurrence Accuracy (recurring events only)

Denominator is the recurring subset whose date/time verdict is `correct`. Events
with `skipped_datetime_wrong` are excluded — fix the parent first.

| Source | Recurring | Correct | Missing | Extra | Wrong Time | Empty | Unverifiable | Accuracy |
| ------ | --------- | ------- | ------- | ----- | ---------- | ----- | ------------ | -------- |

(One row per source with at least one recurring event. Accuracy denominator excludes
`Unverifiable`. Sort worst first.)

### Issues by Source

For each event with an occurrence problem: title (markdown link), `is_recurring`
flag, DB session count, source session count, issue type, and detail (e.g. "DB
covers 2026-05-03 → 2026-05-31 (5 sessions); source schedule extends through
2026-08-30 (18 sessions) — 13 missing"). List ALL events individually.

### Critical: occurrence_empty events (N total)

Events flagged `is_recurring=true` but with zero rows in `event_occurrences`. These
indicate occurrence-generation failures in the scraper pipeline. List individually
with the source schedule that should have been generated.

### Suggested fixes

- **Cluster of `occurrence_missing` on one source** → `parseOccurrenceText()` cap
  is hit too early for that source's schedule format, OR the recurring schedule
  prose isn't being passed to `runOccurrenceGeneration()`. Check the source's
  scraper file in `apps/scraper/src/sources/{source}.ts`.
- **`occurrence_empty` on Eventbrite / SISTIC series** → the inline DeepSeek
  fallback didn't trigger; verify `shouldGenerateOccurrences()` returns true and
  `_pendingOccurrences` is set.
- **`occurrence_extra`** → cancelled / removed sessions are not being pruned on
  upsert. Consider deleting and regenerating occurrences when the source schedule
  changes.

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

(Sources where date/time, occurrences, category, AND price all hit 100% on the verifiable subset.)

---

## Summary

- Total events: N (R recurring)
- Date/time correct: N (X%) | wrong: N | confirmed unverifiable: N
- Occurrences correct: N / R-eligible (X%) | missing: N | extra: N | wrong_time: N | empty: N | unverifiable: N | skipped (datetime wrong): N
- Category correct: N (X%) | wrong: N
- Price correct: N (X%) | missing: N | wrong: N | is_free mismatch: N | unverifiable: N
- Sources with date issues: M / total
- Sources with occurrence issues: M / sources-with-recurring
- Sources with category issues: M / total
- Sources with price issues: M / total
- Overall health: Good / Issues Found / Critical
```

### Phase 6: Suggest Fixes

Print a short summary to the terminal (full detail lives in the Markdown report). Then suggest concrete fixes:

- **Date/time errors** — usually live in `apps/scraper/src/lib/handlers/{source}.ts` or `apps/scraper/src/sources/{source}.ts`. Investigate per-source.
- **Occurrence errors** — `parseOccurrenceText()` in `apps/scraper/src/lib/occurrence-text-parser.ts` (or the per-source caller) is the first place to look for `occurrence_missing` / `occurrence_wrong_time`. For `occurrence_empty`, verify `shouldGenerateOccurrences()` in `apps/scraper/src/lib/occurrence-classifier.ts` and the `runOccurrenceGeneration()` DeepSeek fallback in `apps/scraper/src/index.ts`. The actual session generation lives in `generateOccurrences()` (`apps/scraper/src/lib/occurrence-generator.ts`); persistence is `upsertOccurrences()` in `apps/scraper/src/lib/upsert.ts`. For `occurrence_extra`, the scraper isn't pruning removed sessions — consider deleting and regenerating on schedule changes.
- **Category errors** — update keywords in `apps/scraper/src/lib/categorize.ts` per the report's "Suggested keyword updates" section.
- **Price errors** — extend the per-source price extraction in `apps/scraper/src/sources/{source}.ts` and/or add detail-page enrichment matching the patterns in `audit-prices.ts`.

After applying fixes, re-run the scraper to recalculate categories, occurrences, and prices on upsert (no DB migration needed):

```bash
cd apps/scraper && pnpm run start:local
```
