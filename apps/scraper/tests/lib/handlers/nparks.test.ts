import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseDateRange, handle } from "../../../src/lib/handlers/nparks.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../../src/lib/health/structure-warnings.js";

describe("nparks handler", () => {
  describe("parseDateRange", () => {
    it("parses 'DD Mon YYYY - DD Mon YYYY' range", () => {
      const [start, end] = parseDateRange("10 Jan 2026 - 20 Feb 2026")!;
      expect(start).toBe("2026-01-10T00:00:00.000Z");
      expect(end).toBe("2026-02-20T00:00:00.000Z");
    });

    it("parses range with en-dash separator", () => {
      const [start, end] = parseDateRange("1 Mar 2026 \u2013 15 Apr 2026")!;
      expect(start).toBe("2026-03-01T00:00:00.000Z");
      expect(end).toBe("2026-04-15T00:00:00.000Z");
    });

    it("parses range with em-dash separator", () => {
      const [start, end] = parseDateRange("5 Jun 2026 \u2014 30 Jun 2026")!;
      expect(start).toBe("2026-06-05T00:00:00.000Z");
      expect(end).toBe("2026-06-30T00:00:00.000Z");
    });

    it("parses range spanning years", () => {
      const [start, end] = parseDateRange("25 Dec 2025 - 5 Jan 2026")!;
      expect(start).toBe("2025-12-25T00:00:00.000Z");
      expect(end).toBe("2026-01-05T00:00:00.000Z");
    });

    it("parses range with extra whitespace", () => {
      const [start, end] = parseDateRange("  10  Jan  2026  -  20  Feb  2026  ")!;
      expect(start).toBe("2026-01-10T00:00:00.000Z");
      expect(end).toBe("2026-02-20T00:00:00.000Z");
    });

    it("parses single date 'DD Mon YYYY'", () => {
      const [start, end] = parseDateRange("15 May 2026")!;
      expect(start).toBe("2026-05-15T00:00:00.000Z");
      expect(end).toBeNull();
    });

    it("parses single date with leading single digit", () => {
      const [start, end] = parseDateRange("3 Oct 2026")!;
      expect(start).toBe("2026-10-03T00:00:00.000Z");
      expect(end).toBeNull();
    });

    // #271: these returned today's UTC date, which a caller could not tell
    // from a card that starts today.
    it("reads no date from invalid input", () => {
      expect(parseDateRange("no date here")).toBeNull();
    });

    it("reads no date from an empty string", () => {
      expect(parseDateRange("")).toBeNull();
    });

    it("reads no date from an unknown month abbreviation", () => {
      expect(parseDateRange("10 Xyz 2026")).toBeNull();
    });

    it("handles case-insensitive month abbreviations", () => {
      const [start, end] = parseDateRange("10 JAN 2026 - 20 FEB 2026")!;
      expect(start).toBe("2026-01-10T00:00:00.000Z");
      expect(end).toBe("2026-02-20T00:00:00.000Z");
    });
  });

  describe("handle", () => {
    it("extracts date and time range", () => {
      const result = handle("15 May 2026 09:00AM - 05:00PM");
      expect(result).toEqual({
        date: "2026-05-15",
        start: "09:00",
        endDate: "2026-05-15",
        end: "17:00",
      });
    });

    it("handles time range with spaces around AM/PM", () => {
      const result = handle("15 May 2026 9AM - 4PM");
      expect(result).toEqual({
        date: "2026-05-15",
        start: "09:00",
        endDate: "2026-05-15",
        end: "16:00",
      });
    });

    it("handles 12PM correctly (noon)", () => {
      const result = handle("15 May 2026 12:00PM - 1:00PM");
      expect(result).toEqual({
        date: "2026-05-15",
        start: "12:00",
        endDate: "2026-05-15",
        end: "13:00",
      });
    });

    it("handles 12AM correctly (midnight)", () => {
      const result = handle("15 May 2026 12:00AM - 6:00AM");
      expect(result).toEqual({
        date: "2026-05-15",
        start: "00:00",
        endDate: "2026-05-15",
        end: "06:00",
      });
    });

    it("returns date-only result when no time range found", () => {
      const result = handle("15 May 2026");
      expect(result).toEqual({
        date: "2026-05-15",
        start: null,
        endDate: "2026-05-15",
        end: null,
      });
    });

    it("uses start date from range for date field and preserves range end date", () => {
      const result = handle("10 Jan 2026 - 20 Feb 2026 09:00AM - 05:00PM");
      expect(result).toEqual({
        date: "2026-01-10",
        start: "09:00",
        endDate: "2026-02-20",
        end: "17:00",
      });
    });

    // #271: at the 03:00 SGT scrape the UTC date is still yesterday, and a run
    // that started on it came back as null, the "no date read" answer.
    it("reads a run that started yesterday at the 03:00 SGT scrape", () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-19T19:00:00Z") });
      try {
        expect(handle("Sat, 19 Dec 2026 - Sun, 31 Jan 2027 10:30AM - 12:00PM")).toEqual({
          date: "2026-12-19",
          start: "10:30",
          endDate: "2027-01-31",
          end: "12:00",
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns null when date falls back to today (no parseable date)", () => {
      const result = handle("some random text with no date");
      expect(result).toBeNull();
    });

    it("returns null for empty string (falls back to today)", () => {
      const result = handle("");
      expect(result).toBeNull();
    });

    it("handles time with en-dash separator", () => {
      const result = handle("15 May 2026 09:00AM \u2013 05:00PM");
      expect(result).toEqual({
        date: "2026-05-15",
        start: "09:00",
        endDate: "2026-05-15",
        end: "17:00",
      });
    });

    it("returns null start/end when time portion doesn't match AM/PM pattern", () => {
      // Date is valid but time is not in AM/PM format — timeMatch is null
      // so parseAmPm is never called and start/end are null
      const result = handle("15 May 2026 14:00 - 17:00");
      expect(result).not.toBeNull();
      expect(result!.date).toBe("2026-05-15");
      expect(result!.start).toBeNull();
      expect(result!.end).toBeNull();
    });

    it("preserves multi-month range end date", () => {
      const r = handle("Sat, 14 Mar 2026 - Sun, 15 Nov 2026 09:00AM - 06:00PM");
      expect(r).toEqual({
        date: "2026-03-14",
        start: "09:00",
        endDate: "2026-11-15",
        end: "18:00",
      });
    });

    it("falls back to single day when no range", () => {
      const r = handle("Sat, 20 Jun 2026 10:00AM - 11:30AM");
      expect(r).toEqual({
        date: "2026-06-20",
        start: "10:00",
        endDate: "2026-06-20",
        end: "11:30",
      });
    });
  });
});

/** #598: a day the calendar does not have rolled over into the next month: "31 Feb 2027" was 3 Mar. */
describe("nparks: a day that is not on the calendar", () => {
  beforeEach(() => resetStructureWarnings());

  function read(text: string) {
    const days = parseDateRange(text, "Heritage Walk");
    return {
      days: days && days.map((d) => d && d.slice(0, 10)),
      named: drainStructureWarnings().map((w) => {
        expect(w).toMatchObject({
          source: "nparks",
          sample: `Heritage Walk: ${text}`,
          kind: "unwritten",
        });
        return w.detail.replace(" is not on the calendar, so", ":");
      }),
    };
  }

  it.each([
    ["Sun, 31 Feb 2027 09:00AM - 10:00AM", "31 Feb 2027"],
    ["Sat, 00 May 2027", "0 May 2027"],
    // Not 5 Mar, the only day in it that exists: that is the end.
    ["Tue, 30 Feb 2027 - Fri, 05 Mar 2027 09:00AM - 10:00AM", "30 Feb 2027"],
    ["Mon, 01 Mar 2027 - Tue, 32 Jun 2027", "32 Jun 2027"],
  ])("reads no date from '%s'", (text, day) => {
    expect(read(text)).toEqual({ days: null, named: [`"${day}": no date was read from it`] });
  });

  it("ends a range on the last day of a month that lacks its last day", () => {
    expect(read("Mon, 01 Mar 2027 - Sat, 31 Apr 2027 09:00AM - 06:00PM")).toEqual({
      days: ["2027-03-01", "2027-04-30"],
      named: ['"31 Apr 2027": the event ends on 2027-04-30'],
    });
  });

  it("reads 29 Feb of a leap year, and names nothing", () => {
    expect(read("Tue, 29 Feb 2028")).toEqual({ days: ["2028-02-29", null], named: [] });
    expect(read("Tue, 01 Feb 2028 - Tue, 29 Feb 2028").days).toEqual(["2028-02-01", "2028-02-29"]);
  });

  // Null would hand the text to the shared parser: it reads "Wed, 31 Feb 2027
  // 09:00AM" as every Wednesday, and a range's last day as its start.
  it("gives the pipeline no date, and nothing to look for one in", () => {
    const noDate = { date: null, start: null, endDate: null, end: null };
    for (const text of [
      "Wed, 31 Feb 2027 09:00AM - 10:00AM",
      "Tue, 30 Feb 2027 - Fri, 05 Mar 2027 09:00AM - 10:00AM",
    ]) {
      expect(handle(text)).toEqual(noDate);
    }
    // Still null for a text this parser does not know.
    expect(handle("16 June 2027")).toBeNull();
    expect(drainStructureWarnings()).toEqual([]);
  });
});
