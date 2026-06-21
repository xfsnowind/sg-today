/**
 * SISTIC golden-fixture tests (Improvement Roadmap I7).
 *
 * SISTIC is an API source — the listing endpoint returns
 *   { total_records, data: SisticEvent[] }
 * with `start_date` / `end_date` (e.g. "Fri, 15 May 2026") and an
 * `event_date` field that is sometimes a yearless range
 * ("30 Dec - 14 Feb 2027") and sometimes a single date.
 *
 * Two pure date parsers do the heavy lifting:
 *   - `parseSisticDate(raw)` — "Fri, 15 May 2026" → UTC midnight ISO
 *   - `parseDateField(eventDate, startDate, endDate)`
 *                                — prose range + structured fields →
 *                                  [start_iso, end_iso] with cross-year fixes
 *
 * Edge cases captured:
 *   - 2-day concert with structured dates + range event_date.
 *   - "Free admission" entry — min_price/max_price = "0".
 *   - Year-boundary run "30 Dec - 14 Feb 2027" — exercises the
 *     prevYear correction (start = 2026, end = 2027).
 *   - Audit 2026-06-21: year-inference bug. event_date prose
 *     "22 Aug - 23 Aug 2026" used to land as `year+1` because the
 *     end-anchored inference fired before the structured start_date
 *     was consulted. The fix preserves the structured year.
 *   - Yearless single date with a time tail: "Fri, 28 Sep 2026, 7:30pm"
 *     — the time tail is the detail-API's job; the listing-API parse
 *     must surface a real 2026-09-28 date from start_date.
 */
import { describe, it, expect } from "vitest";
import { loadJsonFixture } from "../fixtures/_helpers/load.js";
import { parseSisticDate, parseDateField } from "../../src/lib/handlers/sistic.js";

type SisticEvent = {
  id: string;
  title: string;
  alias: string;
  start_date: string;
  end_date: string;
  event_date: string;
  min_price: string | null;
  max_price: string | null;
  price: string | null;
};

type SisticFixture = { total_records: number; data: SisticEvent[] };

function findByTitle(events: SisticEvent[], prefix: string): SisticEvent {
  const ev = events.find((e) => e.title.startsWith(prefix));
  if (!ev) throw new Error(`fixture missing event matching "${prefix}"`);
  return ev;
}

describe("sistic golden fixtures", () => {
  it("parses 4 listing entries with the expected aliases", () => {
    const fixture = loadJsonFixture<SisticFixture>("sistic", "api-event-list-2026-06-21.json");
    expect(fixture.total_records).toBe(4);
    expect(fixture.data.map((e) => e.alias).sort()).toEqual([
      "free-community-open-day",
      "symphony-orchestra-spring-concert",
      "year-boundary-run",
      "year-inference-decoy",
    ]);
  });

  it("converts a single 'Wkdy, DD Mon YYYY' to UTC midnight ISO", () => {
    expect(parseSisticDate("Fri, 15 May 2026")).toBe("2026-05-15T00:00:00.000Z");
    expect(parseSisticDate("Sun, 28 Jun 2026")).toBe("2026-06-28T00:00:00.000Z");
    expect(parseSisticDate("not a date")).toBeNull();
  });

  it("parses a 2-day range using structured start_date + end_date", () => {
    const fixture = loadJsonFixture<SisticFixture>("sistic", "api-event-list-2026-06-21.json");
    const symphony = findByTitle(fixture.data, "Symphony");
    const [start, end] = parseDateField(
      symphony.event_date,
      symphony.start_date,
      symphony.end_date,
    );
    expect(start).toBe("2026-05-15T00:00:00.000Z");
    expect(end).toBe("2026-05-16T00:00:00.000Z");
  });

  it("flags a free event via min_price == '0' (no parseDateField change)", () => {
    const fixture = loadJsonFixture<SisticFixture>("sistic", "api-event-list-2026-06-21.json");
    const free = findByTitle(fixture.data, "Free Community");
    // SISTIC's free-flag is `min_price === "0"` — pinned directly off the
    // fixture so a future API shape change (e.g. switching to null/empty
    // for free events) breaks the parser contract loudly.
    expect(free.min_price).toBe("0");
    expect(free.max_price).toBe("0");
    expect(free.price?.toLowerCase()).toContain("free");
  });

  it("recovers year boundaries from 'DD Mon - DD Mon YYYY' prose (Dec → Feb)", () => {
    const fixture = loadJsonFixture<SisticFixture>("sistic", "api-event-list-2026-06-21.json");
    const yearRun = findByTitle(fixture.data, "Year-Boundary Run");
    const [start, end] = parseDateField(yearRun.event_date, yearRun.start_date, yearRun.end_date);
    // Start = 30 Dec 2026 (prevYear correction kicks in because raw "30 Dec"
    // > "14 Feb 2027" without the correction).
    expect(start).toBe("2026-12-30T00:00:00.000Z");
    expect(end).toBe("2027-02-14T00:00:00.000Z");
  });

  it("preserves the structured 2026 year — does not roll Aug to 2027 (audit 2026-06-21)", () => {
    const fixture = loadJsonFixture<SisticFixture>("sistic", "api-event-list-2026-06-21.json");
    const decoy = findByTitle(fixture.data, "Year-Inference Bug Decoy");
    const [start, end] = parseDateField(decoy.event_date, decoy.start_date, decoy.end_date);
    // Pre-fix: this returned 2027-08-22 because the end-anchored inference
    // saw "23 Aug 2026" and the listing-time was after 22 Aug, rolling
    // the start to 2027. Post-fix: structured start_date wins.
    expect(start).toBe("2026-08-22T00:00:00.000Z");
    expect(end).toBe("2026-08-23T00:00:00.000Z");
  });

  it("parses a yearless single date with time tail from a separate fixture", () => {
    const fixture = loadJsonFixture<SisticFixture>(
      "sistic",
      "api-yearless-event-date-2026-06-21.json",
    );
    const showcase = fixture.data[0];
    // event_date carries a time tail (", 7:30pm") that parseSisticDate cannot
    // consume — the parser returns null on the prose, and parseDateField
    // falls back to the structured start_date/end_date for the date.
    expect(parseSisticDate(showcase.event_date)).toBeNull();
    const [start, end] = parseDateField(
      showcase.event_date,
      showcase.start_date,
      showcase.end_date,
    );
    expect(start).toBe("2026-09-28T00:00:00.000Z");
    expect(end).toBe("2026-09-28T00:00:00.000Z");
  });
});
