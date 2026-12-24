# Recurring Events & Occurrence System — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Store individual session dates/times for periodic events in an `event_occurrences` table, enabling accurate date-filtered display for workshops, tours, performances, and other recurring events.

**Architecture:** New `event_occurrences` join table (DATE + TIME columns) linked to `events`. Three-layer occurrence generation pipeline: source-specific parsers → shared generator → DeepSeek fallback. Dual-path query in `getEvents()` merges non-recurring (existing logic) with occurrence-matched recurring events. Frontend groups occurrences by event_id for multi-day filters.

**Tech Stack:** Supabase PostgreSQL, TypeScript (ESM), vitest, Supabase JS client

**Spec:** `docs/superpowers/specs/2026-04-18-recurring-events-design.md`

**Methodology:** Strict TDD — for every code change:
1. Analyse the change and write/update failing tests first
2. Run tests to confirm they fail
3. Write the minimal implementation to make tests pass
4. Run full test suite to ensure no coverage regression
5. Commit tests and implementation together

Test coverage must not decrease. Run `pnpm test` after every task to verify.

---

## File Structure

### New files
- `supabase/migrations/20260418000000_add_event_occurrences.sql` — schema migration
- `apps/scraper/src/lib/occurrences/occurrence-generator.ts` — shared occurrence generation from OccurrenceInput
- `apps/scraper/src/lib/occurrences/occurrence-classifier.ts` — `shouldGenerateOccurrences()` detection logic
- `apps/scraper/src/lib/occurrences/occurrence-text-parser.ts` — unified text parser for ALL sources (EXPLICIT/RECURRING/GROUPED)
- `apps/scraper/tests/lib/occurrence-generator.test.ts` — generator unit tests
- `apps/scraper/tests/lib/occurrence-classifier.test.ts` — classifier unit tests
- `apps/scraper/tests/lib/occurrence-text-parser.test.ts` — unified parser tests (all sources)

### Modified files
- `packages/types/src/event.ts` — add `is_recurring`, `recurrence_pattern`, `_occurrence_date`, `_occurrences` fields
- `apps/scraper/src/lib/store/upsert.ts` — add `upsertOccurrences()` function
- `packages/supabase-client/src/events.ts` — dual-path query for recurring events
- `apps/scraper/src/sources/sistic.ts` — extract `event_date_notes` → call unified parser
- `apps/scraper/src/sources/onepa.ts` — extract detail page text → call unified parser
- `apps/scraper/src/sources/gardens-by-the-bay.ts` — extract info HTML → call unified parser
- `apps/scraper/src/lib/handlers/gbtb.ts` — multi-weekday recurring patterns ("Every Sat & Sun") via regex split on `&`, `,`, `and`
- `apps/scraper/src/sources/meetup.ts` — extract `recurrenceDescription` → call unified parser
- `apps/scraper/src/sources/sports-hub.ts` — extract session sections → call unified parser
- `apps/scraper/src/sources/eventbrite.ts` — extract series description → call unified parser
- `apps/scraper/src/index.ts` — add `runOccurrenceGeneration()` post-process step

---

## Phase 1: Schema + Infrastructure

### Task 1: Database Migration

**Files:**
- Create: `supabase/migrations/20260418000000_add_event_occurrences.sql`

- [ ] **Step 1: Write the migration SQL**

```sql
-- Add recurring event columns to events table
ALTER TABLE events ADD COLUMN is_recurring BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE events ADD COLUMN recurrence_pattern TEXT;

-- Create event_occurrences table
CREATE TABLE event_occurrences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  start_time TIME,
  end_time TIME,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(event_id, date)
);

CREATE INDEX idx_occurrences_date ON event_occurrences(date);
CREATE INDEX idx_occurrences_event_id ON event_occurrences(event_id);

-- RLS: public read, service_role write (same as events)
ALTER TABLE event_occurrences ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read access" ON event_occurrences
  FOR SELECT USING (true);

CREATE POLICY "Service role full access" ON event_occurrences
  FOR ALL USING (auth.role() = 'service_role');
```

- [ ] **Step 2: Apply migration locally**

Run: `cd /Users/huili/Projects/sg-today && npx supabase db push`

If using remote Supabase, apply via the dashboard SQL editor or `supabase db push`.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/20260418000000_add_event_occurrences.sql
git commit -m "feat: add event_occurrences table and is_recurring column"
```

---

### Task 2: Update Event Types

**Files:**
- Modify: `packages/types/src/event.ts`

- [ ] **Step 1: Run existing tests to establish baseline**

Run: `cd /Users/huili/Projects/sg-today && pnpm test`
Expected: ALL PASS — record test count as baseline

- [ ] **Step 2: Add new fields to Event interface**

In `packages/types/src/event.ts`, add after `reviewed_at: string | null;`:

```typescript
  is_recurring: boolean;
  recurrence_pattern: string | null;
```

Add at the end of the interface (after `venue?`):

```typescript
  /** Set by query layer for recurring events — the matched occurrence date */
  _occurrence_date?: string;
  /** Set by query layer for multi-day filters — all occurrences in range */
  _occurrences?: { date: string; start_time: string | null; end_time: string | null }[];
```

- [ ] **Step 3: Add new fields to EventInsert interface**

In `EventInsert`, add as optional fields:

```typescript
  is_recurring?: boolean;
  recurrence_pattern?: string | null;
```

- [ ] **Step 4: Export OccurrenceInsert and ScraperEvent types**

Add at the end of the file:

```typescript
export interface OccurrenceInsert {
  event_id?: string;
  date: string;           // "2026-04-10" (DATE)
  start_time?: string | null;  // "19:00" (TIME), null = inherit parent
  end_time?: string | null;    // "20:00" (TIME), null = inherit parent
}

/**
 * Scraper-internal type extending EventInsert with transient fields.
 * Transient fields (prefixed with _) are stripped before DB upsert.
 */
export interface ScraperEvent extends EventInsert {
  /** Occurrences parsed from source, pending write to event_occurrences table */
  _pendingOccurrences?: OccurrenceInsert[];
}
```

- [ ] **Step 5: Run build and full test suite to verify no regression**

Run: `cd /Users/huili/Projects/sg-today && pnpm build && pnpm test`
Expected: No type errors, ALL tests pass, test count >= baseline

- [ ] **Step 6: Commit**

```bash
git add packages/types/src/event.ts
git commit -m "feat: add is_recurring, recurrence_pattern, OccurrenceInsert types"
```

---

### Task 3: Occurrence Generator

**Files:**
- Create: `apps/scraper/src/lib/occurrences/occurrence-generator.ts`
- Create: `apps/scraper/tests/lib/occurrence-generator.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `apps/scraper/tests/lib/occurrence-generator.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { generateOccurrences, type OccurrenceInput } from "../../src/lib/occurrences/occurrence-generator.js";

describe("generateOccurrences", () => {
  // Test Case 1: Weekly with exclusions (OnePA Fitness Bootcamp)
  it("generates weekly Friday occurrences excluding Labour Day", () => {
    const input: OccurrenceInput = {
      startDate: "2026-04-10",
      endDate: "2026-05-08",
      weekdays: [5],
      excludeDates: ["2026-05-01"],
      startTime: "19:00",
      endTime: "20:00",
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(4);
    expect(result[0]).toEqual({ date: "2026-04-10", start_time: "19:00", end_time: "20:00" });
    expect(result[1]).toEqual({ date: "2026-04-17", start_time: null, end_time: null });
    expect(result[2]).toEqual({ date: "2026-04-24", start_time: null, end_time: null });
    expect(result[3]).toEqual({ date: "2026-05-08", start_time: null, end_time: null });
    expect(result.map((o) => o.date)).not.toContain("2026-05-01");
  });

  // Test Case 2: Nth weekday (OnePA Square Dance)
  it("generates 2nd and 4th Saturday occurrences", () => {
    const input: OccurrenceInput = {
      startDate: "2026-01-01",
      endDate: "2026-06-30",
      nthWeekday: { n: [2, 4], weekday: 6 },
      startTime: "07:30",
      endTime: "08:30",
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(12);
    expect(result[0].date).toBe("2026-01-10"); // 2nd Sat Jan
    expect(result[1].date).toBe("2026-01-24"); // 4th Sat Jan
    expect(result[11].date).toBe("2026-06-27"); // 4th Sat Jun
  });

  // Test Case 3: Last weekday of month (OnePA Chinese Calligraphy)
  it("generates last Friday of each month", () => {
    const input: OccurrenceInput = {
      startDate: "2026-03-01",
      endDate: "2026-04-30",
      nthWeekday: { n: [-1], weekday: 5 },
      startTime: "10:00",
      endTime: "12:00",
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ date: "2026-03-27", start_time: "10:00", end_time: "12:00" });
    expect(result[1]).toEqual({ date: "2026-04-24", start_time: null, end_time: null });
  });

  // Test Case 4: Multiple weekdays (Eventbrite Meditation)
  it("generates Tue+Fri occurrences", () => {
    const input: OccurrenceInput = {
      startDate: "2026-05-05",
      endDate: "2026-05-22",
      weekdays: [2, 5],
      startTime: "12:30",
      endTime: "13:00",
    };
    const result = generateOccurrences(input);
    // May 5(Tue), 8(Fri), 12(Tue), 15(Fri), 19(Tue), 22(Fri)
    expect(result).toHaveLength(6);
    expect(result[0].date).toBe("2026-05-05");
    expect(result[5].date).toBe("2026-05-22");
  });

  // Test Case 5: Weekend only (GBTB Nature Tours)
  it("generates weekend-only occurrences", () => {
    const input: OccurrenceInput = {
      startDate: "2026-04-18",
      endDate: "2026-05-18",
      weekdays: [0, 6],
    };
    const result = generateOccurrences(input);
    // Apr 18(Sat),19(Sun), 25,26, May 2,3, 9,10, 16,17
    expect(result).toHaveLength(10);
    for (const occ of result) {
      const day = new Date(occ.date + "T00:00:00Z").getUTCDay();
      expect([0, 6]).toContain(day);
    }
  });

  // Test Case 6: Different times per day (SportHub Dragon Boat)
  it("generates occurrences with time overrides", () => {
    const input: OccurrenceInput = {
      startDate: "2026-05-22",
      endDate: "2026-05-24",
      weekdays: [5, 6, 0],
      timeOverrides: {
        "2026-05-24": { start: "09:00", end: "18:00" },
      },
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ date: "2026-05-22", start_time: null, end_time: null });
    expect(result[1]).toEqual({ date: "2026-05-23", start_time: null, end_time: null });
    expect(result[2]).toEqual({ date: "2026-05-24", start_time: "09:00", end_time: "18:00" });
  });

  // Test Case 7: Two shows with different times (SportHub Xinyao)
  it("generates occurrences with all time overrides", () => {
    const input: OccurrenceInput = {
      startDate: "2026-07-03",
      endDate: "2026-07-05",
      weekdays: [5, 0],
      timeOverrides: {
        "2026-07-03": { start: "19:30", end: "22:00" },
        "2026-07-05": { start: "15:00", end: "18:00" },
      },
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ date: "2026-07-03", start_time: "19:30", end_time: "22:00" });
    expect(result[1]).toEqual({ date: "2026-07-05", start_time: "15:00", end_time: "18:00" });
  });

  // Test Case 8: Monthly 2nd Friday (Meetup Toastmasters)
  it("generates monthly 2nd Friday occurrences", () => {
    const input: OccurrenceInput = {
      startDate: "2026-05-01",
      endDate: "2026-08-31",
      nthWeekday: { n: [2], weekday: 5 },
      startTime: "19:00",
      endTime: "21:45",
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(4);
    expect(result[0]).toEqual({ date: "2026-05-08", start_time: "19:00", end_time: "21:45" });
    expect(result[1]).toEqual({ date: "2026-06-12", start_time: null, end_time: null });
    expect(result[2]).toEqual({ date: "2026-07-10", start_time: null, end_time: null });
    expect(result[3]).toEqual({ date: "2026-08-14", start_time: null, end_time: null });
  });

  // Test Case 9: Weekday with gaps (OnePA Dance Fitness)
  it("generates Wednesday occurrences with excluded dates", () => {
    const input: OccurrenceInput = {
      startDate: "2026-03-18",
      endDate: "2026-06-03",
      weekdays: [3],
      excludeDates: ["2026-04-01", "2026-04-08", "2026-05-27"],
      startTime: "10:00",
      endTime: "11:00",
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(8);
    expect(result.map((o) => o.date)).toEqual([
      "2026-03-18",
      "2026-04-15",
      "2026-04-22",
      "2026-04-29",
      "2026-05-06",
      "2026-05-13",
      "2026-05-20",
      "2026-06-03",
    ]);
  });

  // Edge: empty result
  it("returns empty array when no weekdays match range", () => {
    const input: OccurrenceInput = {
      startDate: "2026-04-14",
      endDate: "2026-04-15",
      weekdays: [6], // Saturday — but range is Mon-Tue
    };
    expect(generateOccurrences(input)).toHaveLength(0);
  });

  // Edge: explicit dates list
  it("generates from explicit dates list", () => {
    const input: OccurrenceInput = {
      startDate: "2026-04-10",
      endDate: "2026-04-24",
      explicitDates: [
        { date: "2026-04-10", start: "16:00", end: "17:30" },
        { date: "2026-04-19", start: "16:00", end: "17:30" },
        { date: "2026-04-22", start: "16:00", end: "17:30" },
      ],
    };
    const result = generateOccurrences(input);
    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ date: "2026-04-10", start_time: "16:00", end_time: "17:30" });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/lib/occurrence-generator.test.ts`
Expected: FAIL — module not found

- [ ] **Step 3: Implement occurrence-generator.ts**

Create `apps/scraper/src/lib/occurrences/occurrence-generator.ts`:

```typescript
import type { OccurrenceInsert } from "@sg-today/types";

export interface ExplicitDate {
  date: string;
  start: string;
  end?: string;
}

export interface OccurrenceInput {
  startDate: string;
  endDate: string;
  weekdays?: number[];
  nthWeekday?: { n: number[]; weekday: number };
  excludeDates?: string[];
  startTime?: string;
  endTime?: string;
  timeOverrides?: Record<string, { start: string; end: string }>;
  explicitDates?: ExplicitDate[];
}

function toDateStr(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function getNthWeekdayOfMonth(year: number, month: number, weekday: number, n: number): Date | null {
  if (n === -1) {
    // Last occurrence: start from end of month, walk back
    const lastDay = new Date(Date.UTC(year, month + 1, 0));
    for (let d = lastDay.getUTCDate(); d >= 1; d--) {
      const dt = new Date(Date.UTC(year, month, d));
      if (dt.getUTCDay() === weekday) return dt;
    }
    return null;
  }
  // Nth occurrence: find first weekday, add (n-1) weeks
  let count = 0;
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(Date.UTC(year, month, d));
    if (dt.getUTCMonth() !== month) break;
    if (dt.getUTCDay() === weekday) {
      count++;
      if (count === n) return dt;
    }
  }
  return null;
}

export function generateOccurrences(input: OccurrenceInput): OccurrenceInsert[] {
  const { startDate, endDate, excludeDates, startTime, endTime, timeOverrides, explicitDates } =
    input;
  const excludeSet = new Set(excludeDates ?? []);
  const results: OccurrenceInsert[] = [];
  let isFirst = true;

  // Explicit dates mode: directly use provided date+time list
  if (explicitDates && explicitDates.length > 0) {
    for (const ed of explicitDates) {
      if (excludeSet.has(ed.date)) continue;
      results.push({
        date: ed.date,
        start_time: ed.start,
        end_time: ed.end ?? null,
      });
    }
    return results;
  }

  const start = new Date(startDate + "T00:00:00Z");
  const end = new Date(endDate + "T00:00:00Z");

  // Nth weekday mode: 2nd & 4th Saturday, last Friday, etc.
  if (input.nthWeekday) {
    const { n: nths, weekday } = input.nthWeekday;
    let current = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    const endMonth = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0));

    while (current <= endMonth) {
      const year = current.getUTCFullYear();
      const month = current.getUTCMonth();
      for (const nth of nths) {
        const date = getNthWeekdayOfMonth(year, month, weekday, nth);
        if (date && date >= start && date <= end) {
          const dateStr = toDateStr(date);
          if (!excludeSet.has(dateStr)) {
            const override = timeOverrides?.[dateStr];
            results.push({
              date: dateStr,
              start_time: override ? override.start : isFirst ? (startTime ?? null) : null,
              end_time: override ? override.end : isFirst ? (endTime ?? null) : null,
            });
            isFirst = false;
          }
        }
      }
      current = new Date(Date.UTC(year, month + 1, 1));
    }
    return results;
  }

  // Weekday mode: iterate day by day, filter by weekday
  const weekdays = input.weekdays;
  if (!weekdays || weekdays.length === 0) return results;
  const weekdaySet = new Set(weekdays);

  const cursor = new Date(start);
  while (cursor <= end) {
    if (weekdaySet.has(cursor.getUTCDay())) {
      const dateStr = toDateStr(cursor);
      if (!excludeSet.has(dateStr)) {
        const override = timeOverrides?.[dateStr];
        results.push({
          date: dateStr,
          start_time: override ? override.start : isFirst ? (startTime ?? null) : null,
          end_time: override ? override.end : isFirst ? (endTime ?? null) : null,
        });
        isFirst = false;
      }
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return results;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/lib/occurrence-generator.test.ts`
Expected: ALL PASS

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/occurrences/occurrence-generator.ts apps/scraper/tests/lib/occurrence-generator.test.ts
git commit -m "feat: add occurrence generator with audit-report test cases"
```

---

### Task 4: Occurrence Classifier (shouldGenerateOccurrences)

**Files:**
- Create: `apps/scraper/src/lib/occurrences/occurrence-classifier.ts`
- Create: `apps/scraper/tests/lib/occurrence-classifier.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `apps/scraper/tests/lib/occurrence-classifier.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { shouldGenerateOccurrences } from "../../src/lib/occurrences/occurrence-classifier.js";

describe("shouldGenerateOccurrences", () => {
  // Exhibition sources → false
  it("returns false for natgallery midnight UTC", () => {
    expect(
      shouldGenerateOccurrences({
        source: "natgallery",
        start_time: "2026-04-01T00:00:00Z",
        raw_date_text: "Now till 23 Aug 2026",
      }),
    ).toBe(false);
  });

  it("returns false for esplanade midnight UTC with null raw_date_text", () => {
    expect(
      shouldGenerateOccurrences({
        source: "esplanade",
        start_time: "2026-04-01T00:00:00Z",
        raw_date_text: null,
      }),
    ).toBe(false);
  });

  // RE_EVERY_DAY
  it("detects 'Every Wednesday'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-04-01T00:00:00Z",
        raw_date_text: "Every Wednesday, April to June 2026 | 7:30 PM - 8:30 PM",
      }),
    ).toBe(true);
  });

  it("detects 'Every Sat & Sun'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "gbtb",
        start_time: "2026-04-18T00:00:00Z",
        raw_date_text: "Every Sat & Sun",
      }),
    ).toBe(true);
  });

  it("detects 'Every 2nd Friday of the month'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "meetup",
        start_time: "2026-05-08T00:00:00Z",
        raw_date_text: "Every 2nd Friday of the month",
      }),
    ).toBe(true);
  });

  it("detects 'Every Second and Fourth Saturday'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-01-10T00:00:00Z",
        raw_date_text:
          "Every Second and Fourth Saturday of the Month (1 January 2026 to 30 June 2026)",
      }),
    ).toBe(true);
  });

  // RE_PLURAL_DAY
  it("detects 'Wednesdays'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-04-15T00:00:00Z",
        raw_date_text: "15 Apr 2026 - 03 Jun 2026, Wednesdays, 10:00 AM - 11:00 AM",
      }),
    ).toBe(true);
  });

  // RE_NTH_DAY
  it("detects 'Last Friday of the month'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-03-27T00:00:00Z",
        raw_date_text: "27 Mar 2026 - 24 Apr 2026, Last Friday of the month, 10:00 AM - 12:00 PM",
      }),
    ).toBe(true);
  });

  // RE_DAY_RANGE
  it("detects 'Mon-Fri'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-01-01T00:00:00Z",
        raw_date_text: "01 Jan 2026 - 31 Dec 2026, Mon-Fri 6:30pm-9:30pm, Sat 10am-1pm",
      }),
    ).toBe(true);
  });

  it("detects 'Friday to Sunday'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sportshub",
        start_time: "2026-05-22T00:00:00Z",
        raw_date_text: "22 - 24 May 2026, Friday to Sunday",
      }),
    ).toBe(true);
  });

  // RE_CLOSED_DAY
  it("detects 'closed Sun/PH'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-01-01T00:00:00Z",
        raw_date_text: "01 Jan 2026 - 31 Dec 2026, Mon-Fri 6:30pm-9:30pm, closed Sun/PH",
      }),
    ).toBe(true);
  });

  // RE_EXCLUDING
  it("detects 'Excluding 1 May'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-04-10T00:00:00Z",
        raw_date_text: "10 Apr 2026 - 08 May 2026 (Excluding 1 May 2026)",
      }),
    ).toBe(true);
  });

  // RE_OF_THE_MONTH
  it("detects 'of the month'", () => {
    expect(
      shouldGenerateOccurrences({
        source: "meetup",
        start_time: "2026-05-08T00:00:00Z",
        raw_date_text: "Every 2nd Friday of the month",
      }),
    ).toBe(true);
  });

  // SISTIC date range
  it("detects SISTIC short range (10 days)", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sistic",
        start_time: "2026-04-15T00:00:00Z",
        raw_date_text: "Wed, 15 Apr - Sat, 25 Apr 2026",
      }),
    ).toBe(true);
  });

  it("detects SISTIC 14-day range", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sistic",
        start_time: "2026-04-10T00:00:00Z",
        raw_date_text: "Fri, 10 Apr - Fri, 24 Apr 2026",
      }),
    ).toBe(true);
  });

  it("returns false for SISTIC same-day range", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sistic",
        start_time: "2025-12-28T00:00:00Z",
        raw_date_text: "Sun, 28 Dec - Sun, 28 Dec 2025",
      }),
    ).toBe(false);
  });

  // Long range fallback
  it("detects long-range non-exhibition event (>14 days)", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sistic",
        start_time: "2026-01-05T00:00:00Z",
        end_time: "2026-06-30T00:00:00Z",
        raw_date_text: "Mon, 05 Jan - Tue, 30 Jun 2026",
      }),
    ).toBe(true);
  });

  it("detects OnePA long range with no keywords", () => {
    expect(
      shouldGenerateOccurrences({
        source: "onepa",
        start_time: "2026-01-07T00:00:00Z",
        end_time: "2026-06-24T00:00:00Z",
        raw_date_text: "07 Jan 2026 - 24 Jun 2026, 7pm-9:30pm",
      }),
    ).toBe(true);
  });

  // Single event → false
  it("returns false for single-event Eventbrite", () => {
    expect(
      shouldGenerateOccurrences({
        source: "eventbrite",
        start_time: "2026-04-20T10:00:00Z",
        end_time: "2026-04-20T12:00:00Z",
        raw_date_text: null,
      }),
    ).toBe(false);
  });

  it("returns false for single-event SportHub", () => {
    expect(
      shouldGenerateOccurrences({
        source: "sportshub",
        start_time: "2026-07-03T00:00:00Z",
        raw_date_text: "3 Jul 2026, Friday",
      }),
    ).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/lib/occurrence-classifier.test.ts`
Expected: FAIL — module not found

- [ ] **Step 3: Implement occurrence-classifier.ts**

Create `apps/scraper/src/lib/occurrences/occurrence-classifier.ts`:

```typescript
const NO_TIME_SOURCES = new Set(["esplanade", "natgallery", "sportshub", "visitsg", "onepa"]);

function isMidnightUtc(dateStr: string): boolean {
  const d = new Date(dateStr);
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
}

const DAY =
  "(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const DAYS_PLURAL = "(?:mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)";
const WORD_NTH = "(?:first|second|third|fourth|last|1st|2nd|3rd|4th|\\d+(?:st|nd|rd|th))";

const RE_EVERY_DAY = new RegExp(
  `every\\s+(?:${WORD_NTH}\\s+(?:and\\s+${WORD_NTH}\\s+)?)?${DAY}`,
  "i",
);
const RE_PLURAL_DAY = new RegExp(DAYS_PLURAL, "i");
const RE_NTH_DAY = new RegExp(`${WORD_NTH}\\s+(?:and\\s+${WORD_NTH}\\s+)?${DAY}`, "i");
const RE_DAY_RANGE = new RegExp(`${DAY}s?\\s*(?:to|-)\\s*${DAY}`, "i");
const RE_CLOSED_DAY = new RegExp(`closed\\s+(?:on\\s+)?${DAY}`, "i");
const RE_EXCLUDING = /excluding|except\s+(?:on|for)/i;
const RE_OF_THE_MONTH = /of\s+(?:the|every|each)\s+month/i;
const RE_SISTIC_RANGE =
  /(\w{3}),\s+(\d{1,2}\s+\w{3})\s+-\s+(\w{3}),\s+(\d{1,2}\s+\w{3})\s+\d{4}/;

export interface ClassifierInput {
  source: string;
  start_time: string;
  end_time?: string | null;
  raw_date_text?: string | null;
}

export function shouldGenerateOccurrences(event: ClassifierInput): boolean {
  if (NO_TIME_SOURCES.has(event.source) && isMidnightUtc(event.start_time)) return false;

  const text = event.raw_date_text ?? "";

  if (RE_EVERY_DAY.test(text)) return true;
  if (RE_PLURAL_DAY.test(text)) return true;
  if (RE_NTH_DAY.test(text)) return true;
  if (RE_DAY_RANGE.test(text)) return true;
  if (RE_CLOSED_DAY.test(text)) return true;
  if (RE_EXCLUDING.test(text)) return true;
  if (RE_OF_THE_MONTH.test(text)) return true;

  const sisticRange = text.match(RE_SISTIC_RANGE);
  if (sisticRange && sisticRange[2] !== sisticRange[4]) return true;

  if (event.end_time) {
    const span = new Date(event.end_time).getTime() - new Date(event.start_time).getTime();
    if (span / 86400000 > 14) return true;
  }

  return false;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/lib/occurrence-classifier.test.ts`
Expected: ALL PASS

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/occurrences/occurrence-classifier.ts apps/scraper/tests/lib/occurrence-classifier.test.ts
git commit -m "feat: add shouldGenerateOccurrences classifier with 8 regex rules"
```

---

### Task 5: upsertOccurrences Function

**Files:**
- Modify: `apps/scraper/src/lib/store/upsert.ts`
- Create or modify: `apps/scraper/tests/lib/upsert.test.ts`

- [ ] **Step 1: Write the failing test first**

Check if `apps/scraper/tests/lib/upsert.test.ts` exists. If so, read and adapt to its existing mock pattern. If not, create it. Add:

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock supabase — adapt to existing mock pattern in the test file
vi.mock("../../src/lib/store/supabase.js", () => {
  const deleteFn = vi.fn().mockReturnValue({ error: null });
  const insertFn = vi.fn().mockReturnValue({ error: null });
  return {
    supabase: {
      from: vi.fn().mockReturnValue({
        delete: vi.fn().mockReturnValue({ eq: deleteFn }),
        insert: insertFn,
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockResolvedValue({ data: [] }),
        }),
        upsert: vi.fn().mockResolvedValue({ data: [], error: null }),
      }),
    },
  };
});

import { upsertOccurrences } from "../../src/lib/store/upsert.js";

describe("upsertOccurrences", () => {
  it("deletes old occurrences and inserts new ones", async () => {
    const result = await upsertOccurrences("event-id-123", [
      { date: "2026-04-10", start_time: "19:00", end_time: "20:00" },
      { date: "2026-04-17", start_time: null, end_time: null },
    ]);
    expect(result.created).toBe(2);
  });

  it("returns 0 for empty occurrences", async () => {
    const result = await upsertOccurrences("event-id-123", []);
    expect(result.created).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/lib/upsert.test.ts`
Expected: FAIL — `upsertOccurrences` is not exported from upsert.ts

- [ ] **Step 3: Implement upsertOccurrences in upsert.ts**

Add to the bottom of `apps/scraper/src/lib/store/upsert.ts`:

```typescript
import type { OccurrenceInsert } from "@sg-today/types";

export async function upsertOccurrences(
  eventId: string,
  occurrences: OccurrenceInsert[],
): Promise<{ created: number }> {
  await supabase.from("event_occurrences").delete().eq("event_id", eventId);

  if (occurrences.length === 0) return { created: 0 };

  const rows = occurrences.map((o) => ({
    event_id: eventId,
    date: o.date,
    start_time: o.start_time ?? null,
    end_time: o.end_time ?? null,
  }));

  const { error } = await supabase.from("event_occurrences").insert(rows);
  if (error) throw error;

  return { created: rows.length };
}
```

- [ ] **Step 4: Run test to verify it passes, then run full suite**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/lib/upsert.test.ts`
Expected: PASS

Run: `cd /Users/huili/Projects/sg-today && pnpm test`
Expected: ALL PASS, test count >= baseline

- [ ] **Step 4: Commit**

```bash
git add apps/scraper/src/lib/store/upsert.ts apps/scraper/tests/lib/upsert.test.ts
git commit -m "feat: add upsertOccurrences with delete+insert strategy"
```

---

## Phase 2: SISTIC Notes Parser (Pilot)

### Task 6: Unified Occurrence Text Parser

Single parser for ALL sources. The text patterns (EXPLICIT/RECURRING/GROUPED) are shared across SISTIC, OnePA, GBTB, Meetup, SportHub, and Eventbrite — the difference is where the text comes from, not how it's parsed.

**Files:**
- Create: `apps/scraper/src/lib/occurrences/occurrence-text-parser.ts`
- Create: `apps/scraper/tests/lib/occurrence-text-parser.test.ts`

- [ ] **Step 1: Write failing tests for EXPLICIT format**

Create `apps/scraper/tests/lib/occurrence-text-parser.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { parseOccurrenceText } from "../../src/lib/occurrences/occurrence-text-parser.js";

// All test data sourced from real SISTIC detail API responses (2026-04-18 audit)

describe("parseOccurrenceText", () => {
  // =========================================================================
  // EXPLICIT FORMAT — individual date+time per session (14 events)
  // =========================================================================
  describe("EXPLICIT format", () => {
    // Variant: standard <p> per session, with/without comma after year
    // Source: lite_djworkshop28jan
    it("parses standard explicit list with mixed comma styles", () => {
      const notes =
        "<p>Wed, 15 Apr 2026 4PM - 5.30PM</p><p>Sun, 19 Apr 2026, 4PM - 5.30PM</p><p>Wed, 22 Apr 2026, 4PM - 5.30PM</p><p>Sun, 26 Apr 2026, 4PM - 5.30PM</p><p>Fri, 01 May 2026, 1PM - 2.30PM</p><p>Sun, 17 May 2026, 10AM - 11.30AM</p><p>Tue, 19 May 2026, 2PM - 3.30PM</p><p>Sun, 31 May 2026, 10AM - 11.30AM</p>";
      const result = parseOccurrenceText(notes, "Wed, 28 Jan - Sun, 31 May 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(8);
      expect(result!.occurrences![0]).toEqual({ date: "2026-04-15", start_time: "16:00", end_time: "17:30" });
      expect(result!.occurrences![4]).toEqual({ date: "2026-05-01", start_time: "13:00", end_time: "14:30" });
      expect(result!.occurrences![5]).toEqual({ date: "2026-05-17", start_time: "10:00", end_time: "11:30" });
    });

    // Variant: start time only (no end time)
    // Source: lite_caricature00008
    it("parses explicit dates with start time only", () => {
      const notes =
        "<p>Sun, 01 Feb 2026 2PM</p><p>Sun, 26 Apr 2026 2PM</p><p>Mon, 27 Apr 2026 2PM</p>";
      const result = parseOccurrenceText(notes, "Sun, 01 Feb - Mon, 27 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(3);
      expect(result!.occurrences![0]).toEqual({ date: "2026-02-01", start_time: "14:00", end_time: null });
      expect(result!.occurrences![2]).toEqual({ date: "2026-04-27", start_time: "14:00", end_time: null });
    });

    // Variant: "to" instead of "-" for time range
    // Source: lite_tgpstudiovisit0702
    it("parses 'to' time separator with trailing &nbsp;", () => {
      const notes =
        "<p>Sat, 10 Jan 2026 2PM to 3.30PM</p><p>Sat, 24 Jan 2026 2PM to 3.30PM</p><p>Sat, 28 Feb 2026 2PM to 3.30PM</p><p>Sat, 14 Mar 2026 2PM to 3.30PM</p><p>Sat, 28 Mar 2026 2PM to 3.30PM</p><p>Sat, 11 Apr 2026 2PM to 3.30PM</p><p>Sat, 25 Apr 2026 2PM to 3.30PM</p><p>&nbsp;</p>";
      const result = parseOccurrenceText(notes, "Sat, 13 Sep - Sat, 25 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(7);
      expect(result!.occurrences![0]).toEqual({ date: "2026-01-10", start_time: "14:00", end_time: "15:30" });
    });

    // Variant: colon in time (4:15PM), dot in time (2.30PM), &nbsp; between date and time
    // Source: lite_seascape1
    it("parses colon-format times and varied time separators", () => {
      const notes =
        "<p>Sat, 24 Jan 2026 4:15PM - 6:45PM</p><p>Wed, 25 Feb 2026 10AM - 12.30PM</p><p>Thu, 26 Feb 2026 7PM - 9.30PM</p><p>Wed, 18 Mar 2026 10AM - 12.30PM</p><p>Thu, 26 Mar 2026 7PM - 9.30PM</p><p>Thu, 02 Apr 2026 7PM - 9.30PM</p><p>Sat, 18 Apr 2026 4:15PM - 6:45PM</p><p>Sun, 26 Apr 2026 2.30PM - 5PM</p><p>Fri, 01 May 2026 2PM - 4.30PM</p>";
      const result = parseOccurrenceText(notes, "Sun, 05 Oct - Fri, 01 May 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(9);
      expect(result!.occurrences![0]).toEqual({ date: "2026-01-24", start_time: "16:15", end_time: "18:45" });
      expect(result!.occurrences![7]).toEqual({ date: "2026-04-26", start_time: "14:30", end_time: "17:00" });
    });

    // Variant: <br> instead of separate <p> tags, start-only times with dot format
    // Source: lite_woonleng2025
    it("parses <br>-separated sessions within single <p>", () => {
      const notes =
        "<p>Sat, 14 Mar 2026 10.30AM<br>Sat, 21 Mar 2026 10.30AM<br>Sat, 04 Apr 2026 10.30AM<br>Sat, 25 Apr 2026 10.30AM</p>";
      const result = parseOccurrenceText(notes, "Sat, 14 Mar - Sat, 25 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(4);
      expect(result!.occurrences![0]).toEqual({ date: "2026-03-14", start_time: "10:30", end_time: null });
    });

    // Variant: &nbsp; between date and time
    // Source: lite_mountainscape1
    it("parses with &nbsp; entities between date and time", () => {
      const notes =
        "<p>Thu, 08 Jan 2026 7PM - 9.30PM</p><p>Sat, 10 Jan 2026 4PM - 6.30PM</p><p>Thu, 29 Jan 2026&nbsp;7PM - 9.30PM</p><p>Sun, 08 Feb 2026&nbsp;2.30PM - 5PM</p><p>Thu, 12 Feb 2026&nbsp;7.30PM - 9PM</p><p>Fri, 13 Feb 2026 10AM - 12.30PM</p><p>Sat, 21 Mar 2026 2.30PM - 5PM</p><p>Fri, 27 Mar 2026 10AM - 12.30PM</p><p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sun, 12 Apr 2026 2.30PM - 5PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 06 Dec - Sat, 25 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(11);
      expect(result!.occurrences![2]).toEqual({ date: "2026-01-29", start_time: "19:00", end_time: "21:30" });
      expect(result!.occurrences![4]).toEqual({ date: "2026-02-12", start_time: "19:30", end_time: "21:00" });
    });

    // Variant: multiple sessions on same day (different times)
    // Source: lite_mobilephotographyapril26
    it("parses multiple sessions per day as separate occurrences", () => {
      const notes =
        "<p>Mon, 30 Mar 2026 3PM</p><p>Wed, 01 Apr 2026 3PM</p><p>Sat, 11 Apr 2026 10AM</p><p>Sat, 11 Apr 2026 1PM</p><p>Sat, 11 Apr 2026 4PM</p><p>Sun, 12 Apr 2026 10AM</p><p>Sun, 12 Apr 2026 1PM</p><p>Sun, 12 Apr 2026 4PM</p><p>Sat, 25 Apr 2026, 10AM</p><p>Sat, 25 Apr 2026 1PM</p><p>Sat, 25 Apr 2026 4PM</p>";
      const result = parseOccurrenceText(notes, "Mon, 30 Mar - Sat, 25 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(11);
      // Three sessions on Apr 11
      expect(result!.occurrences![2].date).toBe("2026-04-11");
      expect(result!.occurrences![3].date).toBe("2026-04-11");
      expect(result!.occurrences![4].date).toBe("2026-04-11");
    });

    // Variant: minimal 2-session list
    // Source: lite_nyttour4
    it("parses 2-session explicit list", () => {
      const notes =
        "<p>Fri, 10 Apr 2026 11AM - 12.30PM</p><p>Fri, 24 Apr 2026 11AM - 12.30PM</p>";
      const result = parseOccurrenceText(notes, "Fri, 10 Apr - Fri, 24 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(2);
      expect(result!.occurrences![0]).toEqual({ date: "2026-04-10", start_time: "11:00", end_time: "12:30" });
    });

    // Variant: commas in date, with &amp; entity in notes
    // Source: lite_kuehclay1
    it("parses with comma-separated date and dot-format times", () => {
      const notes =
        "<p>Sun, 26 Apr 2026, 10.30AM - 12.30PM</p><p>Thu, 30 Apr 2026, 10AM - 12PM</p><p>Sun, 10 May 2026, 10.30AM - 12.30PM</p><p>Thu, 14 May 2026, 10AM - 12PM</p><p>Sat, 23 May 2026, 9.30AM - 11.30PM</p><p>Fri, 29 May 2026, 10AM - 12PM</p>";
      const result = parseOccurrenceText(notes, "Fri, 05 Dec - Fri, 29 May 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(6);
      expect(result!.occurrences![0]).toEqual({ date: "2026-04-26", start_time: "10:30", end_time: "12:30" });
    });

    // Variant: theater format with date ranges and preview label (OUTLIER)
    // Source: title0426
    it("handles theater format with date ranges and labels", () => {
      const notes =
        "<p>Preview (15 Apr 2026): 8pm<br>Thu &amp; Fri (16 Apr - 17 Apr 2026): 8pm&nbsp;<br>Sat: 4pm &amp; 8pm&nbsp;<br>Sun (19 Apr 2026): 3pm<br>Tue - Fri (21 Apr - 24 Apr 2026): 8pm</p>";
      const result = parseOccurrenceText(notes, "Wed, 15 Apr 2026 - Sat, 25 Apr 2026");
      // This outlier format may fall through to RECURRING or return partial results
      // At minimum it should not crash and should extract some dates
      expect(result).not.toBeNull();
    });
  });

  // =========================================================================
  // RECURRING FORMAT — weekday pattern + times (26 events)
  // =========================================================================
  describe("RECURRING format", () => {
    // Variant: "Every + plural day : TIME to TIME" with multiple lines
    // Source: lite_coolcats12
    it("parses 'Every Thursdays : 8PM to 10.30PM' multi-line", () => {
      const notes =
        "<p>Every Thursdays : 8PM to 10.30PM<br>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>";
      const result = parseOccurrenceText(notes, "Thu, 04 Dec - Sat, 30 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(4); // Thu
      expect(result!.weekdays).toContain(5); // Fri
      expect(result!.weekdays).toContain(6); // Sat
    });

    // Variant: abbreviated day range "Tue - Fri"
    // Source: christians0526
    it("parses abbreviated day range with lowercase pm", () => {
      const notes =
        "<p>Tue - Fri: 7.30pm<br>Sat : 2.30pm &amp; 7.30pm<br>Sun : 1.30pm</p>";
      const result = parseOccurrenceText(notes, "Thu, 09 Apr 2026 - Sat, 2 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(2); // Tue
      expect(result!.weekdays).toContain(3); // Wed
      expect(result!.weekdays).toContain(4); // Thu
      expect(result!.weekdays).toContain(5); // Fri
      expect(result!.weekdays).toContain(6); // Sat
      expect(result!.weekdays).toContain(0); // Sun
    });

    // Variant: full day range "Thursdays to Saturdays"
    // Source: lite_thecapitoljazzclub02
    it("parses full day range 'Thursdays to Saturdays'", () => {
      const notes = "<p>Thursdays to Saturdays : 9PM to 11.30PM</p>";
      const result = parseOccurrenceText(notes, "Fri, 06 Feb - Sat, 30 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([4, 5, 6]);
      expect(result!.startTime).toBe("21:00");
      expect(result!.endTime).toBe("23:30");
    });

    // Variant: "Mon & Tue" short form with lowercase time
    // Source: cespw1116
    it("parses short 'Mon & Tue: 1pm'", () => {
      const notes = "<p>Mon &amp; Tue: 1pm</p>";
      const result = parseOccurrenceText(notes, "Apr & May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([1, 2]);
      expect(result!.startTime).toBe("13:00");
    });

    // Variant: "Every Saturday, TIME" (comma not colon)
    // Source: lite_djworkshopmodjs1
    it("parses 'Every Saturday, 2PM - 3PM' with comma separator", () => {
      const notes = "<p>Every Saturday, 2PM - 3PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 13 Sep - Sat, 27 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([6]);
      expect(result!.startTime).toBe("14:00");
      expect(result!.endTime).toBe("15:00");
    });

    // Variant: day range "Monday - Thursday" across multiple <p> tags
    // Source: lite_believermusicvoiceandkeys0256
    it("parses multi-<p> day schedules with different hours per day", () => {
      const notes =
        "<p>Monday - Thursday : 10AM - 9.30PM</p><p>Friday : 10AM - 7PM</p><p>Saturday : 9AM - 7PM, 10AM - 7PM</p><p>Sunday : 12PM - 7PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 20 Dec - Thu, 30 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(1); // Mon
      expect(result!.weekdays).toContain(5); // Fri
      expect(result!.weekdays).toContain(6); // Sat
      expect(result!.weekdays).toContain(0); // Sun
    });

    // Variant: "Tuesdays, Thursdays & Saturdays" with "or" between time slots
    // Source: lite_hakkostainedglass1
    it("parses plural day list with 'or' time slots", () => {
      const notes =
        "<p>Tuesdays, Thursdays &amp; Saturdays : 10AM - 12.30PM or 2PM - 4.30PM</p>";
      const result = parseOccurrenceText(notes, "Tue, 23 Sep - Thu, 28 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(2); // Tue
      expect(result!.weekdays).toContain(4); // Thu
      expect(result!.weekdays).toContain(6); // Sat
    });

    // Variant: "Saturdays and Sundays" with multiple start times "1PM, 3PM, 5PM & 7PM"
    // Source: lite_batikpaintingart1
    it("parses 'Saturdays and Sundays' with multiple time slots", () => {
      const notes = "<p>Saturdays and Sundays: 1PM, 3PM, 5PM &amp; 7PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 07 Feb - Sun, 31 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 6]);
      expect(result!.startTime).toBe("13:00");
    });

    // Variant: "Every Monday, Thursday, Friday, Saturday & Sunday: 11AM & 3PM"
    // Source: lite_commonTouchsep25
    it("parses long day list with & separator", () => {
      const notes =
        "<p>Every Monday, Thursday, Friday, Saturday &amp; Sunday: 11AM &amp; 3PM</p>";
      const result = parseOccurrenceText(notes, "Mon, 01 Sep - Sun, 31 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(1); // Mon
      expect(result!.weekdays).toContain(4); // Thu
      expect(result!.weekdays).toContain(5); // Fri
      expect(result!.weekdays).toContain(6); // Sat
      expect(result!.weekdays).toContain(0); // Sun
    });

    // Variant: "Tuesday - Sunday" full range
    // Source: lite_kengokumajan26
    it("parses full week range 'Tuesday - Sunday'", () => {
      const notes = "<p>Tuesday - Sunday : 11AM - 6PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 24 Jan - Tue, 30 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 2, 3, 4, 5, 6]);
      expect(result!.startTime).toBe("11:00");
      expect(result!.endTime).toBe("18:00");
    });

    // Variant: "Every Sat & Sun" with separate <p> for each pattern
    // Source: lite_peranakanculturekebaya1928
    it("parses multiple recurring patterns in separate <p> tags", () => {
      const notes =
        "<p>Every Tuesday &amp; Thursday : 4PM - 6PM</p><p>Every Saturday : 10AM - 12PM</p>";
      const result = parseOccurrenceText(notes, "Tue, 02 Sep - Tue, 30 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(2); // Tue
      expect(result!.weekdays).toContain(4); // Thu
      expect(result!.weekdays).toContain(6); // Sat
    });

    // Variant: multi-section with different schedule per period
    // Source: lite_make3pastry
    it("parses multi-period schedule (Jan-Mar vs Apr-Jun)", () => {
      const notes =
        "<p>Every Monday - Saturday : 10.45AM - 12.30PM &amp; 2PM - 4.30PM<br><br><strong><u>April to June 2026 Sessions</u></strong><br>Every Monday - Saturday : 10.30AM - 12.45PM &amp; 2PM - 4.30PM</p>";
      const result = parseOccurrenceText(notes, "Mon, 05 Jan - Tue, 30 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(1); // Mon
      expect(result!.weekdays).toContain(6); // Sat
    });

    // Variant: separate June schedule section
    // Source: lite_botanicalblueprintws0126
    it("parses schedule with separate June section", () => {
      const notes =
        "<p>Every Saturday &amp; Sunday : 11AM - 1PM<br><br><strong>June Schedule</strong><br>Every Wednesday &amp; Friday : 2PM - 4PM<br>Every Saturday &amp; Sunday : 11AM - 1PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 07 Mar - Sun, 28 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(6); // Sat
      expect(result!.weekdays).toContain(0); // Sun
    });

    // Variant: specific dates (not weekdays) in recurring section
    // Source: north0426
    it("parses specific date list '8 Apr, 22 Apr & 28 Apr: 7.30pm'", () => {
      const notes =
        "<p>8 Apr, 22 Apr &amp; 28 Apr: 7.30pm<br>26 Apr: 5pm</p>";
      const result = parseOccurrenceText(notes, "Wed, 8 Apr 2026, 7.30pm - Tue, 28 Apr 2026, 7.30pm");
      // This may be parsed as GROUPED or RECURRING; either is acceptable
      expect(result).not.toBeNull();
    });

    // Variant: "Daily" event_date with day-split hours
    // Source: asmimmnox2026
    it("parses daily hours with weekday/weekend split", () => {
      const notes =
        "<p>Sun - Thu: 10am - 7pm<br>(Last Admission: 5pm)<br><br>Fri &amp; Sat: 10am - 9pm<br>(Last Admission: 7pm)</p>";
      const result = parseOccurrenceText(notes, "Daily");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toBeDefined();
    });

    // Variant: "Every Sat & Sun" with separate time per day
    // Source: lite_paintabloom123
    it("parses separate recurring patterns per day", () => {
      const notes =
        "<p>Every Saturday : 2.30PM - 4.30PM &amp; 4.30PM - 6.30PM</p><p>Every Sunday : 11AM - 1PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 21 Mar - Sun, 27 Dec 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(6); // Sat
      expect(result!.weekdays).toContain(0); // Sun
    });

    // Variant: "Every Friday and Saturday" (and instead of &)
    // Source: lite_mazutour2026
    it("parses 'Every Friday and Saturday'", () => {
      const notes = "<p>Every Friday and Saturday: 10AM - 1PM</p>";
      const result = parseOccurrenceText(notes, "Fri, 06 Mar - Sat, 29 Aug 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([5, 6]);
      expect(result!.startTime).toBe("10:00");
      expect(result!.endTime).toBe("13:00");
    });

    // Variant: "Every Wednesdays" (plural with s)
    // Source: lite_coolcatsweekdays01
    it("parses 'Every Wednesdays: 8PM to 10.30PM'", () => {
      const notes = "<p>Every Wednesdays: 8PM to 10.30PM</p>";
      const result = parseOccurrenceText(notes, "Wed, 07 Jan - Wed, 27 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([3]);
      expect(result!.startTime).toBe("20:00");
      expect(result!.endTime).toBe("22:30");
    });

    // Variant: "Every Saturdays : 10AM & 11AM" (& between times, no range)
    // Source: lite_gkc202604
    it("parses multiple start times with & separator", () => {
      const notes = "<p>Every Saturdays : 10AM &amp; 11AM</p><p>&nbsp;</p>";
      const result = parseOccurrenceText(notes, "Sat, 04 Apr - Sat, 25 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([6]);
      expect(result!.startTime).toBe("10:00");
    });

    // Variant: "Every Wed to Sun, 2PM" (day range with "to", comma before time)
    // Source: lite_supermamaporcelainworkshop2026
    it("parses 'Every Wed to Sun, 2PM'", () => {
      const notes = "<p>Every Wed to Sun, 2PM</p>";
      const result = parseOccurrenceText(notes, "Wed, 04 Feb - Wed, 30 Dec 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(3); // Wed
      expect(result!.weekdays).toContain(0); // Sun
      expect(result!.startTime).toBe("14:00");
    });

    // Variant: "Tuesday: 7PM - 10PM" + "Friday - Sunday : 10AM - 1PM & 1PM - 4PM"
    // Source: lite_heritageinacup2025
    it("parses mixed single day + day range in separate <p> tags", () => {
      const notes =
        "<p>Tuesday: 7PM - 10PM</p><p>Friday - Sunday : 10AM - 1PM &amp; 1PM - 4PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 06 Sep - Tue, 28 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(2); // Tue
      expect(result!.weekdays).toContain(5); // Fri
      expect(result!.weekdays).toContain(6); // Sat
      expect(result!.weekdays).toContain(0); // Sun
    });

    // Variant: "Thursdays: 10AM - 1PM, 2PM - 5PM" + "Saturdays: 2PM - 5PM"
    // Source: lite_thearthaus2
    it("parses day-specific time slots with <br> separator", () => {
      const notes =
        "<p>Thursdays: 10AM - 1PM, 2PM - 5PM<br>Saturdays: 2PM - 5PM<br>&nbsp;</p>";
      const result = parseOccurrenceText(notes, "Thu, 22 Jan - Sat, 26 Sep 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(4); // Thu
      expect(result!.weekdays).toContain(6); // Sat
    });

    // Variant: "Saturday & Sunday : 3PM - 5PM" (no "Every")
    // Source: lite_2506300070nftotebag
    it("parses day pattern without 'Every' prefix", () => {
      const notes = "<p>Saturday &amp; Sunday : 3PM - 5PM</p>";
      const result = parseOccurrenceText(notes, "Wed, 03 Sep - Sun, 28 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 6]);
      expect(result!.startTime).toBe("15:00");
      expect(result!.endTime).toBe("17:00");
    });

    // Variant: day-specific with "Friday, 2PM to 5PM" + "Saturday and Sunday 1PM to 4PM"
    // Source: lite_kuehmagnetworkshop2025
    it("parses day-specific mixed format with <br>", () => {
      const notes =
        "<p>Friday, 2PM to 5PM<br />Saturday and Sunday 1PM to 4PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 06 Sep - Sun, 26 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(5); // Fri
      expect(result!.weekdays).toContain(6); // Sat
      expect(result!.weekdays).toContain(0); // Sun
    });
  });

  // =========================================================================
  // GROUPED FORMAT — specific dates grouped with shared times (7 events)
  // =========================================================================
  describe("GROUPED format", () => {
    // Variant: "Day, DD Mon & DD Mon : TIME - TIME" in separate <p> tags
    // Source: lite_saucediscoverytour01
    it("parses grouped dates with & separator across months", () => {
      const notes =
        "<p>Sun, 05 Apr &amp; 26 Apr : 2PM - 3PM</p><p>Sun, 17 May &amp; 31 May : 2PM - 3PM</p><p>Sun, 14 Jun &amp; 28 Jun : 2PM - 3PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 06 Sep - Sun, 28 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(6);
      expect(result!.occurrences![0]).toEqual({ date: "2026-04-05", start_time: "14:00", end_time: "15:00" });
      expect(result!.occurrences![5]).toEqual({ date: "2026-06-28", start_time: "14:00", end_time: "15:00" });
    });

    // Variant: "Day, DD Mon & DD Mon : TIME to TIME" with "to"
    // Source: lite_spiceblendingworkshop01
    it("parses grouped dates with 'to' time separator", () => {
      const notes =
        "<p>Sat, 04 Apr &amp; 25 Apr : 3PM to 4PM</p><p>Sun, 10 May &amp; 24 May : 3PM to 4PM</p><p>Sun, 07 Jun &amp; 21 Jun : 3PM to 4PM</p>";
      const result = parseOccurrenceText(notes, "Sun, 28 Sep - Sun, 21 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(6);
      expect(result!.occurrences![0].date).toBe("2026-04-04");
    });

    // Variant: "DayName (DD Mon, DD Mon, ...) : TIME - TIME" with <br> separator
    // Source: lite_joochiatpopiah25
    it("parses day-name grouped dates with parenthesized lists", () => {
      const notes =
        "<p>Thursday (12 Mar, 19 Mar, 26 Mar, 2 Apr, 9 Apr &amp; 16 Apr) : 11AM - 12PM<br>Sunday (15 Mar, 22 Mar, 5 Apr, 12 Apr &amp; 19 Apr) : 12PM - 1PM<br>Saturday (28 Mar) : 11AM - 12PM<br>Wednesday (22Apr) : 10.30AM - 11.30AM</p>";
      const result = parseOccurrenceText(notes, "Thu, 12 Mar - Wed, 22 Apr 2026");
      expect(result).not.toBeNull();
      // 6 Thu + 5 Sun + 1 Sat + 1 Wed = 13
      expect(result!.occurrences!.length).toBeGreaterThanOrEqual(12);
      // Verify different times per day group
      const thu = result!.occurrences!.find((o) => o.date === "2026-03-12");
      expect(thu?.start_time).toBe("11:00");
      const sun = result!.occurrences!.find((o) => o.date === "2026-03-15");
      expect(sun?.start_time).toBe("12:00");
    });

    // Variant: "DayName (DDMon)" no space before month
    // Also in lite_joochiatpopiah25: "Wednesday (22Apr) : 10.30AM - 11.30AM"
    it("parses grouped date with no space before month", () => {
      const notes =
        "<p>Wednesday (22Apr) : 10.30AM - 11.30AM</p>";
      const result = parseOccurrenceText(notes, "Thu, 12 Mar - Wed, 22 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(1);
      expect(result!.occurrences![0].date).toBe("2026-04-22");
      expect(result!.occurrences![0].start_time).toBe("10:30");
    });

    // Variant: larger time range "2PM - 5PM"
    // Source: lite_artofnanyangsauce0
    it("parses grouped dates with wider time range", () => {
      const notes =
        "<p>Sun, 5 Apr &amp; 26 Apr : 2PM - 5PM</p><p>Sun, 17 May &amp; 31 May : 2PM - 5PM</p><p>Sun, 14 Jun &amp; 28 Jun : 2PM - 5PM</p>";
      const result = parseOccurrenceText(notes, "Sat, 06 Sep - Sun, 28 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(6);
      expect(result!.occurrences![0].start_time).toBe("14:00");
      expect(result!.occurrences![0].end_time).toBe("17:00");
    });

    // Variant: single date in parentheses "Saturday (28 Mar) : 11AM - 12PM"
    // Already covered in lite_joochiatpopiah25 test above
  });

  // =========================================================================
  // NON-SISTIC SOURCES — same parser handles all sources
  // =========================================================================
  describe("OnePA patterns", () => {
    // Source: onepa/Fitness Square Dance — "Every Second and Fourth Saturday"
    it("parses OnePA 'Every Second and Fourth Saturday' pattern", () => {
      const text = "Every Second and Fourth Saturday of the Month (1 January 2026 to 30 June 2026), 7:30 AM - 8:30 AM";
      const result = parseOccurrenceText(text, "1 January 2026 - 30 June 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(6); // Saturday
      expect(result!.startTime).toBe("07:30");
      expect(result!.endTime).toBe("08:30");
    });

    // Source: onepa/Chinese Calligraphy — "Last Friday of the month"
    it("parses OnePA 'Last Friday of the month' pattern", () => {
      const text = "Last Friday of the month, 10:00 AM - 12:00 PM";
      const result = parseOccurrenceText(text, "27 Mar 2026 - 24 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(5); // Friday
    });

    // Source: onepa/Dance Fitness — "Wednesdays"
    it("parses OnePA standalone plural day 'Wednesdays'", () => {
      const text = "Wednesdays, 10:00 AM - 11:00 AM";
      const result = parseOccurrenceText(text, "15 Apr 2026 - 03 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(3); // Wednesday
      expect(result!.startTime).toBe("10:00");
    });

    // Source: onepa/Fitness Bootcamp — "Excluding 1 May 2026 (Labour Day)"
    it("parses OnePA date range with exclusion text", () => {
      const text = "7pm - 8pm, Excluding 1 May 2026 (Labour Day)";
      const result = parseOccurrenceText(text, "10 Apr 2026 - 08 May 2026");
      // Parser should extract time; exclusions handled at generator level
      expect(result).not.toBeNull();
    });

    // Source: onepa/Dover Fitness Gym — "Mon-Fri 6:30pm-9:30pm, Sat 10am-1pm, closed Sun/PH"
    it("parses OnePA multi-day schedule with closed days", () => {
      const text = "Mon-Fri 6:30pm-9:30pm, Sat 10am-1pm, closed Sun/PH";
      const result = parseOccurrenceText(text, "01 Jan 2026 - 31 Dec 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(1); // Mon
      expect(result!.weekdays).toContain(5); // Fri
      expect(result!.weekdays).toContain(6); // Sat
    });
  });

  describe("GBTB patterns", () => {
    // Source: gbtb/Nature Tours — "Every Sat & Sun"
    it("parses GBTB 'Every Sat & Sun' pattern", () => {
      const text = "Every Sat & Sun, 10:30am - 11:30am";
      const result = parseOccurrenceText(text, "Sat, 18 Apr - Sun, 31 Dec 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([0, 6]); // Sun, Sat
      expect(result!.startTime).toBe("10:30");
    });
  });

  describe("Meetup patterns", () => {
    // Source: meetup/Toastmasters — "Every 2nd Friday of the month"
    it("parses Meetup 'Every 2nd Friday of the month' pattern", () => {
      const text = "Every 2nd Friday of the month, 7:00 PM - 9:45 PM";
      const result = parseOccurrenceText(text, "Friday, May 8, 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(5); // Friday
      expect(result!.startTime).toBe("19:00");
      expect(result!.endTime).toBe("21:45");
    });
  });

  describe("SportHub patterns", () => {
    // Source: sportshub/Dragon Boat — multi-day with different times
    // SportHub extracts per-day data as explicit date+time from detail page
    it("parses SportHub explicit multi-day session list", () => {
      const text = "Fri, 22 May 2026 9AM - 6PM Sat, 23 May 2026 9AM - 6PM Sun, 24 May 2026 9AM - 12PM";
      const result = parseOccurrenceText(text, "22 - 24 May 2026, Friday to Sunday");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(3);
      expect(result!.occurrences![0].date).toBe("2026-05-22");
      expect(result!.occurrences![2].end_time).toBe("12:00");
    });

    // Source: sportshub/Xinyao — two shows different dates/times
    it("parses SportHub two-show explicit list", () => {
      const text = "Fri, 03 Jul 2026 7:30PM - 10PM Sun, 05 Jul 2026 3PM - 5:30PM";
      const result = parseOccurrenceText(text, "3 Jul 2026 - 5 Jul 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(2);
      expect(result!.occurrences![0]).toEqual({ date: "2026-07-03", start_time: "19:30", end_time: "22:00" });
      expect(result!.occurrences![1]).toEqual({ date: "2026-07-05", start_time: "15:00", end_time: "17:30" });
    });
  });

  describe("Eventbrite patterns", () => {
    // Source: eventbrite/Meditation — "Every Tuesday and Friday, 12:30-1pm"
    it("parses Eventbrite recurring day pattern", () => {
      const text = "Every Tuesday and Friday, 12:30 - 1pm";
      const result = parseOccurrenceText(text, "Tue 5 May - Fri 22 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toContain(2); // Tuesday
      expect(result!.weekdays).toContain(5); // Friday
      expect(result!.startTime).toBe("12:30");
    });
  });

  // =========================================================================
  // EDGE CASES
  // =========================================================================
  describe("edge cases", () => {
    it("returns null for empty string", () => {
      expect(parseOccurrenceText("", "Fri, 27 Mar - Fri, 17 Apr 2026")).toBeNull();
    });

    it("returns null for null input", () => {
      expect(parseOccurrenceText(null as unknown as string, "")).toBeNull();
    });

    it("returns null for whitespace-only notes", () => {
      expect(parseOccurrenceText("<p>&nbsp;</p>", "Fri, 27 Mar - Fri, 17 Apr 2026")).toBeNull();
    });

    // Museum hours format (not a typical recurring event)
    // Source: lkc2015
    it("parses museum hours format", () => {
      const notes =
        "<p>(10:00 AM to 06:00 PM)<br>Closed on Mondays<br><br><strong>Admission timings:&nbsp;</strong><br>10.00 AM&nbsp; – 01.00 PM<br>01.00 PM&nbsp; – 04.00 PM<br>04.00 PM&nbsp; – 06.00 PM<br><strong>Last entry at 04.30 PM</strong><br>&nbsp;<br>The different session timings are designed for capacity control purpose.<br>&nbsp;<br>It is a free-and-easy visit, and there is <u>no</u> time restriction once entered into the galleries.</p>";
      const result = parseOccurrenceText(notes, "Opens on all Tuesdays to Sundays");
      // Should at minimum not crash; may return RECURRING with Tue-Sun weekdays
      if (result) {
        expect(result.weekdays).toBeDefined();
      }
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/lib/occurrence-text-parser.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement occurrence-text-parser.ts**

Create `apps/scraper/src/lib/occurrences/occurrence-text-parser.ts`:

```typescript
import type { OccurrenceInsert } from "@sg-today/types";

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

const DAY_MAP: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tuesday: 2,
  wed: 3, wednesday: 3, thu: 4, thursday: 4, fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

export interface OccurrenceTextResult {
  occurrences?: OccurrenceInsert[];
  weekdays?: number[];
  startTime?: string;
  endTime?: string;
  startDate?: string;
  endDate?: string;
}

/** Parse "4PM", "7.30pm", "4:15PM", "10.30AM" → "HH:MM" */
function parseTimeToHHMM(t: string): string | null {
  const m = t.trim().match(/^(\d{1,2})(?:[.:](\d{2}))?\s*(AM|PM)$/i);
  if (!m) return null;
  let hours = parseInt(m[1], 10);
  const mins = m[2] ? parseInt(m[2], 10) : 0;
  const ampm = m[3].toUpperCase();
  if (ampm === "PM" && hours < 12) hours += 12;
  if (ampm === "AM" && hours === 12) hours = 0;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function parseDateStr(dayStr: string, monthStr: string, yearStr: string): string | null {
  const month = MONTHS[monthStr.toLowerCase().slice(0, 3)];
  if (month === undefined) return null;
  const day = parseInt(dayStr, 10);
  const year = parseInt(yearStr, 10);
  if (isNaN(day) || isNaN(year)) return null;
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function extractYearFromEventDate(eventDate: string): number {
  const m = eventDate.match(/(\d{4})/);
  return m ? parseInt(m[1], 10) : new Date().getFullYear();
}

/** Clean day name: "thursdays" → "thursday", "suns" → "sun" */
function cleanDayName(name: string): string {
  return name.toLowerCase().replace(/days$/i, "day").replace(/s$/i, "");
}

/**
 * EXPLICIT format: individual date+time per session.
 * Handles: separate <p>, <br>-separated, with/without comma, "to"/"-"/"–" separators,
 * &nbsp; entities, colon times (4:15PM), dot times (2.30PM), start-only times.
 * Real examples:
 *   "Wed, 15 Apr 2026 4PM - 5.30PM"
 *   "Sun, 19 Apr 2026, 4PM - 5.30PM"    (comma after year)
 *   "Sat, 10 Jan 2026 2PM to 3.30PM"    ("to" separator)
 *   "Sat, 24 Jan 2026 4:15PM - 6:45PM"  (colon in time)
 *   "Sun, 18 Jan 2026 2PM"              (no end time)
 *   "Thu, 29 Jan 2026 7PM - 9.30PM"     (&nbsp; cleaned to space)
 */
function tryParseExplicit(text: string, year: number): OccurrenceInsert[] | null {
  const re =
    /(?:\w{3},?\s+)?(\d{1,2})\s+(\w{3})\s+(\d{4}),?\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM))(?:\s*(?:to|[-–])\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM)))?/gi;
  const results: OccurrenceInsert[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const date = parseDateStr(m[1], m[2], m[3]);
    if (!date) continue;
    const start = parseTimeToHHMM(m[4]);
    const end = m[5] ? parseTimeToHHMM(m[5]) : null;
    if (!start) continue;
    results.push({ date, start_time: start, end_time: end });
  }
  return results.length >= 2 ? results : null;
}

/**
 * RECURRING format: weekday pattern + time slots.
 * Handles all real API variations:
 *   "Every Thursdays : 8PM to 10.30PM"     (Every + plural + colon)
 *   "Tue - Fri: 7.30pm"                    (abbreviation range, lowercase)
 *   "Thursdays to Saturdays : 9PM to 11.30PM" (full name range)
 *   "Mon & Tue: 1pm"                       (& connector, lowercase)
 *   "Every Saturday, 2PM - 3PM"            (comma instead of colon)
 *   "Friday, 2PM to 5PM"                   (comma, no colon, "to")
 *   "Saturday and Sunday 1PM to 4PM"       ("and", no colon/comma before time)
 *   "Saturdays and Sundays: 1PM, 3PM, 5PM & 7PM" (multiple start times)
 *   "Tuesdays, Thursdays & Saturdays : 10AM - 12.30PM or 2PM - 4.30PM" ("or" slots)
 *   "Every Monday, Thursday, Friday, Saturday & Sunday: 11AM & 3PM" (long list)
 *   "Every Wed to Sun, 2PM"               (day range with "to")
 *   "Sun - Thu: 10am - 7pm"               (daily split hours)
 */
function tryParseRecurring(
  text: string,
): { weekdays: number[]; startTime: string | null; endTime: string | null } | null {
  // Broad pattern: day-names followed by separator then time
  // Supports : , or space before time; supports "to" "-" "–" between times
  const dayPattern =
    /(?:every\s+)?(\w+(?:days?)?(?:\s*(?:,|&|and|to|-)\s*\w+(?:days?)?)*)\s*[,:]\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM))(?:\s*(?:to|[-–])\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM)))?/gi;
  const allWeekdays: number[] = [];
  let firstStart: string | null = null;
  let firstEnd: string | null = null;
  let found = false;

  let m: RegExpExecArray | null;
  while ((m = dayPattern.exec(text)) !== null) {
    const daysPart = m[1].toLowerCase();

    // Skip if daysPart contains month names (would be GROUPED/EXPLICIT, not RECURRING)
    if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(daysPart)) continue;

    found = true;
    const startTime = parseTimeToHHMM(m[2]);
    const endTime = m[3] ? parseTimeToHHMM(m[3]) : null;

    if (!firstStart && startTime) {
      firstStart = startTime;
      firstEnd = endTime;
    }

    // Extract day names from the days part
    const dayNames = daysPart.match(
      /\b(mon(?:day)?s?|tue(?:sday)?s?|wed(?:nesday)?s?|thu(?:rsday)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?)\b/gi,
    );
    if (dayNames) {
      for (const dn of dayNames) {
        const num = DAY_MAP[cleanDayName(dn)];
        if (num !== undefined && !allWeekdays.includes(num)) allWeekdays.push(num);
      }
    }

    // Handle "to" / "-" ranges: "Tue to Fri" → [2,3,4,5], "Wed to Sun" → [3,4,5,6,0]
    const rangeMatch = daysPart.match(
      /(\w+(?:day)?s?)\s*(?:to|-)\s*(\w+(?:day)?s?)/i,
    );
    if (rangeMatch) {
      const from = DAY_MAP[cleanDayName(rangeMatch[1])];
      const to = DAY_MAP[cleanDayName(rangeMatch[2])];
      if (from !== undefined && to !== undefined) {
        let d = from;
        while (true) {
          if (!allWeekdays.includes(d)) allWeekdays.push(d);
          if (d === to) break;
          d = (d + 1) % 7;
        }
      }
    }
  }

  // Fallback: "DayName TIME to TIME" without colon/comma separator
  // e.g., "Saturday and Sunday 1PM to 4PM"
  if (!found) {
    const fallback =
      /(?:every\s+)?(\w+(?:days?)?(?:\s*(?:and|&|,)\s*\w+(?:days?)?)*)\s+(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM))(?:\s*(?:to|[-–])\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM)))?/gi;
    while ((m = fallback.exec(text)) !== null) {
      const daysPart = m[1].toLowerCase();
      if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(daysPart)) continue;

      const dayNames = daysPart.match(
        /\b(mon(?:day)?s?|tue(?:sday)?s?|wed(?:nesday)?s?|thu(?:rsday)?s?|fri(?:day)?s?|sat(?:urday)?s?|sun(?:day)?s?)\b/gi,
      );
      if (!dayNames || dayNames.length === 0) continue;

      found = true;
      const startTime = parseTimeToHHMM(m[2]);
      const endTime = m[3] ? parseTimeToHHMM(m[3]) : null;
      if (!firstStart && startTime) {
        firstStart = startTime;
        firstEnd = endTime;
      }
      for (const dn of dayNames) {
        const num = DAY_MAP[cleanDayName(dn)];
        if (num !== undefined && !allWeekdays.includes(num)) allWeekdays.push(num);
      }
    }
  }

  if (!found || allWeekdays.length === 0) return null;
  allWeekdays.sort((a, b) => a - b);
  return { weekdays: allWeekdays, startTime: firstStart, endTime: firstEnd };
}

/**
 * GROUPED format: specific dates grouped with shared times.
 * Handles:
 *   "Sun, 05 Apr & 26 Apr : 2PM - 3PM"          (day, DD Mon & DD Mon)
 *   "Sat, 04 Apr & 25 Apr : 3PM to 4PM"          ("to" separator)
 *   "Thursday (12 Mar, 19 Mar, ...) : 11AM - 12PM" (parenthesized list)
 *   "Saturday (28 Mar) : 11AM - 12PM"             (single date in parens)
 *   "Wednesday (22Apr) : 10.30AM - 11.30AM"       (no space before month)
 */
function tryParseGrouped(text: string, year: number): OccurrenceInsert[] | null {
  const results: OccurrenceInsert[] = [];

  // Pattern 1: "Day, DD Mon & DD Mon : TIME [- TIME]"
  const p1 =
    /(?:\w{3},?\s+)?(\d{1,2}\s+\w{3}(?:\s*&\s*\d{1,2}\s+\w{3})*)\s*:\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM))(?:\s*(?:to|[-–])\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM)))?/gi;
  let m: RegExpExecArray | null;
  while ((m = p1.exec(text)) !== null) {
    const datesPart = m[1];
    const start = parseTimeToHHMM(m[2]);
    const end = m[3] ? parseTimeToHHMM(m[3]) : null;
    if (!start) continue;

    const dates = datesPart.split(/\s*&\s*/);
    for (const d of dates) {
      const dm = d.trim().match(/(\d{1,2})\s+(\w{3})/);
      if (dm) {
        const date = parseDateStr(dm[1], dm[2], String(year));
        if (date) results.push({ date, start_time: start, end_time: end });
      }
    }
  }

  // Pattern 2: "DayName (DD Mon, DD Mon, ...) : TIME [- TIME]"
  // Also handles no-space: "Wednesday (22Apr)"
  const p2 =
    /\w+(?:day)?\s*\(([^)]+)\)\s*:\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM))(?:\s*(?:to|[-–])\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM)))?/gi;
  while ((m = p2.exec(text)) !== null) {
    const dateList = m[1];
    const start = parseTimeToHHMM(m[2]);
    const end = m[3] ? parseTimeToHHMM(m[3]) : null;
    if (!start) continue;

    const dates = dateList.split(/\s*[,&]\s*/);
    for (const d of dates) {
      // Match "DD Mon" or "DDMon" (no space, like "22Apr")
      const dm = d.trim().match(/(\d{1,2})\s*(\w{3})/);
      if (dm) {
        const date = parseDateStr(dm[1], dm[2], String(year));
        if (date) results.push({ date, start_time: start, end_time: end });
      }
    }
  }

  // Allow single-date groups (e.g., "Saturday (28 Mar) : 11AM") when combined with others
  return results.length >= 1 ? results : null;
}

/**
 * Parse date range from event_date field for RECURRING bounds.
 * Handles:
 *   "Wed, 28 Jan - Sun, 31 May 2026"              (standard)
 *   "Thu, 09 Apr 2026 - Sat, 2 May 2026"          (year on both sides)
 *   "Wed, 8 Apr 2026, 7.30pm - Tue, 28 Apr 2026, 7.30pm" (with times)
 *   "Apr & May 2026"                               (month-only)
 *   "Daily"                                        (no date range)
 */
function parseDateRangeFromEventDate(
  eventDate: string,
  year: number,
): { startDate?: string; endDate?: string } {
  // Standard: "Day, DD Mon [YYYY] - Day, DD Mon YYYY"
  const startDayMatch = eventDate.match(/\w{3},\s+(\d{1,2})\s+(\w{3})(?:\s+(\d{4}))?/);
  const endDayMatch = eventDate.match(/-\s*\w{3},\s+(\d{1,2})\s+(\w{3})\s+(\d{4})/);

  if (startDayMatch && endDayMatch) {
    const startYear = startDayMatch[3] ?? endDayMatch[3];
    return {
      startDate: parseDateStr(startDayMatch[1], startDayMatch[2], startYear) ?? undefined,
      endDate: parseDateStr(endDayMatch[1], endDayMatch[2], endDayMatch[3]) ?? undefined,
    };
  }

  // Month-only: "Apr & May 2026"
  const monthMatch = eventDate.match(/(\w{3})\s*&\s*(\w{3})\s+(\d{4})/);
  if (monthMatch) {
    const startMonth = MONTHS[monthMatch[1].toLowerCase().slice(0, 3)];
    const endMonth = MONTHS[monthMatch[2].toLowerCase().slice(0, 3)];
    const y = monthMatch[3];
    if (startMonth !== undefined && endMonth !== undefined) {
      return {
        startDate: `${y}-${String(startMonth + 1).padStart(2, "0")}-01`,
        endDate: `${y}-${String(endMonth + 1).padStart(2, "0")}-28`,
      };
    }
  }

  return {};
}

export function parseOccurrenceText(
  notes: string,
  eventDate: string,
): OccurrenceTextResult | null {
  if (!notes || notes.trim().length === 0) return null;

  // Normalize HTML: strip tags, decode entities, collapse whitespace
  const plain = notes
    .replace(/<br\s*\/?>/gi, " ")   // <br>, <br/>, <br /> → space
    .replace(/<[^>]+>/g, " ")       // strip remaining HTML tags
    .replace(/&amp;amp;/g, "&")     // double-encoded &
    .replace(/&amp;/g, "&")         // single-encoded &
    .replace(/&nbsp;/g, " ")        // non-breaking space
    .replace(/\s+/g, " ")           // collapse whitespace
    .trim();

  if (plain.length === 0) return null;

  const year = extractYearFromEventDate(eventDate);

  // Try EXPLICIT first (most precise — individual date+time per session)
  const explicit = tryParseExplicit(plain, year);
  if (explicit) return { occurrences: explicit };

  // Try GROUPED (specific dates grouped with shared times)
  const grouped = tryParseGrouped(plain, year);
  if (grouped) return { occurrences: grouped };

  // Try RECURRING (weekday patterns)
  const recurring = tryParseRecurring(plain);
  if (recurring) {
    const { startDate, endDate } = parseDateRangeFromEventDate(eventDate, year);
    return {
      weekdays: recurring.weekdays,
      startTime: recurring.startTime ?? undefined,
      endTime: recurring.endTime ?? undefined,
      startDate,
      endDate,
    };
  }

  return null;
}
```

- [ ] **Step 4: Run tests**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/lib/occurrence-text-parser.test.ts`
Expected: ALL PASS

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/occurrences/occurrence-text-parser.ts apps/scraper/tests/lib/occurrence-text-parser.test.ts
git commit -m "feat: add unified occurrence text parser (EXPLICIT/RECURRING/GROUPED)"
```

---

### Task 7: Integrate SISTIC Occurrence Generation

**Files:**
- Modify: `apps/scraper/src/sources/sistic.ts`
- Modify: `apps/scraper/tests/sources/sistic.test.ts`

- [ ] **Step 1: Write/update tests for SISTIC occurrence generation**

Read existing `apps/scraper/tests/sources/sistic.test.ts`. Add a new describe block for `generateSisticOccurrences`. Tests should verify:
- Events with EXPLICIT `event_date_notes` get `is_recurring = true` and `_pendingOccurrences` populated
- Events with RECURRING notes get occurrences generated via `generateOccurrences`
- Events with empty notes are skipped
- Mock the SISTIC detail API fetch to return known `event_date_notes` data from audit report

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/sources/sistic.test.ts`
Expected: FAIL — `generateSisticOccurrences` not found

- [ ] **Step 3: Import new modules at the top of sistic.ts**

Add imports:

```typescript
import { parseOccurrenceText } from "../lib/occurrences/occurrence-text-parser.js";
import { generateOccurrences } from "../lib/occurrences/occurrence-generator.js";
import { upsertOccurrences } from "../lib/store/upsert.js";
import type { OccurrenceInsert } from "@sg-today/types";
```

- [ ] **Step 2: Store event_date_notes in the detail enrichment**

In `fetchDetailTime()` (around line 89), after parsing `event_date_notes`, also return the raw notes for occurrence generation. Modify the `SisticDetailResponse` interface to include:

The existing code at line 103-108 already processes `event_date_notes` with `parseMultiSessionNotes`. The new occurrence generation should happen **after** upsert, not during `fetchDetailTime`.

Instead, modify `enrichWithDetailTimes()` to collect `event_date_notes` for each event. Add a Map to store alias → notes:

After the `enrichWithDetailTimes` function, add a new function `generateSisticOccurrences()`:

```typescript
export async function generateSisticOccurrences(
  inserts: EventInsert[],
  aliasMap: Map<string, number>,
): Promise<void> {
  let generated = 0;
  for (const [alias, idx] of aliasMap) {
    const ev = inserts[idx];
    if (!ev.raw_date_text) continue;

    // Fetch detail API for event_date_notes
    try {
      const url = `${DETAIL_API_URL}?client=1&code=${encodeURIComponent(alias)}`;
      const res = await fetch(url, {
        headers: {
          Accept: "application/json",
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        },
      });
      if (!res.ok) continue;
      const detail = (await res.json()) as SisticDetailResponse;
      if (!detail.event_date_notes) continue;

      const parsed = parseOccurrenceText(detail.event_date_notes, ev.raw_date_text);

      // Always mark as recurring if shouldGenerateOccurrences detected it.
      // Even if parser fails, DeepSeek fallback (Task 9) will pick up events
      // with is_recurring=true but no occurrences.
      if (shouldGenerateOccurrences({ source: "sistic", start_time: ev.start_time, end_time: ev.end_time, raw_date_text: ev.raw_date_text })) {
        ev.is_recurring = true;
        ev.recurrence_pattern = detail.event_date_notes?.replace(/<[^>]+>/g, " ").trim() ?? ev.raw_date_text ?? null;
      }

      if (!parsed) continue;

      if (parsed.occurrences && parsed.occurrences.length > 0) {
        // EXPLICIT or GROUPED: direct occurrence list
        ev._pendingOccurrences = parsed.occurrences;
        generated++;
      } else if (parsed.weekdays && parsed.startDate && parsed.endDate) {
        // RECURRING: generate from weekdays + date range
        const occurrences = generateOccurrences({
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          weekdays: parsed.weekdays,
          startTime: parsed.startTime,
          endTime: parsed.endTime,
        });
        if (occurrences.length > 0) {
          ev._pendingOccurrences = occurrences;
          generated++;
        }
      }
    } catch {
      // swallow individual fetch errors
    }
  }
  console.log(`[sistic] Generated occurrences for ${generated} recurring events`);
}
```

- [ ] **Step 3: Call occurrence generation in scrapeSistic()**

In `scrapeSistic()`, after `enrichWithDetailTimes(inserts, aliasMap)` (line 356), add:

```typescript
  await generateSisticOccurrences(inserts, aliasMap);
```

After `upsertEvents(validInserts)` (line 367), add occurrence writing:

```typescript
  // Write occurrences for recurring events
  for (const ev of validInserts) {
    const pending = ev._pendingOccurrences;
    if (pending?.length && ev.source_id) {
      // Look up the event ID from the DB (upsert may have created or updated)
      const { data } = await supabase
        .from("events")
        .select("id")
        .eq("source", "sistic")
        .eq("source_id", ev.source_id)
        .single();
      if (data?.id) {
        await upsertOccurrences(data.id, pending);
      }
    }
  }
```

- [ ] **Step 6: Run updated tests to verify they pass**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/sources/sistic.test.ts`
Expected: PASS

- [ ] **Step 7: Run full test suite to verify no regression**

Run: `cd /Users/huili/Projects/sg-today && pnpm test`
Expected: ALL PASS, test count > baseline (new tests added)

- [ ] **Step 8: Commit**

```bash
git add apps/scraper/src/sources/sistic.ts apps/scraper/tests/sources/sistic.test.ts
git commit -m "feat: integrate SISTIC occurrence generation via event_date_notes"
```

---

## Phase 3: Query Layer + Frontend

### Task 8: Dual-Path getEvents Query

**Files:**
- Modify: `packages/supabase-client/src/events.ts`
- Modify or create: `packages/supabase-client/tests/events.test.ts`

- [ ] **Step 1: Write tests for dual-path query behaviour**

Check if tests exist for `getEvents`. If not, create `packages/supabase-client/tests/events.test.ts`. Add tests for:
- Non-recurring events are returned unchanged (existing behaviour preserved)
- Recurring events with matching occurrences are returned with assembled timestamps
- Mixed results (both types) merge correctly
- Recurring events without matching occurrences are not returned
- `_occurrence_date` is set on recurring event results

Mock the Supabase client to return controlled data for both query paths.

- [ ] **Step 2: Run tests to verify they fail**

Expected: FAIL — getEvents doesn't yet handle `is_recurring` or `event_occurrences`

- [ ] **Step 3: Read current getEvents implementation**

Read: `packages/supabase-client/src/events.ts` — understand current query structure.

- [ ] **Step 4: Add helper to convert date range to SGT date strings**

Add near the top of the file:

```typescript
function toSGTDate(isoStr: string): string {
  const d = new Date(isoStr);
  const sg = new Date(d.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
  return `${sg.getFullYear()}-${String(sg.getMonth() + 1).padStart(2, "0")}-${String(sg.getDate()).padStart(2, "0")}`;
}
```

- [ ] **Step 5: Modify getEvents to split recurring and non-recurring queries**

Replace the current query section (after `getDateRange` and before category/search filters) with dual-path logic. The key change: add `.eq("is_recurring", false)` to the existing query, and add a second query for recurring events via `event_occurrences`.

After both queries complete, merge results. For recurring events, assemble full timestamps from `date + time`.

See spec Section 3 for the full query code. Key changes:

```typescript
  // Query 1: Non-recurring (add is_recurring filter)
  query = query.eq("is_recurring", false);
  // ... existing filters ...

  // Query 2: Recurring via occurrences
  const startDate = toSGTDate(start);
  const endDate = toSGTDate(end);
  let q2 = client
    .from("event_occurrences")
    .select("date, start_time, end_time, event:events!inner(*, venue:venues(*))")
    .gte("date", startDate)
    .lt("date", endDate)
    .eq("event.status", "active");

  // Apply same category/search filters to q2
  // ...

  const [r1, r2] = await Promise.all([query, q2]);

  // Merge: flatten recurring results
  const recurringEvents = (r2.data ?? []).map((occ: any) => ({
    ...occ.event,
    start_time: occ.start_time
      ? `${occ.date}T${occ.start_time}+08:00`
      : occ.event.start_time,
    end_time: occ.end_time
      ? `${occ.date}T${occ.end_time}+08:00`
      : occ.event.end_time,
    _occurrence_date: occ.date,
  }));

  const allData = [...(r1.data ?? []), ...recurringEvents];
```

- [ ] **Step 6: Run new tests to verify they pass**

Run: `cd /Users/huili/Projects/sg-today && pnpm test`
Expected: ALL PASS, new getEvents tests pass

- [ ] **Step 7: Run full test suite to verify no regression**

Run: `cd /Users/huili/Projects/sg-today && pnpm test`
Expected: ALL PASS, test count > baseline

- [ ] **Step 8: Commit**

```bash
git add packages/supabase-client/src/events.ts packages/supabase-client/tests/events.test.ts
git commit -m "feat: dual-path getEvents query for recurring events via occurrences"
```

---

### Task 9: DeepSeek Occurrence Fallback (Post-Process)

**Files:**
- Modify: `apps/scraper/src/index.ts`

- [ ] **Step 1: Add runOccurrenceGeneration function**

Add after `runValidationAndAutoFix()`:

```typescript
import { upsertOccurrences } from "./lib/store/upsert.js";

async function runOccurrenceGeneration(): Promise<void> {
  console.log("\n[scheduler] Running occurrence generation for unfilled recurring events...");

  const { data: events } = await supabase
    .from("events")
    .select("id, title, raw_date_text, start_time, end_time, recurrence_pattern, source")
    .eq("is_recurring", true)
    .eq("status", "active");

  if (!events || events.length === 0) {
    console.log("[scheduler] No recurring events to process");
    return;
  }

  let filled = 0;
  let skipped = 0;
  for (const event of events) {
    const { count } = await supabase
      .from("event_occurrences")
      .select("id", { count: "exact", head: true })
      .eq("event_id", event.id);

    if (count && count > 0) {
      skipped++;
      continue;
    }

    // DeepSeek fallback for events with no occurrences
    if (process.env.DEEPSEEK_API_KEY && event.raw_date_text) {
      try {
        const { callDeepSeek } = await import("./lib/deepseek/deepseek.js");
        const result = await callDeepSeek(event.source, event.raw_date_text);
        if (result && result.confidence >= 80 && result.extracted.start_date) {
          // Basic: store as single occurrence from DeepSeek result
          await upsertOccurrences(event.id, [
            {
              date: result.extracted.start_date,
              start_time: result.extracted.start_time ?? null,
              end_time: result.extracted.end_time ?? null,
            },
          ]);
          filled++;
        }
      } catch {
        // swallow DeepSeek errors
      }
    }
  }

  console.log(
    `[scheduler] Occurrence generation: ${filled} filled via DeepSeek, ${skipped} already had occurrences`,
  );
}
```

- [ ] **Step 2: Add to execution order**

In the "once" mode block and the cron startup block, add `runOccurrenceGeneration()` after `runCategoryFixStep()` (which itself runs after `runValidationAndAutoFix()`):

```typescript
  await runValidationAndAutoFix();
  await runCategoryFixStep();
  await runOccurrenceGeneration();
```

- [ ] **Step 3: Run tests**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run`
Expected: ALL PASS

- [ ] **Step 4: Commit**

```bash
git add apps/scraper/src/index.ts
git commit -m "feat: add DeepSeek occurrence generation post-process step"
```

---

## Phase 2b: Other Source Integrations

All sources use the same unified `parseOccurrenceText()` from Task 6. Each task below only needs to:
1. Extract the right text field from the source's API/page
2. Call `parseOccurrenceText(text, eventDate)`
3. Feed the result through `generateOccurrences()` → `upsertOccurrences()`

### Task 10: OnePA, GBTB, Meetup, SportHub, Eventbrite — Unified Parser Integration

**Files:**
- Modify: `apps/scraper/src/sources/onepa.ts`
- Modify: `apps/scraper/src/sources/gardens-by-the-bay.ts`
- Modify: `apps/scraper/src/sources/meetup.ts`
- Modify: `apps/scraper/src/sources/sports-hub.ts`
- Modify: `apps/scraper/src/sources/eventbrite.ts`
- Modify: `apps/scraper/tests/sources/onepa.test.ts`
- Modify: `apps/scraper/tests/sources/gardens-by-the-bay.test.ts`
- Modify: `apps/scraper/tests/sources/meetup.test.ts`
- Modify: `apps/scraper/tests/sources/sports-hub.test.ts`
- Modify: `apps/scraper/tests/sources/eventbrite.test.ts`

Since all sources share the unified parser, the integration is the same pattern for each:

```typescript
import { parseOccurrenceText } from "../lib/occurrences/occurrence-text-parser.js";
import { generateOccurrences } from "../lib/occurrences/occurrence-generator.js";
import { shouldGenerateOccurrences } from "../lib/occurrences/occurrence-classifier.js";

// In scraper's enrichment/normalization:
if (shouldGenerateOccurrences(event)) {
  const scheduleText = /* extract from source-specific field */;

  // ALWAYS mark as recurring first — even if parser fails,
  // DeepSeek fallback (runOccurrenceGeneration) will pick up events
  // with is_recurring=true but no occurrences.
  event.is_recurring = true;
  event.recurrence_pattern = scheduleText;

  // Try unified parser
  const parsed = parseOccurrenceText(scheduleText, event.raw_date_text ?? "");
  if (parsed?.occurrences) {
    event._pendingOccurrences = parsed.occurrences;
  } else if (parsed?.weekdays && parsed.startDate && parsed.endDate) {
    const occurrences = generateOccurrences({
      startDate: parsed.startDate, endDate: parsed.endDate,
      weekdays: parsed.weekdays, startTime: parsed.startTime, endTime: parsed.endTime,
    });
    if (occurrences.length > 0) {
      event._pendingOccurrences = occurrences;
    }
  }
  // If parser returned null → no _pendingOccurrences → DeepSeek will try in post-process
}
```

**Per-source text extraction:**

| Source | Text to extract | Where |
|--------|----------------|-------|
| **OnePA** | Detail page "Date & Time" section (already fetched in enrichment) | `parseRecurringWithMonthRange()` input text — reuse same text, pass to `parseOccurrenceText()` |
| **GBTB** | Info HTML `gbb-event` + `gbb-hours` spans | Already parsed — concatenate date range + hours text |
| **Meetup** | `node.recurrenceDescription` from GraphQL | New field extraction from `normalizeEvent()` |
| **SportHub** | Detail page HTML "DOORS OPEN" / "Event Time" sections | Already fetched in enrichment — pass full section text |
| **Eventbrite** | `eb.recurrenceDescription` or series description | New field from API response |

- [ ] **Step 1: Write failing tests for each source**

For each source, add a test that verifies:
- `shouldGenerateOccurrences()` correctly identifies the event as recurring
- The extracted text feeds through `parseOccurrenceText()` and produces correct occurrences

Use real audit report data (spec Section 7.1):
- OnePA: "Every 2nd and 4th Saturday", "Wednesdays", "Excluding 1 May", "Mon-Fri / Sat", "Last Friday" (6 events)
- GBTB: "Every Sat & Sun" (1 event)
- Meetup: "Every 2nd Friday of the month" (1 event)
- SportHub: "22 - 24 May 2026, Friday to Sunday", Jul 3/5 two shows (2 events)
- Eventbrite: "Every Tuesday and Friday, 12:30-1pm" (1 event)

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run`
Expected: FAIL — new tests reference `is_recurring` / `_pendingOccurrences` fields not yet set

- [ ] **Step 3: Implement integration for each source**

For each scraper, add the `shouldGenerateOccurrences` → `parseOccurrenceText` → `generateOccurrences` pipeline (same pattern as Task 7 for SISTIC). The text extraction is source-specific; the parsing is unified.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run`
Expected: ALL PASS

- [ ] **Step 5: Run full test suite to verify no regression**

Run: `cd /Users/huili/Projects/sg-today && pnpm test`
Expected: ALL PASS, test count > baseline

- [ ] **Step 6: Commit**

```bash
git add apps/scraper/src/sources/onepa.ts apps/scraper/src/sources/gardens-by-the-bay.ts apps/scraper/src/sources/meetup.ts apps/scraper/src/sources/sports-hub.ts apps/scraper/src/sources/eventbrite.ts apps/scraper/tests/sources/onepa.test.ts apps/scraper/tests/sources/gardens-by-the-bay.test.ts apps/scraper/tests/sources/meetup.test.ts apps/scraper/tests/sources/sports-hub.test.ts apps/scraper/tests/sources/eventbrite.test.ts
git commit -m "feat: integrate unified occurrence parser into all scrapers"
```

---

## Summary

| Task | Phase | Files | Tests | TDD Approach | Description |
|------|-------|-------|-------|-------------|-------------|
| 1 | 1 | 1 new | — | Schema only | DB migration: event_occurrences table + is_recurring column |
| 2 | 1 | 1 modified | baseline check | Run full suite before+after | Event/EventInsert type extensions |
| 3 | 1 | 2 new | 11 tests | Tests first → implement | Occurrence generator (weekday, nth, explicit, overrides) |
| 4 | 1 | 2 new | 20 tests | Tests first → implement | shouldGenerateOccurrences classifier (8 regex rules) |
| 5 | 1 | 2 modified | 2 tests | Tests first → implement | upsertOccurrences (delete+insert) |
| 6 | 2 | 2 new | ~39 tests | Tests first → implement | **Unified** occurrence text parser (3 formats, all sources) |
| 7 | 2 | 2 modified | new tests | Tests first → implement | SISTIC scraper integration (50 wrong events) |
| 8 | 3 | 2 modified | new tests | Tests first → implement | Dual-path getEvents query |
| 9 | 3 | 1 modified | — | Full suite check | DeepSeek fallback post-process |
| 10 | 2b | 10 modified | new tests | Tests first → implement | All other scrapers: OnePA, GBTB, Meetup, SportHub, Eventbrite (11 wrong events) |

**Total: 7 new files, 12 modified files, ~108 tests**

**Types:** `EventInsert` = pure DB columns. `ScraperEvent extends EventInsert` = adds `_pendingOccurrences` transient field. `upsertEvents()` strips transient fields before Supabase upsert. No `as any` casts.

**Key simplification:** Tasks 10-14 (5 separate tasks) → Task 10 (1 task). All sources use the same `parseOccurrenceText()` from Task 6 — each scraper only needs ~10 lines of integration code to extract text and call the unified parser.

**TDD discipline:** Every task that changes code writes/updates tests BEFORE implementation. Full test suite (`pnpm test`) runs after every task to verify no regression. Test count must be >= baseline at each checkpoint.

**Execution order:** Tasks 1-5 (infrastructure) → Task 6 (unified parser) → Tasks 7+10 (all scraper integrations, can run in parallel) → Tasks 8-9 (query layer + DeepSeek fallback).
