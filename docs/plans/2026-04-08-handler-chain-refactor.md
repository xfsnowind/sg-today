# Handler Chain Refactor — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move all date/time parsing out of scraper source files into a layered handler chain (DB Rules → Shared Parsers → Source Handlers), making scrapers thin fetch-only modules.

**Architecture:** A `date-handler.ts` orchestrator calls layers in priority order. DB rules (from `date_format_rules` table) are tried first. Shared parsers (`schedule-parser.ts`) handle common patterns. Source-specific handlers (`lib/handlers/`) handle edge cases. If all fail, return null (triggers DeepSeek auto-fix post-scrape).

**Tech Stack:** TypeScript, vitest, Supabase

**Spec:** docs/specs/2026-04-06-self-healing-datetime-system.md (Architecture Principles P1-P4)

**Prerequisites:** Self-healing system Tasks 1-12 are complete. DB migration applied. Admin pages built.

**Status:** Phase 1-2 COMPLETE. Phase 3-4 partial.
- [x] Task 1: date-handler.ts orchestrator (7 tests)
- [x] Task 2: 5 source-specific handlers (sistic, sportshub, gbtb, nparks, onepa)
- [x] Task 3: Migrated 8 scrapers to use shared handlers/utils (-250 lines)
- [x] Task 4: Migrated complex scrapers (sistic parseDateField, sports-hub parseDateString)
- [ ] Task 5: DB rule extract_logic — 9/10 rules have real logic, 1 DeepSeek-generated
- [ ] Task 6: Full integration test — ongoing, 187 tests passing

---

## File Map

### New files to create:

```
apps/scraper/src/lib/date-handler.ts          # Orchestrator
apps/scraper/src/lib/handlers/sistic.ts       # SISTIC-specific parsing
apps/scraper/src/lib/handlers/sportshub.ts    # Sports Hub DOORS OPEN, hours
apps/scraper/src/lib/handlers/gbtb.ts         # GBTB info field, hours
apps/scraper/src/lib/handlers/nparks.ts       # NParks card time extraction  
apps/scraper/src/lib/handlers/onepa.ts        # OnePA date range, sessionTime
apps/scraper/tests/date-handler.test.ts       # Orchestrator tests
```

### Files to modify:

```
apps/scraper/src/sources/sistic.ts            # Remove ~300 lines of parsing
apps/scraper/src/sources/sports-hub.ts        # Remove parseDateString, enrichment parsing
apps/scraper/src/sources/gardens-by-the-bay.ts # Remove hours extraction
apps/scraper/src/sources/nparks.ts            # Remove time range parsing
apps/scraper/src/sources/onepa.ts             # Remove date parsing
apps/scraper/src/sources/national-gallery.ts  # Remove parseDateString
apps/scraper/src/sources/esplanade.ts         # Remove parseDateString  
apps/scraper/src/sources/stb.ts               # Remove parseDate
apps/scraper/src/sources/zouk.ts              # Remove parseDateFromEveId
apps/scraper/src/sources/sentosa.ts           # Remove date parsing
apps/scraper/src/sources/mandai.ts            # Remove parseMandaiDate
apps/scraper/src/lib/schedule-parser.ts       # Already exists, may add exports
```

---

## Phase 1: Orchestrator + First Handler (Tasks 1-2)

### Task 1: Create date-handler.ts Orchestrator (TDD)

**Files:**
- Create: `apps/scraper/src/lib/date-handler.ts`
- Create: `apps/scraper/tests/date-handler.test.ts`

- [ ] **Step 1: Write failing test for orchestrator**

```typescript
// apps/scraper/tests/date-handler.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../src/lib/rule-engine.js", () => ({
  loadRules: vi.fn().mockResolvedValue([]),
  tryRules: vi.fn().mockReturnValue(null),
}));

import { extractDateTime } from "../src/lib/date-handler.js";

describe("extractDateTime", () => {
  it("returns result from shared parser when DB rules miss", async () => {
    const result = await extractDateTime(
      "Every Thursdays : 8PM to 10.30PM",
      "sistic",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBe("20:00");
    expect(result!.end).toBe("22:30");
  });

  it("returns null for unparseable text", async () => {
    const result = await extractDateTime("TBA", "sistic");
    expect(result).toBeNull();
  });

  it("returns result for multi-session dates", async () => {
    const result = await extractDateTime(
      '<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>',
      "sistic",
    );
    expect(result).not.toBeNull();
    expect(result!.date).toBeDefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @sg-today/scraper test`
Expected: FAIL — module not found

- [ ] **Step 3: Implement date-handler.ts**

```typescript
// apps/scraper/src/lib/date-handler.ts
import { loadRules, tryRules } from "./rule-engine.js";
import { parseMultiSessionNotes, parseRecurringSchedule, type ScheduleResult } from "./schedule-parser.js";

type SourceHandler = (rawText: string, context?: Record<string, unknown>) => ScheduleResult | null;

const sourceHandlers: Record<string, () => Promise<{ handle: SourceHandler }>> = {
  // Lazy-loaded to avoid circular imports. Populated in Task 2+.
};

export function registerHandler(source: string, loader: () => Promise<{ handle: SourceHandler }>): void {
  sourceHandlers[source] = loader;
}

export async function extractDateTime(
  rawText: string,
  source: string,
  context?: Record<string, unknown>,
): Promise<ScheduleResult | null> {
  if (!rawText || rawText.trim().length < 3) return null;

  // Layer 1: DB rules
  const rules = await loadRules(source);
  const ruleResult = tryRules(rules, rawText);
  if (ruleResult) return ruleResult;

  // Layer 2: Shared parsers
  const eventDate = context?.eventDate as string | undefined;
  const sharedResult = parseMultiSessionNotes(rawText, eventDate);
  if (sharedResult) return sharedResult;

  // Layer 3: Source-specific handler
  const handlerLoader = sourceHandlers[source];
  if (handlerLoader) {
    try {
      const { handle } = await handlerLoader();
      const handlerResult = handle(rawText, context);
      if (handlerResult) return handlerResult;
    } catch { /* handler failed, continue */ }
  }

  // Layer 4: Return null — caller decides (DeepSeek auto-fix or fallback)
  return null;
}
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @sg-today/scraper test`
Expected: all pass

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/date-handler.ts apps/scraper/tests/date-handler.test.ts
git commit -m "feat: add date-handler orchestrator with DB rules -> shared -> source handler chain"
```

---

### Task 2: Create Source Handlers (5 files)

**Files:**
- Create: `apps/scraper/src/lib/handlers/sistic.ts`
- Create: `apps/scraper/src/lib/handlers/sportshub.ts`
- Create: `apps/scraper/src/lib/handlers/gbtb.ts`
- Create: `apps/scraper/src/lib/handlers/nparks.ts`
- Create: `apps/scraper/src/lib/handlers/onepa.ts`

Each handler exports a `handle(rawText, context?)` function containing the source-specific logic currently embedded in the scraper. These are not duplicates of shared parsers — they handle formats unique to their source.

- [ ] **Step 1: Create handlers directory and SISTIC handler**

Extract from `sistic.ts`: `parseSisticDate()`, `parseDateField()` (these parse the SISTIC-specific `event_date` field format that no other source uses).

```typescript
// apps/scraper/src/lib/handlers/sistic.ts
import { MONTH_MAP } from "../date-utils.js";
import type { ScheduleResult } from "../schedule-parser.js";

/** Parse SISTIC date "Wed, 30 Nov 2022" -> ISO string */
export function parseSisticDate(raw: string): string | null {
  const stripped = raw.replace(/^[A-Za-z]+,\s*/, "").trim();
  const match = stripped.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!match) return null;
  const [, day, mon, year] = match;
  const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
  if (mi === undefined) return null;
  const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/** Parse SISTIC event_date field with ranges and year borrowing */
export function parseDateField(
  eventDate: string | null | undefined,
  startDate: string | null | undefined,
  endDate: string | null | undefined,
): [string, string | null] {
  // ... (move existing parseDateField logic from sistic.ts)
}

/** Source handler entry point — not used for SISTIC because
 *  SISTIC uses detail API enrichment which is async.
 *  This handler is for the listing API date field only. */
export function handle(rawText: string, context?: Record<string, unknown>): ScheduleResult | null {
  // SISTIC's event_date field: "Wed, 30 Nov - Fri, 31 Dec 2027"
  // This is handled by parseDateField, not the shared parsers
  return null; // SISTIC uses its own enrichment pipeline
}
```

- [ ] **Step 2: Create remaining 4 handlers** (sportshub, gbtb, nparks, onepa)

Each follows the same pattern: extract the source-specific date parsing from the scraper file into a `handle()` function.

- [ ] **Step 3: Register handlers in date-handler.ts**

Add to `date-handler.ts`:
```typescript
registerHandler("sistic", () => import("./handlers/sistic.js"));
registerHandler("sportshub", () => import("./handlers/sportshub.js"));
registerHandler("gbtb", () => import("./handlers/gbtb.js"));
registerHandler("nparks", () => import("./handlers/nparks.js"));
registerHandler("onepa", () => import("./handlers/onepa.js"));
```

- [ ] **Step 4: Run tests — verify no regressions**

Run: `pnpm --filter @sg-today/scraper test`
Expected: 136+ tests pass

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/handlers/ apps/scraper/src/lib/date-handler.ts
git commit -m "feat: add 5 source-specific handlers (sistic, sportshub, gbtb, nparks, onepa)"
```

---

## Phase 2: Migrate Scrapers (Tasks 3-4)

### Task 3: Migrate Simple Scrapers

Migrate scrapers that have minimal parsing logic. For each:
1. Import `extractDateTime` from date-handler
2. Replace inline parsing with handler call
3. Keep the scraper's fetch + field mapping + upsert logic

Migration order:
- [ ] **Step 1: Migrate onepa.ts** — replace parseOnePADate, combineDateAndTime with handler call
- [ ] **Step 2: Migrate nparks.ts** — replace time range extraction with handler call
- [ ] **Step 3: Migrate gardens-by-the-bay.ts** — replace hours extraction with handler call
- [ ] **Step 4: Run tests after each migration**
- [ ] **Step 5: Commit**

---

### Task 4: Migrate Complex Scrapers

Migrate scrapers with heavy parsing or async enrichment:
- [ ] **Step 1: Migrate sports-hub.ts** — move parseDateString + detail enrichment to handler
- [ ] **Step 2: Migrate sistic.ts** — move enrichWithDetailTimes to use handler, keep detail API call
- [ ] **Step 3: Migrate remaining** (eventbrite, meetup, nlb, natgallery, esplanade, stb, zouk, mandai, sentosa)
- [ ] **Step 4: Run full test suite**
- [ ] **Step 5: Commit**

---

## Phase 3: DB Rules Live (Task 5)

### Task 5: Write Real DB Rule extract_logic

Replace the 7 stub rules (`return null;`) in `date_format_rules` with working JS extraction logic.

- [ ] **Step 1: Update recurring_weekday_schedule rule** — port parseRecurringSchedule logic
- [ ] **Step 2: Update closed_on_day rule** — port closed-day logic
- [ ] **Step 3: Update grouped_dates_no_year rule** — port parseGroupedDates logic
- [ ] **Step 4: Update gbtb_date_range_hours rule** — port GBTB hours extraction
- [ ] **Step 5: Update nparks_date_range_hours rule** — port NParks time range extraction
- [ ] **Step 6: Update sportshub_exhibition_hours rule** — port exhibition hours extraction
- [ ] **Step 7: Update onepa_session_time rule** — port sessionTime parsing
- [ ] **Step 8: Test each rule via admin page "Test Rule" button**
- [ ] **Step 9: Commit**

---

## Phase 4: Integration (Task 6)

### Task 6: Integration Test

- [ ] **Step 1: Run full scraper cycle**

```bash
cd apps/scraper && pnpm tsx src/index.ts
```

Verify: scrapers complete, validation runs, no errors.

- [ ] **Step 2: Compare event count before/after**

Query Supabase for total active events. Should be same as before refactor (1085+).

- [ ] **Step 3: Spot-check 10 events per source** — times match source pages
- [ ] **Step 4: Run full test suite** — all 136+ tests pass
- [ ] **Step 5: Final commit**

```bash
git commit -m "feat: complete handler chain refactor — scrapers are thin, rules are primary"
```
