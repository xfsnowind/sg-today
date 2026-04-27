---
name: sg-today-date-time-audit
description: Run a full date/time accuracy audit — scrapes all sources, snapshots to SQLite, verifies ALL events (100% coverage) with parallel subagents, and generates a report.
---

# SG Today Date/Time Accuracy Audit

> **Warning:** This is the most token-intensive skill. It spawns multiple AI subagents that fetch and verify every event's source URL (1000+ events). Expect significant token usage and 10-20 minutes of runtime.

Run a full audit of event date/time accuracy across all sources.

## Phase 1: Scrape + Snapshot

Run the audit script to scrape all sources and export active events to SQLite:

```bash
cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper audit
```

Wait for this to complete. Confirm `apps/scraper/audit.db` exists and has events.

Then read the SQLite stats to plan subagent groups:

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

## Phase 2: Verify ALL Events

**Goal:** Verify every event in the database — no sampling. Every event must be checked.

### Partitioning Strategy

Sources fall into verification methods based on how their data is best accessed:

1. **SISTIC** — CSR website, WebFetch returns empty. Use the **detail API** (`cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`) to fetch `event_date_notes`. Three formats exist:
   - **EXPLICIT:** Individual date+time list (e.g., `"Wed, 15 Apr 2026 4PM - 5.30PM"`) — parse each line as an occurrence
   - **RECURRING:** Weekday pattern (e.g., `"Every Saturdays : 2PM - 3PM"`, `"Tue - Fri: 7.30pm"`) — extract weekdays + times, generate occurrences within `event_date` range
   - **GROUPED:** Date groups (e.g., `"Sun, 5 Apr & 26 Apr : 2PM - 5PM"`) — expand grouped dates into occurrences
   - Also compare `raw_date_text` against stored `start_time`/`end_time` as consistency check
2. **WebFetch sources** — fetch source_url and extract dates from HTML/JSON-LD/meta tags:
   nlb, eventbrite, meetup, nparks, onepa, gbtb, natgallery, sportshub, sentosa, esplanade, mandai, activesg
3. **Date-only sources** — VisitSG stores midnight UTC with no time component. Verify the date via WebFetch and classify time as "no_time_on_page" (expected).

**Recurring event verification:** All sources use the same three text formats for schedules (EXPLICIT date+time lists, RECURRING weekday patterns, GROUPED date groups). The unified parser `occurrence-text-parser.ts` handles all of these. For audit verification:
- If event has `is_recurring = true`: verify individual occurrence dates match the source's schedule, not just the overall range
- If event has `is_recurring = true` but no occurrences in `event_occurrences` table: the parser failed and DeepSeek fallback should have run — flag as needing investigation
- Use `shouldGenerateOccurrences()` patterns (spec Section 2) to detect recurring events that weren't flagged

Reference: `docs/superpowers/specs/2026-04-18-recurring-events-design.md` for full classification rules, `event_date_notes` format details, and all 50 SISTIC + 11 other-source test data.

### Spawning Subagents

Target **~150–200 events per agent**. Calculate the number of agents needed:

- `num_agents = ceil(total_events / 175)`
- Minimum 3 agents, no maximum

**For large sources (300+ events like NLB), split them across multiple agents.** Write the event ID lists to temporary JSON files (e.g. `unchecked-nlb-a.json`, `unchecked-nlb-b.json`) so each agent reads only its assigned batch from the DB by ID.

Partition sources into balanced groups using greedy bin-packing: sort by event count descending, assign each source to the group with the smallest total. If a single source exceeds 200 events, split it across 2+ agents.

Spawn **all subagents in a single message** (all tool calls in one response). Each agent receives its assigned sources (or event ID list for split sources) and writes results to a separate JSON file (`audit-result-1.json`, `audit-result-2.json`, etc.).

### Rate Limiting

For sources with many events requiring WebFetch (e.g. nlb 300+, eventbrite 100+, meetup 80+), agents must pace their requests:

- **Batch size:** Fetch 10 events, then pause briefly (use a shell `sleep 2` between batches)
- **Per-domain:** No more than 1 request per second to the same domain
- This prevents HTTP 429 (rate limit) errors and avoids getting blocked by source websites

### Subagent Prompt Template

Use this prompt template for each subagent (fill in `AGENT_ID`, `SOURCES_LIST`, and `SOURCES_JSON_ARRAY`):

````
You are audit verification agent AGENT_ID for the SG Today project.

Your task: verify the date/time accuracy of ALL events from these sources: SOURCES_LIST.

**Setup:**
Read the SQLite database at /Users/huili/Projects/sg-today/apps/scraper/audit.db to get events for your assigned sources. Use this command:

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm tsx -e "
import Database from 'better-sqlite3';
const db = new Database('audit.db');
const events = db.prepare(\"SELECT * FROM events WHERE source IN (SOURCES_SQL_LIST)\").all();
console.log(JSON.stringify(events));
db.close();
"
```

**For each event:**
1. Read the event's source_url and source
2. If source_url is null, mark as "no_source_url" and skip
3. Apply source-specific verification strategy:

   **SISTIC events:** WebFetch will fail (CSR site). Instead:
   a. Extract the event alias from source_url (e.g., `lite_djworkshop28jan` from `https://www.sistic.com.sg/events/lite_djworkshop28jan`)
   b. Fetch the detail API: `https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`
   c. Parse `event_date_notes` to extract actual session dates and times:
      - EXPLICIT format: individual date+time per `<p>` tag (e.g., `"Wed, 15 Apr 2026 4PM - 5.30PM"`)
      - RECURRING format: weekday + time pattern (e.g., `"Every Saturdays : 2PM - 3PM"`)
      - GROUPED format: date groups with shared times (e.g., `"Sun, 5 Apr & 26 Apr : 2PM - 5PM"`)
   d. Compare stored `start_time` against the parsed session dates
   e. Also compare `raw_date_text` against stored dates as consistency check

   **Eventbrite events:** Fetch the source_url web page and look for date elements. For series/recurring events (has `recurrenceDescription` or "Every" pattern), extract the schedule text and verify against the same three formats used by the unified parser (EXPLICIT/RECURRING/GROUPED).

   **Meetup events:** Fetch the source_url web page and look for datetime elements or JSON-LD structured data. Check for `recurrenceDescription` (e.g., "Every 2nd Friday of the month") — same RECURRING format as unified parser.

   **OnePA events:** Fetch source_url detail page. Look for "Date & Time" section with patterns like "Every Wednesday", "Last Friday of the month", "Excluding 1 May", "Mon-Fri 6:30pm, Sat 10am" — same RECURRING format as unified parser.

   **GBTB events:** Fetch source_url. Look for schedule spans with patterns like "Every Sat & Sun" — same RECURRING format.

   **SportHub events:** Fetch source_url detail page. Look for per-day "DOORS OPEN" / "Event Time" sections. Multi-day events may have different times per day — same EXPLICIT format (date+time per session).

   **VisitSG events:** Date-only storage (midnight UTC). Verify the date via WebFetch and classify time as "no_time_on_page" (expected).

   **All other HTML sources** (nlb, natgallery, sentosa, esplanade, mandai, activesg): Look for date/time in the page text, structured data (JSON-LD), meta tags, or visible date elements.

4. Compare stored start_time and end_time with what you extracted
5. For recurring/periodic events (identified by `is_recurring` flag, `event_occurrences` table, or schedule patterns in source text): verify that individual occurrence dates match the source's actual schedule — not just the overall date range. Check if `event_occurrences` entries exist and are accurate.
6. Classify: "correct" if dates match (within 1-day tolerance for recurring/multi-session events), "wrong_date" if date differs, "wrong_time" if date matches but time differs by more than 30 minutes, "unverifiable" if page has no clear date info, "fetch_failed" if HTTP error

**Rate limiting:** Process events in batches of 10. After each batch of WebFetch calls, run `sleep 2` to avoid rate limiting. Never make more than 1 request per second to the same domain.

**Output:**
Write a JSON file to /Users/huili/Projects/sg-today/apps/scraper/audit-result-AGENT_ID.json with this format:
```json
{
  "agent_id": AGENT_ID,
  "sources": SOURCES_JSON_ARRAY,
  "completed_at": "<ISO timestamp>",
  "total_checked": <number>,
  "total_correct": <number>,
  "total_wrong": <number>,
  "total_unverifiable": <number>,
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
      "is_correct": true/false,
      "issue": "correct|wrong_date|wrong_time|unverifiable|no_source_url|fetch_failed",
      "detail": "<explanation of what's wrong, or null if correct>"
    }
  ]
}
```

Process ALL events — do not sample or cap. Every event assigned to you must appear in the results. Write the JSON file when done.
````

## Phase 3: Merge Results and Generate Report

After all subagents complete, read all result JSON files (`apps/scraper/audit-result-*.json`).

### Merge with Source Resolution

Some agents may not set the `source` field correctly. Use the audit DB as the source of truth:

```bash
cd /Users/huili/Projects/sg-today/apps/scraper && pnpm tsx -e "
import { readFileSync, readdirSync } from 'fs';
import Database from 'better-sqlite3';

// Build source lookup from DB
const db = new Database('audit.db');
const allEvents = db.prepare('SELECT id, source FROM events').all();
const sourceMap = new Map();
for (const e of allEvents) sourceMap.set(e.id, e.source);
db.close();

// Load all result files, later files override earlier (dedup by event_id)
const files = readdirSync('.').filter(f => f.startsWith('audit-result-') && f.endsWith('.json')).sort();
const resultMap = new Map();
for (const f of files) {
  const data = JSON.parse(readFileSync(f, 'utf8'));
  for (const r of data.results) {
    const src = r.source || sourceMap.get(r.event_id) || 'unknown';
    resultMap.set(r.event_id, { ...r, source: src });
  }
}

// Verify 100% coverage
const unchecked = allEvents.filter(e => !resultMap.has(e.id));
console.log('Total DB:', allEvents.length, 'Checked:', resultMap.size, 'Unchecked:', unchecked.length);
// Aggregate by source...
"
```

**If unchecked > 0:** Spawn additional agents for the missing events before generating the report.

## Phase 4: Retry Unverifiable Events

Events classified as "unverifiable" or "fetch_failed" in Phase 3 get a second chance. The goal is to reduce false "unverifiable" counts by trying alternative verification approaches.

### Why retry?

First-pass failures are often transient (HTTP timeouts, rate-limited responses) or caused by using the wrong verification method (e.g. WebFetch on a CSR page when raw_date_text was available). A dedicated retry pass with alternative strategies can resolve many of these.

### Collect unverifiable events

After the Phase 3 merge, extract all events with `issue` in `["unverifiable", "fetch_failed", "parse_unclear", "no_source_url"]` from the merged results. Group them by failure reason to plan retry strategies.

### Retry strategies by failure type

The retry agent should try these alternatives **in order**, stopping at the first success:

1. **fetch_failed (HTTP error):** Retry the same URL after a 5-second delay. Transient 4xx/5xx errors often resolve on retry.
2. **CSR page (SISTIC):** Skip WebFetch. Instead fetch the **SISTIC detail API** (`https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`) and parse `event_date_notes` for session dates/times (EXPLICIT, RECURRING, or GROUPED format). Also check `raw_date_text` consistency.
3. **No date on page:** Try searching the page for JSON-LD `<script type="application/ld+json">`, Open Graph `meta[property="og:*"]` tags, or `<time datetime="...">` elements that may have been missed on first pass.
4. **Recurring/multi-date page (Eventbrite "Multiple dates"):** Look for the Eventbrite API endpoint pattern `https://www.eventbrite.sg/api/v3/destination/events/?event_ids=EVENT_ID` or check if the `raw_date_text` field in the DB contains usable date info.
5. **Instagram/social media URLs:** These are inherently unverifiable — skip retry, confirm as permanently unverifiable.
6. **Redirect/empty page:** Try fetching with `followRedirects: true` and a longer timeout.

### Spawn retry agent

Spawn a single retry agent with all unverifiable events. The agent writes `audit-result-retry.json`.

Use this prompt template:

```
You are the retry verification agent for the SG Today audit.

Your task: re-verify events that failed verification on the first pass. Try alternative methods before giving up.

Events to retry (JSON): EVENTS_JSON

For each event, try these strategies in order until one works:
1. If previous issue was "fetch_failed": retry the same URL after `sleep 5`
2. If source is "sistic": fetch the SISTIC detail API (`https://cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}`) and parse `event_date_notes` for session dates/times (EXPLICIT, RECURRING, or GROUPED format). Also check `raw_date_text` in DB for consistency.
3. If page had no dates: re-fetch and specifically look for JSON-LD, og:tags, <time> elements
4. If Eventbrite "Multiple dates": check raw_date_text in DB, or try Eventbrite API pattern
5. If URL is Instagram/social media: mark as "permanently_unverifiable"
6. If redirect/empty: retry with longer timeout

Classify results as:
- "correct" / "wrong_date" / "wrong_time" — if retry succeeded
- "confirmed_unverifiable" — if both attempts failed (explain what was tried)

Write to /Users/huili/Projects/sg-today/apps/scraper/audit-result-retry.json
```

### Merge retry results

After the retry agent completes, merge `audit-result-retry.json` into the main results. Events that were reclassified (unverifiable → correct/wrong) update the totals. Events still unverifiable get `"confirmed_unverifiable"` status — meaning they failed verification on two independent attempts.

### Generate Report

Generate a Markdown report at `docs/audit/date-accuracy-report-YYYY-MM-DD.md` (use today's date).

### Report Format

Use this structure (reference: `docs/audit/date-accuracy-report-2026-04-17.md`):

```markdown
# Event Date/Time Accuracy Report — DD Mon YYYY

**Method:** /sg-today-date-time-audit skill — scrapers ran full pipeline, N subagents
verified each event's source URL against DB stored values. SISTIC verified
via raw_date_text internal consistency check; VisitSG verified via WebFetch (date-only).
Events classified as unverifiable were retried with alternative methods (raw_date_text
fallback, retry with delay, JSON-LD/meta tag extraction). Only events that failed
both attempts are reported as "confirmed unverifiable".
**Total DB events:** N active
**Events verified:** N/N — 100% coverage (N correct, N wrong, N confirmed unverifiable)

---

## Overall Accuracy

| Source | DB Count | Verified | Correct | Wrong Date | Wrong Time | Unverifiable | Accuracy |
| ------ | -------- | -------- | ------- | ---------- | ---------- | ------------ | -------- |

(one row per source, sorted by accuracy ascending — worst first)

---

## Issues by Source

(For each source with errors: heading with source name + error count + error rate.
Group wrong events by common root cause patterns.
Within each group, show a table with: Title as a markdown link to source_url (e.g. `[Event Name](https://source.url/path)`), DB start_time, Actual start, Error detail.
IMPORTANT: List ALL wrong and unverifiable events individually — never summarize with "N more" or similar shorthand. Every title MUST be a clickable markdown link to its source_url.)

---

## Sources with 100% Accuracy

| Source | Verified | Notes |
| ------ | -------- | ----- |

---

## Confirmed Unverifiable Events (N total)

(These events failed verification on BOTH the initial pass AND the retry pass.
For each source: heading with source name + count + reason category.
List ALL confirmed unverifiable events individually in a table. Every title MUST be a clickable markdown link to its source_url.
Include: what was tried on each attempt, and why both failed — e.g. "Attempt 1: WebFetch returned CSR shell. Attempt 2: raw_date_text check — empty raw_date_text".)

---

## Summary Statistics

- Total events: N
- Verified: N (X%)
- Correct: N (X%)
- Wrong date: N
- Wrong time: N
- Unverifiable: N
- Sources with issues: N/14
```
