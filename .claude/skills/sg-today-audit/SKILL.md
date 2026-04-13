---
name: sg-today-audit
description: Run a full date/time accuracy audit — scrapes all sources, snapshots to SQLite, verifies events with 3 parallel subagents, and generates a report.
---

# SG Today Date/Time Accuracy Audit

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

## Phase 2: Partition Sources and Spawn 3 Subagents

Partition the sources into 3 balanced groups using greedy bin-packing: sort by event count descending, assign each source to the group with the smallest total.

Then spawn **exactly 3 Agent subagents in a single message** (all 3 tool calls in one response). Each agent receives its assigned sources and writes results to a separate JSON file.

Use this prompt template for each subagent (fill in `AGENT_ID`, `SOURCES_LIST`, and `SOURCES_JSON_ARRAY`):

````
You are audit verification agent AGENT_ID for the SG Today project.

Your task: verify the date/time accuracy of events from these sources: SOURCES_LIST.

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
1. Read the event's source_url
2. If source_url is null, mark as "no_source_url" and skip
3. Use WebFetch to fetch the source_url page content
4. For SISTIC events: the detail API at https://cms.sistic.com.sg/sistic/docroot/api/event-detail/{source_id} returns structured JSON with event_date, event_date_notes. Fetch this API instead of the web page.
5. For Eventbrite events: fetch the source_url web page and look for date elements.
6. For Meetup events: fetch the source_url web page and look for datetime elements or JSON-LD structured data.
7. For all other HTML sources: look for date/time in the page text, structured data (JSON-LD), meta tags, or visible date elements.
8. Compare stored start_time and end_time with what you extracted
9. Classify: "correct" if dates match (within 1-day tolerance for recurring/multi-session events), "wrong_date" if date differs, "wrong_time" if date matches but time differs by more than 30 minutes, "unverifiable" if page has no clear date info, "fetch_failed" if HTTP error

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

Process events in batches. For large sources (100+ events), sample up to 50 representative events rather than checking all. Prefer events with raw_date_text and source_url. Write the JSON file when done.
````

## Phase 3: Generate Report

After all 3 subagents complete, read the 3 result JSON files:

- `apps/scraper/audit-result-1.json`
- `apps/scraper/audit-result-2.json`
- `apps/scraper/audit-result-3.json`

Merge the results and generate a Markdown report at `docs/audit/date-accuracy-report-YYYY-MM-DD.md` (use today's date).

### Report Format

Use this structure (reference: `docs/audit/date-accuracy-report-2026-04-12.md`):

```markdown
# Event Date/Time Accuracy Report — DD Mon YYYY

**Method:** /sg-today-audit skill — scrapers ran full pipeline, 3 subagents
verified each event's source URL against DB stored values.
**Total DB events:** N active
**Events verified:** N (N correct, N wrong, N unverifiable)

---

## Overall Accuracy

| Source | DB Count | Verified | Correct | Wrong Date | Wrong Time | Unverifiable | Accuracy |
| ------ | -------- | -------- | ------- | ---------- | ---------- | ------------ | -------- |

(one row per source, sorted by accuracy ascending — worst first)

---

## Issues by Source

(For each source with errors: heading with source name + error count + error rate.
Group wrong events by common root cause patterns.
Within each group, show a table with: Title (as link to source_url), DB start_time, Actual start, Error detail.)

---

## Sources with 100% Accuracy

| Source | Verified | Notes |
| ------ | -------- | ----- |

---

## Summary Statistics

- Total events: N
- Verified: N (X%)
- Correct: N (X%)
- Wrong date: N
- Wrong time: N
- Unverifiable: N
- Sources with issues: N/15
```
