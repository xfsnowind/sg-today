# Self-Healing Date/Time Extraction System

**Date:** 2026-04-06
**Status:** Approved

## Overview

A closed-loop system that dynamically extracts, validates, and auto-fixes event date/time data across 12+ Singapore event sources. Uses DeepSeek LLM for automatic rule generation and a manual admin fallback for edge cases.

## Architecture

```
Scraper Run
    |
[1] Extract date/time using cached rules from Supabase date_format_rules
    |
[2] Validate: midnight UTC? inverted end? missing? past for future event?
    |-- PASS -> status="active"
    | FAIL
[3] DeepSeek API auto-fix: send raw_text -> get extracted time + new rule
    |
[4] Self-validate: run generated rule against raw_text, check output
    |-- PASS -> save time + save rule to DB + status="auto_resolved"
    | FAIL
[5] status="needs_review", store raw_text + DeepSeek's failed attempt
    |
[6] Resend email digest: auto-resolved count + needs_review list
    |
[7] Admin opens /admin/review (Supabase Auth)
    |
[8] Admin sees raw_text, DeepSeek's failed attempt, enters correct time,
    edits/writes extraction rule, tests it, saves
    |
[9] Rule saved to DB, event marked "confirmed", similar events re-processed
```

## Database Schema

### New table: date_format_rules

| Column | Type | Description |
|--------|------|-------------|
| id | uuid PK | Auto-generated |
| source | text NOT NULL | Source identifier ("sistic", "gbtb", etc.) |
| pattern_name | text NOT NULL | Human label ("recurring_weekday", "multi_session_no_year") |
| regex_pattern | text NOT NULL | Regex that identifies this format |
| extract_logic | text NOT NULL | JS function body as string |
| example_input | text | Sample raw text this rule matches |
| example_output | jsonb | { start, end, date, endDate } |
| priority | int DEFAULT 0 | Higher = tried first |
| is_active | boolean DEFAULT true | Can be disabled without deleting |
| auto_generated | boolean DEFAULT false | true if created by DeepSeek |
| deepseek_attempt | jsonb | DeepSeek's raw response (for debugging) |
| created_at | timestamptz | Auto |

### New columns on events table

| Column | Type | Description |
|--------|------|-------------|
| raw_date_text | text | Original date/time text from source |
| review_status | text | null, "needs_review", "auto_resolved", "confirmed" |
| deepseek_attempt | jsonb | DeepSeek's suggestion when auto-fix failed |
| reviewed_at | timestamptz | When admin confirmed |

## Components

### 1. Rule Engine (apps/scraper/src/lib/rule-engine.ts)

- Loads all active rules for a source from Supabase at scraper start
- Caches in memory for the duration of the run
- Tries rules in priority order (highest first)
- Each rule: test regex against raw_text, if matches run extract_logic
- Falls back to existing hardcoded parsers if no dynamic rule matches
- Note: extract_logic execution uses sandboxed evaluation with only the input text as parameter

### 2. Validator (apps/scraper/src/lib/validator.ts)

Post-extraction validation checks:
- isMidnightUTC: start_time at 00:00:00 UTC for sources that should have times
- isInvertedEnd: end_time <= start_time
- isMissingEnd: source should have end_time but doesn't
- isPastForFuture: start_time in past but event hasn't started yet
- isExpired: end_time in the past

Returns: { valid: boolean, issues: string[] }

### 3. DeepSeek Client (apps/scraper/src/lib/deepseek.ts)

Wrapper for DeepSeek API calls with pre-built prompt.

Auto-extraction prompt:
```
You are a date/time parser for Singapore events.
Source website: {source}
Raw date/time text: "{raw_text}"
Today's date: {today} (Singapore Time, UTC+8)

Extract the next upcoming event date and time:
- start_date: YYYY-MM-DD
- start_time: HH:MM (24h, Singapore Time)
- end_date: YYYY-MM-DD or null
- end_time: HH:MM or null

Also generate a reusable JavaScript extraction function for this format.
The function signature: function extract(text) { return { start, end, date, endDate } }
Where start/end are "HH:MM" strings and date/endDate are "YYYY-MM-DD" strings.

Return JSON only:
{
  "extracted": { "start_date", "start_time", "end_date", "end_time" },
  "rule": {
    "pattern_name": "descriptive_name",
    "regex_pattern": "regex that identifies this format",
    "extract_function_js": "function extract(text) { ... }",
    "examples": ["example input 1", "example input 2"]
  },
  "confidence": 0-100
}
```

Confidence threshold for auto-accept: >= 80.

### 4. Auto-Fix Pipeline (apps/scraper/src/lib/auto-fix.ts)

Called when validator fails:
1. Call DeepSeek with raw_text
2. Parse response
3. If confidence >= 80:
   a. Run generated function against raw_text
   b. Verify output matches DeepSeek's extracted values
   c. If match: save to events + save rule to date_format_rules
   d. Set review_status = "auto_resolved"
4. If confidence < 80 or validation fails:
   a. Store DeepSeek attempt in event.deepseek_attempt
   b. Set review_status = "needs_review"

### 5. Email Service (apps/scraper/src/lib/email.ts)

Uses Resend API (RESEND_API_KEY env var).

Sends one digest email to ADMIN_EMAIL after each scrape run:

Subject: [SG Today] Scrape: {total} events, {auto} auto-fixed, {review} need review

Body includes:
- Auto-resolved events list with extracted times
- New rules added
- Events needing manual review with raw text
- Link to admin review page

### 6. Admin Auth

Supabase Auth with email/password. Single admin user created manually in Supabase dashboard.

Protected routes: /admin/*

### 7. Admin Review Page (/admin/review)

Next.js page at apps/web/app/admin/review/page.tsx.

Lists all events where review_status = "needs_review".

Each event card shows:
- Title, source, link to source page
- Raw date text (read-only)
- Current extracted start/end (if any)
- DeepSeek's failed attempt (pre-filled in rule editor)
- Input fields: correct start date/time, end date/time
- Rule editor: pattern name, regex, JS function (pre-filled from DeepSeek attempt)
- "Test Rule" button: runs the rule against raw_text, shows result
- "Save and Confirm" button: saves rule to DB, updates event, marks "confirmed"

### 8. Admin Rules Page (/admin/rules)

Lists all rules in date_format_rules, grouped by source.

Shows: pattern name, regex, example, priority, active status, auto-generated flag.

Actions: edit, disable, delete, change priority.

## Environment Variables

```
DEEPSEEK_API_KEY=       # DeepSeek API key
RESEND_API_KEY=         # Resend email API key
ADMIN_EMAIL=xfsnowind@gmail.com
```

## File Structure

```
apps/scraper/src/lib/
  rule-engine.ts      # Load rules, try in order, fallback to hardcoded
  validator.ts        # Post-extraction validation checks
  deepseek.ts         # DeepSeek API client with prompts
  auto-fix.ts         # DeepSeek auto-fix pipeline
  email.ts            # Resend email digest

apps/web/app/admin/
  layout.tsx          # Auth check wrapper
  login/page.tsx      # Login form
  review/page.tsx     # Event review dashboard
  rules/page.tsx      # Rules management
  api/
    confirm/route.ts  # POST: confirm event + save rule
    test-rule/route.ts # POST: test a rule against raw text
```

## Migration Plan

1. Add DB schema (migration)
2. Implement rule-engine.ts + validator.ts
3. Add raw_date_text storage to all scrapers
4. Implement deepseek.ts + auto-fix.ts
5. Implement email.ts with Resend
6. Build admin auth + review page
7. Build admin rules page
8. Integrate into scraper runner (index.ts)
9. Seed initial rules from current hardcoded patterns

## Security Notes

- DeepSeek-generated extraction functions run in a controlled context with only the raw text as input
- Admin pages protected by Supabase Auth
- API keys stored as environment variables, never exposed to client
- Rule execution is server-side only (scraper process), not in the browser
