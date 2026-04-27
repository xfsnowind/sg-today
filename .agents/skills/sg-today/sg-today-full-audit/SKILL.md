---
name: sg-today-full-audit
description: Run the combined SG Today data-quality audit — date/time accuracy AND category accuracy in a single iteration over every event. Use when the user wants a comprehensive health check, says "run all audits", "full audit", "check everything", or wants to verify the entire system after major changes.
---

# SG Today — Full Audit

Runs date/time accuracy and category accuracy checks together in a single pass: each event is verified against its source URL **and** its category is judged in the same subagent iteration. Avoids scanning every event twice.

> **Warning:** This skill uses AI subagents extensively and consumes significant tokens. Subagents fetch hundreds of source URLs in parallel and additionally judge each event's category. Expect 10–20 minutes of runtime.

## Audit Components

| Audit | What it checks |
|-------|----------------|
| **Date/Time Accuracy** | Scrapes all sources, verifies every event's date/time against source URLs (see `/sg-today-date-time-audit` for full per-source verification rules) |
| **Category Accuracy** | Verifies every event's stored category array matches what the title + description + pricing imply (see `/sg-today-category-audit` for category rules) |

E2E frontend tests are **not** part of this skill — run `/sg-today-e2e-audit` separately when needed.

## Workflow

### Phase 1: Scrape + Snapshot

Run the audit pipeline to scrape all sources and snapshot active events into SQLite:

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper audit
```

Wait for completion. Confirm `apps/scraper/audit.db` exists and has events. Read the per-source counts to plan subagent partitioning:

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

**Goal:** every event in `audit.db` is checked once, and that single check produces BOTH a date/time verdict AND a category verdict.

#### Valid Categories

| Category | Description |
|----------|-------------|
| music | Concerts, live music, DJ sets, comedy shows, musicals |
| arts | Exhibitions, galleries, theatre, heritage tours, book clubs, film |
| food | Food festivals, dining, cooking classes, pub crawls |
| sports | Running, yoga, fitness, martial arts, tai chi, esports |
| family | Kids events, storytelling, playground, toddler activities |
| workshops | Workshops, seminars, conferences, craft sessions, courses |
| free | Event is free (`is_free=true` or both `price_min` and `price_max` are null) |
| others | Fallback — no specific category fits |

An event can have multiple categories (e.g. `["workshops", "family", "free"]`).

#### Partitioning

Target **~150–200 events per agent**:
- `num_agents = ceil(total_events / 175)` (minimum 3, no maximum)
- Use greedy bin-packing across sources: sort sources by event count desc, assign each to the bin with the smallest current total.
- If a single source exceeds 200 events (e.g. nlb 300+), split its event IDs across multiple agents. Write the IDs to `apps/scraper/unchecked-{source}-{a|b|...}.json` so each agent reads only its assigned IDs.

#### Spawn all subagents in a single message

Each agent gets its event slice and writes one combined output JSON. Use this prompt template (fill in `AGENT_ID`, `SOURCES_LIST`, `SOURCES_SQL_LIST`, `SOURCES_JSON_ARRAY`):

````
You are full-audit agent AGENT_ID for the SG Today project.

Your task: for EVERY event assigned to you, produce BOTH (a) a date/time verdict
against the source URL, AND (b) a category verdict against the event's content.
Do this in a single pass — fetch each source URL once, then judge both fields.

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

(If you were assigned a split-source ID list, read `unchecked-{source}-{slice}.json` and
filter by those IDs instead.)

---

**For each event, do this once:**

1. If `source_url` is null → date verdict = `no_source_url`. Still produce a category verdict from title + description + pricing.

2. Otherwise apply the source-specific date/time verification strategy:

   - **SISTIC** — WebFetch returns CSR shell. Extract the alias from `source_url` and fetch:
     `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`
     Parse `event_date_notes` (EXPLICIT date+time list / RECURRING weekday pattern /
     GROUPED date groups) and compare with stored `start_time`/`end_time`. Also sanity-check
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

3. **Category verdict** — judge the stored `categories` array using:
   - The event title (primary signal)
   - The event description (secondary; may be null)
   - `is_free` / `price_min` / `price_max` for the `free` flag
   - Any extra context discovered while fetching the source URL (e.g. the source page
     reveals the event is actually a comedy show, not a generic "others")

   Common-sense rules:
   - "Stretch Band Workout" → sports, not music
   - "Comedy Show" → music or arts, not others
   - "Book Club" → arts, not others
   - `free` is correct only if the event is genuinely free (`is_free=true` or both
     `price_min` and `price_max` are null)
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

**Rate limiting:** process events in batches of 10. Run `sleep 2` between batches.
Never exceed 1 request per second to the same domain.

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
      "category_reason": "<brief explanation, or null if correct>"
    }
  ]
}
```

Process ALL assigned events — no sampling, no caps. Every event must appear once in
`results` with both a `datetime_issue` and a `category_issue` field.
````

### Phase 3: Merge + Coverage Check

After all subagents finish, read every `apps/scraper/audit-result-*.json`. Use the audit DB as the source of truth for the `source` field (some agents mis-set it):

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm tsx -e "
import { readFileSync, readdirSync } from 'fs';
import Database from 'better-sqlite3';

const db = new Database('audit.db');
const allEvents = db.prepare('SELECT id, source FROM events').all();
const sourceMap = new Map(allEvents.map(e => [e.id, e.source]));
db.close();

const files = readdirSync('.').filter(f => f.startsWith('audit-result-') && f.endsWith('.json')).sort();
const resultMap = new Map();
for (const f of files) {
  const data = JSON.parse(readFileSync(f, 'utf8'));
  for (const r of data.results) {
    const src = r.source || sourceMap.get(r.event_id) || 'unknown';
    resultMap.set(r.event_id, { ...r, source: src });
  }
}

const unchecked = allEvents.filter(e => !resultMap.has(e.id));
console.log('Total DB:', allEvents.length, 'Checked:', resultMap.size, 'Unchecked:', unchecked.length);
"
```

If `unchecked > 0`, spawn additional agents for the missing IDs before generating the report.

### Phase 4: Retry Unverifiable (date/time only)

Events whose `datetime_issue` is `unverifiable` or `fetch_failed` get a single retry pass with alternative strategies (delay-and-retry, SISTIC detail API, JSON-LD/meta-tag re-scan, Eventbrite API fallback, mark Instagram/social URLs as permanently unverifiable). Write `audit-result-retry.json` and merge into the main results — events still failing become `confirmed_unverifiable`. See `/sg-today-date-time-audit` Phase 4 for the retry agent prompt.

Category verdicts do not need a retry pass (no fetching dependency).

### Phase 5: Unified Report

Generate `docs/audit/full-audit-report-YYYY-MM-DD.md` (use today's date):

```markdown
# SG Today Full Audit Report — DD Mon YYYY

**Method:** /sg-today-full-audit skill — single-pass verification of date/time AND
category accuracy across N subagents. Date/time unverifiable events were retried with
alternative methods; category verdicts are first-pass only.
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
summarize with "N more".)

### Confirmed Unverifiable Events (N total)

(Events that failed both the initial pass AND the retry. List individually with what
was tried on each attempt.)

---

## Category Accuracy

- Total events: N
- Correct categories: N (X%)
- Wrong: N

### Wrong Categories

Group by issue type:
- **Missing category** — stored as `["others"]` but a specific category fits
- **Wrong category** — has a specific tag but it's wrong
- **Wrong `free`** — marked free with prices, or paid but should be free

For each group: a table with title (markdown link to source_url),
current → suggested category, and reason.

### Suggested keyword updates

If patterns emerge (e.g. "many comedy shows tagged `others`"), suggest concrete
additions to `apps/scraper/src/lib/categorize.ts`.

---

## Summary

- Total events: N
- Date/time correct: N (X%) | wrong: N | confirmed unverifiable: N
- Category correct: N (X%) | wrong: N
- Overall health: Good / Issues Found / Critical
```

### Phase 6: Suggest Fixes

If category errors cluster around specific keywords, recommend updating
`apps/scraper/src/lib/categorize.ts` and re-running the scraper:

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper start:local
```

For date/time errors, fixes typically live in `apps/scraper/src/lib/handlers/{source}.ts`
or `apps/scraper/src/sources/{source}.ts` — investigate per-source.
