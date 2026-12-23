# Self-Healing Date/Time System — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a closed-loop system where DeepSeek LLM auto-fixes date/time extraction failures, with an admin review fallback for edge cases.

**Architecture:** Scraper extracts raw text, Rule Engine tries cached DB rules, Validator checks result, DeepSeek auto-fixes failures, Email digest reports, Admin page handles remaining edge cases.

**Tech Stack:** Next.js 15 App Router, Supabase (DB + Auth), DeepSeek API, Resend email, Tailwind CSS v4, vitest

**Spec:** docs/specs/2026-04-06-self-healing-datetime-system.md

**Status:** Tasks 1-13 COMPLETE. 1008 scraper + 133 web tests passing (100% line coverage). System fully operational.

**Post-plan enhancements (completed since initial plan):**
- DeepSeek integrated into 3 scrapers as inline fallback (SISTIC, Eventbrite, OnePA)
- 11 source-specific handlers extracted to `lib/handlers/` (sistic, sportshub, gbtb, nparks, onepa + 6 new in handler chain refactor)
- Shared parsers in `lib/dates/schedule-parser.ts` (6 formats: specific date+range, single time, recurring, closed days, grouped dates, day-name with specific dates)
- Shared `parseDateRangeString()` in `date-utils.ts` consolidates common DD Mon YYYY range pattern
- `parseISODateTime()` in `date-utils.ts` — Layer 0 ISO fast path; converts non-SGT timezones to SGT
- Layer 0 added to `date-handler.ts` — ISO formats bypass rule lookup entirely
- Layer 2 skip logic — `parseMultiSessionNotes` skipped when explicit calendar date present in raw text
- `tryRules()` requires `result.date` — time-only DB rules no longer block source handlers
- `saveRule()` uses upsert with `onConflict: "source,pattern_name"` — no duplicate rules
- DB migration `20260409000000_dedup_date_format_rules.sql` — removed existing duplicates, added `UNIQUE(source, pattern_name)` constraint
- `gbtb.handle()`, `sportshub.handle()`, `nparks.handle()`, `onepa.handle()`, `sistic.handle()` — all fixed to extract dates, not just times
- `onepa.handle()` — supports both single-date and date-range formats
- Audit script `src/scripts/audit-rules.ts` — checks all DB events against current extraction chain; 93.8% accuracy (1033/1101 match); generates `docs/audit/rules-audit-report.md` (mismatches only) and `docs/audit/rules-audit-full-report.md` (all events)
- Admin review page: inline accordion expand/collapse (single-expand), `?filter=` URL state
- Main page: `?category=` and `?date=` URL state sync (bookmarkable filters)
- "Exhibitions & Attractions" section — always visible when exhibitions exist; shows live open/closed status (not hidden when all venues are closed)
- Same-source venue-suffix dedup (42 duplicates cleaned)
- Sold-out card redesign (70% opacity, gray badge)
- GitHub Actions cron for scraper (every 6h)
- Cloudflare Pages deployment for web
- Husky pre-commit hook (pnpm format)
- Extraction report auto-built per scraper run — saved as `extraction_report` JSONB in `scraper_runs`; classifies events as ok / midnight_utc / needs_review; lists failed events with source URLs
- Admin `/admin/runs` page — lists all scraper runs with extraction stats, expandable failed event list, source filter
- Manual AI Fix button in `/admin/runs` — triggers `POST /admin/api/ai-fix` with DeepSeek for up to 20 failed events per click (does not run automatically)
- DB migration `20260412100000_add_extraction_report.sql` — adds `extraction_report jsonb` to `scraper_runs`; adds authenticated read policy
- Feedback page `/feedback` — public form with name, email, subject, message, file/image attachments (drag-drop); sends email via Resend with attachments to admin
- `POST /api/feedback` route — accepts `multipart/form-data`, base64-encodes files, forwards to Resend (max 10 MB/file, 30 MB total)
- Audit report event titles now render as clickable markdown links using `source_url`
- Audit script DB write-back — `deepseek_new` results with confidence ≥ 80 update `start_time`, `end_time`, `review_status = auto_resolved` in events table
- Audit reports regenerated: 93.3% accuracy (1027/1101 match, 74 mismatches)
- `extractDateTime()` pipeline integrated into 5 scrapers (GBTB, NParks, NatGallery, SportsHub, SISTIC) — DB rules are now tried first during scraping, not just in post-scrape validation
- `scheduleToISO()` helper converts ScheduleResult → ISO timestamp pair for scraper use
- `gbtb.handle()` fixed to return series end date (was losing endDate)
- DB rule loading (`loadRules`) wrapped in try/catch for graceful degradation when Supabase unavailable (e.g. tests)
- GBTB scraper simplified — redundant manual time extraction removed, pipeline handles date+time via handler
- OnePA detail page enrichment: `parseRecurringWithMonthRange()` for "Every Thursday, April to June 2026 | 7:30 PM - 8:30 PM"
- OnePA scraper fetches detail pages for multi-day events (>7 days) before falling back to DeepSeek
- `categorizeEvent()` — removed SOURCE_DEFAULTS; multi-layer matching with word-boundary keywords, EXTRA_PATTERNS, TITLE_ONLY_KEYWORDS, FALSE_POSITIVE_PHRASES, source-aware defaults, description price detection. No-keyword events default to "others"; no-price events get "free"
- `runCategoryFix()` in `category-fix.ts` — DeepSeek post-scrape category correction for suspicious events. Reduced "others" by 48%
- Added "Others" (📌) category for uncategorized events
- "Free Events" badge uses: `is_free=true OR (price_min IS NULL AND price_max IS NULL)`
- Meetup scraper fixed: categorizes with truncated 500-char description (matches stored description)
- Sentosa JSS fallback: resolve relative image paths to absolute URLs
- Event card: validate image_url format (must start with http or /) to prevent next/image crashes
- "Ended" badge only shown for "Today" filter, not future dates (tomorrow/weekend/week)
- Loading spinner overlay when switching category/date/search
- Category tabs wrap to multiple lines; "Free" badge removed from event image (redundant with price tag)
- Validation/auto-fix phase logs per-event progress with title and result
- 1008 scraper + 133 web tests, 100% line coverage

---

## Completed Tasks

- [x] **Task 1:** Database Migration — `date_format_rules` table + events review columns
- [x] **Task 2:** Update Types — DateFormatRule, DeepSeekResponse, ValidationResult, EventInsert fields
- [x] **Task 3:** Validator (TDD) — 6 tests: midnight_utc, inverted_end, expired
- [x] **Task 4:** Rule Engine (TDD) — 5 tests: match by priority, skip inactive, broken rules
- [x] **Task 5:** DeepSeek Client — callDeepSeek() with extraction prompt
- [x] **Task 6:** Auto-Fix Pipeline (TDD) — 5 tests: reusable+confident, one-off, low confidence
- [x] **Task 7:** Email Service — Resend API digest (no npm dependency, uses fetch)
- [x] **Task 8:** raw_date_text in all 12 scrapers — 953/1085 events populated
- [x] **Task 9:** Runner Integration — runValidationAndAutoFix() after dedup, cron at 05:00 SGT
- [x] **Task 10:** Admin Auth — Supabase Auth, admin user created, /admin/* routes protected
- [x] **Task 11:** Admin Review Page — dashboard + detail + correction form + rule editor + API routes
- [x] **Task 12:** Admin Rules Page — grouped by source, toggle active, delete, priority display
- [x] **Task 13:** End-to-End — 187 tests passing, build succeeds, server running, 10 rules seeded

## Next Steps

See: `docs/plans/2026-04-08-handler-chain-refactor.md` — Tasks 5-8 remaining: remove sistic.ts duplicates, extract remaining 6 scrapers' inline parsing, update test imports.
