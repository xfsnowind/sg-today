import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { parseDateRange, parseDateRangeDetailed, handle } from "../../../src/lib/handlers/gbtb.js";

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
  describe("parseDateRange", () => {
    it("parses 'DD Mon YYYY - DD Mon YYYY' range with year on both sides", () => {
      const [start, end] = parseDateRange("10 Jan 2026 - 20 Feb 2026");
      expect(start).toBe("2026-01-10T00:00:00.000Z");
      expect(end).toBe("2026-02-20T00:00:00.000Z");
    });

    it("parses range where start date omits year (uses end year)", () => {
      const [start, end] = parseDateRange("13 Mar - 15 Apr 2026");
      expect(start).toBe("2026-03-13T00:00:00.000Z");
      expect(end).toBe("2026-04-15T00:00:00.000Z");
    });

    it("parses range with day-of-week prefixes", () => {
      const [start, end] = parseDateRange("Fri, 13 Mar - Wed, 15 Apr 2026");
      expect(start).toBe("2026-03-13T00:00:00.000Z");
      expect(end).toBe("2026-04-15T00:00:00.000Z");
    });

    it("parses range with en-dash", () => {
      const [start, end] = parseDateRange("13 Mar 2026 \u2013 15 Apr 2026");
      expect(start).toBe("2026-03-13T00:00:00.000Z");
      expect(end).toBe("2026-04-15T00:00:00.000Z");
    });

    it("parses range spanning years", () => {
      const [start, end] = parseDateRange("20 Dec 2025 - 10 Jan 2026");
      expect(start).toBe("2025-12-20T00:00:00.000Z");
      expect(end).toBe("2026-01-10T00:00:00.000Z");
    });

    it("parses single date 'DD Mon YYYY'", () => {
      const [start, end] = parseDateRange("15 May 2026");
      expect(start).toBe("2026-05-15T00:00:00.000Z");
      expect(end).toBeNull();
    });

    it("parses single date with single-digit day", () => {
      const [start, end] = parseDateRange("3 Oct 2026");
      expect(start).toBe("2026-10-03T00:00:00.000Z");
      expect(end).toBeNull();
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
      ])("reads %s as the next such day, today included", (text, date) => {
        expect(parseDateRange(text)).toEqual([`${date}T00:00:00.000Z`, null]);
      });

      it.each(["no date here", "", "10 Xyz 2026"])("falls back to the SGT date for %j", (text) => {
        expect(parseDateRange(text)).toEqual(["2026-12-20T00:00:00.000Z", null]);
      });
    });

    it("parses range with 'to' separator (audit round 2026-05-01)", () => {
      const [start, end] = parseDateRange("13 Feb 2026 to 30 Jun 2026");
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
