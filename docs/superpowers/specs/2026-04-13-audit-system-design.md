# Audit System Design — Date/Time Accuracy Verification

**Date:** 2026-04-13
**Status:** Approved

## Goal

Build a reusable audit system that scrapes all event sources, snapshots results to a local SQLite database, then uses 3 parallel Claude Code subagents to verify every event's date/time accuracy against its source URL. Produces a Markdown report grouped by source with statistics and error details.

## Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Test database | SQLite local file (`audit.db`) | Zero cost, fully isolated, no production impact |
| Entry point | Claude Code skill (`/sg-today-audit`) | Subagents need Claude AI to understand diverse page formats |
| Isolation strategy | Snapshot mode | Run scrapers normally (write Supabase), then export to SQLite. Zero changes to existing scraper code |

## Architecture

```
/sg-today-audit command
  │
  ├── Phase 1: Scrape + Snapshot (automated script)
  │   ├── Run all 15 scrapers (existing pipeline, including DeepSeek)
  │   ├── Run dedup + validation + auto-fix
  │   └── Export active events → SQLite (audit.db)
  │
  ├── Phase 2: Verify (3 parallel Claude subagents)
  │   ├── Agent 1: source group A
  │   ├── Agent 2: source group B
  │   └── Agent 3: source group C
  │   Each agent:
  │     → Read assigned events from SQLite
  │     → Fetch each event's source_url (WebFetch)
  │     → Extract actual date/time from page
  │     → Compare with DB stored values
  │     → Write JSON result file
  │
  └── Phase 3: Report generation
      ├── Merge 3 agent JSON results
      ├── Compute per-source statistics
      └── Output → docs/audit/date-accuracy-report-YYYY-MM-DD.md
```

## New Files

| File | Purpose |
|------|---------|
| `apps/scraper/src/audit.ts` | Phase 1 entry: run scrapers + export to SQLite |
| `apps/scraper/src/lib/audit/audit-db.ts` | SQLite operations: init, clear, import, query |
| `.agents/skills/sg-today/sg-today-audit/SKILL.md` | Claude Code skill: orchestrate all 3 phases |

## Phase 1: Scrape + Snapshot Script

### `apps/scraper/src/audit.ts`

Entry: `pnpm tsx --env-file=../../.env src/audit.ts`

Steps:
1. Initialize SQLite at `apps/scraper/audit.db` (create or clear)
2. Run `runSlowScrapers()` — 11 HTML-heavy scrapers in parallel
3. Run `runFastScrapers()` — 4 API scrapers in parallel
4. Run `dedup()` — cross-source deduplication
5. Run `runValidationAndAutoFix()` — validate + DeepSeek auto-fix
5b. Run `runCategoryFixStep()` — DeepSeek-powered category correction for suspicious events
6. Query all active events from Supabase (`status = 'active'`)
7. Insert into SQLite `events` table
8. Print summary: total events, per-source counts
9. Exit with code 0 on success, 1 on failure

### `apps/scraper/src/lib/audit/audit-db.ts`

Dependency: `better-sqlite3`

#### SQLite Schema

```sql
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_url TEXT,
  start_time TEXT NOT NULL,
  end_time TEXT,
  raw_date_text TEXT,
  review_status TEXT,
  category TEXT,          -- JSON array as string
  is_free INTEGER,
  is_sold_out INTEGER,
  image_url TEXT,
  description TEXT
);

CREATE TABLE IF NOT EXISTS verification_results (
  event_id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  stored_start TEXT,
  stored_end TEXT,
  actual_start TEXT,
  actual_end TEXT,
  is_correct INTEGER NOT NULL,  -- 0 or 1
  issue TEXT,                    -- wrong_date | wrong_time | unverifiable | no_source_url | fetch_failed
  detail TEXT,
  verified_by TEXT              -- agent_1 | agent_2 | agent_3
);
```

#### Exported Functions

```typescript
export function initAuditDb(dbPath: string): Database
export function clearAuditDb(db: Database): void
export function importEvents(db: Database, events: SupabaseEvent[]): number
export function getEventsBySource(db: Database, source: string): AuditEvent[]
export function getAllSources(db: Database): { source: string; count: number }[]
export function saveVerificationResult(db: Database, result: VerificationResult): void
export function getVerificationResults(db: Database): VerificationResult[]
```

## Phase 2: Subagent Verification

### Skill Orchestration (`.agents/skills/sg-today/sg-today-audit/SKILL.md`)

The skill instructs Claude to:

1. Run Phase 1 script via Bash, wait for completion
2. Read SQLite to get per-source event counts
3. Partition sources into 3 balanced groups using greedy bin-packing:
   - Sort sources by event count descending
   - Assign each source to the group with the smallest total
4. Spawn 3 Agent subagents in parallel (single message, 3 Agent tool calls)
5. Wait for all 3 to complete
6. Read the 3 result JSON files
7. Merge and generate final report

### Subagent Grouping

Greedy bin-packing by event count. Example from last audit:

| Agent | Sources | ~Events |
|-------|---------|---------|
| 1 | sistic, activesg | ~320 |
| 2 | nlb, meetup, nparks, sentosa | ~320 |
| 3 | eventbrite, onepa, gbtb, visitsg, natgallery, esplanade, sportshub, mandai | ~340 |

### Per-Agent Verification Logic

Each subagent receives a prompt with:
- List of assigned sources
- Path to `audit.db`
- Path for output JSON file (`apps/scraper/audit-result-{1,2,3}.json`)

For each event in its assigned sources:

1. Read `source_url` from SQLite
2. If `source_url` is null → mark `no_source_url`, skip
3. Fetch `source_url` via WebFetch tool
4. For API sources (sistic, eventbrite, meetup): call the source API directly for structured data
5. For HTML sources: extract date/time text from page content
6. Compare:
   - `stored_start` vs `actual_start` (date portion and time portion separately)
   - `stored_end` vs `actual_end`
7. Classify result:
   - `correct` — dates and times match (within 1-day tolerance for recurring events)
   - `wrong_date` — date differs
   - `wrong_time` — date matches but time differs
   - `unverifiable` — page doesn't contain clear date info
   - `fetch_failed` — HTTP error or timeout
8. Write result to JSON file

### Result JSON Format

```json
{
  "agent_id": 1,
  "sources": ["sistic", "activesg"],
  "completed_at": "2026-04-13T15:30:00+08:00",
  "total_checked": 325,
  "total_correct": 260,
  "total_wrong": 57,
  "total_unverifiable": 8,
  "results": [
    {
      "event_id": "uuid",
      "title": "Event Name",
      "source": "sistic",
      "source_url": "https://...",
      "stored_start": "2026-04-12T14:00:00+08:00",
      "stored_end": "2026-04-12T16:00:00+08:00",
      "actual_start": "2026-04-26T14:00:00+08:00",
      "actual_end": "2026-04-26T16:00:00+08:00",
      "is_correct": false,
      "issue": "wrong_date",
      "detail": "DB stores Apr 12 (today fallback), actual next session is Apr 26"
    }
  ]
}
```

## Phase 3: Report Generation

### Output Path

```
docs/audit/date-accuracy-report-YYYY-MM-DD.md
```

### Report Structure

```markdown
# Event Date/Time Accuracy Report — DD Mon YYYY

**Method:** /sg-today-audit skill — scrapers ran full pipeline, 3 subagents
verified each event's source URL against DB stored values.
**Total DB events:** N active
**Events verified:** N (N correct, N wrong, N unverifiable)

---

## Overall Accuracy

| Source | DB Count | Verified | Correct | Wrong Date | Wrong Time | Unverifiable | Accuracy |
|--------|----------|----------|---------|------------|------------|--------------|----------|
| sistic | 313      | 310      | 240     | 60         | 2          | 8            | 77.4%    |
| ...    |          |          |         |            |            |              |          |

---

## Issues by Source

### source_name — N wrong (N% error rate)

#### Root Cause 1: [description] — N events

| Title | DB start_time | Actual start | Error |
|-------|---------------|--------------|-------|
| [Event Name](url) | 2026-04-12 | 2026-04-26 | detail |

---

## Sources with 100% Accuracy

| Source | Notes |
|--------|-------|
| nparks | ... |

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

### Report Generation Logic

1. Read all 3 result JSON files
2. Aggregate per-source statistics (correct, wrong_date, wrong_time, unverifiable, fetch_failed)
3. Compute accuracy percentages
4. Group wrong events by source, then by root cause pattern (subagents provide `detail` field)
5. Sort sources: worst accuracy first in issues section
6. List 100%-accurate sources separately
7. Write Markdown file

## Dependencies

New npm dependency for `apps/scraper`:

```
better-sqlite3    # Synchronous SQLite3 driver
@types/better-sqlite3  # TypeScript types (devDependency)
```

## Package.json Script Addition

```json
{
  "audit": "tsx --env-file=../../.env src/audit.ts"
}
```

## Files Modified

| File | Change |
|------|--------|
| `apps/scraper/package.json` | Add `better-sqlite3` dependency, `audit` script |
| `.gitignore` | Add `audit.db`, `audit-result-*.json` |

## Not In Scope

- Modifying existing scraper source files
- Modifying `upsert.ts` or `runner.ts`
- Writing to production Supabase from the audit process
- Automated fix application (audit is read-only verification)
