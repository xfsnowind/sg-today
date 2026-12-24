import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock modules that require Supabase connection
vi.mock("../../../src/lib/store/upsert.js", () => ({ upsertEvents: vi.fn() }));
vi.mock("../../../src/lib/store/supabase.js", () => ({ supabase: {} }));

import { parseTimeToHHMM, parseTimeRange } from "../../../src/lib/dates/date-utils.js";
import {
  parseRecurringSchedule,
  parseMultiSessionNotes,
} from "../../../src/lib/dates/schedule-parser.js";
import { parseSisticDate, parseDateField, handle } from "../../../src/lib/handlers/sistic.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../../src/lib/health/structure-warnings.js";

describe("parseSisticDate", () => {
  it("parses 'Wed, 30 Nov 2022'", () => {
    expect(parseSisticDate("Wed, 30 Nov 2022")).toBe("2022-11-30T00:00:00.000Z");
  });

  it("parses '5 Apr 2026' (no day name)", () => {
    expect(parseSisticDate("5 Apr 2026")).toBe("2026-04-05T00:00:00.000Z");
  });

  it("parses '24 Jan 2026'", () => {
    expect(parseSisticDate("24 Jan 2026")).toBe("2026-01-24T00:00:00.000Z");
  });

  it("returns null for empty string", () => {
    expect(parseSisticDate("")).toBeNull();
  });

  it("returns null for invalid month", () => {
    expect(parseSisticDate("5 Xyz 2026")).toBeNull();
  });

  it("strips day prefix", () => {
    expect(parseSisticDate("Sat, 1 Mar 2026")).toBe("2026-03-01T00:00:00.000Z");
  });
});

describe("parseDateField", () => {
  it("parses single date from event_date", () => {
    const [start, end] = parseDateField("Wed, 30 Nov 2022", null, null);
    expect(start).toBe("2022-11-30T00:00:00.000Z");
    expect(end).toBeNull();
  });

  it("parses date range from event_date", () => {
    const [start, end] = parseDateField("Wed, 30 Nov - Fri, 31 Dec 2027", null, null);
    expect(start).toBe("2027-11-30T00:00:00.000Z");
    expect(end).toBe("2027-12-31T00:00:00.000Z");
  });

  it("borrows year from end date when start is missing year", () => {
    const [start, end] = parseDateField("Mon, 22 Dec - Thu, 30 Apr 2026", null, null);
    expect(start).toContain("2025-12-22"); // year before end
    expect(end).toBe("2026-04-30T00:00:00.000Z");
  });

  it("discards end_time if it precedes start_time", () => {
    // Simulate a broken range where end < start
    const [start, end] = parseDateField(null, "31 Dec 2026", "1 Jan 2026");
    expect(start).toBe("2026-12-31T00:00:00.000Z");
    expect(end).toBeNull(); // discarded
  });

  it("falls back to start_date/end_date fields", () => {
    const [start, end] = parseDateField(null, "5 Apr 2026", "30 Jun 2026");
    expect(start).toBe("2026-04-05T00:00:00.000Z");
    expect(end).toBe("2026-06-30T00:00:00.000Z");
  });

  it("discards end from eventDate range when both have years but end < start", () => {
    // Both dates have explicit years, but end precedes start
    const [start, end] = parseDateField("30 Dec 2027 - 1 Jan 2026", null, null);
    expect(start).toBe("2027-12-30T00:00:00.000Z");
    expect(end).toBeNull();
  });

  // Audit 2026-06-21: 19 SISTIC events had `event_date: "Sun, 28 Sep - Sun, 21 Jun 2026"`-shape
  // strings (start month has NO year, end has 2026). The structured `start_date` field carries
  // the authoritative year ("Sun, 28 Sep 2025"), but the eventDate-range path won out and
  // stored year-2026 via the inferred-year heuristic. The fix prefers the structured
  // `start_date` when it carries an explicit year that differs from the eventDate inference.
  it("prefers structured start_date year over event_date inferred year (audit 2026-06-21)", () => {
    const [start, end] = parseDateField(
      "Sun, 28 Sep - Sun, 21 Jun 2026",
      "Sun, 28 Sep 2025",
      "Sun, 21 Jun 2026",
    );
    expect(start).toBe("2025-09-28T00:00:00.000Z");
    expect(end).toBe("2026-06-21T00:00:00.000Z");
  });

  // Companion case — structured start_date and end_date both carry explicit years
  // that the eventDate-range cannot recover (start year is in the past).
  it("prefers structured start_date when event_date range is start-month-before-end-month", () => {
    // event_date "14 Mar - 15 Nov 2026" reads in a single 2026 year; the year-backoff
    // heuristic doesn't fire because Mar < Nov. But the structured start_date says 2025-03-14.
    const [start, end] = parseDateField(
      "Sat, 14 Mar - Sun, 15 Nov 2026",
      "Sat, 14 Mar 2025",
      "Sun, 15 Nov 2026",
    );
    expect(start).toBe("2025-03-14T00:00:00.000Z");
    expect(end).toBe("2026-11-15T00:00:00.000Z");
  });

  it("still uses event_date when structured start_date is missing", () => {
    // No structured fields — fall back to existing event_date parsing.
    const [start, end] = parseDateField("Wed, 30 Nov - Fri, 31 Dec 2027", null, null);
    expect(start).toBe("2027-11-30T00:00:00.000Z");
    expect(end).toBe("2027-12-31T00:00:00.000Z");
  });

  it("structured start_date wins uniformly when month-day matches event_date (any year delta)", () => {
    // The structured field is the AUTHORITATIVE year source — when month-day
    // agrees with event_date, structured year wins regardless of how far it is
    // from event_date's year. SISTIC's API never has the two fields disagree
    // by more than year-off-by-one in practice; we still trust structured.
    const [start] = parseDateField("Wed, 30 Nov 2027", "Wed, 30 Nov 2020", null);
    expect(start).toBe("2020-11-30T00:00:00.000Z");
  });

  it("falls back to event_date when structured start_date has a different month-day (probably stale)", () => {
    // If month-day disagrees between event_date and structured start_date,
    // they describe different things — trust the event_date prose (which
    // matches what the public-facing page actually shows).
    const [start] = parseDateField("Wed, 30 Nov 2027", "Mon, 15 Jan 2025", null);
    expect(start).toBe("2027-11-30T00:00:00.000Z");
  });

  // P1a-Fix-2: event_date opens a window WIDER than the structured run.
  // Audit 2026-06-21 P2 — Happy Sing-Along (happy2026): event_date carries
  // an over-wide "Sat, 06 Sep - Sun, 28 Jun 2026" while structured says
  // [4 Apr 2026, 28 Jun 2026]. Without the sanity check, the year-backoff
  // would land startParsed at "Sat, 06 Sep 2025" — a real date but well
  // outside the show's actual run. Resolution: when startParsed lies
  // outside [structuredStart, structuredEnd], snap to structuredStart.
  it("P2 — falls back to structuredStart when event_date start lies BEFORE structured window", () => {
    const [start, end] = parseDateField(
      "Sat, 06 Sep - Sun, 28 Jun 2026",
      "Sat, 4 Apr 2026",
      "Sun, 28 Jun 2026",
    );
    expect(start).toBe("2026-04-04T00:00:00.000Z");
    expect(end).toBe("2026-06-28T00:00:00.000Z");
  });

  it("P2 — falls back to structuredStart when event_date start lies AFTER structured window", () => {
    // Same window-overflow shape but on the upper side.
    const [start, end] = parseDateField(
      "Sat, 30 Dec 2026 - Sun, 1 Jan 2026",
      "Sat, 4 Apr 2026",
      "Sun, 28 Jun 2026",
    );
    expect(start).toBe("2026-04-04T00:00:00.000Z");
    expect(end).toBe("2026-06-28T00:00:00.000Z");
  });

  // P1a-Fix-4: reversed cross-year ("X Oct - Y Aug 2026") where the prevYear
  // correction lands the start MORE than 6 months past today.
  // Audit 2026-06-21 P4 — Creative Stone Seal Carving, Koi Fish Knife
  // Painting, Art & Soul of Beaded Shoes: event_date shape "11 Oct - 21 Aug
  // 2026" makes startParsed > endParsed, so prevYear fires and yields
  // "11 Oct 2025". On today=2026-06-21, "11 Oct 2025" is ~8 months past →
  // event_date is garbage. Trust the structured dates instead.
  //
  // Note: when the structured start_date's MONTH-DAY MATCHES the event_date
  // prose, the existing `preferStructured` heuristic already wins. The new
  // P2 window check below also covers many cases. The dedicated P4 fallback
  // catches the harder case: month-day does NOT match structured, AND the
  // prevYear-corrected value is far in the past.

  it("P4 — falls back to structured when prevYear lands >6mo past AND month-day does not match structured", () => {
    // event_date "11 Oct - 21 Aug 2011" → startParsed > endParsed → prevYear
    // backoff → "11 Oct 2010". Structured says [11 Mar 2025, 11 Aug 2026]
    // (different month-day, so preferStructured DOESN'T fire its month-day
    // match path). Without the new P4 fallback, the result would be the
    // year-2010 ghost date. With the fallback, structured wins.
    const [start, end] = parseDateField(
      "Sat, 11 Oct - Thu, 21 Aug 2011",
      "Sat, 11 Mar 2025",
      "Thu, 11 Aug 2026",
    );
    expect(start).toBe("2025-03-11T00:00:00.000Z");
    expect(end).toBe("2026-08-11T00:00:00.000Z");
  });

  it("does NOT bail to structured when prevYear lands a recent ongoing event", () => {
    // Regression: a legitimate cross-year run where prevYear corrects to
    // (say) "11 Mar of LAST year" recently is within the 6mo window and
    // must be preserved. This relies on the structured dates being absent
    // so the fallback can't kick in — when structured IS missing, the
    // event_date prose must still parse.
    const [start, end] = parseDateField("Sat, 11 Mar - Thu, 21 Aug 2026", null, null);
    // Mar<Aug — no prevYear backoff fires; both should parse as 2026.
    expect(start).toBe("2026-03-11T00:00:00.000Z");
    expect(end).toBe("2026-08-21T00:00:00.000Z");
  });
});

// The listing-fixture cases tests/sources/sistic-fixture.test.ts asserted on
// parseDateField alone; that file now runs them through scrapeSistic, where
// the date pipeline answers first, so parseDateField keeps its own copy here.
describe("parseDateField — listing fixture cases (tests/fixtures/sistic)", () => {
  it("parses a 2-day range using structured start_date + end_date", () => {
    expect(
      parseDateField("Fri, 15 May 2026 - Sat, 16 May 2026", "Fri, 15 May 2026", "Sat, 16 May 2026"),
    ).toEqual(["2026-05-15T00:00:00.000Z", "2026-05-16T00:00:00.000Z"]);
  });

  it("recovers year boundaries from 'DD Mon - DD Mon YYYY' prose (Dec → Feb)", () => {
    // Start = 30 Dec 2026 (prevYear correction kicks in because raw "30 Dec"
    // > "14 Feb 2027" without the correction).
    expect(parseDateField("30 Dec - 14 Feb 2027", "Wed, 30 Dec 2026", "Sun, 14 Feb 2027")).toEqual([
      "2026-12-30T00:00:00.000Z",
      "2027-02-14T00:00:00.000Z",
    ]);
  });

  it("preserves the structured 2026 year — does not roll Aug to 2027 (audit 2026-06-21)", () => {
    // Pre-fix: this returned 2027-08-22 because the end-anchored inference
    // saw "23 Aug 2026" and the listing-time was after 22 Aug, rolling
    // the start to 2027. Post-fix: structured start_date wins.
    expect(parseDateField("22 Aug - 23 Aug 2026", "Sat, 22 Aug 2026", "Sun, 23 Aug 2026")).toEqual([
      "2026-08-22T00:00:00.000Z",
      "2026-08-23T00:00:00.000Z",
    ]);
  });

  it("parses a yearless single date with time tail from the structured start_date", () => {
    // parseSisticDate cannot consume the ", 7:30pm" tail; parseDateField falls
    // back to the structured start_date/end_date for the date.
    expect(parseSisticDate("Fri, 28 Sep 2026, 7:30pm")).toBeNull();
    expect(
      parseDateField("Fri, 28 Sep 2026, 7:30pm", "Fri, 28 Sep 2026", "Fri, 28 Sep 2026"),
    ).toEqual(["2026-09-28T00:00:00.000Z", "2026-09-28T00:00:00.000Z"]);
  });
});

describe("handle (with context)", () => {
  it("threads context.startDate / context.endDate into parseDateField", () => {
    // Repro of audit 2026-06-21 Spice Blending Workshop:
    //   event_date  = "Sun, 28 Sep - Sun, 21 Jun 2026"
    //   start_date  = "Sun, 28 Sep 2025"   (authoritative year)
    //   end_date    = "Sun, 21 Jun 2026"
    // Without context, the inferred-year heuristic picked 2026 for "28 Sep".
    // With context threading, structured 2025 wins on month-day match.
    const result = handle("Sun, 28 Sep - Sun, 21 Jun 2026", {
      startDate: "Sun, 28 Sep 2025",
      endDate: "Sun, 21 Jun 2026",
    });
    expect(result).toEqual({
      date: "2025-09-28",
      start: null,
      endDate: "2026-06-21",
      end: null,
    });
  });

  it("falls back to event_date inference when no context is provided", () => {
    // Existing callers (none today, but defensive) still get the
    // backoff-only behaviour.
    const result = handle("Sun, 28 Sep - Sun, 21 Jun 2026");
    expect(result).toEqual({
      date: "2025-09-28",
      start: null,
      endDate: "2026-06-21",
      end: null,
    });
  });

  it("threads context for the no-backoff case (Mar < Nov)", () => {
    // start_month < end_month → year-backoff doesn't fire. Without context,
    // we'd stamp "14 Mar" with 2026 (wrong). With structured 2025, we win.
    const result = handle("Sat, 14 Mar - Sun, 15 Nov 2026", {
      startDate: "Sat, 14 Mar 2025",
      endDate: "Sun, 15 Nov 2026",
    });
    expect(result?.date).toBe("2025-03-14");
    expect(result?.endDate).toBe("2026-11-15");
  });
});

describe("parseTimeToHHMM", () => {
  it("parses '2pm'", () => {
    expect(parseTimeToHHMM("2pm")).toBe("14:00");
  });

  it("parses '10.30AM'", () => {
    expect(parseTimeToHHMM("10.30AM")).toBe("10:30");
  });

  it("parses '7:30pm'", () => {
    expect(parseTimeToHHMM("7:30pm")).toBe("19:30");
  });

  it("parses '12pm' (noon)", () => {
    expect(parseTimeToHHMM("12pm")).toBe("12:00");
  });

  it("parses '12am' (midnight)", () => {
    expect(parseTimeToHHMM("12am")).toBe("00:00");
  });

  it("parses '6.30PM'", () => {
    expect(parseTimeToHHMM("6.30PM")).toBe("18:30");
  });

  it("parses '4.15PM'", () => {
    expect(parseTimeToHHMM("4.15PM")).toBe("16:15");
  });

  it("returns null for no time", () => {
    expect(parseTimeToHHMM("no time here")).toBeNull();
  });

  it("finds first time in text with multiple times", () => {
    expect(parseTimeToHHMM("8PM to 10.30PM")).toBe("20:00");
  });
});

describe("parseTimeRange", () => {
  it("parses '8PM to 10.30PM'", () => {
    expect(parseTimeRange("8PM to 10.30PM")).toEqual({ start: "20:00", end: "22:30" });
  });

  it("parses '11AM - 6PM'", () => {
    expect(parseTimeRange("11AM - 6PM")).toEqual({ start: "11:00", end: "18:00" });
  });

  it("parses '9.00am - 9.00pm'", () => {
    expect(parseTimeRange("9.00am - 9.00pm")).toEqual({ start: "09:00", end: "21:00" });
  });

  it("parses '2pm to 7pm'", () => {
    expect(parseTimeRange("2pm to 7pm")).toEqual({ start: "14:00", end: "19:00" });
  });

  it("returns null for single time", () => {
    expect(parseTimeRange("8PM")).toBeNull();
  });

  it("returns null for no time", () => {
    expect(parseTimeRange("no time info")).toBeNull();
  });

  it("returns null when start equals end", () => {
    expect(parseTimeRange("8PM to 8PM")).toBeNull();
  });
});

describe("parseMultiSessionNotes", () => {
  it("parses specific-date sessions with time range and picks next upcoming", () => {
    const html =
      "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sun, 12 Apr 2026 2.30PM - 5PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    // Picks next upcoming session (Apr 3 may be past, so picks Apr 12 or later)
    expect(result!.date).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.endDate).toBe("2026-04-25"); // last session
  });

  it("picks next upcoming session", () => {
    // All sessions in the past except last
    const html = "<p>Thu, 08 Jan 2026 7PM - 9.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    // Should pick a future session
    expect(result!.date).not.toBeNull();
  });

  it("parses single-time sessions (no end time)", () => {
    const html =
      "<p>Sat, 28 Feb 2026 6.30PM</p><p>Sun, 12 Apr 2026 10.30AM</p><p>Thu, 30 Apr 2026, 1PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).toBeDefined();
  });

  it("returns endDate as last session date", () => {
    const html = "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.endDate).toBe("2026-04-25");
  });

  it("detects recurring schedule format", () => {
    const html =
      "<p>Every Thursdays : 8PM to 10.30PM<br>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    // Recurring returns a computed date, not null
    expect(result!.date).not.toBeNull();
  });

  it("returns null for empty html", () => {
    expect(parseMultiSessionNotes("")).toBeNull();
  });

  it("returns null for non-parseable content", () => {
    expect(parseMultiSessionNotes("<p>No dates here</p>")).toBeNull();
  });

  it("parses sessions separated by <br> tags", () => {
    const html =
      "Sat, 28 Feb 2026 6.30PM<br>Fri, 20 Mar 2026 10.30AM<br>Sun, 12 Apr 2026 10.30AM<br>Thu, 30 Apr 2026, 1PM";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).toBeDefined();
    expect(result!.endDate).toBe("2026-04-30");
  });

  it("parses sessions separated by <br/> (self-closing) tags", () => {
    const html = "Fri, 10 Apr 2026 11AM - 12.30PM<br/>Fri, 24 Apr 2026 11AM - 12.30PM";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("11:00");
    expect(result!.end).toBe("12:30");
    expect(result!.endDate).toBe("2026-04-24");
  });

  it("handles mixed range and single-time sessions in the same block", () => {
    // When sessions aren't separated by tags, both patterns should be tried
    const html = "<p>Sat, 11 Apr 2026 10AM - 12.30PM</p><p>Tue, 14 Apr 2026 2PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    // Should find both sessions (range and single)
    expect(result!.date).toBeDefined();
    expect(result!.endDate).toBe("2026-04-14");
  });

  it("parses grouped-date format without year", () => {
    const html =
      "<p>27 Mar &amp; 24 Jul: 7.30pm<br>28 Mar &amp; 25 Jul: 2pm, 5pm &amp; 7.30pm<br>29 Mar &amp; 26 Jul: 2pm &amp; 5pm</p>";
    const eventDate = "Fri, 27 Mar - Sun, 29 Mar 2026, Fri, 24 Jul - Sun, 26 Jul 2026";
    const result = parseMultiSessionNotes(html, eventDate);
    expect(result).not.toBeNull();
    // Should pick next upcoming session (Mar past → Jul)
    expect(result!.start).toBeDefined();
    expect(result!.date).toBeDefined();
    expect(result!.endDate).toBe("2026-07-26"); // last session
  });

  // --- Audit Group A/B/C: Specific session patterns ---

  it("parses Chinese Calligraphy single-time sessions (Group A)", () => {
    // Sun, 11 Jan 2026 2PM Sun, 12 Apr 2026 2PM Mon, 13 Apr 2026 2PM
    const html =
      "<p>Sun, 11 Jan 2026 2PM</p><p>Sun, 12 Apr 2026 2PM</p><p>Mon, 13 Apr 2026 2PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("14:00");
    expect(result!.endDate).toBe("2026-04-13");
  });

  it("parses Landscape Painting two range sessions (Group B)", () => {
    // Tue, 31 Mar 2026 10AM - 4PM Wed, 29 Apr 2026 10AM - 4PM
    const html = "<p>Tue, 31 Mar 2026 10AM - 4PM</p><p>Wed, 29 Apr 2026 10AM - 4PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
    expect(result!.end).toBe("16:00");
    expect(result!.endDate).toBe("2026-04-29");
  });

  it("parses Orchids repeating same-weekday single-time sessions (Group C)", () => {
    // Sat, 14 Mar 2026 10.30AM  Sat, 21 Mar 2026 10.30AM  Sat, 04 Apr 2026 10.30AM  Sat, 25 Apr 2026 10.30AM
    const html =
      "<p>Sat, 14 Mar 2026 10.30AM</p><p>Sat, 21 Mar 2026 10.30AM</p><p>Sat, 04 Apr 2026 10.30AM</p><p>Sat, 25 Apr 2026 10.30AM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:30");
    expect(result!.end).toBeNull();
    expect(result!.endDate).toBe("2026-04-25");
  });

  it("parses Batik Painting mixed range sessions on different weekdays (Group C)", () => {
    // Sat, 11 Apr 2026 10AM - 12.30PM  Tue, 14 Apr 2026 2PM - 4.30PM  Sat, 09 May 2026 10AM - 12.30PM
    const html =
      "<p>Sat, 11 Apr 2026 10AM - 12.30PM</p><p>Tue, 14 Apr 2026 2PM - 4.30PM</p><p>Sat, 09 May 2026 10AM - 12.30PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.endDate).toBe("2026-05-09");
  });

  it("parses Travel Sketching colour pencils consistent 7PM-10PM range (Group C)", () => {
    // Fri, 27 Mar 2026 7PM - 10PM  Fri, 10 Apr 2026 7PM - 10PM  Fri, 17 Apr 2026 7PM - 10PM
    const html =
      "<p>Fri, 27 Mar 2026 7PM - 10PM</p><p>Fri, 10 Apr 2026 7PM - 10PM</p><p>Fri, 17 Apr 2026 7PM - 10PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("19:00");
    expect(result!.end).toBe("22:00");
    expect(result!.endDate).toBe("2026-04-17");
  });

  it("parses Whispers single-time monthly sessions (Group C)", () => {
    // Sat, 04 Apr 2026 4PM  Sat, 02 May 2026 4PM  Sat, 13 Jun 2026 4PM
    const html =
      "<p>Sat, 04 Apr 2026 4PM</p><p>Sat, 02 May 2026 4PM</p><p>Sat, 13 Jun 2026 4PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("16:00");
    expect(result!.end).toBeNull();
    expect(result!.endDate).toBe("2026-06-13");
  });

  it("parses Letterpress sessions using 'to' in time range (Group B)", () => {
    // Sat, 10 Jan 2026 2PM to 3.30PM  Sat, 24 Jan 2026 2PM to 3.30PM
    const html = "<p>Sat, 10 Jan 2026 2PM to 3.30PM</p><p>Sat, 24 Jan 2026 2PM to 3.30PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("14:00");
    expect(result!.end).toBe("15:30");
  });

  it("parses DJ Workshop sessions with comma before time (Group C)", () => {
    // Wed, 15 Apr 2026 4PM - 5.30PM  Sun, 19 Apr 2026, 4PM - 5.30PM
    const html = "<p>Wed, 15 Apr 2026 4PM - 5.30PM</p><p>Sun, 19 Apr 2026, 4PM - 5.30PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("16:00");
    expect(result!.end).toBe("17:30");
    expect(result!.endDate).toBe("2026-04-19");
  });

  it("parses Art of Caricatures three future sessions (Group C)", () => {
    // Sat, 11 Apr 2026 3PM - 5PM  Sat, 09 May 2026 3PM - 5PM  Sat, 23 May 2026 3PM - 5PM
    const html =
      "<p>Sat, 11 Apr 2026 3PM - 5PM</p><p>Sat, 09 May 2026 3PM - 5PM</p><p>Sat, 23 May 2026 3PM - 5PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("15:00");
    expect(result!.end).toBe("17:00");
    expect(result!.endDate).toBe("2026-05-23");
  });

  it("parses Heritage Painting workshop mixed-day range sessions (Group C)", () => {
    // Sun, 22 Mar 2026 10AM - 4PM  Sun, 29 Mar 2026 10AM - 4PM  Wed, 29 Apr 2026 10AM - 4PM
    const html =
      "<p>Sun, 22 Mar 2026 10AM - 4PM</p><p>Sun, 29 Mar 2026 10AM - 4PM</p><p>Wed, 29 Apr 2026 10AM - 4PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
    expect(result!.end).toBe("16:00");
    expect(result!.endDate).toBe("2026-04-29");
  });

  it("parses Beaded Shoes monthly Saturday sessions (Group B)", () => {
    // Sat, 11 Apr 2026 2PM - 4PM  Sat, 02 May 2026 2PM - 4PM  Sat, 06 Jun 2026 2PM - 4PM  Sat, 15 Aug 2026 2PM - 4PM
    const html =
      "<p>Sat, 11 Apr 2026 2PM - 4PM</p><p>Sat, 02 May 2026 2PM - 4PM</p><p>Sat, 06 Jun 2026 2PM - 4PM</p><p>Sat, 15 Aug 2026 2PM - 4PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("14:00");
    expect(result!.end).toBe("16:00");
    expect(result!.endDate).toBe("2026-08-15");
  });

  it("parses Seascape mixed time ranges with 4:15PM colon format (Group B)", () => {
    // Sat, 24 Jan 2026 4:15PM - 6:45PM  Wed, 25 Feb 2026 10AM - 12.30PM
    const html = "<p>Sat, 24 Jan 2026 4:15PM - 6:45PM</p><p>Wed, 25 Feb 2026 10AM - 12.30PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.end).toBeDefined();
  });

  it("parses Nanyang Tea two session tour (Group C)", () => {
    // Fri, 10 Apr 2026 11AM - 12.30PM  Fri, 24 Apr 2026 11AM - 12.30PM
    const html = "<p>Fri, 10 Apr 2026 11AM - 12.30PM</p><p>Fri, 24 Apr 2026 11AM - 12.30PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("11:00");
    expect(result!.end).toBe("12:30");
    expect(result!.endDate).toBe("2026-04-24");
  });

  // --- Audit Group A/B: Grouped date patterns ---

  it("parses Sauce Appreciation grouped dates with day prefix (Group A)", () => {
    // Sun, 05 Apr & 26 Apr : 2PM - 4PM  Sun, 17 May & 31 May : 2PM - 4PM
    const html =
      "<p>Sun, 05 Apr &amp; 26 Apr : 2PM - 4PM</p><p>Sun, 17 May &amp; 31 May : 2PM - 4PM</p><p>Sun, 14 Jun &amp; 28 Jun : 2PM - 4PM</p>";
    const eventDate = "Sat, 06 Sep - Sun, 28 Jun 2026";
    const result = parseMultiSessionNotes(html, eventDate);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).toBeDefined();
  });

  it("parses NORTH BY NORTHWEST comma-separated grouped dates (Group C)", () => {
    // 8 Apr, 22 Apr & 28 Apr: 7.30pm  26 Apr: 5pm
    const html = "<p>8 Apr, 22 Apr &amp; 28 Apr: 7.30pm</p><p>26 Apr: 5pm</p>";
    const eventDate = "Wed, 8 Apr 2026, 7.30pm - Tue, 28 Apr 2026, 7.30pm";
    const result = parseMultiSessionNotes(html, eventDate);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).toBeDefined();
  });

  // --- Audit: Recurring that routes through parseMultiSessionNotes ---

  it("parses KENGO KUMA 'Tuesday - Sunday : 11AM - 6PM' (Group A)", () => {
    const html = "<p>Tuesday - Sunday : 11AM - 6PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("11:00");
    expect(result!.end).toBe("18:00");
    expect(result!.date).not.toBeNull();
  });

  it("parses Heritage in a Cup multi-day multi-slot schedule (Group A)", () => {
    // Tuesday: 7PM - 10PM  Friday - Sunday : 10AM - 1PM & 1PM - 4PM
    const html = "<p>Tuesday: 7PM - 10PM</p><p>Friday - Sunday : 10AM - 1PM &amp; 1PM - 4PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).not.toBeNull();
  });

  it("parses Supermama 'Every Wed to Sun, 2PM' (Group A)", () => {
    const html = "<p>Every Wed to Sun, 2PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("14:00");
    expect(result!.end).toBeNull();
    expect(result!.date).not.toBeNull();
  });

  it("parses Paint A Bloom multi-day with different time slots (Group A)", () => {
    // Every Saturday : 2.30PM - 4.30PM & 4.30PM - 6.30PM  Every Sunday : 11AM - 1PM
    const html =
      "<p>Every Saturday : 2.30PM - 4.30PM &amp; 4.30PM - 6.30PM</p><p>Every Sunday : 11AM - 1PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).not.toBeNull();
  });

  it("parses Tingkat 'Saturdays and Sundays: 1PM, 3PM, 5PM & 7PM' (Group A)", () => {
    const html = "<p>Saturdays and Sundays: 1PM, 3PM, 5PM &amp; 7PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("13:00");
    expect(result!.date).not.toBeNull();
  });

  it("parses Guitar Cajon multi-day ranges (Group A)", () => {
    // Monday - Thursday : 10AM - 9PM  Saturday : 9AM - 7PM  Sunday : 12PM - 7PM
    const html =
      "<p>Monday - Thursday : 10AM - 9PM</p><p>Saturday : 9AM - 7PM</p><p>Sunday : 12PM - 7PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).not.toBeNull();
  });

  it("parses Stained Glass 'Tuesdays, Thursdays & Saturdays : 10AM or 2PM' (Group B)", () => {
    const html = "<p>Tuesdays, Thursdays &amp; Saturdays : 10AM or 2PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
    expect(result!.date).not.toBeNull();
  });

  it("parses DJ Ministry 'Every Saturday, 2PM - 3PM' (Group B)", () => {
    const html = "<p>Every Saturday, 2PM - 3PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("14:00");
    expect(result!.end).toBe("15:00");
    expect(result!.date).not.toBeNull();
  });

  it("parses Peranakan Culture multi-entry 'Every Tuesday & Thursday : 4PM - 6PM Every Saturday : 10AM - 12PM' (Group B)", () => {
    const html =
      "<p>Every Tuesday &amp; Thursday : 4PM - 6PM</p><p>Every Saturday : 10AM - 12PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).not.toBeNull();
  });

  it("parses Clay Relief 'Thursdays: 10AM - 1PM, 2PM - 5PM Saturdays: 2PM - 5PM' (Group C)", () => {
    const html = "<p>Thursdays: 10AM - 1PM, 2PM - 5PM</p><p>Saturdays: 2PM - 5PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).not.toBeNull();
  });

  it("parses Capitol Jazz 'Thursdays to Saturdays : 9PM to 11.30PM' (Group C)", () => {
    const html = "<p>Thursdays to Saturdays : 9PM to 11.30PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("21:00");
    expect(result!.end).toBe("23:30");
  });

  it("parses All That Jazz 'Every Friday & Saturday : 8PM' (Group C)", () => {
    const html = "<p>Every Friday &amp; Saturday : 8PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("20:00");
    expect(result!.end).toBeNull();
  });

  it("parses Mazu Tour 'Every Friday and Saturday: 10AM - 1PM' (Group C)", () => {
    const html = "<p>Every Friday and Saturday: 10AM - 1PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
    expect(result!.end).toBe("13:00");
  });

  it("parses Peranakan Heritage 'Tuesday to Friday: 10AM - 3PM' (Group C)", () => {
    const html = "<p>Tuesday to Friday: 10AM - 3PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
    expect(result!.end).toBe("15:00");
  });

  it("parses Gateway Kids 'Every Saturdays : 10AM & 11AM' (Group C)", () => {
    const html = "<p>Every Saturdays : 10AM &amp; 11AM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
    expect(result!.date).not.toBeNull();
  });

  it("parses Kueh Magnet inline schedule 'Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM' (Group A)", () => {
    const html = "<p>Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).not.toBeNull();
  });

  it("parses Christians 'Tue - Fri: 7.30pm Sat : 2.30pm & 7.30pm Sun : 1.30pm' (Group A)", () => {
    const html = "<p>Tue - Fri: 7.30pm</p><p>Sat : 2.30pm &amp; 7.30pm</p><p>Sun : 1.30pm</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).not.toBeNull();
  });

  it("parses Pastries Tour 'Every Monday - Saturday : 10.45AM - 12.30PM' (Group C)", () => {
    const html = "<p>Every Monday - Saturday : 10.45AM - 12.30PM &amp; 2PM - 4.30PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:45");
    expect(result!.end).toBe("12:30");
    expect(result!.date).not.toBeNull();
  });

  it("parses Common Touch 'Every Monday, Thursday, Friday, Saturday & Sunday: 11AM & 3PM' (Group A)", () => {
    const html = "<p>Every Monday, Thursday, Friday, Saturday &amp; Sunday: 11AM &amp; 3PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("11:00");
    expect(result!.date).not.toBeNull();
  });

  it("parses Nostalgic Foodie 'Saturday & Sunday : 3PM - 5PM' (Group A)", () => {
    const html = "<p>Saturday &amp; Sunday : 3PM - 5PM</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("15:00");
    expect(result!.end).toBe("17:00");
    expect(result!.date).not.toBeNull();
  });

  // --- Audit: Non-parseable patterns (should return null) ---

  it("returns null for time-only pattern '12.30pm & 4.00pm' (Group C)", () => {
    const html = "<p>12.30pm &amp; 4.00pm</p>";
    const result = parseMultiSessionNotes(html);
    // No day names, no date patterns — not parseable as a schedule
    expect(result).toBeNull();
  });

  it("returns null for 'Valid from 9 Apr 2026' (Group C)", () => {
    const html = "<p>Valid from 9 Apr 2026</p>";
    const result = parseMultiSessionNotes(html);
    expect(result).toBeNull();
  });
});

describe("parseRecurringSchedule", () => {
  it("parses 'Every Wednesdays: 8PM to 10.30PM'", () => {
    const result = parseRecurringSchedule("<p>Every Wednesdays: 8PM to 10.30PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("20:00");
    expect(result!.end).toBe("22:30");
    expect(result!.date).not.toBeNull(); // should compute next Wed date
  });

  it("parses multi-line with different days", () => {
    const html =
      "<p>Every Thursdays : 8PM to 10.30PM<br>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>";
    const result = parseRecurringSchedule(html);
    expect(result).not.toBeNull();
    // Should match today's day or next upcoming
    expect(["20:00", "21:00"]).toContain(result!.start);
  });

  it("parses day range 'Thursdays to Saturdays : 9PM to 11.30PM'", () => {
    const result = parseRecurringSchedule("<p>Thursdays to Saturdays : 9PM to 11.30PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("21:00");
    expect(result!.end).toBe("23:30");
  });

  it("parses single time without range 'Every Friday & Saturday : 8PM'", () => {
    const result = parseRecurringSchedule("<p>Every Friday &amp; Saturday : 8PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("20:00");
    expect(result!.end).toBeNull();
  });

  it("returns null for non-schedule text", () => {
    expect(parseRecurringSchedule("<p>Some random text</p>")).toBeNull();
  });

  // --- Audit Group A/B/C: Additional recurring patterns ---

  it("parses 'Saturday & Sunday : 3PM - 5PM' (Nostalgic Foodie)", () => {
    const result = parseRecurringSchedule("<p>Saturday &amp; Sunday : 3PM - 5PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("15:00");
    expect(result!.end).toBe("17:00");
  });

  it("parses 'Every Monday, Thursday, Friday, Saturday & Sunday: 11AM & 3PM' (Common Touch)", () => {
    const result = parseRecurringSchedule(
      "<p>Every Monday, Thursday, Friday, Saturday &amp; Sunday: 11AM &amp; 3PM</p>",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBe("11:00");
    expect(result!.date).not.toBeNull();
  });

  it("parses 'Tuesday - Sunday : 11AM - 6PM' (KENGO KUMA)", () => {
    const result = parseRecurringSchedule("<p>Tuesday - Sunday : 11AM - 6PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("11:00");
    expect(result!.end).toBe("18:00");
  });

  it("parses 'Every Wed to Sun, 2PM' (Supermama)", () => {
    const result = parseRecurringSchedule("<p>Every Wed to Sun, 2PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("14:00");
    expect(result!.end).toBeNull();
  });

  it("parses 'Saturdays and Sundays: 1PM, 3PM, 5PM & 7PM' (Mini Tingkat)", () => {
    const result = parseRecurringSchedule("<p>Saturdays and Sundays: 1PM, 3PM, 5PM &amp; 7PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("13:00");
  });

  it("parses 'Tuesdays, Thursdays & Saturdays : 10AM or 2PM' (Stained Glass)", () => {
    const result = parseRecurringSchedule(
      "<p>Tuesdays, Thursdays &amp; Saturdays : 10AM or 2PM</p>",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
  });

  it("parses multi-entry 'Every Tuesday & Thursday : 4PM - 6PM / Every Saturday : 10AM - 12PM' (Peranakan Culture)", () => {
    const result = parseRecurringSchedule(
      "<p>Every Tuesday &amp; Thursday : 4PM - 6PM</p><p>Every Saturday : 10AM - 12PM</p>",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).not.toBeNull();
  });

  it("parses 'Every Monday - Saturday : 10.45AM - 12.30PM & 2PM - 4.30PM' (Pastries Tour)", () => {
    const result = parseRecurringSchedule(
      "<p>Every Monday - Saturday : 10.45AM - 12.30PM &amp; 2PM - 4.30PM</p>",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:45");
    expect(result!.end).toBe("12:30");
  });

  it("parses 'Every Friday and Saturday: 10AM - 1PM' (Mazu Tour)", () => {
    const result = parseRecurringSchedule("<p>Every Friday and Saturday: 10AM - 1PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
    expect(result!.end).toBe("13:00");
  });

  it("parses 'Tuesday to Friday: 10AM - 3PM' (Peranakan Heritage)", () => {
    const result = parseRecurringSchedule("<p>Tuesday to Friday: 10AM - 3PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
    expect(result!.end).toBe("15:00");
  });

  it("parses 'Every Saturdays : 10AM & 11AM' (Gateway Kids)", () => {
    const result = parseRecurringSchedule("<p>Every Saturdays : 10AM &amp; 11AM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
  });

  it("parses 'Every Saturday, 2PM - 3PM' (DJ Ministry)", () => {
    const result = parseRecurringSchedule("<p>Every Saturday, 2PM - 3PM</p>");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("14:00");
    expect(result!.end).toBe("15:00");
  });

  it("parses inline 'Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM' (Kueh Magnet)", () => {
    const result = parseRecurringSchedule(
      "<p>Friday, 2PM to 5PM Saturday and Sunday 1PM to 4PM</p>",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
  });

  it("parses multi-slot 'Thursdays: 10AM - 1PM, 2PM - 5PM / Saturdays: 2PM - 5PM' (Clay Relief)", () => {
    const result = parseRecurringSchedule(
      "<p>Thursdays: 10AM - 1PM, 2PM - 5PM</p><p>Saturdays: 2PM - 5PM</p>",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
  });

  it("parses 'Tue - Fri: 7.30pm / Sat : 2.30pm & 7.30pm / Sun : 1.30pm' (Christians)", () => {
    const result = parseRecurringSchedule(
      "<p>Tue - Fri: 7.30pm</p><p>Sat : 2.30pm &amp; 7.30pm</p><p>Sun : 1.30pm</p>",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).not.toBeNull();
  });

  it("parses multi-day ranges 'Monday - Thursday : 10AM - 9PM / Saturday : 9AM - 7PM / Sunday : 12PM - 7PM' (Guitar Cajon)", () => {
    const result = parseRecurringSchedule(
      "<p>Monday - Thursday : 10AM - 9PM</p><p>Saturday : 9AM - 7PM</p><p>Sunday : 12PM - 7PM</p>",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
    expect(result!.date).not.toBeNull();
  });
});

/** #598: a day the calendar does not have rolled over into the next month: "31 Feb 2027" was 3 Mar. */
describe("sistic: a day that is not on the calendar", () => {
  beforeEach(() => resetStructureWarnings());

  function read(eventDate: string | null, startDate: string | null, endDate: string | null) {
    const days = parseDateField(eventDate, startDate, endDate, "Swan Lake");
    return {
      days: days.map((d) => d && d.slice(0, 10)),
      named: drainStructureWarnings().map((w) => {
        expect(w).toMatchObject({ source: "sistic", kind: "unwritten" });
        expect(w.sample).toMatch(/^Swan Lake: /);
        return w.detail.replace(" is not on the calendar, so", ":");
      }),
    };
  }
  const unread = (day: string) => `"${day}": no date was read from it`;
  const endsOn = (day: string, end: string) => `"${day}": the event ends on ${end}`;

  it("parseSisticDate gives no date for one", () => {
    expect(parseSisticDate("Wed, 31 Feb 2027")).toBeNull();
    expect(parseSisticDate("0 May 2027")).toBeNull();
    expect(parseSisticDate("Tue, 29 Feb 2028")).toBe("2028-02-29T00:00:00.000Z");
    expect(drainStructureWarnings()).toEqual([]);
  });

  it.each([
    ["Wed, 31 Feb 2027", null, null, "31 Feb 2027"],
    ["Wed, 31 Feb - Fri, 5 Mar 2027", "Wed, 31 Feb 2027", null, "31 Feb 2027"],
    [null, "Wed, 31 Feb 2027", null, "31 Feb 2027"],
  ])("reads no start from event_date %s and start_date %s", (eventDate, start, end, day) => {
    const { days, named } = read(eventDate, start, end);
    expect(days[0]).toBeNull();
    expect(named).toEqual([unread(day)]);
  });

  it.each([
    ["Mon, 1 Mar - Sat, 31 Apr 2027", "Mon, 1 Mar 2027", "Sat, 31 Apr 2027"],
    ["Mon, 1 Mar - Sat, 31 Apr 2027", null, null],
    [null, "Mon, 1 Mar 2027", "Sat, 31 Apr 2027"],
  ])("ends the run of event_date %s, %s to %s, on 30 Apr", (eventDate, start, end) => {
    expect(read(eventDate, start, end)).toEqual({
      days: ["2027-03-01", "2027-04-30"],
      named: [endsOn("31 Apr 2027", "2027-04-30")],
    });
  });

  it("keeps the date that the API's own field has", () => {
    expect(read("Wed, 31 Feb - Fri, 5 Mar 2027", "Mon, 1 Mar 2027", "Fri, 5 Mar 2027")).toEqual({
      days: ["2027-03-01", "2027-03-05"],
      named: [unread("31 Feb 2027")],
    });
    expect(read("Mon, 1 Mar - Sat, 31 Apr 2027", "Sun, 28 Feb 2027", "Fri, 30 Apr 2027")).toEqual({
      days: ["2027-03-01", "2027-04-30"],
      named: [endsOn("31 Apr 2027", "2027-04-30")],
    });
  });

  // 2029 has no 29 Feb, and the run does not start in 2029.
  it("still starts a year-less 29 Feb in the year before the end's", () => {
    expect(read("Tue, 29 Feb - Wed, 3 Jan 2029", null, null)).toEqual({
      days: ["2028-02-29", "2029-01-03"],
      named: [],
    });
  });

  it("names nothing when the pipeline reads the text", () => {
    expect(handle("Wed, 31 Feb 2027")).toBeNull();
    expect(handle("Mon, 1 Mar - Sat, 31 Apr 2027")).toEqual({
      date: "2027-03-01",
      start: null,
      endDate: "2027-04-30",
      end: null,
    });
    expect(drainStructureWarnings()).toEqual([]);
  });
});
