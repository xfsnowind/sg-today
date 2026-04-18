# Recurring Events & Occurrence System — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Store individual session dates/times for periodic events in an `event_occurrences` table, enabling accurate date-filtered display for workshops, tours, performances, and other recurring events.

**Architecture:** New `event_occurrences` join table (DATE + TIME columns) linked to `events`. Three-layer occurrence generation pipeline: source-specific parsers → shared generator → DeepSeek fallback. Dual-path query in `getEvents()` merges non-recurring (existing logic) with occurrence-matched recurring events. Frontend groups occurrences by event_id for multi-day filters.

**Tech Stack:** Supabase PostgreSQL, TypeScript (ESM), vitest, Supabase JS client

**Spec:** `docs/superpowers/specs/2026-04-18-recurring-events-design.md`

---

## File Structure

### New files
- `supabase/migrations/20260418000000_add_event_occurrences.sql` — schema migration
- `apps/scraper/src/lib/occurrence-generator.ts` — shared occurrence generation from OccurrenceInput
- `apps/scraper/src/lib/occurrence-classifier.ts` — `shouldGenerateOccurrences()` detection logic
- `apps/scraper/src/lib/sistic-notes-parser.ts` — SISTIC `event_date_notes` parser (EXPLICIT/RECURRING/GROUPED)
- `apps/scraper/tests/lib/occurrence-generator.test.ts` — generator unit tests
- `apps/scraper/tests/lib/occurrence-classifier.test.ts` — classifier unit tests
- `apps/scraper/tests/lib/sistic-notes-parser.test.ts` — SISTIC notes parser tests

### Modified files
- `packages/types/src/event.ts` — add `is_recurring`, `recurrence_pattern`, `_occurrence_date`, `_occurrences` fields
- `apps/scraper/src/lib/upsert.ts` — add `upsertOccurrences()` function
- `packages/supabase-client/src/events.ts` — dual-path query for recurring events
- `apps/scraper/src/sources/sistic.ts` — integrate occurrence generation in enrichment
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

- [ ] **Step 1: Add new fields to Event interface**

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

- [ ] **Step 2: Add new fields to EventInsert interface**

In `EventInsert`, add as optional fields:

```typescript
  is_recurring?: boolean;
  recurrence_pattern?: string | null;
```

- [ ] **Step 3: Export OccurrenceInsert type**

Add at the end of the file:

```typescript
export interface OccurrenceInsert {
  event_id?: string;
  date: string;           // "2026-04-10" (DATE)
  start_time?: string | null;  // "19:00" (TIME), null = inherit parent
  end_time?: string | null;    // "20:00" (TIME), null = inherit parent
}
```

- [ ] **Step 4: Run build to verify types compile**

Run: `cd /Users/huili/Projects/sg-today && pnpm build`
Expected: No type errors

- [ ] **Step 5: Commit**

```bash
git add packages/types/src/event.ts
git commit -m "feat: add is_recurring, recurrence_pattern, OccurrenceInsert types"
```

---

### Task 3: Occurrence Generator

**Files:**
- Create: `apps/scraper/src/lib/occurrence-generator.ts`
- Create: `apps/scraper/tests/lib/occurrence-generator.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `apps/scraper/tests/lib/occurrence-generator.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { generateOccurrences, type OccurrenceInput } from "../../src/lib/occurrence-generator.js";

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

Create `apps/scraper/src/lib/occurrence-generator.ts`:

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
git add apps/scraper/src/lib/occurrence-generator.ts apps/scraper/tests/lib/occurrence-generator.test.ts
git commit -m "feat: add occurrence generator with audit-report test cases"
```

---

### Task 4: Occurrence Classifier (shouldGenerateOccurrences)

**Files:**
- Create: `apps/scraper/src/lib/occurrence-classifier.ts`
- Create: `apps/scraper/tests/lib/occurrence-classifier.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `apps/scraper/tests/lib/occurrence-classifier.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { shouldGenerateOccurrences } from "../../src/lib/occurrence-classifier.js";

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

Create `apps/scraper/src/lib/occurrence-classifier.ts`:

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
git add apps/scraper/src/lib/occurrence-classifier.ts apps/scraper/tests/lib/occurrence-classifier.test.ts
git commit -m "feat: add shouldGenerateOccurrences classifier with 8 regex rules"
```

---

### Task 5: upsertOccurrences Function

**Files:**
- Modify: `apps/scraper/src/lib/upsert.ts`

- [ ] **Step 1: Write the failing test**

Add to `apps/scraper/tests/lib/upsert.test.ts` (create if needed — but check if it exists first; if it does, append the new describe block):

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock supabase — adapt to existing mock pattern in the test file
vi.mock("../../src/lib/supabase.js", () => {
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

import { upsertOccurrences } from "../../src/lib/upsert.js";

describe("upsertOccurrences", () => {
  it("deletes old occurrences and inserts new ones", async () => {
    const result = await upsertOccurrences("event-id-123", [
      { date: "2026-04-10", start_time: "19:00", end_time: "20:00" },
      { date: "2026-04-17", start_time: null, end_time: null },
    ]);
    expect(result.created).toBe(2);
  });
});
```

- [ ] **Step 2: Implement upsertOccurrences in upsert.ts**

Add to the bottom of `apps/scraper/src/lib/upsert.ts`:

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

- [ ] **Step 3: Run tests**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run`
Expected: ALL PASS (including existing tests)

- [ ] **Step 4: Commit**

```bash
git add apps/scraper/src/lib/upsert.ts apps/scraper/tests/lib/upsert.test.ts
git commit -m "feat: add upsertOccurrences with delete+insert strategy"
```

---

## Phase 2: SISTIC Notes Parser (Pilot)

### Task 6: SISTIC event_date_notes Parser

This is the highest-impact parser — covers 49/50 SISTIC wrong events.

**Files:**
- Create: `apps/scraper/src/lib/sistic-notes-parser.ts`
- Create: `apps/scraper/tests/lib/sistic-notes-parser.test.ts`

- [ ] **Step 1: Write failing tests for EXPLICIT format**

Create `apps/scraper/tests/lib/sistic-notes-parser.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { parseSisticNotes } from "../../src/lib/sistic-notes-parser.js";

describe("parseSisticNotes", () => {
  describe("EXPLICIT format", () => {
    // DJ Workshop — real data from audit
    it("parses explicit date+time list", () => {
      const notes =
        "<p>Wed, 15 Apr 2026 4PM - 5.30PM</p><p>Sun, 19 Apr 2026, 4PM - 5.30PM</p><p>Wed, 22 Apr 2026, 4PM - 5.30PM</p><p>Sun, 26 Apr 2026, 4PM - 5.30PM</p><p>Fri, 01 May 2026, 1PM - 2.30PM</p><p>Sun, 17 May 2026, 10AM - 11.30AM</p><p>Tue, 19 May 2026, 2PM - 3.30PM</p><p>Sun, 31 May 2026, 10AM - 11.30AM</p>";
      const result = parseSisticNotes(notes, "Wed, 28 Jan - Sun, 31 May 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(8);
      expect(result!.occurrences[0]).toEqual({ date: "2026-04-15", start_time: "16:00", end_time: "17:30" });
      expect(result!.occurrences[4]).toEqual({ date: "2026-05-01", start_time: "13:00", end_time: "14:30" });
      expect(result!.occurrences[5]).toEqual({ date: "2026-05-17", start_time: "10:00", end_time: "11:30" });
    });

    // Nanyang Tea Tour — 2 explicit sessions
    it("parses 2-session explicit list", () => {
      const notes =
        "Fri, 10 Apr 2026 11AM - 12.30PM Fri, 24 Apr 2026 11AM - 12.30PM";
      const result = parseSisticNotes(notes, "Fri, 10 Apr - Fri, 24 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(2);
      expect(result!.occurrences[0].date).toBe("2026-04-10");
      expect(result!.occurrences[1].date).toBe("2026-04-24");
    });

    // Caricature Art Workshop — time without end time
    it("parses explicit dates with start time only", () => {
      const notes =
        "Sun, 01 Feb 2026 2PM Sun, 26 Apr 2026 2PM Mon, 27 Apr 2026 2PM";
      const result = parseSisticNotes(notes, "Sun, 01 Feb - Mon, 27 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(3);
      expect(result!.occurrences[0]).toEqual({ date: "2026-02-01", start_time: "14:00", end_time: null });
    });
  });

  describe("RECURRING format", () => {
    // Live at Cool Cats
    it("parses 'Every Thursdays : 8PM to 10.30PM'", () => {
      const notes = "Every Thursdays : 8PM to 10.30PM Every Fridays & Saturdays : 9PM to 11.30PM";
      const result = parseSisticNotes(notes, "Thu, 04 Dec - Sat, 30 May 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toBeDefined();
      expect(result!.weekdays).toContain(4); // Thu
      expect(result!.weekdays).toContain(5); // Fri
      expect(result!.weekdays).toContain(6); // Sat
    });

    // Esplanade Tour
    it("parses 'Mon & Tue: 1pm'", () => {
      const notes = "Mon & Tue: 1pm";
      const result = parseSisticNotes(notes, "Mon, 05 Jan - Tue, 29 Dec 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([1, 2]);
      expect(result!.startTime).toBe("13:00");
    });

    // Every Saturday, 2PM - 3PM
    it("parses 'Every Saturday, 2PM - 3PM'", () => {
      const notes = "Every Saturday, 2PM - 3PM";
      const result = parseSisticNotes(notes, "Sat, 13 Sep - Sat, 27 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.weekdays).toEqual([6]);
      expect(result!.startTime).toBe("14:00");
      expect(result!.endTime).toBe("15:00");
    });
  });

  describe("GROUPED format", () => {
    // Sauce Discovery Tour
    it("parses grouped dates with & separator", () => {
      const notes =
        "Sun, 05 Apr & 26 Apr : 2PM - 3PM Sun, 17 May & 31 May : 2PM - 3PM Sun, 14 Jun & 28 Jun : 2PM - 3PM";
      const result = parseSisticNotes(notes, "Sat, 06 Sep - Sun, 28 Jun 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences).toHaveLength(6);
      expect(result!.occurrences[0].date).toBe("2026-04-05");
      expect(result!.occurrences[0].start_time).toBe("14:00");
    });

    // Popiah Journey — day-name grouped dates
    it("parses day-name grouped dates", () => {
      const notes =
        "Thursday (12 Mar, 19 Mar, 26 Mar, 2 Apr, 9 Apr & 16 Apr) : 11AM - 12PM Sunday (15 Mar, 22 Mar, 5 Apr, 12 Apr & 19 Apr) : 12PM - 1PM Saturday (28 Mar) : 11AM - 12PM";
      const result = parseSisticNotes(notes, "Thu, 12 Mar - Wed, 22 Apr 2026");
      expect(result).not.toBeNull();
      expect(result!.occurrences!.length).toBeGreaterThanOrEqual(11);
    });
  });

  describe("edge cases", () => {
    it("returns null for empty notes", () => {
      expect(parseSisticNotes("", "Fri, 27 Mar - Fri, 17 Apr 2026")).toBeNull();
    });

    it("returns null for null notes", () => {
      expect(parseSisticNotes(null as unknown as string, "")).toBeNull();
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/lib/sistic-notes-parser.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement sistic-notes-parser.ts**

Create `apps/scraper/src/lib/sistic-notes-parser.ts`:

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

export interface SisticNotesResult {
  occurrences?: OccurrenceInsert[];
  weekdays?: number[];
  startTime?: string;
  endTime?: string;
  startDate?: string;
  endDate?: string;
}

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

function tryParseExplicit(text: string, year: number): OccurrenceInsert[] | null {
  // Match: "Day, DD Mon YYYY TIME - TIME" or "Day, DD Mon YYYY TIME"
  const re =
    /(?:\w{3},?\s+)?(\d{1,2})\s+(\w{3})\s+(\d{4}),?\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM))(?:\s*[-–]\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM)))?/gi;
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

function tryParseRecurring(
  text: string,
): { weekdays: number[]; startTime: string | null; endTime: string | null } | null {
  // Match patterns like: "Every Thursdays : 8PM to 10.30PM", "Mon & Tue: 1pm", "Tuesday to Friday: 10AM - 3PM"
  const dayPattern =
    /(?:every\s+)?(\w+(?:days?)?(?:\s*(?:,|&|and|to|-)\s*\w+(?:days?)?)*)\s*:\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM))(?:\s*(?:to|[-–])\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM)))?/gi;
  const allWeekdays: number[] = [];
  let firstStart: string | null = null;
  let firstEnd: string | null = null;
  let found = false;

  let m: RegExpExecArray | null;
  while ((m = dayPattern.exec(text)) !== null) {
    found = true;
    const daysPart = m[1].toLowerCase();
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
        const clean = dn.toLowerCase().replace(/s$/, "").replace(/days$/, "day");
        const num = DAY_MAP[clean];
        if (num !== undefined && !allWeekdays.includes(num)) allWeekdays.push(num);
      }
    }

    // Handle "to" / "-" ranges: "Tue to Fri" → [2,3,4,5]
    const rangeMatch = daysPart.match(
      /(\w+(?:day)?s?)\s*(?:to|-)\s*(\w+(?:day)?s?)/i,
    );
    if (rangeMatch) {
      const from =
        DAY_MAP[rangeMatch[1].toLowerCase().replace(/s$/, "").replace(/days$/, "day")];
      const to =
        DAY_MAP[rangeMatch[2].toLowerCase().replace(/s$/, "").replace(/days$/, "day")];
      if (from !== undefined && to !== undefined) {
        for (let d = from; d !== (to + 1) % 7; d = (d + 1) % 7) {
          if (!allWeekdays.includes(d)) allWeekdays.push(d);
          if (d === to) break;
        }
      }
    }
  }

  if (!found || allWeekdays.length === 0) return null;
  allWeekdays.sort((a, b) => a - b);
  return { weekdays: allWeekdays, startTime: firstStart, endTime: firstEnd };
}

function tryParseGrouped(text: string, year: number): OccurrenceInsert[] | null {
  // Match: "Sun, 5 Apr & 26 Apr : 2PM - 5PM" or "Thursday (12 Mar, 19 Mar, ...) : 11AM - 12PM"
  const results: OccurrenceInsert[] = [];

  // Pattern 1: "Day, DD Mon & DD Mon : TIME - TIME"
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

  // Pattern 2: "DayName (DD Mon, DD Mon, ...) : TIME - TIME"
  const p2 =
    /\w+(?:day)?\s*\(([^)]+)\)\s*:\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM))(?:\s*(?:to|[-–])\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM)))?/gi;
  while ((m = p2.exec(text)) !== null) {
    const dateList = m[1];
    const start = parseTimeToHHMM(m[2]);
    const end = m[3] ? parseTimeToHHMM(m[3]) : null;
    if (!start) continue;

    const dates = dateList.split(/\s*[,&]\s*/);
    for (const d of dates) {
      const dm = d.trim().match(/(\d{1,2})\s+(\w{3})/);
      if (dm) {
        const date = parseDateStr(dm[1], dm[2], String(year));
        if (date) results.push({ date, start_time: start, end_time: end });
      }
    }
  }

  return results.length >= 2 ? results : null;
}

export function parseSisticNotes(
  notes: string,
  eventDate: string,
): SisticNotesResult | null {
  if (!notes || notes.trim().length === 0) return null;

  const plain = notes
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const year = extractYearFromEventDate(eventDate);

  // Try EXPLICIT first (most precise)
  const explicit = tryParseExplicit(plain, year);
  if (explicit) return { occurrences: explicit };

  // Try GROUPED (specific dates with shared times)
  const grouped = tryParseGrouped(plain, year);
  if (grouped) return { occurrences: grouped };

  // Try RECURRING (weekday patterns)
  const recurring = tryParseRecurring(plain);
  if (recurring) {
    // Parse date range from eventDate for bounds
    const rangeMatch = eventDate.match(
      /\w{3},\s+\d{1,2}\s+(\w{3})\s+(\d{4})?\s*-\s*\w{3},\s+\d{1,2}\s+(\w{3})\s+(\d{4})/,
    );
    let startDate: string | undefined;
    let endDate: string | undefined;
    if (rangeMatch) {
      const startDayMatch = eventDate.match(/\w{3},\s+(\d{1,2})\s+(\w{3})/);
      const endDayMatch = eventDate.match(/-\s*\w{3},\s+(\d{1,2})\s+(\w{3})\s+(\d{4})/);
      if (startDayMatch && endDayMatch) {
        const startYear = rangeMatch[2] ?? rangeMatch[4];
        startDate = parseDateStr(startDayMatch[1], startDayMatch[2], startYear) ?? undefined;
        endDate = parseDateStr(endDayMatch[1], endDayMatch[2], endDayMatch[3]) ?? undefined;
      }
    }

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

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run tests/lib/sistic-notes-parser.test.ts`
Expected: ALL PASS

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/lib/sistic-notes-parser.ts apps/scraper/tests/lib/sistic-notes-parser.test.ts
git commit -m "feat: add SISTIC event_date_notes parser (EXPLICIT/RECURRING/GROUPED)"
```

---

### Task 7: Integrate SISTIC Occurrence Generation

**Files:**
- Modify: `apps/scraper/src/sources/sistic.ts`

- [ ] **Step 1: Import new modules at the top of sistic.ts**

Add imports:

```typescript
import { parseSisticNotes } from "../lib/sistic-notes-parser.js";
import { generateOccurrences } from "../lib/occurrence-generator.js";
import { upsertOccurrences } from "../lib/upsert.js";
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

      const parsed = parseSisticNotes(detail.event_date_notes, ev.raw_date_text);
      if (!parsed) continue;

      if (parsed.occurrences && parsed.occurrences.length > 0) {
        // EXPLICIT or GROUPED: direct occurrence list
        ev.is_recurring = true;
        ev.recurrence_pattern = detail.event_date_notes.replace(/<[^>]+>/g, " ").trim();
        // Store occurrences temporarily — will be written after upsert
        (ev as any)._pendingOccurrences = parsed.occurrences;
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
          ev.is_recurring = true;
          ev.recurrence_pattern = detail.event_date_notes.replace(/<[^>]+>/g, " ").trim();
          (ev as any)._pendingOccurrences = occurrences;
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
    const pending = (ev as any)._pendingOccurrences as OccurrenceInsert[] | undefined;
    if (pending && pending.length > 0 && ev.source_id) {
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

- [ ] **Step 4: Run all tests**

Run: `cd /Users/huili/Projects/sg-today && pnpm --filter @sg-today/scraper test -- --run`
Expected: ALL PASS

- [ ] **Step 5: Commit**

```bash
git add apps/scraper/src/sources/sistic.ts
git commit -m "feat: integrate SISTIC occurrence generation via event_date_notes"
```

---

## Phase 3: Query Layer + Frontend

### Task 8: Dual-Path getEvents Query

**Files:**
- Modify: `packages/supabase-client/src/events.ts`

- [ ] **Step 1: Read current getEvents implementation**

Read: `packages/supabase-client/src/events.ts` — understand current query structure.

- [ ] **Step 2: Add helper to convert date range to SGT date strings**

Add near the top of the file:

```typescript
function toSGTDate(isoStr: string): string {
  const d = new Date(isoStr);
  const sg = new Date(d.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
  return `${sg.getFullYear()}-${String(sg.getMonth() + 1).padStart(2, "0")}-${String(sg.getDate()).padStart(2, "0")}`;
}
```

- [ ] **Step 3: Modify getEvents to split recurring and non-recurring queries**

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

- [ ] **Step 4: Run all tests**

Run: `cd /Users/huili/Projects/sg-today && pnpm test`
Expected: ALL PASS

- [ ] **Step 5: Commit**

```bash
git add packages/supabase-client/src/events.ts
git commit -m "feat: dual-path getEvents query for recurring events via occurrences"
```

---

### Task 9: DeepSeek Occurrence Fallback (Post-Process)

**Files:**
- Modify: `apps/scraper/src/index.ts`

- [ ] **Step 1: Add runOccurrenceGeneration function**

Add after `runValidationAndAutoFix()`:

```typescript
import { upsertOccurrences } from "./lib/upsert.js";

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
        const { callDeepSeek } = await import("./lib/deepseek.js");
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

In the "once" mode block and the cron startup block, add `runOccurrenceGeneration()` after `runValidationAndAutoFix()`:

```typescript
  await runValidationAndAutoFix();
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

## Summary

| Task | Phase | Files | Tests | Description |
|------|-------|-------|-------|-------------|
| 1 | 1 | 1 new | — | DB migration: event_occurrences table + is_recurring column |
| 2 | 1 | 1 modified | type check | Event/EventInsert type extensions |
| 3 | 1 | 2 new | 11 tests | Occurrence generator (weekday, nth, explicit, overrides) |
| 4 | 1 | 2 new | 20 tests | shouldGenerateOccurrences classifier (8 regex rules) |
| 5 | 1 | 1 modified | 1 test | upsertOccurrences (delete+insert) |
| 6 | 2 | 2 new | ~10 tests | SISTIC event_date_notes parser (3 formats) |
| 7 | 2 | 1 modified | — | SISTIC scraper integration |
| 8 | 3 | 1 modified | — | Dual-path getEvents query |
| 9 | 3 | 1 modified | — | DeepSeek fallback post-process |

**Total: 7 new files, 4 modified files, ~42 tests**

Tasks 1-5 are independent infrastructure with no business impact. Task 6-7 pilot SISTIC (50 wrong events). Task 8-9 wire up the query layer and fallback. Additional scraper integrations (OnePA, GBTB, Meetup, SportHub, Eventbrite) can follow as separate tasks after this plan validates the approach.
