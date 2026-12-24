import { describe, it, expect, beforeEach } from "vitest";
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

  it("parses 'Sun, 28 Jun 2026'", () => {
    expect(parseSisticDate("Sun, 28 Jun 2026")).toBe("2026-06-28T00:00:00.000Z");
  });

  it("parses '9 Apr 2026' (no leading zero)", () => {
    expect(parseSisticDate("9 Apr 2026")).toBe("2026-04-09T00:00:00.000Z");
  });

  it("returns null for string without year", () => {
    expect(parseSisticDate("5 Apr")).toBeNull();
  });

  it("returns null for 'Sat, 06 Sep' (no year)", () => {
    expect(parseSisticDate("Sat, 06 Sep")).toBeNull();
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

  it("parses 'Sun, 5 Apr 2026'", () => {
    const [start, end] = parseDateField("Sun, 5 Apr 2026", null, null);
    expect(start).toContain("2026-04-05");
    expect(end).toBeNull();
  });

  it("parses em-dash date range (Group A/B fix)", () => {
    // Before the em-dash fix, "Sat, 06 Sep 2025 – Sun, 28 Jun 2026" would fall back to today.
    const [start, end] = parseDateField("Sat, 06 Sep 2025 – Sun, 28 Jun 2026", null, null);
    expect(start).toContain("2025-09-06");
    expect(end).toContain("2026-06-28");
  });

  it("parses em-dash range with year-borrowing", () => {
    // "Mon, 22 Dec – Thu, 30 Apr 2026" — start borrows year from end, adjusting for Dec > Apr
    const [start, end] = parseDateField("Mon, 22 Dec – Thu, 30 Apr 2026", null, null);
    expect(start).toContain("2025-12-22");
    expect(end).toContain("2026-04-30");
  });

  it("parses em-dash inverted range common in Group B", () => {
    // "Sat, 06 Dec – Sat, 25 Apr 2026": Dec > Apr → borrows prev year for start
    const [start, end] = parseDateField("Sat, 06 Dec – Sat, 25 Apr 2026", null, null);
    expect(start).toContain("2025-12-06");
    expect(end).toContain("2026-04-25");
  });

  it("normalises en-dash (–) same as em-dash (—)", () => {
    const [start, end] = parseDateField("Sat, 13 Sep – Sat, 27 Jun 2026", null, null);
    expect(start).toContain("2025-09-13");
    expect(end).toContain("2026-06-27");
  });

  it("returns [null, null] when all fields null (Fix B — caller decides bottom-out fallback)", () => {
    const [start, end] = parseDateField(null, null, null);
    expect(start).toBeNull();
    expect(end).toBeNull();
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
