---
name: sg-today-full-audit
description: Run all SG Today audits — E2E frontend tests, date/time accuracy verification, and category accuracy check. Use when the user wants a comprehensive health check, says "run all audits", "full audit", "check everything", or wants to verify the entire system after major changes.
---

# SG Today — Full Audit

Runs all three audit skills in sequence to give a complete health check of the system.

> **Warning:** This skill uses AI subagents extensively and consumes significant tokens. The date/time audit spawns multiple parallel agents that fetch hundreds of URLs. Use "quick" mode for routine checks.

## Audit Components

| # | Audit | Skill | What it checks |
|---|-------|-------|----------------|
| 1 | **E2E Frontend** | `/sg-today-e2e-audit` | 15 Playwright tests: filters, layout, sticky header, exhibitions, search, mobile, SSG routes |
| 2 | **Category Accuracy** | `/sg-today-category-audit` | Verifies event categories match current `categorizeEvent()` logic |
| 3 | **Date/Time Accuracy** | `/sg-today-audit` | Scrapes all sources, verifies every event's date/time against source URLs |

## Usage

```
/sg-today-full-audit          # Run all 3 audits
/sg-today-full-audit quick    # Run only E2E + Category (skip slow date/time audit)
```

## Workflow

### Step 1: E2E Frontend Audit

Run the Playwright test suite:

```bash
cd /Users/huili/Projects/sg-today/apps/web && pnpm test:e2e 2>&1
```

Report: pass/fail count. If any test fails, show the assertion error and suggest a fix. Continue to Step 2 regardless.

### Step 2: Category Audit

Export events and check categories:

```bash
cd /Users/huili/Projects/sg-today && pnpm exec tsx --env-file=.env.local apps/scraper/src/scripts/export-events.ts
```

Then compare stored categories against `categorizeEvent()` output for each event. Report mismatches with before/after categories.

### Step 3: Date/Time Accuracy Audit (skip if "quick" mode)

This is the most time-intensive audit. It scrapes all sources and verifies every event's date/time against the actual source pages using parallel subagents.

Invoke the `/sg-today-audit` skill to run the full date/time verification pipeline.

### Step 4: Summary Report

After all audits complete, present a unified summary:

```
## SG Today Full Audit Report — DD Mon YYYY

### E2E Frontend
- Tests: X/15 passed
- Failures: (list if any)

### Category Accuracy
- Total events: N
- Correct categories: N (X%)
- Mismatches: N (list top issues)

### Date/Time Accuracy (if run)
- Total verified: N
- Correct: N (X%)
- Wrong: N
- Unverifiable: N

### Overall Health: ✅ Good / ⚠️ Issues Found / ❌ Critical
```
