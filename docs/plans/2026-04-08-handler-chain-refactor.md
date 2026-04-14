# Handler Chain Refactor — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move all date/time parsing out of scraper source files into a layered handler chain (DB Rules → Shared Parsers → Source Handlers), making scrapers thin fetch-only modules.

**Architecture:** A `date-handler.ts` orchestrator calls layers in priority order. DB rules (from `date_format_rules` table) are tried first. Shared parsers (`schedule-parser.ts`) handle common patterns. Source-specific handlers (`lib/handlers/`) handle edge cases. If all fail, return null (triggers DeepSeek auto-fix post-scrape).

**Tech Stack:** TypeScript, vitest, Supabase

**Spec:** docs/specs/2026-04-06-self-healing-datetime-system.md (Architecture Principles P1-P4)

**Prerequisites:** Self-healing system Tasks 1-13 are complete. DB migration applied. Admin pages built.

**Status:** ALL TASKS COMPLETE. 998 tests passing (100% line coverage).
- [x] Task 1: date-handler.ts orchestrator (7 tests)
- [x] Task 2: 5 source-specific handlers (sistic, sportshub, gbtb, nparks, onepa)
- [x] Task 3: Migrated 4 scrapers to use shared handlers (sports-hub, gbtb, nparks, onepa)
- [x] Task 4: Migrated sistic.ts to import parseSisticDate/parseDateField from handler
- [x] Task 5: Removed ~414 lines of duplicate code from sistic.ts (724→310 lines)
- [x] Task 6: Created shared `parseDateRangeString()` + 6 new handlers (esplanade, natgallery, stb, mandai, zouk, sentosa)
- [x] Task 7: Updated test imports to use shared modules directly
- [x] Task 8: Full integration test — 187 tests passing, 0 lint errors
- [x] Task 9: Integrated `extractDateTime()` into 5 scrapers (GBTB, NParks, NatGallery, SportsHub, SISTIC) — DB rules tried first during scraping

**Post-completion fixes (2026-04-09 — 2026-04-12):**

After running `audit-rules.ts` against all 1101 DB events, 5 extraction bugs were found and fixed:

| Fix | File | Impact |
|---|---|---|
| Add Layer 0 (parseISODateTime) to date-handler.ts | date-handler.ts | ISO raw_date_text bypasses rule lookup |
| Skip Layer 2 when explicit calendar date present | date-handler.ts | Prevents misidentification of day-of-week as recurring pattern |
| `tryRules()` requires `result.date` | rule-engine.ts | Time-only DB rules no longer block source handlers |
| `parseISODateTime()` converts non-SGT timezones to SGT | date-utils.ts | Fixes 16 meetup timezone mismatches |
| `onepa.handle()` adds date-range format support | handlers/onepa.ts | Fixes 14 onepa multi-session mismatches |
| `sportshub.handle()` extracts date via parseDateString | handlers/sportshub.ts | Fixes 21 sportshub extraction failures |
| `gbtb.handle()` extracts date via parseDateRange | handlers/gbtb.ts | Fixes 24 gbtb extraction failures |
| Audit borrow-time generalised (date-only → borrow stored time) | audit-rules.ts | Sports Hub + GBTB date-only results compared correctly |

Audit accuracy after fixes: **93.8% (1033/1101)**. Remaining 68 mismatches are expected (SISTIC multi-session, recurring onepa/eventbrite use stored next-occurrence date).

**Post-completion: Pipeline integration (2026-04-14):**

5 scrapers with `raw_date_text` now call `extractDateTime()` as primary extraction path:
- **GBTB**: Pipeline handles full date+time; redundant manual hour extraction removed
- **NParks**: Post-parse enrichment loop; pipeline overrides when returning time
- **NatGallery**: Pipeline tried first, falls back to `parseDateString()`
- **SportsHub**: Post-parse enrichment loop; pipeline overrides when returning time
- **SISTIC**: Pipeline tried first (time-only), falls back to `parseDateField()`

Supporting changes:
- `scheduleToISO()` added to date-handler.ts — converts ScheduleResult → ISO timestamp pair
- `gbtb.handle()` fixed to return series end date (was setting `endDate: date` instead of series end)
- `loadRules()` wrapped in try/catch for graceful degradation
- 998 tests, 100% line coverage

---

## File Map

### Existing shared files (created in Phase 1-2):

```
apps/scraper/src/lib/date-handler.ts          # Orchestrator (done)
apps/scraper/src/lib/date-utils.ts             # Shared constants + basic parsers (done)
apps/scraper/src/lib/schedule-parser.ts        # Recurring, multi-session, grouped dates (done)
apps/scraper/src/lib/handlers/sistic.ts        # parseSisticDate, parseDateField (done)
apps/scraper/src/lib/handlers/sportshub.ts     # parseDateString, handle() (done)
apps/scraper/src/lib/handlers/gbtb.ts          # parseDateRange, handle() (done)
apps/scraper/src/lib/handlers/nparks.ts        # parseDateRange, handle() (done)
apps/scraper/src/lib/handlers/onepa.ts         # parseOnePADate, combineDateAndTime (done)
```

### Files to modify in this plan:

```
apps/scraper/src/sources/sistic.ts             # Remove ~250 lines of duplicated parsing
apps/scraper/src/sources/esplanade.ts          # Remove parseDateString (~60 lines)
apps/scraper/src/sources/national-gallery.ts   # Remove parseDateString (~50 lines)
apps/scraper/src/sources/stb.ts               # Remove parseDate (~8 lines)
apps/scraper/src/sources/mandai.ts            # Remove parseMandaiDate (~25 lines)
apps/scraper/src/sources/zouk.ts              # Remove parseDateFromEveId (~17 lines)
apps/scraper/src/sources/sentosa.ts           # Remove parseSentosaDate (~10 lines)
apps/scraper/src/lib/date-utils.ts            # Add parseDateRangeString()
apps/scraper/src/lib/handlers/zouk.ts         # New: parseDateFromEveId
apps/scraper/src/lib/handlers/mandai.ts       # New: parseMandaiDate
apps/scraper/src/lib/handlers/sentosa.ts      # New: parseSentosaDate
apps/scraper/src/lib/handlers/esplanade.ts    # New: handle() using shared parseDateRangeString
apps/scraper/src/lib/handlers/natgallery.ts   # New: parseDateString (Now till + ranges)
apps/scraper/src/lib/handlers/stb.ts          # New: parseDate (MM-DD-YYYY)
apps/scraper/tests/sistic.test.ts             # Update imports to use shared modules
apps/scraper/tests/source-parsers.test.ts     # Update imports to use handlers
```

### Current duplication in sistic.ts to remove:

sistic.ts (724 lines) still contains functions that were already extracted to shared modules:

| sistic.ts function | Shared location | Lines |
|---|---|---|
| `DAY_MAP` (lines 68-90) | `schedule-parser.ts` | 22 |
| `extractDaysFromText()` (lines 102-128) | `schedule-parser.ts` | 26 |
| `parseRecurringSchedule()` (lines 130-249) | `schedule-parser.ts` | 119 |
| `parseGroupedDates()` (lines 257-319) | `schedule-parser.ts` | 62 |
| `parseMultiSessionNotes()` (lines 330-467) | `schedule-parser.ts` | 137 |
| Re-exports with `_` prefix (lines 5-59) | Direct imports | — |
| **Total removable** | | **~250 lines** |

### Remaining scrapers with inline parsing:

| Scraper | Function | Pattern | Lines | Target |
|---|---|---|---|---|
| esplanade.ts | `parseDateString()` | "DD Mon YYYY - DD Mon YYYY", "DD - DD Mon YYYY" | ~60 | shared `parseDateRangeString` |
| national-gallery.ts | `parseDateString()` | "Now till DD Mon YYYY", ranges | ~50 | handler (has "Now till" edge case) |
| stb.ts | `parseDate()` | "MM-DD-YYYY" | ~8 | handler |
| mandai.ts | `parseMandaiDate()` | dateLabels array, native Date() | ~25 | handler |
| zouk.ts | `parseDateFromEveId()` | EVE URL → last 8 digits → YYYYMMDD | ~17 | handler |
| sentosa.ts | `parseSentosaDate()` | "YYYY-MM-DDT00:00:00" + SGT | ~10 | handler |

---

## Phase 3: Clean Up sistic.ts Duplicates (Task 5)

### Task 5: Remove ~250 Lines of Duplicate Code from sistic.ts

sistic.ts imports shared functions with `_` prefix (`_parseMultiSessionNotes`, `_parseRecurringSchedule`, etc.) but still has its own copies of the same functions. The local copies return `DetailTimeResult` which is structurally identical to `ScheduleResult` (`{ start, end, date, endDate }`). This task removes the duplicates and switches to the shared versions.

**Files:**
- Modify: `apps/scraper/src/sources/sistic.ts`
- Modify: `apps/scraper/src/lib/schedule-parser.ts` (may need minor adjustment)

**Critical difference to reconcile:** sistic.ts's `DetailTimeResult.start` is `string` (always non-null), while `ScheduleResult.start` is `string | null`. In practice, the shared `parseMultiSessionNotes` and `parseRecurringSchedule` only return non-null `start` when they return non-null results, so this is compatible. The only change needed is to update sistic.ts callers to handle the nullable type.

- [ ] **Step 1: Check shared parseMultiSessionNotes compatibility**

The shared version in schedule-parser.ts must handle the exact same inputs as sistic's local version. Compare:
- Both parse recurring schedules (day-name patterns)
- Both parse grouped dates ("27 Mar & 24 Jul: 7.30pm")
- Both parse specific-date sessions ("Thu, 08 Jan 2026 7PM - 9.30PM")

Verify the shared version handles all test cases from sistic.test.ts by running:

Run: `pnpm --filter @sg-today/scraper test -- --reporter=verbose`
Expected: 187 tests pass

- [ ] **Step 2: Remove duplicate functions from sistic.ts**

Remove from sistic.ts:
1. `DAY_MAP` constant (lines 68-90)
2. `extractDaysFromText()` function (lines 102-128)
3. `parseRecurringSchedule()` function (lines 130-249)
4. `parseGroupedDates()` function (lines 257-319)
5. `parseMultiSessionNotes()` function (lines 330-467)
6. `DetailTimeResult` interface (lines 61-66) — use `ScheduleResult` instead
7. `_`-prefixed re-exports: remove lines 5-10, 27-28, 57-59

Replace imports at top of sistic.ts with direct imports:

```typescript
import { categorizeEvent } from "../lib/categorize.js";
import { upsertEvents } from "../lib/upsert.js";
import { MONTH_MAP, parseTimeToHHMM, parseTimeRange } from "../lib/date-utils.js";
import {
  parseRecurringSchedule,
  parseMultiSessionNotes,
  type ScheduleResult,
} from "../lib/schedule-parser.js";
import { parseSisticDate, parseDateField } from "../lib/handlers/sistic.js";
import type { EventInsert } from "@sg-today/types";
```

Replace `DetailTimeResult` with `ScheduleResult` in all function signatures and type annotations in sistic.ts.

In `fetchDetailTime()` (which calls `parseMultiSessionNotes`), add null-check on `result.start`:

```typescript
const multiSession = parseMultiSessionNotes(notes, eventDate);
if (multiSession && multiSession.start) {
  return multiSession;
}
```

- [ ] **Step 3: Remove re-exports, keep exports for tests**

sistic.ts currently re-exports `parseSisticDate`, `parseDateField`, `parseTimeToHHMM`, `parseTimeRange`, `parseRecurringSchedule`, `parseMultiSessionNotes` for backward compatibility (tests import from sistic.ts). Remove all re-exports — tests will be updated in Task 7.

Keep only the scraper-specific exports:
- `scrapeSistic()` — main scraper function
- `enrichWithDetailTimes()` — detail API enrichment (used by tests)
- `fetchDetailTime()` — exported for tests

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @sg-today/scraper test`
Expected: Some tests in sistic.test.ts FAIL because imports changed. This is expected — Task 7 fixes imports.

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/sources/sistic.ts
git commit -m "refactor: remove ~250 lines of duplicate parsing from sistic.ts, use shared modules"
```

---

## Phase 4: Migrate Remaining Scrapers (Tasks 6-7)

### Task 6: Add Shared parseDateRangeString + Extract 6 Scrapers' Inline Parsing

**Files:**
- Modify: `apps/scraper/src/lib/date-utils.ts` — add `parseDateRangeString()`
- Create: `apps/scraper/src/lib/handlers/zouk.ts`
- Create: `apps/scraper/src/lib/handlers/mandai.ts`
- Create: `apps/scraper/src/lib/handlers/sentosa.ts`
- Create: `apps/scraper/src/lib/handlers/esplanade.ts`
- Create: `apps/scraper/src/lib/handlers/natgallery.ts`
- Create: `apps/scraper/src/lib/handlers/stb.ts`
- Modify: `apps/scraper/src/lib/date-handler.ts` — register new handlers
- Modify: `apps/scraper/src/sources/esplanade.ts` — remove parseDateString, import handler
- Modify: `apps/scraper/src/sources/national-gallery.ts` — remove parseDateString, import handler
- Modify: `apps/scraper/src/sources/stb.ts` — remove parseDate, import handler
- Modify: `apps/scraper/src/sources/mandai.ts` — remove parseMandaiDate, import handler
- Modify: `apps/scraper/src/sources/zouk.ts` — remove parseDateFromEveId, import handler
- Modify: `apps/scraper/src/sources/sentosa.ts` — remove parseSentosaDate, import handler

- [ ] **Step 1: Add parseDateRangeString to date-utils.ts**

This consolidates the common "DD Mon YYYY - DD Mon YYYY" range pattern that esplanade, national-gallery, gbtb, and nparks all implement independently. Also handles "DD - DD Mon YYYY" same-month ranges.

```typescript
// In apps/scraper/src/lib/date-utils.ts

/**
 * Parse a date range string into [startISO, endISO | null].
 * Handles:
 *   "DD Mon YYYY"                    → single date
 *   "DD Mon YYYY - DD Mon YYYY"      → date range
 *   "DD Mon - DD Mon YYYY"           → range, start borrows end's year
 *   "DD - DD Mon YYYY"               → same-month range
 * Falls back to today's midnight UTC on failure.
 */
export function parseDateRangeString(raw: string): [string, string | null] {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const fallback = today.toISOString();

  const normalised = raw
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

  // Full range: "DD Mon [YYYY] - DD Mon YYYY"
  const rangeMatch = normalised.match(
    /(\d{1,2})\s+([A-Za-z]{3,9})(?:\s+(\d{4}))?\s*-\s*(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/,
  );
  if (rangeMatch) {
    const [, sDay, sMon, sYearRaw, eDay, eMon, eYear] = rangeMatch;
    const sYear = sYearRaw ?? eYear;
    const sMi = MONTH_MAP[sMon.slice(0, 3).toLowerCase()];
    const eMi = MONTH_MAP[eMon.slice(0, 3).toLowerCase()];
    if (sMi !== undefined && eMi !== undefined) {
      const start = new Date(Date.UTC(parseInt(sYear, 10), sMi, parseInt(sDay, 10)));
      const end = new Date(Date.UTC(parseInt(eYear, 10), eMi, parseInt(eDay, 10)));
      if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
        return [start.toISOString(), end.toISOString()];
      }
    }
  }

  // Same-month range: "DD - DD Mon YYYY"
  const sameMonthMatch = normalised.match(
    /(\d{1,2})\s*-\s*(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/,
  );
  if (sameMonthMatch) {
    const [, sDay, eDay, mon, year] = sameMonthMatch;
    const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    if (mi !== undefined) {
      const yearNum = parseInt(year, 10);
      const start = new Date(Date.UTC(yearNum, mi, parseInt(sDay, 10)));
      const end = new Date(Date.UTC(yearNum, mi, parseInt(eDay, 10)));
      if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
        return [start.toISOString(), end.toISOString()];
      }
    }
  }

  // Single date: "DD Mon YYYY" or "Month DD, YYYY"
  const singleMatch =
    normalised.match(/(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/) ||
    normalised.match(/([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/);
  if (singleMatch) {
    let day: string, mon: string, year: string;
    if (/^\d/.test(singleMatch[1])) {
      [, day, mon, year] = singleMatch;
    } else {
      [, mon, day, year] = singleMatch;
    }
    const mi = MONTH_MAP[mon.slice(0, 3).toLowerCase()];
    if (mi !== undefined) {
      const d = new Date(Date.UTC(parseInt(year, 10), mi, parseInt(day, 10)));
      if (!isNaN(d.getTime())) return [d.toISOString(), null];
    }
  }

  return [fallback, null];
}
```

- [ ] **Step 2: Create 6 new handler files**

Each handler exports a `handle()` function and any source-specific parsing functions.

**handlers/zouk.ts:**
```typescript
import type { ScheduleResult } from "../schedule-parser.js";

/** Extract date from Zouk EVE URL: last 8 digits → YYYYMMDD */
export function parseDateFromEveId(url: string): string | null {
  const m = url.match(/EVE\d+?(\d{8})(?:\/|$)/);
  if (!m) {
    const m2 = url.match(/\/EVE(\d+)/);
    if (!m2) return null;
    const digits = m2[1];
    if (digits.length >= 8) {
      const datePart = digits.slice(-8);
      return `${datePart.slice(0, 4)}-${datePart.slice(4, 6)}-${datePart.slice(6, 8)}`;
    }
    return null;
  }
  return `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}`;
}

export function handle(_rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  return null; // Zouk uses parseDateFromEveId on URL, not raw text
}
```

**handlers/mandai.ts:**
```typescript
import type { ScheduleResult } from "../schedule-parser.js";

/** Parse Mandai dateLabels which can be string or string[]. Uses native Date() as fallback. */
export function parseMandaiDate(dateLabels: string | string[] | undefined): string {
  if (!dateLabels) return new Date().toISOString();
  const label = Array.isArray(dateLabels) ? dateLabels[0] : dateLabels;
  if (!label) return new Date().toISOString();
  try {
    const d = new Date(label);
    if (!isNaN(d.getTime())) return d.toISOString();
  } catch { /* ignore */ }
  const dateMatch = label.match(/(\d{1,2}\s+\w+\s+\d{4})/);
  if (dateMatch) {
    try {
      const d = new Date(dateMatch[1]);
      if (!isNaN(d.getTime())) return d.toISOString();
    } catch { /* ignore */ }
  }
  return new Date().toISOString();
}

export function handle(_rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  return null; // Mandai uses parseMandaiDate on dateLabels, not raw text
}
```

**handlers/sentosa.ts:**
```typescript
import type { ScheduleResult } from "../schedule-parser.js";

/** Parse Sentosa ISO-like date: "2026-04-01T00:00:00" → treat as SGT (+08:00) */
export function parseSentosaDate(raw: string): string {
  if (!raw) return new Date().toISOString();
  try {
    const d = new Date(`${raw}+08:00`);
    if (!isNaN(d.getTime())) return d.toISOString();
  } catch { /* ignore */ }
  return new Date().toISOString();
}

export function handle(_rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  return null; // Sentosa uses parseSentosaDate on API dates, not raw text
}
```

**handlers/esplanade.ts:**
```typescript
import { parseDateRangeString } from "../date-utils.js";
import type { ScheduleResult } from "../schedule-parser.js";

/**
 * Esplanade dates are standard "DD Mon YYYY" ranges.
 * Uses shared parseDateRangeString.
 */
export { parseDateRangeString as parseDateString } from "../date-utils.js";

export function handle(_rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  return null; // Esplanade uses parseDateRangeString on date fields, not raw text
}
```

**handlers/natgallery.ts:**
```typescript
import { MONTH_MAP } from "../date-utils.js";
import { parseDateRangeString } from "../date-utils.js";
import type { ScheduleResult } from "../schedule-parser.js";

/**
 * National Gallery specific: handles "Now till DD Mon YYYY" pattern,
 * plus standard ranges via shared parseDateRangeString.
 */
export function parseDateString(raw: string): [string, string | null] {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const nowIso = today.toISOString();

  const normalised = raw.replace(/[–—]/g, "-").trim();

  // "Now till DD Mon YYYY"
  const nowTillMatch = normalised.match(
    /^now\s+(?:till|to|-)\s+(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})/i,
  );
  if (nowTillMatch) {
    const [, day, monStr, year] = nowTillMatch;
    const mon = MONTH_MAP[monStr.toLowerCase()];
    if (mon !== undefined) {
      const end = new Date(Date.UTC(parseInt(year, 10), mon, parseInt(day, 10)));
      if (!isNaN(end.getTime())) return [nowIso, end.toISOString()];
    }
    return [nowIso, null];
  }

  // Standard ranges — delegate to shared utility
  return parseDateRangeString(raw);
}

export function handle(_rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  return null;
}
```

**handlers/stb.ts:**
```typescript
import type { ScheduleResult } from "../schedule-parser.js";

/** Parse Visit Singapore date format: "MM-DD-YYYY" */
export function parseDate(raw: string): string | null {
  const match = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (!match) return null;
  const [, mm, dd, yyyy] = match;
  const date = new Date(Date.UTC(parseInt(yyyy, 10), parseInt(mm, 10) - 1, parseInt(dd, 10)));
  return isNaN(date.getTime()) ? null : date.toISOString();
}

export function handle(_rawText: string, _context?: Record<string, unknown>): ScheduleResult | null {
  return null; // STB uses parseDate on API dates, not raw text
}
```

- [ ] **Step 3: Register new handlers in date-handler.ts**

Add to `date-handler.ts` sourceHandlers map:

```typescript
const sourceHandlers: Record<string, () => Promise<{ handle: SourceHandler }>> = {
  sistic: () => import("./handlers/sistic.js"),
  sportshub: () => import("./handlers/sportshub.js"),
  gbtb: () => import("./handlers/gbtb.js"),
  nparks: () => import("./handlers/nparks.js"),
  onepa: () => import("./handlers/onepa.js"),
  // New handlers:
  zouk: () => import("./handlers/zouk.js"),
  mandai: () => import("./handlers/mandai.js"),
  sentosa: () => import("./handlers/sentosa.js"),
  esplanade: () => import("./handlers/esplanade.js"),
  "national-gallery": () => import("./handlers/natgallery.js"),
  stb: () => import("./handlers/stb.js"),
};
```

- [ ] **Step 4: Update 6 scrapers to import from handlers**

For each scraper, remove the inline function and import from the handler:

**esplanade.ts:**
```typescript
// Remove: function parseDateString() { ... } (~60 lines)
// Add:
import { parseDateRangeString } from "../lib/date-utils.js";
// Replace calls: parseDateString(date) → parseDateRangeString(date)
```

**national-gallery.ts:**
```typescript
// Remove: function parseDateString() { ... } (~50 lines)
// Add:
import { parseDateString } from "../lib/handlers/natgallery.js";
// Calls stay the same: parseDateString(date)
```

**stb.ts:**
```typescript
// Remove: function parseDate() { ... } (~8 lines)
// Add:
import { parseDate } from "../lib/handlers/stb.js";
// Calls stay the same: parseDate(raw)
```

**mandai.ts:**
```typescript
// Remove: function parseMandaiDate() { ... } (~25 lines)
// Add:
import { parseMandaiDate } from "../lib/handlers/mandai.js";
// Calls stay the same: parseMandaiDate(dateLabels)
```

**zouk.ts:**
```typescript
// Remove: function parseDateFromEveId() { ... } (~17 lines)
// Add:
import { parseDateFromEveId } from "../lib/handlers/zouk.js";
// Calls stay the same: parseDateFromEveId(url)
```

**sentosa.ts:**
```typescript
// Remove: function parseSentosaDate() { ... } (~10 lines)
// Add:
import { parseSentosaDate } from "../lib/handlers/sentosa.js";
// Calls stay the same: parseSentosaDate(raw)
```

- [ ] **Step 5: Run tests**

Run: `pnpm --filter @sg-today/scraper test`
Expected: Some tests fail due to imports from sistic.ts — fixed in Task 7.

- [ ] **Step 6: Commit**

```bash
git add apps/scraper/src/lib/date-utils.ts apps/scraper/src/lib/handlers/ apps/scraper/src/lib/date-handler.ts apps/scraper/src/sources/
git commit -m "refactor: extract inline parsing from 6 scrapers into handlers + shared parseDateRangeString"
```

---

### Task 7: Update Test Imports

Tests currently import from `src/sources/sistic.js` which no longer re-exports parsing functions. Update to import from shared modules directly.

**Files:**
- Modify: `apps/scraper/tests/sistic.test.ts`
- Modify: `apps/scraper/tests/source-parsers.test.ts`

- [ ] **Step 1: Update sistic.test.ts imports**

```typescript
// Old:
import {
  parseSisticDate,
  parseDateField,
  parseTimeToHHMM,
  parseTimeRange,
  parseRecurringSchedule,
  parseMultiSessionNotes,
} from "../src/sources/sistic.js";

// New:
import { parseTimeToHHMM, parseTimeRange } from "../src/lib/date-utils.js";
import { parseRecurringSchedule, parseMultiSessionNotes } from "../src/lib/schedule-parser.js";
import { parseSisticDate, parseDateField } from "../src/lib/handlers/sistic.js";
```

- [ ] **Step 2: Update source-parsers.test.ts imports**

```typescript
// Old:
import { parseSisticDate, parseDateField } from "../src/sources/sistic.js";

// New:
import { parseSisticDate, parseDateField } from "../src/lib/handlers/sistic.js";
```

- [ ] **Step 3: Run full test suite**

Run: `pnpm --filter @sg-today/scraper test`
Expected: All 187 tests pass

- [ ] **Step 4: Commit**

```bash
git add apps/scraper/tests/
git commit -m "refactor: update test imports to use shared modules instead of sistic.ts re-exports"
```

---

## Phase 5: Integration (Task 8)

### Task 8: Full Integration Test

- [ ] **Step 1: Run full test suite**

```bash
pnpm --filter @sg-today/scraper test
```

Expected: All 187 tests pass.

- [ ] **Step 2: Run lint**

```bash
pnpm --filter @sg-today/scraper lint
```

Expected: No errors.

- [ ] **Step 3: Verify scraper executes**

```bash
cd apps/scraper && pnpm tsx --env-file=../../.env src/index.ts
```

Verify: scrapers complete, no errors from date parsing changes.

- [ ] **Step 4: Spot-check sistic.ts line count**

Before refactor: 724 lines. After removing ~250 lines of duplicates, should be ~470 lines.

```bash
wc -l apps/scraper/src/sources/sistic.ts
```

- [ ] **Step 5: Verify all scrapers are thin**

Check no scraper in `src/sources/` still has inline date parsing functions:

```bash
grep -n "function parse.*[Dd]ate" apps/scraper/src/sources/*.ts
```

Expected: 0 matches (all parsing moved to handlers or shared utils).

- [ ] **Step 6: Final commit**

```bash
git commit -m "feat: complete handler chain refactor — all scrapers are thin, parsing in shared modules"
```
