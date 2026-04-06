# Self-Healing Date/Time System — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Build a closed-loop system where DeepSeek LLM auto-fixes date/time extraction failures, with an admin review fallback for edge cases.

**Architecture:** Scraper extracts raw text, Rule Engine tries cached DB rules, Validator checks result, DeepSeek auto-fixes failures, Email digest reports, Admin page handles remaining edge cases.

**Tech Stack:** Next.js 15 App Router, Supabase (DB + Auth), DeepSeek API, Resend email, Tailwind CSS v4, vitest

**Spec:** docs/specs/2026-04-06-self-healing-datetime-system.md

---

## File Map

### New files:

```
supabase/migrations/20260407000000_add_date_format_rules.sql

apps/scraper/src/lib/rule-engine.ts
apps/scraper/src/lib/validator.ts
apps/scraper/src/lib/deepseek.ts
apps/scraper/src/lib/auto-fix.ts
apps/scraper/src/lib/email.ts
apps/scraper/tests/rule-engine.test.ts
apps/scraper/tests/validator.test.ts
apps/scraper/tests/auto-fix.test.ts

apps/web/app/admin/layout.tsx
apps/web/app/admin/login/page.tsx
apps/web/app/admin/review/page.tsx
apps/web/app/admin/review/[id]/page.tsx
apps/web/app/admin/rules/page.tsx
apps/web/app/admin/api/confirm/route.ts
apps/web/app/admin/api/test-rule/route.ts
```

### Modified files:

```
packages/types/src/event.ts
apps/scraper/src/index.ts
apps/scraper/src/sources/*.ts (all 12 - add raw_date_text)
```

---

## Task 1: Database Migration

**Files:** Create supabase/migrations/20260407000000_add_date_format_rules.sql

- [ ] Write migration with date_format_rules table + events columns
- [ ] Apply via Supabase dashboard
- [ ] Commit

---

## Task 2: Update Types

**Files:** Modify packages/types/src/event.ts

- [ ] Add raw_date_text, review_status, deepseek_response, reviewed_at to EventInsert and Event
- [ ] Add DateFormatRule, DeepSeekResponse, ValidationResult interfaces
- [ ] Commit

---

## Task 3: Validator (TDD)

**Files:** Create apps/scraper/src/lib/validator.ts + tests/validator.test.ts

- [ ] Write tests: midnight_utc, inverted_end, expired, valid_event
- [ ] Run tests - verify fail
- [ ] Implement validateExtraction()
- [ ] Run tests - verify pass
- [ ] Commit

---

## Task 4: Rule Engine (TDD)

**Files:** Create apps/scraper/src/lib/rule-engine.ts + tests/rule-engine.test.ts

- [ ] Write tests: match by priority, no match returns null, skip inactive
- [ ] Run tests - verify fail
- [ ] Implement tryRules(), loadRules(), saveRule(), clearRuleCache()
- [ ] Run tests - verify pass
- [ ] Commit

---

## Task 5: DeepSeek Client

**Files:** Create apps/scraper/src/lib/deepseek.ts

- [ ] Implement callDeepSeek() with prompt from spec
- [ ] Commit

---

## Task 6: Auto-Fix Pipeline (TDD)

**Files:** Create apps/scraper/src/lib/auto-fix.ts + tests/auto-fix.test.ts

- [ ] Write tests: resolved+rule_saved, resolved+no_rule, low confidence, null response
- [ ] Run tests - verify fail
- [ ] Implement processAutoFix() decision tree
- [ ] Run tests - verify pass
- [ ] Commit

---

## Task 7: Email Service

**Files:** Create apps/scraper/src/lib/email.ts

- [ ] Install resend: pnpm --filter @sg-today/scraper add resend
- [ ] Implement sendScrapeDigest() with Resend API
- [ ] Commit

---

## Task 8: Add raw_date_text to All 12 Scrapers

**Files:** Modify apps/scraper/src/sources/*.ts

- [ ] Add raw_date_text to each scraper's EventInsert object
- [ ] Run existing tests to verify no regressions
- [ ] Commit

---

## Task 9: Integrate into Scraper Runner

**Files:** Modify apps/scraper/src/index.ts

- [ ] Add runValidationAndAutoFix() after dedup
- [ ] Query events with validation issues, call processAutoFix for each
- [ ] Call sendScrapeDigest at end
- [ ] Commit

---

## Task 10: Admin Auth + Login Page

**Files:** Create apps/web/app/admin/layout.tsx + login/page.tsx

- [ ] Install @supabase/ssr
- [ ] Create admin layout with Supabase Auth guard
- [ ] Use /frontend-design skill for login page (orange theme, Outfit font)
- [ ] Commit

---

## Task 11: Admin Review Page

**Files:** Create apps/web/app/admin/review/page.tsx + [id]/page.tsx + api routes

- [ ] Use /frontend-design for review dashboard (list needs_review events)
- [ ] Use /frontend-design for single event review detail (correction form + rule editor)
- [ ] Implement POST /api/confirm (save event + optional rule)
- [ ] Implement POST /api/test-rule (run rule against raw text)
- [ ] Commit

---

## Task 12: Admin Rules Page

**Files:** Create apps/web/app/admin/rules/page.tsx

- [ ] Use /frontend-design for rules management (grouped by source, edit/disable/delete)
- [ ] Commit

---

## Task 13: End-to-End Test

- [ ] Run full scraper with validation
- [ ] Check admin pages (login, review, rules)
- [ ] Test review workflow (correct event, save rule)
- [ ] Run all unit tests
- [ ] Final commit
