# Self-Healing Date/Time Extraction System

**Date:** 2026-04-06  
**Updated:** 2026-04-15  
**Status:** Fully Operational

**Implementation Plans:**
- `docs/plans/2026-04-07-self-healing-datetime.md` — Tasks 1-13 COMPLETE
- `docs/plans/2026-04-08-handler-chain-refactor.md` — ALL TASKS COMPLETE

**Current Capabilities:**
- DB rules in `date_format_rules` table with `UNIQUE(source, pattern_name)` constraint (no duplicates); RLS enabled (public read, service_role write)
- `saveRule()` uses upsert — re-running scrapers never creates duplicate rules
- DeepSeek integrated into 3 scrapers (SISTIC, Eventbrite, OnePA) as fallback for arbitrary formats
- 10 source-specific handlers in lib/handlers/ (sistic, sportshub, gbtb, nparks, onepa, mandai, sentosa, esplanade, natgallery, stb)
- `extractDateTime()` in date-handler.ts called by 5 scrapers (GBTB, NParks, NatGallery, SportsHub, SISTIC) as primary extraction path; `scheduleToISO()` converts ScheduleResult → ISO timestamps
- `parseISODateTime()` in date-utils.ts — Layer 0 fast path for ISO-format raw_date_text; converts non-SGT timezones to SGT
- Shared `parseDateRangeString()` in date-utils.ts for common DD Mon YYYY range patterns
- Admin review page: inline accordion (single-expand), `?filter=` URL state sync
- Admin runs page `/admin/runs` — lists all scraper runs with extraction report per run; source filter; expandable failed event list with clickable links; "Run AI Fix" manual button; same-source runs within a session merged into one card (×N badge)
- Main page: `?category=` and `?date=` URL state sync
- Email digest via Resend after each scrape run
- Feedback page `/feedback` — public form with file/image attachments; sends email to admin via Resend
- 1247 scraper unit tests + 295 web tests (100% line coverage)
- OnePA detail page enrichment for recurring events: `parseRecurringWithMonthRange()` parses "Every Thursday, April to June 2026 | 7:30 PM - 8:30 PM"
- `categorizeEvent()` — multi-layer matching: word-boundary keywords, EXTRA_PATTERNS (complex regex), TITLE_ONLY_KEYWORDS (title-only for generic words like `walk`/`run`), FALSE_POSITIVE_PHRASES, source-aware defaults (gbtb/natgallery→arts, sistic/sportshub tour/live→music), description price detection. No-keyword events default to "others"; no-price events automatically get "free"
- `runCategoryFix()` in `category-fix.ts` — DeepSeek-powered post-scrape category correction for suspicious events (batches of 20). Reduced "others" by 48%
- Categories: music, arts, food, sports, family, workshops, others. Category accuracy: 92.7%
- "Free Events" badge uses: `is_free=true OR (price_min IS NULL AND price_max IS NULL)`
- Meetup scraper categorizes with truncated description (same 500 chars stored in DB)
- Validation/auto-fix phase logs per-event progress
- Audit script: `src/scripts/audit-rules.ts` — re-runs extraction on all DB events, generates mismatch report + full report
- Scraper upsert is bulk O(2) DB calls (one SELECT + one upsert) regardless of batch size; GitHub Actions timeout 45 min

## Overview

A closed-loop system that dynamically extracts, validates, and auto-fixes event date/time data across 12+ Singapore event sources. Uses DeepSeek LLM to extract dates and determine if the format is reusable, with a manual admin fallback for failures.

## Core Concept: Reusable vs One-Off

Not all date/time formats are reusable. Some are standard patterns seen across many events (e.g., "Every Thursdays : 8PM to 10.30PM"), while others are arbitrary one-offs (e.g., "TBA mid-April"). The system treats these differently:

- **Reusable format**: Appears across multiple events. Worth saving as a regex rule.
- **One-off format**: Unique/arbitrary text. Extract the value but don't save a rule.

DeepSeek decides which category each text falls into.

## Decision Tree

```
Scraper extracts raw_date_text from source
    |
[1] Try cached rules from DB (priority order)
    |-- Rule matches + extracts OK -> use result, done
    |
[2] No rule matches -> call DeepSeek API with:
    - raw_date_text
    - source name  
    - current date/time (SGT)
    |
    DeepSeek returns:
    - extracted: { start_date, start_time, end_date, end_time }
    - is_reusable: boolean
    - rule: { regex, function, name } (only if is_reusable=true)
    - confidence: 0-100
    |
[3] Check: is_reusable?
    |
    |-- YES (reusable format)
    |   |
    |   [3.1] Check: extraction successful? (confidence >= 80 + self-validates)
    |   |
    |   |-- [3.1.1] YES -> save extracted time to event
    |   |              -> save rule to date_format_rules table
    |   |              -> review_status = "auto_resolved"
    |   |
    |   |-- [3.1.2] NO -> review_status = "needs_review"
    |                   -> send email alert
    |                   -> Admin reviews:
    |                      -> enters correct start/end time
    |                      -> checkbox: "Save rule to rule list?"
    |                         |-- [3.1.2.1] NO  -> use value for this event only
    |                         |-- [3.1.2.2] YES -> use value + save rule
    |
    |-- NO (one-off format)
        |
        [3.2] Check: extraction successful? (confidence >= 80 + self-validates)
        |
        |-- [3.2.1] YES -> save extracted time to event
        |              -> do NOT save rule
        |              -> review_status = "auto_resolved"
        |
        |-- [3.2.2] NO -> review_status = "needs_review"
                       -> send email alert
                       -> Admin reviews:
                          -> enters correct start/end time
                          -> checkbox: "Save rule to rule list?"
                             |-- NO  -> use value for this event only
                             |-- YES -> use value + save rule
```

## DeepSeek Prompt

```
You are a date/time parser for Singapore events.

INPUTS:
- Source: {source}
- Raw text: "{raw_date_text}"
- Current date/time: {now_sgt} (Singapore Time, UTC+8)

TASK 1: Extract the next upcoming event session:
- start_date: YYYY-MM-DD (next session date, not series start)
- start_time: HH:MM (24-hour, SGT) or null if no time
- end_date: YYYY-MM-DD or null
- end_time: HH:MM (24-hour, SGT) or null

TASK 2: Determine if this date/time format is REUSABLE:
- A format is reusable if it follows a consistent pattern that other events 
  from this source would also use (e.g., "Every Fridays : 8PM to 10PM")
- A format is NOT reusable if it's arbitrary, vague, or unique 
  (e.g., "TBA", "Coming Soon", "Mid-April maybe")

TASK 3: If reusable, generate an extraction rule:
- regex_pattern: a regex that identifies this format
- extract_function: a JavaScript function body that takes (text, today) 
  and returns { start, end, date, endDate } where start/end are "HH:MM" 
  and date/endDate are "YYYY-MM-DD"
- pattern_name: a descriptive snake_case name

Return JSON only:
{
  "extracted": {
    "start_date": "YYYY-MM-DD" or null,
    "start_time": "HH:MM" or null,
    "end_date": "YYYY-MM-DD" or null,
    "end_time": "HH:MM" or null
  },
  "is_reusable": true/false,
  "confidence": 0-100,
  "rule": {
    "pattern_name": "descriptive_name",
    "regex_pattern": "...",
    "extract_function": "...",
    "examples": ["example1", "example2"]
  } or null if not reusable
}
```

## Database Schema

### New table: date_format_rules

| Column | Type | Description |
|--------|------|-------------|
| id | uuid PK | Auto-generated |
| source | text NOT NULL | "sistic", "gbtb", etc. |
| pattern_name | text NOT NULL | Human label |
| regex_pattern | text NOT NULL | Format identification regex |
| extract_logic | text NOT NULL | JS function body |
| example_input | text | Sample raw text |
| example_output | jsonb | Expected output |
| priority | int DEFAULT 0 | Higher = tried first |
| is_active | boolean DEFAULT true | Can disable without deleting |
| auto_generated | boolean DEFAULT false | true if from DeepSeek |
| created_at | timestamptz | Auto |

### New columns on events table

| Column | Type | Description |
|--------|------|-------------|
| raw_date_text | text | Original text from source |
| review_status | text | null, "needs_review", "auto_resolved", "confirmed" |
| deepseek_response | jsonb | Full DeepSeek response (for admin review) |
| reviewed_at | timestamptz | When admin confirmed |

## Architecture Principles

### P1: DB Rules Are Primary
Rules stored in `date_format_rules` table are checked first. Managed via admin page. DeepSeek auto-generates new rules when unknown formats are encountered.

### P2: Shared Parsers Are Fallback
`schedule-parser.ts` and `date-utils.ts` handle common patterns (recurring schedules, multi-session dates, grouped dates) that work across all sources. These are the second layer.

### P3: Source-Specific Handlers for Edge Cases
Things like SISTIC's detail API enrichment, Sports Hub's DOORS OPEN parsing, GBTB's `gbb-hours` span — too specific for a generic rule but still needed. Each lives in its own handler file under `lib/handlers/`.

### P4: Scrapers Prefer the Pipeline
Scrapers with `raw_date_text` call `extractDateTime()` as their primary extraction path. If the pipeline returns complete date+time, it's used directly. Otherwise, scraper-specific fallback logic applies. Scrapers with structured API dates (NLB, Eventbrite, Meetup, etc.) use their API fields directly — no pipeline needed.

### Handler Chain

```
extractDateTime(rawText, source)                    ← called by GBTB, NParks, NatGallery, SportsHub, SISTIC
  0. parseISODateTime()                              → if ISO format, return (converts tz to SGT)
  1. DB rules (rule-engine.ts)                       → if match WITH date field, return
  2. Shared parsers (schedule-parser.ts)              → only if NO explicit calendar date in raw text
  3. Source handler (handlers/{source}.ts)            → if match, return
  3.5 Shared parsers (retry for explicit-date text)  → if handler couldn't parse
  4. Return null → scraper fallback logic or DeepSeek auto-fix

scheduleToISO(result)                               ← converts ScheduleResult → [startISO, endISO]
```

**Layer 1 note:** `tryRules()` requires `result.date` to be non-null. Time-only DB rules no longer block the source handler from running.

**Layer 2 note:** Skipped when raw text contains an explicit date (`DD Mon YYYY` or `YYYY-MM-DD`). Prevents `parseMultiSessionNotes` from misidentifying day-of-week in explicit dates as recurring patterns.

## File Structure

```
apps/scraper/src/lib/
  date-utils.ts            # Shared constants + basic parsers
  schedule-parser.ts       # Shared schedule parsers (recurring, multi-session, grouped)
  rule-engine.ts           # DB rule loader + executor
  date-handler.ts          # Orchestrator: DB rules → shared → source handler → null; scheduleToISO() converter
  validator.ts             # Post-extraction validation
  deepseek.ts              # DeepSeek API client
  auto-fix.ts              # DeepSeek auto-fix decision tree
  email.ts                 # Resend email digest

  handlers/                # Source-specific edge case handlers
    sistic.ts              # parseSisticDate, parseDateField, handle() → date-only (time from detail API)
    sportshub.ts           # parseDateString, handle() → date-only (time from detail page)
    gbtb.ts                # parseDateRange, handle() → date + time from multi-line info text (incl. series end date)
    nparks.ts              # parseDateRange, handle() → date + time range
    onepa.ts               # handle() → "DD Mon YYYY [- DD Mon YYYY] H:MM AM" single or range
    mandai.ts              # parseMandaiDate (dateLabels array)
    sentosa.ts             # parseSentosaDate (ISO+SGT)
    esplanade.ts           # Re-exports shared parseDateRangeString
    natgallery.ts          # parseDateString ("Now till" + ranges)
    stb.ts                 # parseDate (MM-DD-YYYY)

apps/scraper/src/sources/  # Scrapers: fetch + call extractDateTime() pipeline; fallback parsing for structured APIs
```

## Components

### 1. Rule Engine (apps/scraper/src/lib/rules/rule-engine.ts)

Loads active rules for a source from DB, caches per run, tries in priority order.

### 2. Validator (apps/scraper/src/lib/audit/validator.ts)

Checks extracted result for:
- Midnight UTC from time-providing sources
- Inverted end (end <= start)  
- Expired (end in past)
- Past start for future events

### 3. DeepSeek Client (apps/scraper/src/lib/deepseek/deepseek.ts)

- Calls DeepSeek API with the prompt above
- Parses JSON response
- Self-validates: runs extracted function against raw_text, checks output matches
- Returns: { extracted, is_reusable, rule, confidence, valid }

### 4. Auto-Fix Pipeline (apps/scraper/src/lib/autofix/auto-fix.ts)

Orchestrates the decision tree:

```
function autoFix(event, rawText, source):
  response = deepseek.extract(rawText, source)
  
  if response.confidence >= 80 AND selfValidates(response):
    // Extraction succeeded
    updateEventTime(event, response.extracted)
    
    if response.is_reusable AND response.rule:
      saveRule(response.rule, source)
      event.review_status = "auto_resolved"
      return { resolved: true, rule_saved: true }
    else:
      event.review_status = "auto_resolved"
      return { resolved: true, rule_saved: false }
  
  else:
    // Extraction failed
    event.review_status = "needs_review"
    event.deepseek_response = response
    return { resolved: false }
```

### 5. Email Service (apps/scraper/src/lib/digest/email.ts)

Resend API. One digest per scrape run:

```
Subject: [SG Today] Scrape Complete - {auto_resolved} fixed, {needs_review} need review

## Auto-Resolved ({count})
- "Event Name" (source) -> Apr 25 10:30 AM [rule saved]
- "Other Event" (source) -> Apr 12 2:00 PM [one-off, no rule]

## New Rules Added ({count})
- "recurring_saturday_time" for sistic (matches 3 events)

## Needs Manual Review ({count})
- "Problem Event" (source) -> raw: "TBA mid-April"
  DeepSeek confidence: 30

Review at: {url}/admin/review
```

### 6. Admin Auth

Supabase Auth, email/password. Protected /admin/* routes.

### 7. Admin Review Page (/admin/review)

Each needs_review event shows:

```
+------------------------------------------------------+
| Event: Problem Event (sistic)                   [Open]|
|                                                       |
| Raw text: "Some weird date format here"               |
|                                                       |
| DeepSeek attempt: confidence 30                       |
|   Extracted: start=null, end=null                     |
|   Is reusable: true                                   |
|   Suggested rule: (shows regex + function)            |
|                                                       |
| -- Your correction --                                 |
| Start: [YYYY-MM-DD] [HH:MM]                          |
| End:   [YYYY-MM-DD] [HH:MM]                          |
|                                                       |
| -- Rule --                                            |
| [x] Save rule to rule list                            |
|   Name:  [pattern_name_here              ]            |
|   Regex: [suggested_regex_here           ]            |
|   Func:  [suggested_function_here        ]            |
|                                                       |
| [Test Rule]  [Save Event Only]  [Save Event + Rule]   |
+------------------------------------------------------+
```

Buttons:
- **Test Rule**: runs the rule against raw_text, shows extracted output
- **Save Event Only**: saves corrected time, does NOT save rule (for one-offs)
- **Save Event + Rule**: saves corrected time AND saves rule to DB

### 8. Admin Rules Page (/admin/rules)

Lists all rules grouped by source. Edit, disable, delete, reorder priority.

## Environment Variables

```
DEEPSEEK_API_KEY=          # DeepSeek API key
RESEND_API_KEY=            # Resend email API key  
ADMIN_EMAIL=xfsnowind@gmail.com
```

## File Structure

```
apps/scraper/src/lib/
  rule-engine.ts           # Load rules, try in order, fallback
  validator.ts             # Post-extraction checks
  deepseek.ts              # DeepSeek API client + prompt
  auto-fix.ts              # Decision tree orchestrator
  extraction-report.ts     # Per-run extraction quality report (saved to scraper_runs)
  email.ts                 # Resend digest emails

apps/scraper/src/runner.ts  # Calls buildExtractionReport after each run, saves to DB

apps/web/app/admin/
  layout.tsx               # Supabase Auth guard + nav (Runs / Review / Rules)
  login/page.tsx           # Login form
  runs/page.tsx            # Scraper run list with extraction reports + "Run AI Fix" button
  review/page.tsx          # Event review dashboard
  review/[id]/page.tsx     # Single event review detail
  rules/page.tsx           # Rules management
  api/
    runs/route.ts          # GET: list scraper runs with extraction_report
    ai-fix/route.ts        # POST: manually trigger DeepSeek for failed events in a run
    confirm/route.ts       # POST: save event correction (+/- rule)
    test-rule/route.ts     # POST: test rule against raw text

apps/web/app/
  feedback/page.tsx        # Public feedback form (name, email, message, file attachments)
  api/feedback/route.ts    # POST: send email via Resend with attachments

supabase/migrations/
  20260403000000_initial_schema.sql
  20260407000000_add_date_format_rules.sql
  20260409000000_dedup_date_format_rules.sql
  20260412100000_add_extraction_report.sql  # extraction_report jsonb + auth read policy
```

## Extraction Report

After each `runScraper()` call, `buildExtractionReport(source, startedAt)` queries events where `updated_at >= startedAt` for that source and classifies them:

| Classification | Condition | Meaning |
|---|---|---|
| `ok` | Real time extracted | Extraction succeeded |
| `midnight_utc` | `start_time` is SGT midnight (`isSGTMidnight`) | Date extracted, no time |
| `needs_review` | `review_status = 'needs_review'` | All layers failed including DeepSeek |

The report is saved as `extraction_report` JSONB on the `scraper_runs` row. Admin can view it at `/admin/runs` and manually trigger AI re-analysis per run. `failed_events`, the list that re-analysis reads, holds only `needs_review` rows. Date-only rows are counted in `midnight_utc` but not listed, because re-analysis rewrites every listed row's dates.

## Feedback Page

Public page at `/feedback`. Users can report bugs, missing events, or suggestions with optional file/image attachments. API route `POST /api/feedback` accepts `multipart/form-data`, base64-encodes files, and forwards to Resend (max 10 MB per file, 30 MB total). `reply_to` is set to the sender's email for direct replies.

## Implementation Order

1. DB migration: add tables + columns
2. rule-engine.ts + validator.ts
3. Seed initial rules from current hardcoded patterns
4. Add raw_date_text storage to all 12 scrapers
5. deepseek.ts + auto-fix.ts
6. email.ts (Resend)
7. Integrate into scraper runner
8. Admin auth (Supabase)
9. Admin review page
10. Admin rules page
11. End-to-end test with real scraper run
