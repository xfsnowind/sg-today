# Recurring Events & Occurrence System Design

**Date:** 2026-04-18
**Status:** Approved
**Problem:** 88% of audit report date errors (66/75) stem from periodic events being stored as a single `start_time/end_time` pair, losing individual session information.

---

## 1. Database Schema

### `events` table — new columns

```sql
ALTER TABLE events ADD COLUMN is_recurring BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE events ADD COLUMN recurrence_pattern TEXT;
```

- `is_recurring = true` → query via `event_occurrences`
- `is_recurring = false` → existing `start_time/end_time` range query (unchanged)
- `recurrence_pattern` — raw periodicity text from source (e.g., "Every Wed & Fri 7pm-8pm")

### `event_occurrences` table — new

```sql
CREATE TABLE event_occurrences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  start_time TIME,  -- NULL = inherit from parent event
  end_time TIME,    -- NULL = inherit from parent event
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(event_id, date)
);

CREATE INDEX idx_occurrences_date ON event_occurrences(date);
CREATE INDEX idx_occurrences_event_id ON event_occurrences(event_id);
```

RLS: public read, service_role write (same as events).

Query-time assembly: `(o.date + o.start_time) AT TIME ZONE 'Asia/Singapore'` produces a full TIMESTAMPTZ.

**Key decisions:**
- `ON DELETE CASCADE` — auto-cleanup when event is deleted
- `UNIQUE(event_id, date)` — idempotent upsert, one occurrence per event per day
- `start_time/end_time` as TIME (not TIMESTAMPTZ) — `date` column has the date, no redundancy; query layer assembles full timestamps via `date + time`
- Occurrences only generated for non-daily periodic events; exhibitions use existing range query

---

## 2. Occurrence Generation Logic

### Three-layer pipeline

```
Layer 1: Scraper extracts text (source-specific data fetching)
  ↓
Layer 2: Unified text parser + occurrence generator (shared across ALL sources)
  ↓ cannot parse
Layer 3: DeepSeek post-process (complex/natural language)
```

### Layer 1: Source-specific text extraction

Each scraper is responsible only for **fetching the right text** from its source's API or detail page. The actual parsing is done by the unified parser in Layer 2.

| Source | Text field to extract | How to get it |
|--------|----------------------|---------------|
| **SISTIC** | `event_date_notes` from detail API | `cms.sistic.com.sg/sistic/docroot/api/event-detail?client=1&code={alias}` |
| **OnePA** | "Date & Time" field from detail page | Detail page HTML enrichment (already fetched) |
| **Meetup** | `recurrenceDescription` from GraphQL | Already in GraphQL response |
| **GBTB** | info HTML spans (date + hours) | Already parsed in scraper. Handler supports multi-weekday patterns ("Every Sat & Sun", "Every Tue, Thu & Sat") via regex split on `&`, `,`, `and` |
| **SportHub** | "DOORS OPEN" / "Event Time" sections | Detail page HTML enrichment (already fetched) |
| **Eventbrite** | `recurrenceDescription` or series description | API response or detail page |
| **Other sources** | `raw_date_text` field | Already stored by scraper |

Each scraper feeds the extracted text + `event_date` (date range context) into `parseOccurrenceText()` — the unified parser in Layer 2.

### Layer 2: Unified text parser (`occurrence-text-parser.ts`) + occurrence generator

**Single parser for ALL sources.** The text patterns are nearly identical across sources — the difference is where the text comes from, not how it's parsed. One unified `parseOccurrenceText(text, eventDate)` function handles all formats.

The parser recognizes three formats (discovered from SISTIC's 50 wrong events, but the same patterns appear in OnePA, GBTB, Meetup, SportHub, and Eventbrite):

```typescript
// apps/scraper/src/lib/occurrences/occurrence-text-parser.ts
export function parseOccurrenceText(text: string, eventDate: string): OccurrenceTextResult | null
```

#### Three parseable formats

SISTIC `event_date_notes` provided the richest test data (49/50 events parseable). The same formats cover all other sources:

**Format A: EXPLICIT date+time list (14 events)** — individual sessions with full dates and times.

```
<p>Wed, 15 Apr 2026 4PM - 5.30PM</p>
<p>Sun, 19 Apr 2026, 4PM - 5.30PM</p>
<p>Fri, 01 May 2026, 1PM - 2.30PM</p>
```

Events: [DJ Workshop](https://www.sistic.com.sg/events/lite_djworkshop28jan), [Creative Stone Seal Carving](https://www.sistic.com.sg/events/lite_creativestonesealcarving1), [Mt. Fuji Knife Painting](https://www.sistic.com.sg/events/lite_mtfujitexturedknife1), [Experiencing Nyonya Kebaya Fashion](https://www.sistic.com.sg/events/lite_experiencingnyonyakebayafashion1), [Seascape Knife Painting](https://www.sistic.com.sg/events/lite_seascape1), [Chinese Brush Painting](https://www.sistic.com.sg/events/lite_chinesepainting00009), [Mobile Photography](https://www.sistic.com.sg/events/lite_mobilephotographyapril26), [Orchids & Our Heritage](https://www.sistic.com.sg/events/lite_woonleng2025), [Art of Letterpress](https://www.sistic.com.sg/events/lite_tgpstudiovisit0702), [Mountainscape Knife Painting](https://www.sistic.com.sg/events/lite_mountainscape1), [Kueh Clay Accessories](https://www.sistic.com.sg/events/lite_kuehclay1), [Caricature Art Workshop](https://www.sistic.com.sg/events/lite_caricature00008), [\[title of show\]](https://www.sistic.com.sg/events/title0426), [Nanyang Tea Tour](https://www.sistic.com.sg/events/lite_nyttour4)

Parsing: Regex `/(Day),?\s+(\d{1,2}\s+\w{3}\s+\d{4}),?\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM))\s*-\s*(\d{1,2}(?:[.:]\d{2})?\s*(?:AM|PM))/` per `<p>` tag → direct occurrence list. Each line is one occurrence with its own date and time. Different days can have different times.

**Format B: RECURRING weekday pattern (26 events)** — day-of-week + time slots.

```
Every Thursdays : 8PM to 10.30PM
Every Fridays & Saturdays : 9PM to 11.30PM
```
```
Tue - Fri: 7.30pm  Sat : 2.30pm & 7.30pm  Sun : 1.30pm
```
```
Every Monday, Thursday, Friday, Saturday & Sunday: 11AM & 3PM
```

Events: [Stained Glass Soldering](https://www.sistic.com.sg/events/lite_hakkostainedglass1), [Voice & Keyboard Playing](https://www.sistic.com.sg/events/lite_believermusicvoiceandkeys0256), [Clay Relief Canvas](https://www.sistic.com.sg/events/lite_thearthaus2), [THE CHRISTIANS](https://www.sistic.com.sg/events/christians0526), [Live at Cool Cats](https://www.sistic.com.sg/events/lite_coolcats12), [Capitol Jazz Club](https://www.sistic.com.sg/events/lite_thecapitoljazzclub02), [Gateway Kids Club](https://www.sistic.com.sg/events/lite_gkc202604), [Peranakan Heritage Tour](https://www.sistic.com.sg/events/lite_peranankanheritagetour1), [Chinese Pastries Tour](https://www.sistic.com.sg/events/lite_make3pastry), [Pottery Workshop](https://www.sistic.com.sg/events/lite_commonTouchsep25), [KENGO KUMA](https://www.sistic.com.sg/events/lite_kengokumajan26), [Peranakan Culture Tour](https://www.sistic.com.sg/events/lite_peranakanculturekebaya1928), [Heritage in a Cup](https://www.sistic.com.sg/events/lite_heritageinacup2025), [Mazu Heritage Tour](https://www.sistic.com.sg/events/lite_mazutour2026), [Cyanotype Workshop](https://www.sistic.com.sg/events/lite_botanicalblueprintws0126), [All That Jazz](https://www.sistic.com.sg/events/lite_allthatjazz01), [Batik Painting](https://www.sistic.com.sg/events/lite_batikpaintingart1), [Mini Tingkat Painting](https://www.sistic.com.sg/events/lite_minitingkatpainting1), [DJ Workshop with Ministry of DJs](https://www.sistic.com.sg/events/lite_djworkshopmodjs1), [Acrylic Floral Painting](https://www.sistic.com.sg/events/lite_paintabloom123), [Nostalgic Foodie Totebag](https://www.sistic.com.sg/events/lite_2506300070nftotebag), [Esplanade Tour](https://www.sistic.com.sg/events/cespw1116), [NORTH BY NORTHWEST](https://www.sistic.com.sg/events/north0426), [Live at Cool Cats Weekdays](https://www.sistic.com.sg/events/lite_coolcatsweekdays01), [ArtScience Museum](https://www.sistic.com.sg/events/asmimmnox2026), [Guitar & Cajon Playing](https://www.sistic.com.sg/events/lite_believermusicguitarcajon0256feb2026)

Parsing: Extract weekday names + time slots → feed into `generateOccurrences()` with `weekdays[]` + `event_date` range as bounds. Existing `schedule-parser.ts` patterns handle most of these.

**Format C: GROUPED dates (7 events)** — specific dates grouped with shared times.

```
Sun, 5 Apr & 26 Apr : 2PM - 5PM
Sun, 17 May & 31 May : 2PM - 5PM
Sun, 14 Jun & 28 Jun : 2PM - 5PM
```
```
Thursday (12 Mar, 19 Mar, 26 Mar, 2 Apr, 9 Apr & 16 Apr) : 11AM - 12PM
Sunday (15 Mar, 22 Mar, 5 Apr, 12 Apr & 19 Apr) : 12PM - 1PM
```

Events: [Supermama Porcelain Decal](https://www.sistic.com.sg/events/lite_supermamaporcelainworkshop2026), [Kueh Magnet Making](https://www.sistic.com.sg/events/lite_kuehmagnetworkshop2025), [Spice Blending Workshop](https://www.sistic.com.sg/events/lite_spiceblendingworkshop01), [Popiah Journey](https://www.sistic.com.sg/events/lite_joochiatpopiah25), [Art of Nanyang Sauce](https://www.sistic.com.sg/events/lite_artofnanyangsauce0), [Sauce Appreciation](https://www.sistic.com.sg/events/lite_sauceappreciationworkshop02), [Sauce Discovery Tour](https://www.sistic.com.sg/events/lite_saucediscoverytour01)

Parsing: Extract date groups (day + `&`-separated dates) + time → expand each date into an occurrence with the group's time.

**1 event has empty `event_date_notes`:** [Travel Sketching with Colour Pencils](https://www.sistic.com.sg/events/lite_colourpencils01) — falls through to Layer 3 (DeepSeek).

#### Occurrence generator (`occurrence-generator.ts`)

When the text parser returns RECURRING (weekdays + time), the occurrence generator expands it into concrete dates within the event's date range:

```typescript
// apps/scraper/src/lib/occurrences/occurrence-generator.ts

interface OccurrenceInput {
  startDate: string;       // "2026-04-10"
  endDate: string;         // "2026-05-08"
  weekdays?: number[];     // [3, 5] = Wed, Fri (0=Sun)
  nthWeekday?: { n: number[]; weekday: number }; // { n: [2,4], weekday: 6 } = 2nd & 4th Sat
  excludeDates?: string[]; // ["2026-05-01"]
  startTime?: string;      // "19:00" — shared across all occurrences
  endTime?: string;        // "20:00"
  timeOverrides?: Record<string, { start: string; end: string }>;
  explicitDates?: { date: string; start: string; end?: string }[];
}

function generateOccurrences(input: OccurrenceInput): OccurrenceInsert[]
```

The text parser and generator work together:
- EXPLICIT result → `generateOccurrences({ explicitDates: [...] })` (pass-through)
- GROUPED result → `generateOccurrences({ explicitDates: [...] })` (pass-through)
- RECURRING result → `generateOccurrences({ weekdays, startDate, endDate, startTime, endTime })` (expand)

### Layer 3: DeepSeek post-process (universal fallback for ALL sources)

**Scope:** Any event from any source where Layers 1-2 fail to generate occurrences. This includes:
- SISTIC events with empty or unparseable `event_date_notes`
- OnePA events with complex/irregular session patterns
- Eventbrite series events without clear recurrence description
- Any other source where the source-specific parser and shared parser both fail

Based on audit analysis, currently ~1/61 NEEDS_OCCURRENCES events requires this (SISTIC [Travel Sketching with Colour Pencils](https://www.sistic.com.sg/events/lite_colourpencils01)). As new events are scraped, this number will grow for formats not yet covered by Layers 1-2.

**Trigger:** `is_recurring = true` AND `event_occurrences` is empty after scraper run.

**Prompt (occurrence-specific):**

```
You are a schedule parser for Singapore events. Given the event title
and raw date text, return a JSON array of occurrence dates with times.

Input: { title, raw_date_text, start_date, end_date }

Output: {
  "occurrences": [
    { "date": "2026-04-10", "start": "19:00", "end": "20:00" },
    { "date": "2026-04-17" },
    ...
  ],
  "confidence": 85,
  "pattern_description": "Every Friday 7-8pm, excluding Labour Day"
}

Rules:
- Only generate dates within start_date to end_date range
- If times are the same for all dates, only include time on the first entry
- Maximum 90 occurrences
- Singapore timezone (SGT, UTC+8)
```

### `shouldGenerateOccurrences()` — classification logic

```typescript
// Day name patterns (3-letter abbreviations + full names)
const DAY = "(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const DAYS_PLURAL = "(?:mondays|tuesdays|wednesdays|thursdays|fridays|saturdays|sundays)";
const WORD_NTH = "(?:first|second|third|fourth|last|1st|2nd|3rd|4th|\\d+(?:st|nd|rd|th))";

// Pre-compiled regexes
const RE_EVERY_DAY = new RegExp(`every\\s+(?:${WORD_NTH}\\s+(?:and\\s+${WORD_NTH}\\s+)?)?${DAY}`, "i");
const RE_PLURAL_DAY = new RegExp(DAYS_PLURAL, "i");
const RE_NTH_DAY = new RegExp(`${WORD_NTH}\\s+(?:and\\s+${WORD_NTH}\\s+)?${DAY}`, "i");
const RE_DAY_RANGE = new RegExp(`${DAY}s?\\s*(?:to|-)\\s*${DAY}`, "i");
const RE_CLOSED_DAY = new RegExp(`closed\\s+(?:on\\s+)?${DAY}`, "i");
const RE_EXCLUDING = /excluding|except\s+(?:on|for)/i;
const RE_OF_THE_MONTH = /of\s+(?:the|every|each)\s+month/i;

function shouldGenerateOccurrences(event: EventInsert): boolean {
  // Exhibitions don't need occurrences
  if (NO_TIME_SOURCES.has(event.source) && isMidnightUtc(event.start_time))
    return false;

  const text = event.raw_date_text ?? "";

  // Explicit periodic signals (tested against all audit report wrong events):

  // "Every Sat & Sun", "Every Tuesday and Friday", "Every 2nd Friday"
  if (RE_EVERY_DAY.test(text)) return true;

  // "Wednesdays", "Saturdays" (standalone plural day names)
  if (RE_PLURAL_DAY.test(text)) return true;

  // "Second and Fourth Saturday", "Last Friday", "2nd Friday"
  if (RE_NTH_DAY.test(text)) return true;

  // "Mon-Fri", "Monday to Friday", "Friday to Sunday"
  if (RE_DAY_RANGE.test(text)) return true;

  // "closed Sun/PH", "closed on Mondays"
  if (RE_CLOSED_DAY.test(text)) return true;

  // "Excluding 1 May", "except on public holidays"
  if (RE_EXCLUDING.test(text)) return true;

  // "of the month", "of every month" (implies monthly recurrence)
  if (RE_OF_THE_MONTH.test(text)) return true;

  // SISTIC date range: "Day, DD Mon - Day, DD Mon YYYY" where start != end
  // SISTIC workshops/tours/shows almost always have periodic sessions, not daily.
  // Catches short-range SISTIC events (10-14 days) that the >14d fallback misses.
  const sisticRange = text.match(/(\w{3}),\s+(\d{1,2}\s+\w{3})\s+-\s+(\w{3}),\s+(\d{1,2}\s+\w{3})\s+\d{4}/);
  if (sisticRange && sisticRange[2] !== sisticRange[4]) return true;

  // Long date range + non-exhibition source → likely needs occurrences
  // Catches: remaining long-range events without explicit periodic keywords
  if (event.end_time) {
    const span = new Date(event.end_time).getTime() - new Date(event.start_time).getTime();
    if (span / 86400000 > 14) return true;
  }

  return false;
}
```

**Coverage against ALL audit report wrong events (61 NEEDS_OCCURRENCES events, all 50 SISTIC included):**
- Explicit rules match: 11 non-SISTIC + 49 SISTIC (via date-range rule) = 60
- Range fallback matches: 1 more (OnePA/Ukulele with no periodic keywords)
- **Total: 59/61 events caught = 96.7% detection rate**
- The 2 "misses" are both correct exclusions:
  - SportHub/Xinyao "3 Jul 2026, Friday" — single-event raw_date_text; multi-show info only on detail page (handled by scraper enrichment)
  - SISTIC/ArtScience "Sun, 28 Dec - Sun, 28 Dec 2025" — same-day start/end = not periodic (expired single-day event)

---

## 3. Query Layer Changes (getEvents)

### Dual-path query

```typescript
// packages/supabase-client/src/events.ts

// Query 1: Non-recurring events (existing logic + is_recurring=false filter)
let q1 = client.from("events")
  .select("*, venue:venues(*)")
  .eq("status", "active")
  .eq("is_recurring", false)
  .or(`and(start_time.gte.${start},start_time.lt.${end}),and(start_time.lt.${nowIso},end_time.gt.${nowIso})`);

// Query 2: Recurring events via occurrences
let q2 = client.from("event_occurrences")
  .select("date, start_time, end_time, event:events!inner(*, venue:venues(*))")
  .gte("date", startDate)
  .lt("date", endDate)
  .eq("event.status", "active");

const [r1, r2] = await Promise.all([q1, q2]);

// Flatten recurring results, assemble full timestamps from date + time
const recurringEvents = r2.data.map(occ => ({
  ...occ.event,
  // If occurrence has time override, assemble date+time into ISO string (SGT)
  // Otherwise inherit parent event's start_time/end_time
  start_time: occ.start_time
    ? `${occ.date}T${occ.start_time}+08:00`
    : occ.event.start_time,
  end_time: occ.end_time
    ? `${occ.date}T${occ.end_time}+08:00`
    : occ.event.end_time,
  _occurrence_date: occ.date,
}));

return { data: [...r1.data, ...recurringEvents], count: ... };
```

### Frontend display rules

| Filter | Behavior |
|--------|----------|
| Today / Tomorrow | One card per event, showing that day's occurrence time |
| Weekend | One card per event, subtitle lists all matching occurrence dates+times |
| This Week | One card per event, subtitle lists all matching occurrence dates+times |

**Dedup:** Group by `event_id` — single-day filters yield one entry; multi-day filters merge occurrences into one card.

### Type design

```typescript
// packages/types/src/event.ts

interface Event {
  // ... existing fields
  is_recurring: boolean;
  recurrence_pattern: string | null;
  _occurrence_date?: string;       // set by query layer
  _occurrences?: { date: string; start_time: string | null; end_time: string | null }[];
}

interface EventInsert {
  // ... DB columns only (pure insert type for Supabase)
  is_recurring?: boolean;
  recurrence_pattern?: string | null;
}

/** Scraper-internal type — extends EventInsert with transient fields */
interface ScraperEvent extends EventInsert {
  _pendingOccurrences?: OccurrenceInsert[];  // stripped before DB upsert
}
```

**Key design:** `EventInsert` = pure DB columns. `ScraperEvent` = adds transient `_pendingOccurrences` for carrying occurrence data from parsing to persistence. `upsertEvents()` strips transient `_`-prefixed fields before sending to Supabase. No `as any` casts needed.

---

## 4. Scraper Pipeline Integration

### upsertOccurrences()

```typescript
// apps/scraper/src/lib/store/upsert.ts

async function upsertOccurrences(
  eventId: string,
  occurrences: OccurrenceInsert[]
): Promise<{ created: number }> {
  // Full replace (delete + insert) for idempotency
  await supabase.from("event_occurrences").delete().eq("event_id", eventId);

  const rows = occurrences.map(o => ({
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

### Execution order

```
runSlowScrapers()          — simple occurrences generated inline
runFastScrapers()          — same
runDedup()                 — unchanged
runValidationAndAutoFix()  — unchanged
runCategoryFixStep()       — DeepSeek-powered category correction for suspicious events
runOccurrenceGeneration()  — DeepSeek fills missing occurrences
```

---

## 5. Test Strategy

### Unit tests: occurrence-generator

Real data from audit report used as test fixtures (see Section 7).

### Unit tests: shouldGenerateOccurrences

- Exhibition sources (NO_TIME_SOURCES + midnight UTC) → false
- Periodic patterns ("Every Wednesday", "2nd & 4th Saturday") → true
- Long range non-exhibition → true
- Single events → false

### Integration tests: getEvents with occurrences

- Recurring event with matching occurrence returns for "today"
- Same event groups occurrences for "week" filter
- Non-recurring events unchanged
- Mixed results (recurring + non-recurring) merge correctly

### DeepSeek prompt tests

Mock API responses with SISTIC raw_date_text fixtures. Validate output format.

---

## 6. Migration Plan

### Phase 1: Schema + infrastructure (no business impact)
1. Add migration: `events` new columns + `event_occurrences` table
2. Update types: `Event`, `EventInsert` + new `OccurrenceInsert`, `ScraperEvent`
3. Implement `occurrence-generator.ts` (date expansion from OccurrenceInput)
4. Implement `occurrence-classifier.ts` (shouldGenerateOccurrences detection)
5. Implement `occurrence-text-parser.ts` (unified parser for ALL sources — EXPLICIT/RECURRING/GROUPED)
6. Implement `upsertOccurrences()` with transient field stripping
7. All unit tests passing

### Phase 2: Scraper integration (all sources use unified parser + ScraperEvent type)
8. SISTIC scraper — extract `event_date_notes` from detail API → `parseOccurrenceText()` (50 wrong events)
9. All other scrapers — extract text from their source → `parseOccurrenceText()`:
   - OnePA: detail page "Date & Time" field (6 wrong events)
   - GBTB: info HTML spans (1 wrong event)
   - Meetup: `recurrenceDescription` from GraphQL (1 wrong event)
   - SportHub: detail page session sections (2 wrong events)
   - Eventbrite: series description / `recurrenceDescription` (1 wrong event)
10. Add DeepSeek occurrence prompt + post-process step (fallback for unparseable text)

### Phase 3: Query layer + frontend
11. Refactor `getEvents()` for dual-path query
12. SSG pages: dynamic routes `/events/[date]/[category]` with `generateStaticParams()` (35 pages)
13. Frontend: multi-occurrence card display
14. End-to-end tests

**Backward compatible:** `is_recurring` defaults to `false`. All existing events behave identically. Occurrences are additive only.

---

## 7. Test Data from Audit Report

All wrong events from `docs/audit/date-accuracy-report-2026-04-17.md` (excluding Zouk), classified by type.

### 7.1 NEEDS_OCCURRENCES — Periodic events requiring occurrence records

#### OnePA (6 events)

| Event | raw_date_text / Schedule | Stored Start | Actual Start | Pattern | Expected Occurrences |
|-------|-------------------------|-------------|-------------|---------|---------------------|
| [Dover Fitness Gym 2026](https://www.onepa.gov.sg/events/dover-fitness-gym-2026-61613915) | "01 Jan 2026 - 31 Dec 2026", Mon-Fri 6:30pm-9:30pm, Sat 10am-1pm, closed Sun/PH | 2026-04-17 | 2026-01-01 | Mon-Sat weekly, different times weekday vs Sat | ~313 days (Mon-Sat), time overrides for Sat |
| [Fitness Square Dance (Jan-Jun 2026)](https://www.onepa.gov.sg/events/yew-tee-cc-scec-yew-tee-aac-fitness-square-dance-january-2026-june-2026-64635909) | "Every 2nd and 4th Saturday, Jan-Jun 2026", 7:30am-8:30am | 2026-04-16 | 2026-01-10 | 2nd & 4th Saturday of each month | 12 occurrences: Jan 10, 24, Feb 14, 28, Mar 14, 28, Apr 11, 25, May 9, 23, Jun 13, 27 |
| [Chinese Calligraphy Workshops (Mar-Apr 2026)](https://www.onepa.gov.sg/events/hougang-cv-zone-4-rn-chinese-calligraphy-workshops-mar-and-apr-2026-77940630) | "27 Mar 2026 - 24 Apr 2026", "Last Friday of the month", 10am-12pm | 2026-04-17 | 2026-03-27 | Last Friday of month | 2 occurrences: Mar 27, Apr 24 |
| [Dance Fitness Workout (Mar-May 2026)](https://www.onepa.gov.sg/events/bishan-wellness-hub-dance-fitness-workout-with-crystal-mar-may-26-12099647) | "15 Apr 2026 - 03 Jun 2026", Wednesdays, 10am-11am | 2026-04-17 | 2026-04-15 | Every Wednesday (with gaps) | 8 occurrences: Mar 18, Apr 15, 22, 29, May 6, 13, 20, Jun 3 |
| [Fitness Bootcamp (Apr-May 2026)](https://www.onepa.gov.sg/events/tampines-emeraldopal-rn-fitness-bootcamp-10-april-to-8-may-2026-47495889) | "10 Apr 2026 - 08 May 2026", 7pm-8pm, "Excluding 1 May 2026 (Labour Day)" | 2026-04-17 | 2026-04-10 | Every Friday, excluding Labour Day | 4 occurrences: Apr 10, 17, 24, May 8 |
| [Ukulele Kids Club 2026](https://www.onepa.gov.sg/events/hillview-cc-ukulele-kids-club-2026-21490386) | "07 Jan 2026 - 24 Jun 2026", 7pm-9:30pm | 2026-04-21 | 2026-01-07 | Every Wednesday (inferred from start/end both Wednesdays) | ~25 occurrences |

#### GBTB (1 event)

| Event | raw_date_text / Schedule | Stored Start | Actual Start | Pattern | Expected Occurrences |
|-------|-------------------------|-------------|-------------|---------|---------------------|
| [Nature and Sustainability Tours](https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/nature-sustainability-tours.html) | "Every Sat & Sun", multiple sub-tours with different times | 2026-04-17 (Fri) | 2026-04-18 (Sat) | Saturday & Sunday only | Sat/Sun occurrences within event range |

#### SportHub (2 events)

| Event | raw_date_text / Schedule | Stored Start | Actual Start | Pattern | Expected Occurrences |
|-------|-------------------------|-------------|-------------|---------|---------------------|
| [Dragon Boat Sprint @ The Kallang](https://www.thekallang.com.sg/events/dragon-boat-sprint-kallang) | "22 - 24 May 2026, Friday to Sunday" | 2026-05-24 | 2026-05-22 | 3 days, different activities/times per day | 3 occurrences: May 22 (schools), May 23 (races), May 24 (tryouts 9am-12pm, 3pm-6pm) |
| [Xinyao 44th Reunion Concert](https://www.thekallang.com.sg/events/xinyao-44th-reunion-concert) | Jul 3 (Fri) Doors 6PM Event 7:30PM; Jul 5 (Sun) Doors 1:30PM Event 3PM | 13:30 SGT (wrong) | 19:30 SGT (Jul 3) | 2 shows, different times | 2 occurrences: Jul 3 19:30-end, Jul 5 15:00-end |

#### Eventbrite (1 event)

| Event | raw_date_text / Schedule | Stored Start | Actual Start | Pattern | Expected Occurrences |
|-------|-------------------------|-------------|-------------|---------|---------------------|
| [Free Lunchtime Meditation: Simply Meditate (May 2026)](https://www.eventbrite.sg/e/1985230713505) | "Tue 5 May - Fri 22 May", "Every Tuesday and Friday, 12:30-1pm" | 2026-04-17 | 2026-05-05 | Every Tue & Fri | 7 occurrences: May 5, 6(Tue), 8(Fri), 12, 15, 19, 22 |

#### Meetup (1 event)

| Event | raw_date_text / Schedule | Stored Start | Actual Start | Pattern | Expected Occurrences |
|-------|-------------------------|-------------|-------------|---------|---------------------|
| [Conquer your Fear of Public Speaking](https://www.meetup.com/singapore-toastmasters-public-speaking/events/313549593/) | "Friday, May 8, 2026, 7:00 PM - 9:45 PM", "Every 2nd Friday of the month" | 2026-05-01 | 2026-05-08 | 2nd Friday of each month | Monthly: May 8, Jun 12, Jul 10, etc. |

#### SISTIC (50 events)

All SISTIC wrong events have structured session data in the detail API's `event_date_notes` field. SISTIC pages are CSR, but the API (`cms.sistic.com.sg/sistic/docroot/api/event-detail`) is directly accessible. The `notes_format` column indicates which parser handles each event (see Section 2, Layer 1 for format definitions).

| Event | raw_date_text | Stored Start | Actual Series Start | notes_format | event_date_notes (excerpt) |
|-------|--------------|-------------|--------------------|----|---|
| [Stained Glass Soldering](https://www.sistic.com.sg/events/lite_hakkostainedglass1) | Tue, 23 Sep - Thu, 28 May 2026 | 2026-04-16 | 2025-09-23 | RECURRING | `Tuesdays, Thursdays & Saturdays : 10AM - 12.30PM or 2PM - 4.30PM` |
| [Voice & Keyboard Playing For Beginners](https://www.sistic.com.sg/events/lite_believermusicvoiceandkeys0256) | Sat, 20 Dec - Thu, 30 Apr 2026 | 2026-04-16 | 2025-12-20 | RECURRING | `Monday - Thursday : 10AM - 9.30PM Friday : 10AM - 7PM Saturday : 9AM - 7PM Sunday : 12PM - 7PM` |
| [ArtScience Museum - Forms of Life Ticket](https://www.sistic.com.sg/events/asmimmnox2026) | Sun, 28 Dec - Sun, 28 Dec 2025 | 2026-04-16 | 2025-12-28 | RECURRING | `Sun - Thu: 10am - 7pm Fri & Sat: 10am - 9pm` |
| [Clay Relief Canvas Painting Workshop](https://www.sistic.com.sg/events/lite_thearthaus2) | Thu, 22 Jan - Sat, 26 Sep 2026 | 2026-04-16 | 2026-01-22 | RECURRING | `Thursdays: 10AM - 1PM, 2PM - 5PM Saturdays: 2PM - 5PM` |
| [Peranakan Tiles Relief Painting Workshop](https://www.sistic.com.sg/events/lite_thearthaus1) | Thu, 22 Jan - Sat, 26 Sep 2026 | 2026-04-16 | 2026-01-22 | RECURRING | (same as Clay Relief) |
| [Guitar & Cajon Playing For Beginners](https://www.sistic.com.sg/events/lite_believermusicguitarcajon0256feb2026) | Sun, 22 Feb - Thu, 30 Apr 2026 | 2026-04-16 | 2026-02-22 | RECURRING | `Monday - Thursday : 10AM - 9PM Saturday : 9AM - 7PM Sunday : 12PM - 7PM` |
| [Lee Kong Chian Natural History Museum](https://www.sistic.com.sg/events/lkc2015) | Sun, 01 Mar - Thu, 30 Apr 2026 | 2026-04-16 | 2026-03-01 | RECURRING | `10:00 AM to 06:00 PM, Closed on Mondays` |
| [Peranakan Heritage Experience Tour](https://www.sistic.com.sg/events/lite_peranankanheritagetour1) | Tue, 31 Mar - Fri, 29 May 2026 | 2026-04-16 | 2026-03-31 | RECURRING | `Tuesday to Friday: 10AM - 3PM` |
| [Chinese Traditional Pastries Culture Tour](https://www.sistic.com.sg/events/lite_make3pastry) | Mon, 05 Jan - Tue, 30 Jun 2026 | 2026-04-16 | 2026-01-05 | RECURRING | `Every Monday - Saturday : 10.45AM - 12.30PM & 2PM - 4.30PM` |
| [Craft Your Story: Pottery Workshop](https://www.sistic.com.sg/events/lite_commonTouchsep25) | Mon, 01 Sep - Sun, 31 May 2026 | 2026-04-16 | 2025-09-01 | RECURRING | `Every Monday, Thursday, Friday, Saturday & Sunday: 11AM & 3PM` |
| [KENGO KUMA: MAKERU Architecture](https://www.sistic.com.sg/events/lite_kengokumajan26) | Sat, 24 Jan - Tue, 30 Jun 2026 | 2026-04-16 | 2026-01-24 | RECURRING | `Tuesday - Sunday : 11AM - 6PM` |
| [Supermama Porcelain Decal Workshop](https://www.sistic.com.sg/events/lite_supermamaporcelainworkshop2026) | Wed, 04 Feb - Wed, 30 Dec 2026 | 2026-04-16 | 2026-02-04 | GROUPED | `Every Wed to Sun, 2PM` |
| [Peranakan Culture & Heritage Tour](https://www.sistic.com.sg/events/lite_peranakanculturekebaya1928) | Tue, 02 Sep - Tue, 30 Jun 2026 | 2026-04-16 | 2025-09-02 | RECURRING | `Every Tuesday & Thursday : 4PM - 6PM Every Saturday : 10AM - 12PM` |
| [THE CHRISTIANS](https://www.sistic.com.sg/events/christians0526) | Thu, 09 Apr - Sat, 02 May 2026 | 2026-04-16 | 2026-04-09 | RECURRING | `Tue - Fri: 7.30pm Sat : 2.30pm & 7.30pm Sun : 1.30pm` |
| [Live at Cool Cats](https://www.sistic.com.sg/events/lite_coolcats12) | Thu, 04 Dec - Sat, 30 May 2026 | 2026-04-16 | 2025-12-04 | RECURRING | `Every Thursdays : 8PM to 10.30PM Every Fridays & Saturdays : 9PM to 11.30PM` |
| [\[title of show\]](https://www.sistic.com.sg/events/title0426) | Wed, 15 Apr - Sat, 25 Apr 2026 | 2026-04-16 | 2026-04-15 | EXPLICIT | `Preview (15 Apr 2026): 8pm Thu & Fri: 8pm Sat: 4pm & 8pm Sun: 3pm` |
| [Jazzing Around at Capitol Jazz Club](https://www.sistic.com.sg/events/lite_thecapitoljazzclub02) | Fri, 06 Feb - Sat, 30 May 2026 | 2026-04-16 | 2026-02-06 | RECURRING | `Thursdays to Saturdays : 9PM to 11.30PM` |
| [Heritage in a Cup](https://www.sistic.com.sg/events/lite_heritageinacup2025) | Sat, 06 Sep - Tue, 28 Apr 2026 | 2026-04-17 | 2025-09-06 | RECURRING | `Tuesday: 7PM - 10PM Friday - Sunday : 10AM - 1PM & 1PM - 4PM` |
| [Creative Stone Seal Carving](https://www.sistic.com.sg/events/lite_creativestonesealcarving1) | Sat, 11 Oct - Wed, 20 May 2026 | 2026-04-17 | 2025-10-11 | EXPLICIT | `Fri, 10 Apr 2026 10AM - 12PM Fri, 17 Apr 2026 10AM - 12PM ...` |
| [Mazu Heritage Tour](https://www.sistic.com.sg/events/lite_mazutour2026) | Fri, 06 Mar - Sat, 29 Aug 2026 | 2026-04-17 | 2026-03-06 | RECURRING | `Every Friday and Saturday: 10AM - 1PM` |
| [Kueh Magnet Making Workshop](https://www.sistic.com.sg/events/lite_kuehmagnetworkshop2025) | Sat, 06 Sep - Sun, 26 Apr 2026 | 2026-04-17 | 2025-09-06 | GROUPED | `Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM` |
| [Cyanotype Workshop](https://www.sistic.com.sg/events/lite_botanicalblueprintws0126) | Sat, 07 Mar - Sun, 28 Jun 2026 | 2026-04-17 | 2026-03-07 | RECURRING | `Every Saturday & Sunday : 11AM - 1PM` |
| [Mt. Fuji Knife Painting Workshop](https://www.sistic.com.sg/events/lite_mtfujitexturedknife1) | Fri, 24 Oct - Thu, 30 Apr 2026 | 2026-04-17 | 2025-10-24 | EXPLICIT | `Fri, 20 Mar 2026 7PM - 9.30PM Sat, 21 Mar 2026 10AM - 12.30PM ...` |
| [Travel Sketching with Colour Pencils](https://www.sistic.com.sg/events/lite_colourpencils01) | Fri, 27 Mar - Fri, 17 Apr 2026 | 2026-04-17 | 2026-03-27 | EMPTY | (no event_date_notes — DeepSeek fallback) |
| [All That Jazz at Lobby Lounge](https://www.sistic.com.sg/events/lite_allthatjazz01) | Fri, 16 Jan - Sat, 30 May 2026 | 2026-04-17 | 2026-01-16 | RECURRING | `Every Friday & Saturday : 8PM` |
| [Gateway Kids Club – April Storytelling](https://www.sistic.com.sg/events/lite_gkc202604) | Sat, 04 Apr - Sat, 25 Apr 2026 | 2026-04-18 | 2026-04-04 | RECURRING | `Every Saturdays : 10AM & 11AM` |
| [Batik Painting Workshop](https://www.sistic.com.sg/events/lite_batikpaintingart1) | Sat, 07 Feb - Sun, 31 May 2026 | 2026-04-18 | 2026-02-07 | RECURRING | `Saturdays and Sundays: 1PM, 3PM, 5PM & 7PM` |
| [Mini Tingkat Painting Workshop](https://www.sistic.com.sg/events/lite_minitingkatpainting1) | Sat, 07 Feb - Sun, 31 May 2026 | 2026-04-18 | 2026-02-07 | RECURRING | `Saturdays and Sundays: 1PM, 3PM, 5PM & 7PM` |
| [DJ Workshop with Ministry of DJs](https://www.sistic.com.sg/events/lite_djworkshopmodjs1) | Sat, 13 Sep - Sat, 27 Jun 2026 | 2026-04-18 | 2025-09-13 | RECURRING | `Every Saturday, 2PM - 3PM` |
| [Experiencing Nyonya Kebaya Fashion](https://www.sistic.com.sg/events/lite_experiencingnyonyakebayafashion1) | Sat, 20 Sep - Sat, 22 Aug 2026 | 2026-04-18 | 2025-09-20 | EXPLICIT | `Sat, 18 Apr 2026 2PM - 4PM Sat, 09 May 2026 2PM - 4PM ...` |
| [Acrylic Floral Painting](https://www.sistic.com.sg/events/lite_paintabloom123) | Sat, 21 Mar - Sun, 27 Dec 2026 | 2026-04-18 | 2026-03-21 | RECURRING | `Every Saturday : 2.30PM - 4.30PM & 4.30PM - 6.30PM Every Sunday : 11AM - 1PM` |
| [Nostalgic Foodie Totebag](https://www.sistic.com.sg/events/lite_2506300070nftotebag) | Wed, 03 Sep - Sun, 28 Jun 2026 | 2026-04-18 | 2025-09-03 | RECURRING | `Saturday & Sunday : 3PM - 5PM` |
| [Spice Blending Workshop](https://www.sistic.com.sg/events/lite_spiceblendingworkshop01) | Sun, 28 Sep - Sun, 21 Jun 2026 | 2026-04-18 | 2025-09-28 | GROUPED | `Sat, 04 Apr & 25 Apr : 3PM to 4PM Sun, 10 May & 24 May : 3PM to 4PM ...` |
| [Seascape Knife Painting](https://www.sistic.com.sg/events/lite_seascape1) | Sun, 05 Oct - Fri, 01 May 2026 | 2026-04-19 | 2025-10-05 | EXPLICIT | `Sat, 24 Jan 2026 4:15PM - 6:45PM Wed, 25 Feb 2026 10AM - 12.30PM ...` |
| [Popiah Journey Through Joo Chiat](https://www.sistic.com.sg/events/lite_joochiatpopiah25) | Thu, 12 Mar - Wed, 22 Apr 2026 | 2026-04-19 | 2026-03-12 | GROUPED | `Thursday (12 Mar, 19 Mar, 26 Mar, 2 Apr, 9 Apr & 16 Apr) : 11AM - 12PM Sunday (...) : 12PM - 1PM` |
| [Art of Nanyang Sauce](https://www.sistic.com.sg/events/lite_artofnanyangsauce0) | Sat, 06 Sep - Sun, 28 Jun 2026 | 2026-04-19 | 2025-09-06 | GROUPED | `Sun, 5 Apr & 26 Apr : 2PM - 5PM Sun, 17 May & 31 May : 2PM - 5PM ...` |
| [Sauce Appreciation Workshop](https://www.sistic.com.sg/events/lite_sauceappreciationworkshop02) | Sat, 06 Sep - Sun, 28 Jun 2026 | 2026-04-19 | 2025-09-06 | GROUPED | `Sun, 05 Apr & 26 Apr : 2PM - 4PM Sun, 17 May & 31 May : 2PM - 4PM ...` |
| [Sauce Discovery Tour](https://www.sistic.com.sg/events/lite_saucediscoverytour01) | Sat, 06 Sep - Sun, 28 Jun 2026 | 2026-04-19 | 2025-09-06 | GROUPED | `Sun, 05 Apr & 26 Apr : 2PM - 3PM Sun, 17 May & 31 May : 2PM - 3PM ...` |
| [Chinese Brush Painting Workshop](https://www.sistic.com.sg/events/lite_chinesepainting00009) | Sun, 18 Jan - Mon, 20 Apr 2026 | 2026-04-19 | 2026-01-18 | EXPLICIT | `Sun, 18 Jan 2026 2PM Sun, 19 Apr 2026 2PM Mon, 20 Apr 2026 2PM` |
| [DJ Workshop](https://www.sistic.com.sg/events/lite_djworkshop28jan) | Wed, 28 Jan - Sun, 31 May 2026 | 2026-04-19 | 2026-01-28 | EXPLICIT | `Wed, 15 Apr 2026 4PM - 5.30PM Sun, 19 Apr 2026 4PM - 5.30PM ...` |
| [Esplanade Tour](https://www.sistic.com.sg/events/cespw1116) | Mon, 05 Jan - Tue, 29 Dec 2026 | 2026-04-20 | 2026-01-05 | RECURRING | `Mon & Tue: 1pm` |
| [NORTH BY NORTHWEST](https://www.sistic.com.sg/events/north0426) | Wed, 08 Apr - Tue, 28 Apr 2026 | 2026-04-22 | 2026-04-08 | RECURRING | `8 Apr, 22 Apr & 28 Apr: 7.30pm 26 Apr: 5pm` |
| [Live at Cool Cats on Weekdays](https://www.sistic.com.sg/events/lite_coolcatsweekdays01) | Wed, 07 Jan - Wed, 27 May 2026 | 2026-04-22 | 2026-01-07 | RECURRING | `Every Wednesdays: 8PM to 10.30PM` |
| [Nanyang Tea Experiential Tour (April)](https://www.sistic.com.sg/events/lite_nyttour4) | Fri, 10 Apr - Fri, 24 Apr 2026 | 2026-04-24 | 2026-04-10 | EXPLICIT | `Fri, 10 Apr 2026 11AM - 12.30PM Fri, 24 Apr 2026 11AM - 12.30PM` |
| [Mobile Photography & Visual Storytelling](https://www.sistic.com.sg/events/lite_mobilephotographyapril26) | Mon, 30 Mar - Sat, 25 Apr 2026 | 2026-04-25 | 2026-03-30 | EXPLICIT | `Mon, 30 Mar 2026 3PM Wed, 01 Apr 2026 3PM Sat, 11 Apr 2026 10AM ...` |
| [Orchids & Our Heritage](https://www.sistic.com.sg/events/lite_woonleng2025) | Sat, 14 Mar - Sat, 25 Apr 2026 | 2026-04-25 | 2026-03-14 | EXPLICIT | `Sat, 14 Mar 2026 10.30AM Sat, 21 Mar 2026 10.30AM ...` |
| [Crafting Moments: Art of Letterpress](https://www.sistic.com.sg/events/lite_tgpstudiovisit0702) | Sat, 13 Sep - Sat, 25 Apr 2026 | 2026-04-25 | 2025-09-13 | EXPLICIT | `Sat, 10 Jan 2026 2PM to 3.30PM Sat, 24 Jan 2026 2PM to 3.30PM ...` |
| [Mountainscape Knife Painting](https://www.sistic.com.sg/events/lite_mountainscape1) | Sat, 06 Dec - Sat, 25 Apr 2026 | 2026-04-25 | 2025-12-06 | EXPLICIT | `Thu, 08 Jan 2026 7PM - 9.30PM Sat, 10 Jan 2026 4PM - 6.30PM ...` |
| [Kueh Clay Accessories Workshop](https://www.sistic.com.sg/events/lite_kuehclay1) | Fri, 05 Dec - Fri, 29 May 2026 | 2026-04-26 | 2025-12-05 | EXPLICIT | `Sun, 26 Apr 2026 10.30AM - 12.30PM Thu, 30 Apr 2026 10AM - 12PM ...` |
| [Caricature Art Workshop](https://www.sistic.com.sg/events/lite_caricature00008) | Sun, 01 Feb - Mon, 27 Apr 2026 | 2026-04-26 | 2026-02-01 | EXPLICIT | `Sun, 01 Feb 2026 2PM Sun, 26 Apr 2026 2PM Mon, 27 Apr 2026 2PM` |

### 7.2 DAILY_RANGE — exhibitions/continuous events (fix start/end only)

| Event | Source | Stored Start | Actual Start | Actual End | Hours | Closed Days |
|-------|--------|-------------|-------------|-----------|-------|-------------|
| [CGEC 2026](https://www.nparks.gov.sg/visit/events/event-detail/CGEC2026/1667_Community-Garden-Edibles-Competition-CGEC-2026) | NParks | 2026-04-17 | 2026-01-12 | 2026-05-13 | 9am-12am | None stated |
| [Roots of Knowledge](https://www.nparks.gov.sg/visit/events/event-detail/EEBAGRoo/1379_Roots-of-Knowledge-Celebrating-150-Years-of-the-Singapore-Botanic-Gardens-Library) | NParks | 2026-06-01 | 2025-07-19 | 2026-06-01 | 9am-6pm | Last Thursday of each month |
| [Pressed in Pixels](https://www.nparks.gov.sg/visit/events/event-detail/SBGBR_01/1735_Pressed-in-Pixels-Digitalising-the-Singapore-Herbarium) | NParks | 2026-08-28 | 2025-10-29 | 2026-08-28 | 9am-5pm | Weekends and public holidays |
| [MY LITTLE PONY](https://www.gardensbythebay.com.sg/en/things-to-do/calendar-of-events/my-little-pony-petals-of-friendship-at-floral-fantasy.html) | GBTB | 2026-04-17 | 2025-12-11 | 2026-05-31 | 10am-9pm | None |
| [He Xiangning: Ink & Intent](https://www.nationalgallery.sg/sg/en/exhibitions/He-Xiangning-Ink-Intent.html) | NatGallery | 2026-04-16 | 2026-04-01 | 2026-08-23 | 10am-7pm | None |
| [Fear No Power](https://www.nationalgallery.sg/sg/en/exhibitions/Fear-no-power.html) | NatGallery | 2026-04-16 | 2026-01-09 | 2026-11-15 | 10am-7pm | None |
| [Temple by Tuan Andrew Nguyen](https://www.nationalgallery.sg/sg/en/exhibitions/Temple-by-Tuan-Andrew-Nguyen-.html) | NatGallery | 2026-04-16 | 2025-10-29 | 2026-11-10 | 10am-7pm | None |

### 7.3 MULTI_DAY_RANGE — consecutive multi-day events (fix start/end)

| Event | Source | Stored | Actual | Detail |
|-------|--------|--------|--------|--------|
| [Aquatic Movement Teacher Training](https://www.eventbrite.sg/e/1986871506160) | Eventbrite | ends Jun 22 | Jun 22-25 (4 days) | 4-day training, 12pm-9pm daily. End date collapsed to start date. |
| [Asia Prophetic & Revival Conference](https://www.eventbrite.sg/e/1987597131525) | Eventbrite | Apr 30 18:00 | Apr 30 18:30 - May 3 | 4-day conference. Start time off by 30min. Different times per day: Thu 6:30-9:30pm, Fri 10am-6pm, Sat 2-6pm+7-9:30pm, Sun 6-9:30pm. |

### 7.4 SINGLE_EVENT_PARSE_BUG — scraper parsing errors (no occurrence needed)

| Event | Source | Stored | Actual | Root Cause |
|-------|--------|--------|--------|------------|
| [Pilates for a cause @ Botanics](https://www.eventbrite.sg/e/1984987569254) | Eventbrite | 2026-04-18 | March 2026 (ended) | Ghost series event — past event appearing in current_future API results |
| [Ele Yan MOMENTn World Tour](https://www.thekallang.com.sg/events/ele-yan-momentn-2026-world-tour-singapore) | SportHub | 08:00 SGT | 20:00 SGT | "Event Time: 8PM" format not recognized by any enrichment strategy; UTC midnight (00:00Z) displayed as 08:00 SGT |
| [KFF Singapore Badminton Open 2026](https://www.thekallang.com.sg/events/kff-singapore-badminton-open-2026) | SportHub | 11:00 SGT | 10:00 SGT | 6-day event with 3 different time slots per stage; enrichment picks wrong time from interleaved multi-section HTML |
| [PGL Major Singapore 2026](https://www.thekallang.com.sg/events/pgl-major-singapore-2026) | SportHub | 2026-12-13 | 2026-12-10 | Compact range "10 - 13 Dec 2026" not matched by range regex (expects DD Mon YYYY on both sides) |

### 7.5 VisitSG (1 wrong event)

| Event | Stored | Actual | Detail |
|-------|--------|--------|--------|
| [Classics at Capitol](https://www.thekapitolkempinski.com/en/life-at-kapitol/dining/classics-at-capitol) | 2026-03-18 | 2026-04-08 - Jul 31 | Film screening series; first screening is Apr 8, stored date is wrong |

---

## 8. Occurrence Generator Test Cases

Derived from audit data above. These form the core unit test suite for `generateOccurrences()`.

### Test Case 1: Weekly with exclusions (OnePA Fitness Bootcamp)
```typescript
{
  input: { startDate: "2026-04-10", endDate: "2026-05-08", weekdays: [5], excludeDates: ["2026-05-01"], startTime: "19:00", endTime: "20:00" },
  expected: [
    { date: "2026-04-10", start_time: "19:00", end_time: "20:00" },
    { date: "2026-04-17", start_time: null, end_time: null },
    { date: "2026-04-24", start_time: null, end_time: null },
    { date: "2026-05-08", start_time: null, end_time: null },
  ]
}
```

### Test Case 2: Nth weekday (OnePA Square Dance)
```typescript
{
  input: { startDate: "2026-01-01", endDate: "2026-06-30", nthWeekday: { n: [2, 4], weekday: 6 }, startTime: "07:30", endTime: "08:30" },
  expected: 12  // Jan 10,24, Feb 14,28, Mar 14,28, Apr 11,25, May 9,23, Jun 13,27
}
```

### Test Case 3: Last weekday of month (OnePA Chinese Calligraphy)
```typescript
{
  input: { startDate: "2026-03-01", endDate: "2026-04-30", nthWeekday: { n: [-1], weekday: 5 }, startTime: "10:00", endTime: "12:00" },
  expected: [
    { date: "2026-03-27", start_time: "10:00", end_time: "12:00" },
    { date: "2026-04-24", start_time: null, end_time: null },
  ]
}
```

### Test Case 4: Multiple weekdays (Eventbrite Meditation)
```typescript
{
  input: { startDate: "2026-05-05", endDate: "2026-05-22", weekdays: [2, 5], startTime: "12:30", endTime: "13:00" },
  expected: 7  // May 5(Tue), 8(Fri), 12(Tue), 15(Fri), 19(Tue), 22(Fri) + May 6(Tue)
}
```

### Test Case 5: Weekend only (GBTB Nature Tours)
```typescript
{
  input: { startDate: "2026-04-18", endDate: "2026-05-18", weekdays: [0, 6] },
  expected: 9  // 4 weekends + 1 extra Sat/Sun
}
```

### Test Case 6: Different times per day (SportHub Dragon Boat)
```typescript
{
  input: {
    startDate: "2026-05-22", endDate: "2026-05-24", weekdays: [5, 6, 0],
    timeOverrides: {
      "2026-05-24": { start: "09:00", end: "18:00" }
    }
  },
  expected: [
    { date: "2026-05-22", start_time: null, end_time: null },
    { date: "2026-05-23", start_time: null, end_time: null },
    { date: "2026-05-24", start_time: "09:00", end_time: "18:00" },
  ]
}
```

### Test Case 7: Two shows with different times (SportHub Xinyao)
```typescript
{
  input: {
    startDate: "2026-07-03", endDate: "2026-07-05",
    weekdays: [5, 0],  // Fri, Sun
    timeOverrides: {
      "2026-07-03": { start: "19:30", end: "22:00" },
      "2026-07-05": { start: "15:00", end: "18:00" },
    }
  },
  expected: [
    { date: "2026-07-03", start_time: "19:30", end_time: "22:00" },
    { date: "2026-07-05", start_time: "15:00", end_time: "18:00" },
  ]
}
```

### Test Case 8: Monthly 2nd Friday (Meetup Toastmasters)
```typescript
{
  input: { startDate: "2026-05-01", endDate: "2026-08-31", nthWeekday: { n: [2], weekday: 5 }, startTime: "19:00", endTime: "21:45" },
  expected: [
    { date: "2026-05-08", start_time: "19:00", end_time: "21:45" },
    { date: "2026-06-12", start_time: null, end_time: null },
    { date: "2026-07-10", start_time: null, end_time: null },
    { date: "2026-08-14", start_time: null, end_time: null },
  ]
}
```

### Test Case 9: Weekday with gaps (OnePA Dance Fitness)
```typescript
{
  input: {
    startDate: "2026-03-18", endDate: "2026-06-03",
    weekdays: [3],  // Wednesday
    excludeDates: ["2026-04-01", "2026-04-08", "2026-05-27"],
    startTime: "10:00", endTime: "11:00"
  },
  expected: 8  // Mar 18, Apr 15, 22, 29, May 6, 13, 20, Jun 3
}
```

### Test Case 10: shouldGenerateOccurrences classification
```typescript
// Exhibition (NO_TIME_SOURCES + midnight UTC) → false
{ source: "natgallery", start_time: "2026-04-01T00:00:00Z", raw_date_text: "Now till 23 Aug 2026" } → false
{ source: "esplanade", start_time: "2026-04-01T00:00:00Z", raw_date_text: null } → false

// RE_EVERY_DAY: "every" + optional ordinal + day name → true
{ source: "onepa", raw_date_text: "Every Wednesday, April to June 2026 | 7:30 PM - 8:30 PM" } → true
{ source: "gbtb", raw_date_text: "Every Sat & Sun" } → true
{ source: "meetup", raw_date_text: "Every 2nd Friday of the month" } → true
{ source: "onepa", raw_date_text: "Every Second and Fourth Saturday of the Month (1 January 2026 to 30 June 2026)" } → true

// RE_PLURAL_DAY: standalone plural day name → true
{ source: "onepa", raw_date_text: "15 Apr 2026 - 03 Jun 2026, Wednesdays, 10:00 AM - 11:00 AM" } → true

// RE_NTH_DAY: ordinal + day name (without "every") → true
{ source: "onepa", raw_date_text: "27 Mar 2026 - 24 Apr 2026, Last Friday of the month, 10:00 AM - 12:00 PM" } → true

// RE_DAY_RANGE: day-to-day range → true
{ source: "onepa", raw_date_text: "01 Jan 2026 - 31 Dec 2026, Mon-Fri 6:30pm-9:30pm, Sat 10am-1pm" } → true
{ source: "sportshub", raw_date_text: "22 - 24 May 2026, Friday to Sunday" } → true

// RE_CLOSED_DAY: "closed" + day → true
{ source: "onepa", raw_date_text: "01 Jan 2026 - 31 Dec 2026, Mon-Fri 6:30pm-9:30pm, closed Sun/PH" } → true

// RE_EXCLUDING: "excluding" / "except on" → true
{ source: "onepa", raw_date_text: "10 Apr 2026 - 08 May 2026 (Excluding 1 May 2026)" } → true

// RE_OF_THE_MONTH: "of the month" → true
{ source: "meetup", raw_date_text: "Every 2nd Friday of the month" } → true

// SISTIC date range: "Day, DD Mon - Day, DD Mon YYYY" where start != end → true
{ source: "sistic", raw_date_text: "Wed, 15 Apr - Sat, 25 Apr 2026" } → true  // 10-day range, caught by SISTIC rule
{ source: "sistic", raw_date_text: "Fri, 10 Apr - Fri, 24 Apr 2026" } → true  // 14-day range, caught by SISTIC rule
{ source: "sistic", raw_date_text: "Tue, 23 Sep - Thu, 28 May 2026" } → true  // also caught by >14d fallback

// SISTIC same-day range → false (not periodic, single-day event)
{ source: "sistic", raw_date_text: "Sun, 28 Dec - Sun, 28 Dec 2025" } → false

// Long range fallback (>14 days, non-exhibition) → true
{ source: "sistic", start_time: "2026-01-05T00:00:00Z", end_time: "2026-06-30T00:00:00Z", raw_date_text: "Mon, 05 Jan - Tue, 30 Jun 2026" } → true
{ source: "onepa", start_time: "2026-01-07T00:00:00Z", end_time: "2026-06-24T00:00:00Z", raw_date_text: "07 Jan 2026 - 24 Jun 2026, 7pm-9:30pm" } → true

// Single event / short range → false
{ source: "eventbrite", start_time: "2026-04-20T10:00:00Z", end_time: "2026-04-20T12:00:00Z" } → false
{ source: "sportshub", raw_date_text: "3 Jul 2026, Friday" } → false
```
