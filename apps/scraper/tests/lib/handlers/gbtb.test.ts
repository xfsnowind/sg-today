import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  handle,
  inYearOfWeekdays,
  parseDateRangeDetailed,
} from "../../../src/lib/handlers/gbtb.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../../src/lib/health/structure-warnings.js";

// The daily scrape runs at 03:00 SGT, when the UTC date is still yesterday.
const SUN_0300_SGT = new Date("2026-12-19T19:00:00Z");

function freezeClockAt(instant: Date): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(instant);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

describe("gbtb handler", () => {
  describe("the days parseDateRangeDetailed reads", () => {
    it("parses 'DD Mon YYYY - DD Mon YYYY' range with year on both sides", () => {
      const { start, end } = parseDateRangeDetailed("10 Jan 2026 - 20 Feb 2026");
      expect(start).toBe("2026-01-10T00:00:00.000Z");
      expect(end).toBe("2026-02-20T00:00:00.000Z");
    });

    it("parses range where start date omits year (uses end year)", () => {
      const { start, end } = parseDateRangeDetailed("13 Mar - 15 Apr 2026");
      expect(start).toBe("2026-03-13T00:00:00.000Z");
      expect(end).toBe("2026-04-15T00:00:00.000Z");
    });

    it("parses range with day-of-week prefixes", () => {
      const { start, end } = parseDateRangeDetailed("Fri, 13 Mar - Wed, 15 Apr 2026");
      expect(start).toBe("2026-03-13T00:00:00.000Z");
      expect(end).toBe("2026-04-15T00:00:00.000Z");
    });

    it("parses range with en-dash", () => {
      const { start, end } = parseDateRangeDetailed("13 Mar 2026 \u2013 15 Apr 2026");
      expect(start).toBe("2026-03-13T00:00:00.000Z");
      expect(end).toBe("2026-04-15T00:00:00.000Z");
    });

    it("parses range spanning years", () => {
      const { start, end } = parseDateRangeDetailed("20 Dec 2025 - 10 Jan 2026");
      expect(start).toBe("2025-12-20T00:00:00.000Z");
      expect(end).toBe("2026-01-10T00:00:00.000Z");
    });

    it("parses single date 'DD Mon YYYY'", () => {
      const { start, end } = parseDateRangeDetailed("15 May 2026");
      expect(start).toBe("2026-05-15T00:00:00.000Z");
      expect(end).toBeNull();
    });

    it("parses single date with single-digit day", () => {
      const { start, end } = parseDateRangeDetailed("3 Oct 2026");
      expect(start).toBe("2026-10-03T00:00:00.000Z");
      expect(end).toBeNull();
    });

    it("parses 'DD Mon YYYY - DD Mon YYYY' full range", () => {
      const { start, end } = parseDateRangeDetailed("13 Mar 2026 - 15 Apr 2026");
      expect(start).toContain("2026-03-13");
      expect(end).toContain("2026-04-15");
    });

    it("parses single date '15 Apr 2026'", () => {
      const { start, end } = parseDateRangeDetailed("15 Apr 2026");
      expect(start).toContain("2026-04-15");
      expect(end).toBeNull();
    });

    it("handles em-dash separator in range", () => {
      const { start, end } = parseDateRangeDetailed("13 Mar – 15 Apr 2026");
      expect(start).toContain("2026-03-13");
      expect(end).toContain("2026-04-15");
    });

    // #121: the nearest weekday is counted from the SGT date. Counted from the
    // UTC date, which at the 03:00 SGT scrape is still yesterday, "Every Sat"
    // on a Sunday gave the Saturday that had just ended.
    describe("at the 03:00 SGT scrape on Sunday 20 Dec", () => {
      freezeClockAt(SUN_0300_SGT);

      it.each([
        ["Every Thursday", "2026-12-24"],
        ["Every Thursdays", "2026-12-24"],
        ["Every Mon", "2026-12-21"],
        ["Every Sunday", "2026-12-20"],
        ["Every Saturday", "2026-12-26"],
        ["Every Sat & Sun only", "2026-12-20"],
        ["Every Sat and Sun", "2026-12-20"],
        ["Every Tue, Thu & Sat", "2026-12-22"],
        ["Every Thurs 7.30pm", "2026-12-24"],
        ["Every Saturdays", "2026-12-26"],
        ["Every Wednesday", "2026-12-23"],
      ])("reads %s as the next such day, today included", (text, date) => {
        expect(parseDateRangeDetailed(text)).toMatchObject({
          start: `${date}T00:00:00.000Z`,
          end: null,
        });
      });

      it.each(["no date here", "", "10 Xyz 2026"])("falls back to the SGT date for %j", (text) => {
        expect(parseDateRangeDetailed(text)).toMatchObject({
          start: "2026-12-20T00:00:00.000Z",
          end: null,
        });
      });
    });

    it("parses range with 'to' separator (audit round 2026-05-01)", () => {
      const { start, end } = parseDateRangeDetailed("13 Feb 2026 to 30 Jun 2026");
      expect(start).toBe("2026-02-13T00:00:00.000Z");
      expect(end).toBe("2026-06-30T00:00:00.000Z");
    });
  });

  describe("parseDateRangeDetailed", () => {
    it("returns kind='range' for two-edge dates", () => {
      const r = parseDateRangeDetailed("13 Feb 2026 - 30 Jun 2026");
      expect(r.kind).toBe("range");
      expect(r.start).toBe("2026-02-13T00:00:00.000Z");
      expect(r.end).toBe("2026-06-30T00:00:00.000Z");
    });

    describe("at the 03:00 SGT scrape on Sunday 20 Dec", () => {
      freezeClockAt(SUN_0300_SGT);

      it("returns kind='until' for 'Until DD Mon YYYY', starting on the SGT date", () => {
        expect(parseDateRangeDetailed("Until 30 Jun 2027")).toEqual({
          start: "2026-12-20T00:00:00.000Z",
          end: "2027-06-30T00:00:00.000Z",
          kind: "until",
        });
      });
    });

    it("returns kind='until' for 'Until Mon, 30 Jun 2026' with weekday prefix", () => {
      const r = parseDateRangeDetailed("Until Mon, 30 Jun 2026");
      expect(r.kind).toBe("until");
      expect(r.end).toBe("2026-06-30T00:00:00.000Z");
    });

    it("returns kind='until' for 'Through 30 Jun 2026'", () => {
      const r = parseDateRangeDetailed("Through 30 Jun 2026");
      expect(r.kind).toBe("until");
      expect(r.end).toBe("2026-06-30T00:00:00.000Z");
    });

    it("returns kind='until' for 'Till 30 Jun 2026'", () => {
      const r = parseDateRangeDetailed("Till 30 Jun 2026");
      expect(r.kind).toBe("until");
      expect(r.end).toBe("2026-06-30T00:00:00.000Z");
    });

    // Read as "until", the scraper keeps the row's stored start. Left unread, it
    // fell to the pipeline's shared parser, which moved the start to 31 March.
    it("returns kind='until' for a full month name", () => {
      const r = parseDateRangeDetailed("Until 31 March 2026 9.00am - 9.00pm Flower Dome");
      expect(r.kind).toBe("until");
      expect(r.end).toBe("2026-03-31T00:00:00.000Z");
    });

    // The shared parser reads the first of these as 15 April only, and the
    // second as a row that ends on 13 March.
    it.each([
      ["Fri, 13 March - Wed, 15 April 2026", "range", "2026-03-13", "2026-04-15"],
      ["From 13 March 2026", "from", "2026-03-13", null],
      ["13 September 2026", "single", "2026-09-13", null],
    ])("reads a full month name: %s", (text, kind, start, end) => {
      const r = parseDateRangeDetailed(text);
      expect(r.kind).toBe(kind);
      expect(r.start).toBe(`${start}T00:00:00.000Z`);
      expect(r.end).toBe(end && `${end}T00:00:00.000Z`);
    });

    it("returns kind='from' for 'From 13 Feb 2026' (only start known)", () => {
      const r = parseDateRangeDetailed("From 13 Feb 2026");
      expect(r.kind).toBe("from");
      expect(r.start).toBe("2026-02-13T00:00:00.000Z");
      expect(r.end).toBeNull();
    });

    it("returns kind='from' for 'Starts 13 Feb 2026'", () => {
      const r = parseDateRangeDetailed("Starts 13 Feb 2026");
      expect(r.kind).toBe("from");
      expect(r.start).toBe("2026-02-13T00:00:00.000Z");
      expect(r.end).toBeNull();
    });

    it("returns kind='single' for a bare date", () => {
      const r = parseDateRangeDetailed("15 May 2026");
      expect(r.kind).toBe("single");
      expect(r.start).toBe("2026-05-15T00:00:00.000Z");
    });

    it("returns kind='recurring' for 'Every Saturday'", () => {
      const r = parseDateRangeDetailed("Every Saturday");
      expect(r.kind).toBe("recurring");
    });

    it("returns kind='fallback' for unparseable input", () => {
      const r = parseDateRangeDetailed("no date here");
      expect(r.kind).toBe("fallback");
    });

    it("prefers 'range' over 'until' when both are present", () => {
      // "From 13 Feb to 30 Jun 2026" should match the two-edge range first
      const r = parseDateRangeDetailed("From 13 Feb 2026 to 30 Jun 2026");
      expect(r.kind).toBe("range");
      expect(r.start).toBe("2026-02-13T00:00:00.000Z");
      expect(r.end).toBe("2026-06-30T00:00:00.000Z");
    });
  });

  describe("handle", () => {
    it("extracts date and time range (am/pm format)", () => {
      const result = handle("15 May 2026 9am to 5pm");
      expect(result).toEqual({
        date: "2026-05-15",
        start: "09:00",
        endDate: "2026-05-15",
        end: "17:00",
      });
    });

    it("extracts date and time range with dash separator", () => {
      const result = handle("15 May 2026 9am - 5pm");
      expect(result).toEqual({
        date: "2026-05-15",
        start: "09:00",
        endDate: "2026-05-15",
        end: "17:00",
      });
    });

    it("extracts date and time range with minutes", () => {
      const result = handle("15 May 2026 9:30am to 5:30pm");
      expect(result).toEqual({
        date: "2026-05-15",
        start: "09:30",
        endDate: "2026-05-15",
        end: "17:30",
      });
    });

    it("extracts single time when no time range found", () => {
      const result = handle("15 May 2026 9am");
      expect(result).toEqual({
        date: "2026-05-15",
        start: "09:00",
        endDate: null,
        end: null,
      });
    });

    it("returns date-only when no time found", () => {
      const result = handle("15 May 2026");
      expect(result).toEqual({
        date: "2026-05-15",
        start: null,
        endDate: null,
        end: null,
      });
    });

    it("works with date range input (uses start and end date)", () => {
      const result = handle("10 Jan 2026 - 20 Feb 2026");
      expect(result?.date).toBe("2026-01-10");
      expect(result?.start).toBeNull();
      expect(result?.endDate).toBe("2026-02-20");
      expect(result?.end).toBeNull();
    });

    // #121: a weekly session on the day before the scrape's SGT date is next
    // week's, at any hour of that SGT day. Before 08:00 SGT the UTC date is
    // still that day, and the row was written on it, already over.
    it.each([
      ["00:00 SGT Sunday", "2026-12-19T16:00:00Z", "2026-12-26"],
      ["03:00 SGT Sunday", "2026-12-19T19:00:00Z", "2026-12-26"],
      ["07:59 SGT Sunday", "2026-12-19T23:59:00Z", "2026-12-26"],
      ["08:00 SGT Sunday", "2026-12-20T00:00:00Z", "2026-12-26"],
      ["23:59 SGT Saturday", "2026-12-19T15:59:00Z", "2026-12-19"],
    ])("places 'Every Sat' on the coming Saturday at %s", (_label, now, date) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(now));
      try {
        expect(handle("Every Sat 10.00am - 12.00pm Supertree Grove")).toEqual({
          date,
          start: "10:00",
          endDate: date,
          end: "12:00",
        });
      } finally {
        vi.useRealTimers();
      }
    });

    // #88: text that names no day is an attraction open every day. It used to
    // get today's UTC date, which at the 03:00 SGT scrape is yesterday, so the
    // row had ended before it was written.
    describe("text that names no day, at 03:00 SGT on 20 Dec", () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-12-19T19:00:00Z"));
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      it.each([
        "Ongoing 9.00am - 9.00pm Cloud Forest",
        "Daily 9.00am - 9.00pm Flower Dome",
        "Ongoing 9.00am - 9.00pm 18 Marina Gardens Drive",
      ])("is placed on the SGT date with its hours: %s", (text) => {
        expect(handle(text)).toEqual({
          date: "2026-12-20",
          start: "09:00",
          endDate: "2026-12-20",
          end: "21:00",
        });
      });

      it("is placed on the SGT date with no time when it has no hours", () => {
        expect(handle("no date info")).toEqual({
          date: "2026-12-20",
          start: null,
          endDate: null,
          end: null,
        });
      });
    });

    // A day this parser cannot read ("13 Mar" with no year) is left to the
    // pipeline's later layers and the DeepSeek backstop, which can answer it.
    it("returns null for a day it cannot read", () => {
      expect(handle("Sat, 13 Mar 10.00am - 12.00pm Flower Dome")).toBeNull();
    });

    it("handles date range with day-of-week prefix and time range", () => {
      const result = handle("Fri, 13 Mar - Wed, 15 Apr 2026 10am to 6pm");
      expect(result).toEqual({
        date: "2026-03-13",
        start: "10:00",
        endDate: "2026-04-15",
        end: "18:00",
      });
    });
  });
});

/**
 * #598: a day the calendar does not have rolled over into the next month:
 * "31 Feb 2027" was 3 Mar. Only a call that gives the event's title names the
 * day in the digest; the pipeline reads the same text again.
 */
describe("gbtb: a day that is not on the calendar", () => {
  freezeClockAt(SUN_0300_SGT);
  beforeEach(() => resetStructureWarnings());

  function read(text: string) {
    const { kind, start, end } = parseDateRangeDetailed(text, "Orchid Show");
    return {
      kind,
      start: start.slice(0, 10),
      end: end && end.slice(0, 10),
      named: drainStructureWarnings().map((w) => {
        expect(w).toMatchObject({
          source: "gbtb",
          sample: `Orchid Show: ${text}`,
          kind: "unwritten",
        });
        return w.detail.replace(" is not on the calendar, so", ":");
      }),
    };
  }
  const TODAY = "2026-12-20";
  const unread = (day: string) => ({
    kind: "fallback",
    start: TODAY,
    end: null,
    named: [`"${day}": no date was read from it`],
  });

  it.each([
    ["31 Feb 2027", "31 Feb 2027"],
    ["Sat, 31 April 2027 10.00am - 6.00pm Flower Dome", "31 Apr 2027"],
    ["From 31 Apr 2027", "31 Apr 2027"],
    // Not 5 Mar, the only day in it that exists: that is the end.
    ["Sun, 30 Feb - Fri, 5 Mar 2027 9.00am - 9.00pm Flower Dome", "30 Feb 2027"],
    ["31 Nov 2025 -&nbsp;Sun, 31 May 2026", "31 Nov 2025"],
    ["1 Mar - 32 Jun 2027", "32 Jun 2027"],
    ["Until 32 Jun 2027", "32 Jun 2027"],
  ])("reads no date from '%s'", (text, day) => {
    expect(read(text)).toEqual(unread(day));
  });

  it.each([
    ["1 Mar - 31 Apr 2027", "range", "2027-03-01", "2027-04-30", "31 Apr 2027"],
    ["Fri, 1 Jan - Mon, 30 Feb 2028", "range", "2028-01-01", "2028-02-29", "30 Feb 2028"],
    ["Until 31 Apr 2027", "until", TODAY, "2027-04-30", "31 Apr 2027"],
  ])("ends '%s' on the last day of that month", (text, kind, start, end, day) => {
    expect(read(text)).toEqual({
      kind,
      start,
      end,
      named: [`"${day}": the event ends on ${end}`],
    });
  });

  // Both shapes are stored: "Sat, 28 Nov 2026 &amp;&nbsp;Mon, 30 Nov 2026" and
  // "Thu, 17 Sep - Fri, 18 Sep 2026 Thu, 24 Sep - Sun, 27 Sep 2026".
  it.each([
    ["Tue, 31 Nov 2026 &amp;&nbsp;Wed, 2 Dec 2026", "single", "2026-12-02", null, "31 Nov 2026"],
    [
      "Thu, 31 Sep - Fri, 1 Oct 2027 Thu, 7 Oct - Sun, 10 Oct 2027",
      "range",
      "2027-10-07",
      "2027-10-10",
      "31 Sep 2027",
    ],
  ])("keeps the next date of '%s'", (text, kind, start, end, day) => {
    expect(read(text)).toEqual({
      kind,
      start,
      end,
      named: [`"${day}": no date was read from it`],
    });
  });

  it("reads 29 Feb of a leap year in every shape, and names nothing", () => {
    const leapDay = "2028-02-29";
    expect(read("29 Feb 2028")).toMatchObject({ start: leapDay, named: [] });
    expect(read("From 29 Feb 2028")).toMatchObject({ start: leapDay, named: [] });
    expect(read("Until 29 Feb 2028")).toMatchObject({ end: leapDay, named: [] });
    expect(read("1 Feb - 29 Feb 2028")).toMatchObject({ end: leapDay, named: [] });
  });

  // Null would hand the text to the shared parser, which takes the 5 Mar with
  // its times for the start.
  it("gives the pipeline no date, and nothing to look for one in", () => {
    const text = "Sun, 30 Feb - Fri, 5 Mar 2027 9.00am - 9.00pm Flower Dome";
    expect(handle(text)).toEqual({ date: null, start: null, endDate: null, end: null });
    expect(handle("1 Mar - 31 Apr 2027 9.00am - 9.00pm")).toEqual({
      date: "2027-03-01",
      start: "09:00",
      endDate: "2027-04-30",
      end: "21:00",
    });
    expect(drainStructureWarnings()).toEqual([]);
  });
});

/** #599: the first day took the year of the last, almost a year after the range had ended. */
describe("gbtb: a range whose first day has no year", () => {
  it.each([
    ["28 Dec - 3 Jan 2027", "2026-12-28", "2027-01-03"],
    ["Fri, 13 November – Sun, 3 January 2027 9.00am - 9.00pm", "2026-11-13", "2027-01-03"],
    ["10 Jan to 3 Jan 2027", "2026-01-10", "2027-01-03"],
    ["29 Feb - 3 Jan 2029", "2028-02-29", "2029-01-03"],
    ["1 May - 31 Apr 2027", "2026-05-01", "2027-04-30"],
  ])("starts '%s' in the year before", (text, start, end) => {
    expect(parseDateRangeDetailed(text)).toMatchObject({
      start: `${start}T00:00:00.000Z`,
      end: `${end}T00:00:00.000Z`,
    });
  });

  it.each([
    ["1 Mar - 31 May 2027", "2027-03-01", "2027-05-31"],
    // The stored label of 2027-12-26, whose weekdays are those of 2026.
    ["Sat, 26 Dec - Sun, 27 Dec 2027", "2027-12-26", "2027-12-27"],
    ["3 Jan - 3 Jan 2027", "2027-01-03", "2027-01-03"],
    ["28 Dec 2027 - 3 Jan 2027", "2027-12-28", "2027-01-03"],
  ])("keeps the years of '%s'", (text, start, end) => {
    expect(parseDateRangeDetailed(text)).toMatchObject({
      start: `${start}T00:00:00.000Z`,
      end: `${end}T00:00:00.000Z`,
    });
  });
});

/** #868. That the row and its sessions follow is in gbtb-open-week.test.ts. */
describe("gbtb: a range with the weekdays of the year before", () => {
  afterEach(() => vi.useRealTimers());
  const readOn = (day: string, text: string) => {
    vi.useFakeTimers({ now: new Date(`${day}T03:00:00+08:00`), toFake: ["Date"] });
    return inYearOfWeekdays(text, "Christmas Poinsettia");
  };
  const SLIP = "Sat, 26 Dec - Sun, 27 Dec 2027  \n  10.00am - 6.00pm";

  // It can still be in the calendar for a month after it is over.
  it.each(["2026-12-25", "2026-12-28", "2027-01-26"])("is in that year, read on %s", (day) => {
    expect(readOn(day, SLIP)).toBe("Sat, 26 Dec - Sun, 27 Dec 2026  \n  10.00am - 6.00pm");
  });

  it("is in that year when it runs into the next", () => {
    // 28 December 2026 is a Monday, and 3 January 2027 a Sunday.
    expect(readOn("2026-12-20", "Mon, 28 Dec – Sun, 3 Jan 2028")).toBe(
      "Mon, 28 Dec – Sun, 3 Jan 2027",
    );
  });

  it.each([
    ["has no weekdays", "26 Dec - 27 Dec 2027"],
    ["has the weekdays of its own year", "Sun, 26 Dec - Mon, 27 Dec 2027"],
    ["has only one weekday", "Sat, 26 Dec - 27 Dec 2027"],
    ["has a weekday of neither year", "Sat, 26 Dec - Wed, 27 Dec 2027"],
    ["says the year twice", "Sat, 26 Dec 2027 - Sun, 27 Dec 2027"],
    ["has a day that is not on the calendar", "Sat, 26 Dec - Sun, 32 Dec 2027"],
    ["is one day", "Sat, 26 Dec 2027"],
    ["is no range", "Daily 7.45pm"],
  ])("keeps the year that is written when it %s", (_, text) => {
    expect(readOn("2026-12-25", text)).toBe(text);
  });

  // Last year's page used again: the weekdays are the slip. In the year before, the event would
  // be over, and off the site.
  it.each([
    ["is over for longer than a month there", "2027-01-27", SLIP],
    ["is over for half a year there", "2026-12-25", "Fri, 10 Jul - Sun, 12 Jul 2027"],
    ["is on now in the year that is written", "2027-01-10", "Fri, 2 Jan - Thu, 31 Dec 2027"],
  ])("keeps the year that is written when it %s", (_, day, text) => {
    resetStructureWarnings();
    expect(readOn(day, text)).toBe(text);
    expect(drainStructureWarnings()).toEqual([]);
  });
});

/** #681: the first days with more shows were read as the run of the whole event. */
describe("gbtb: days with additional shows", () => {
  freezeClockAt(SUN_0300_SGT);

  const MORE = "24 Dec - 26 Dec 2026, 28 - 30 Dec &amp; 1 Jan 2027: Additional shows at 9.35pm";
  const today = { date: "2026-12-20", endDate: null };
  it.each([
    [`Daily 7.45pm &amp; 8.45pm ${MORE} Supertree Grove`, { ...today, start: "19:45", end: null }],
    [
      `Every Sat 8.00pm ${MORE} Supertree Grove`,
      { date: "2026-12-26", endDate: null, start: "20:00", end: null },
    ],
    [
      `Fri, 27 Nov 2026 - Sun, 3 Jan 2027 7.45pm ${MORE}`,
      { date: "2026-11-27", endDate: "2027-01-03", start: "19:45", end: null },
    ],
    [
      `${MORE} - 10.00pm Fri, 27 Nov 2026 - Sun, 3 Jan 2027 7.45pm - 8.15pm`,
      { date: "2026-11-27", endDate: "2027-01-03", start: "19:45", end: "20:15" },
    ],
  ])("are neither the run nor its hours: %s", (text, expected) => {
    expect(handle(text)).toEqual(expected);
  });

  // The period of Borealis, whose shows have other hours in it, is its run (#662).
  it.each([
    "Every Sat, Sun &amp; Mon 8.00pm - 8.30pm From 27 Nov 2026 - 3 Jan 2027: 9.05pm - 9.20pm",
    "Daily 7.45pm From 27 Nov 2026 - 3 Jan 2027: 9.05pm - 9.20pm",
  ])("are not a period with other hours: %s", (text) => {
    expect(parseDateRangeDetailed(text)).toMatchObject({
      kind: "range",
      start: "2026-11-27T00:00:00.000Z",
      end: "2027-01-03T00:00:00.000Z",
    });
  });

  it.each([
    ["Daily 7.45pm", "daily"],
    ["Daily 7.45pm from 5 Jan", "fallback"],
    ["Daily 7.45pm, January 2027", "fallback"],
    ["Daily Various timings", "fallback"],
    ["Daily 9.00am - 9.00pm (closed on Mondays)", "fallback"],
  ])("reads '%s' as kind '%s'", (text, kind) => {
    expect(parseDateRangeDetailed(text).kind).toBe(kind);
  });
});
