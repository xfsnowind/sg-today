---
name: sg-today-e2e-audit
description: Run E2E visual tests for the SG Today home page using Playwright. Tests all date filters, categories, responsive layouts, sticky header, scroll-to-top, exhibitions, event cards, search, report modal, and SSG routes. Use this skill when you need to verify the home page works correctly across all scenarios, after making UI changes, or when the user asks to test/audit the frontend. Trigger on "run e2e", "test the page", "audit the frontend", "check the home page".
---

# SG Today Home Page — E2E Visual Audit

Runs the Playwright E2E test suite against the home page, covering 5 comprehensive test cases with 15 total assertions.

## Quick Run

```bash
cd /Users/huili/Projects/sg-today/apps/web && pnpm test:e2e
```

This automatically starts the dev server (via `webServer` config) and runs all tests.

## Test Suite Overview

The tests are in `apps/web/e2e/` and follow the spec at `docs/e2e-test-spec.md`:

| # | File | Context | Coverage |
|---|------|---------|----------|
| 1 | `test1-morning-audit.spec.ts` | Wed 8am, Desktop | Nav, header, weekday pills, categories, time sections (no Ended), exhibitions, event cards, collapse/expand, sticky, scroll-to-top |
| 2 | `test2-evening-audit.spec.ts` | Wed 8pm, Desktop | Ended badges, section reordering, After Dark primary, exhibitions all closed, sold-out cards, tomorrow no Ended, sticky |
| 3 | `test3-filters-search-modal.spec.ts` | Wed 2pm + Sat/Sun, Desktop | All date/category switches, URL sync, weekend/week grouping, Sat/Sun "Next Week" pill, search, empty state, pagination, report modal |
| 4 | `test4-mobile.spec.ts` | Wed 2pm, Mobile | Dropdown filters, sticky, single-column grid, mobile search overlay, scroll-to-top |
| 5 | `test5-ssg-routes.spec.ts` | No mockDate, Desktop | 8 static routes load with correct active filters |

## Running Options

```bash
# Run all tests
pnpm test:e2e

# Run with UI (interactive mode)
pnpm test:e2e:ui

# Run specific test
pnpm exec playwright test e2e/test1-morning-audit.spec.ts

# Run only desktop or mobile
pnpm exec playwright test --project=desktop
pnpm exec playwright test --project=mobile

# Show HTML report after run
pnpm exec playwright show-report
```

## How It Works

- **Config:** `apps/web/playwright.config.ts`
- **Browser:** Chromium only (headless)
- **Dev server:** Auto-started on port 3000 via `webServer` config (reuses existing if running)
- **Mock dates:** Tests use `?mockDate=YYYY-MM-DDTHH:mm:ss` query param (dev-only feature) to control SGT time
- **Viewports:** Desktop (1280x800) for tests 1-3 and 5; Mobile (375x812 with touch) for test 4
- **Parallelism:** Tests run in parallel across 5 workers

## Audit Workflow

When running this skill to audit the frontend:

1. **Run the full suite:**
   ```bash
   cd /Users/huili/Projects/sg-today/apps/web && pnpm test:e2e 2>&1
   ```

2. **Check results:** All 15 tests should pass. If any fail:
   - Check the error output for which assertion failed
   - View screenshots: `apps/web/test-results/` (only on failure)
   - Open the HTML report: `pnpm exec playwright show-report`

3. **Report to the user:**
   - Total pass/fail count
   - For failures: what was expected vs what was found
   - Suggest fixes based on the failure type

## Spec Reference

The full test specification with all expected behaviors is at `docs/e2e-test-spec.md`. Read this file to understand what each test verifies in detail.
