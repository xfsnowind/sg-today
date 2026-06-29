import { describe, it, expect } from "vitest";
import {
  parseOnePADate,
  parseOnePAEndDate,
  combineDateAndTime,
  parseRecurringWithMonthRange,
  handle,
  parseAmPm,
} from "../../../src/lib/handlers/onepa.js";

describe("onepa handler", () => {
  describe("parseOnePADate", () => {
    it("parses single date 'DD Mon YYYY'", () => {
      const result = parseOnePADate("15 Apr 2026");
      expect(result).toBeInstanceOf(Date);
      expect(result!.toISOString()).toBe("2026-04-15T00:00:00.000Z");
    });

    it("parses start date from range 'DD Mon YYYY - DD Mon YYYY'", () => {
      const result = parseOnePADate("01 Jan 2026 - 31 Dec 2026");
      expect(result).toBeInstanceOf(Date);
      expect(result!.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    });

    it("parses single-digit day", () => {
      const result = parseOnePADate("3 May 2026");
      expect(result).toBeInstanceOf(Date);
      expect(result!.toISOString()).toBe("2026-05-03T00:00:00.000Z");
    });

    it("handles en-dash in range", () => {
      const result = parseOnePADate("01 Jan 2026 \u2013 31 Dec 2026");
      expect(result).toBeInstanceOf(Date);
      expect(result!.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    });

    it("handles em-dash in range", () => {
      const result = parseOnePADate("01 Jan 2026 \u2014 31 Dec 2026");
      expect(result).toBeInstanceOf(Date);
      expect(result!.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    });

    it("returns null for empty string", () => {
      expect(parseOnePADate("")).toBeNull();
    });

    it("returns null for invalid input", () => {
      expect(parseOnePADate("no date here")).toBeNull();
    });

    it("returns null for unknown month", () => {
      expect(parseOnePADate("15 Xyz 2026")).toBeNull();
    });

    it("trims whitespace", () => {
      const result = parseOnePADate("  15 Apr 2026  ");
      expect(result).toBeInstanceOf(Date);
      expect(result!.toISOString()).toBe("2026-04-15T00:00:00.000Z");
    });

    it("handles all month abbreviations", () => {
      const months = [
        ["Jan", "01"],
        ["Feb", "02"],
        ["Mar", "03"],
        ["Apr", "04"],
        ["May", "05"],
        ["Jun", "06"],
        ["Jul", "07"],
        ["Aug", "08"],
        ["Sep", "09"],
        ["Oct", "10"],
        ["Nov", "11"],
        ["Dec", "12"],
      ];
      for (const [abbr, num] of months) {
        const result = parseOnePADate(`15 ${abbr} 2026`);
        expect(result).not.toBeNull();
        expect(result!.toISOString()).toBe(`2026-${num}-15T00:00:00.000Z`);
      }
    });
  });

  describe("parseOnePAEndDate", () => {
    it("extracts end date from range 'DD Mon YYYY - DD Mon YYYY'", () => {
      const result = parseOnePAEndDate("01 Jan 2026 - 31 Dec 2026");
      expect(result).toBeInstanceOf(Date);
      expect(result!.toISOString()).toBe("2026-12-31T00:00:00.000Z");
    });

    it("extracts end date from range with en-dash", () => {
      const result = parseOnePAEndDate("01 Jan 2026 \u2013 15 Jun 2026");
      expect(result).toBeInstanceOf(Date);
      expect(result!.toISOString()).toBe("2026-06-15T00:00:00.000Z");
    });

    it("extracts end date from range with em-dash", () => {
      const result = parseOnePAEndDate("01 Jan 2026 \u2014 15 Jun 2026");
      expect(result).toBeInstanceOf(Date);
      expect(result!.toISOString()).toBe("2026-06-15T00:00:00.000Z");
    });

    it("returns null for single date (no range)", () => {
      expect(parseOnePAEndDate("15 Apr 2026")).toBeNull();
    });

    it("returns null for empty string", () => {
      expect(parseOnePAEndDate("")).toBeNull();
    });

    it("returns null for invalid input", () => {
      expect(parseOnePAEndDate("no date here")).toBeNull();
    });

    it("returns null for unknown end month", () => {
      expect(parseOnePAEndDate("01 Jan 2026 - 15 Xyz 2026")).toBeNull();
    });

    it("handles single-digit end day", () => {
      const result = parseOnePAEndDate("01 Jan 2026 - 3 May 2026");
      expect(result).toBeInstanceOf(Date);
      expect(result!.toISOString()).toBe("2026-05-03T00:00:00.000Z");
    });
  });

  describe("combineDateAndTime", () => {
    const baseDate = new Date(Date.UTC(2026, 3, 15)); // April 15, 2026

    it("combines date with AM time", () => {
      const result = combineDateAndTime(baseDate, "9:30 AM");
      expect(result).toBe("2026-04-15T09:30:00+08:00");
    });

    it("combines date with PM time", () => {
      const result = combineDateAndTime(baseDate, "2:30 PM");
      expect(result).toBe("2026-04-15T14:30:00+08:00");
    });

    it("handles 12:00 PM (noon) correctly", () => {
      const result = combineDateAndTime(baseDate, "12:00 PM");
      expect(result).toBe("2026-04-15T12:00:00+08:00");
    });

    it("handles 12:00 AM (midnight) correctly", () => {
      const result = combineDateAndTime(baseDate, "12:00 AM");
      expect(result).toBe("2026-04-15T00:00:00+08:00");
    });

    it("handles 12:30 PM correctly", () => {
      const result = combineDateAndTime(baseDate, "12:30 PM");
      expect(result).toBe("2026-04-15T12:30:00+08:00");
    });

    it("handles 12:30 AM correctly", () => {
      const result = combineDateAndTime(baseDate, "12:30 AM");
      expect(result).toBe("2026-04-15T00:30:00+08:00");
    });

    it("uses only start time from range string 'HH:MM AM - HH:MM PM'", () => {
      const result = combineDateAndTime(baseDate, "9:30 AM - 5:30 PM");
      expect(result).toBe("2026-04-15T09:30:00+08:00");
    });

    it("handles lowercase am/pm", () => {
      const result = combineDateAndTime(baseDate, "9:30 am");
      expect(result).toBe("2026-04-15T09:30:00+08:00");
    });

    it("falls back to ISO string when time format is invalid", () => {
      const result = combineDateAndTime(baseDate, "invalid");
      expect(result).toBe(baseDate.toISOString());
    });

    it("falls back to ISO string for empty time string", () => {
      const result = combineDateAndTime(baseDate, "");
      expect(result).toBe(baseDate.toISOString());
    });

    it("handles 11:59 PM correctly", () => {
      const result = combineDateAndTime(baseDate, "11:59 PM");
      expect(result).toBe("2026-04-15T23:59:00+08:00");
    });

    it("handles 1:00 AM correctly", () => {
      const result = combineDateAndTime(baseDate, "1:00 AM");
      expect(result).toBe("2026-04-15T01:00:00+08:00");
    });
  });

  describe("parseOnePADate NaN branch", () => {
    it("returns null when Date.UTC produces NaN", () => {
      const origUTC = Date.UTC;
      Date.UTC = (() => NaN) as typeof Date.UTC;
      try {
        const result = parseOnePADate("15 Apr 2026");
        expect(result).toBeNull();
      } finally {
        Date.UTC = origUTC;
      }
    });
  });

  describe("parseOnePAEndDate NaN branch", () => {
    it("returns null when Date.UTC produces NaN", () => {
      const origUTC = Date.UTC;
      Date.UTC = (() => NaN) as typeof Date.UTC;
      try {
        const result = parseOnePAEndDate("01 Jan 2026 - 15 Apr 2026");
        expect(result).toBeNull();
      } finally {
        Date.UTC = origUTC;
      }
    });
  });

  describe("handle", () => {
    it("parses date range with time range", () => {
      const result = handle("01 Jan 2026 - 31 Dec 2026 9:00 AM - 5:00 PM");
      expect(result).toEqual({
        date: "2026-01-01",
        start: "09:00",
        endDate: "2026-12-31",
        end: "17:00",
      });
    });

    it("parses date range with start time only", () => {
      const result = handle("01 Jan 2026 - 31 Dec 2026 9:00 AM");
      expect(result).toEqual({
        date: "2026-01-01",
        start: "09:00",
        endDate: "2026-12-31",
        end: null,
      });
    });

    it("parses single date with time range", () => {
      const result = handle("15 Apr 2026 10:00 AM - 6:00 PM");
      expect(result).toEqual({
        date: "2026-04-15",
        start: "10:00",
        endDate: "2026-04-15",
        end: "18:00",
      });
    });

    it("parses single date with start time only", () => {
      const result = handle("15 Apr 2026 10:00 AM");
      expect(result).toEqual({
        date: "2026-04-15",
        start: "10:00",
        endDate: "2026-04-15",
        end: null,
      });
    });

    it("returns null for unparseable input", () => {
      expect(handle("no date here")).toBeNull();
    });

    it("returns null for empty string", () => {
      expect(handle("")).toBeNull();
    });

    it("handles full month names in range", () => {
      const result = handle("01 January 2026 - 31 December 2026 9:00 AM - 5:00 PM");
      expect(result).toEqual({
        date: "2026-01-01",
        start: "09:00",
        endDate: "2026-12-31",
        end: "17:00",
      });
    });

    it("handles full month name in single date", () => {
      const result = handle("15 April 2026 10:00 AM - 6:00 PM");
      expect(result).toEqual({
        date: "2026-04-15",
        start: "10:00",
        endDate: "2026-04-15",
        end: "18:00",
      });
    });

    it("returns null when start time cannot be parsed", () => {
      // The regex requires time after date; if date matches but time is invalid
      // the match itself fails or parseAmPm returns null
      expect(handle("15 Apr 2026 no-time")).toBeNull();
    });

    it("handles noon time correctly", () => {
      const result = handle("15 Apr 2026 12:00 PM - 1:00 PM");
      expect(result).toEqual({
        date: "2026-04-15",
        start: "12:00",
        endDate: "2026-04-15",
        end: "13:00",
      });
    });

    it("handles midnight time correctly", () => {
      const result = handle("15 Apr 2026 12:00 AM - 6:00 AM");
      expect(result).toEqual({
        date: "2026-04-15",
        start: "00:00",
        endDate: "2026-04-15",
        end: "06:00",
      });
    });

    it("returns null for range with unknown month in start", () => {
      expect(handle("01 Xyz 2026 - 31 Dec 2026 9:00 AM - 5:00 PM")).toBeNull();
    });

    it("returns null for range with unknown month in end", () => {
      expect(handle("01 Jan 2026 - 31 Xyz 2026 9:00 AM - 5:00 PM")).toBeNull();
    });

    it("returns null for range with unparseable start time", () => {
      expect(handle("01 Jan 2026 - 31 Dec 2026 invalid")).toBeNull();
    });

    it("returns null for single date with unknown month", () => {
      expect(handle("15 Xyz 2026 9:00 AM")).toBeNull();
    });

    it("returns null for single date with unparseable start time", () => {
      expect(handle("15 Apr 2026 badtime")).toBeNull();
    });
  });

  describe("parseRecurringWithMonthRange", () => {
    // Inject a fixed "now" so the next-Thursday search lands inside the range
    // regardless of wall-clock time. Without this, the test breaks any day
    // after the last in-range Thursday (e.g. running on 2026-06-29 would push
    // the cursor to Thu 2026-07-02 → outside the Apr-Jun window → null).
    const NOW_INSIDE_RANGE = new Date("2026-04-15T00:00:00+08:00");

    it("parses 'Every Thursday, April to June 2026 | 7:30 PM - 8:30 PM'", () => {
      const result = parseRecurringWithMonthRange(
        "Every Thursday, April to June 2026 | 7:30 PM - 8:30 PM",
        NOW_INSIDE_RANGE,
      );
      expect(result).not.toBeNull();
      expect(result!.start).toBe("19:30");
      expect(result!.end).toBe("20:30");
      // date should be a Thursday in Apr-Jun 2026
      const d = new Date(result!.date!);
      expect(d.getDay()).toBe(4); // Thursday
      expect(result!.endDate).toBe("2026-06-30");
    });

    it("parses 'Every Saturday, July to September 2026 | 10:00 AM - 11:00 AM'", () => {
      const result = parseRecurringWithMonthRange(
        "Every Saturday, July to September 2026 | 10:00 AM - 11:00 AM",
        new Date("2026-07-15T00:00:00+08:00"),
      );
      expect(result).not.toBeNull();
      expect(result!.start).toBe("10:00");
      expect(result!.end).toBe("11:00");
      const d = new Date(result!.date!);
      expect(d.getDay()).toBe(6); // Saturday
      expect(result!.endDate).toBe("2026-09-30");
    });

    it("returns null for non-matching text", () => {
      expect(parseRecurringWithMonthRange("02 Apr 2026 - 25 Jun 2026")).toBeNull();
    });

    it("returns null for unknown day name", () => {
      expect(
        parseRecurringWithMonthRange(
          "Every Funday, April to June 2026 | 7:30 PM - 8:30 PM",
          NOW_INSIDE_RANGE,
        ),
      ).toBeNull();
    });

    it("returns null for unknown month", () => {
      expect(
        parseRecurringWithMonthRange(
          "Every Thursday, Smarch to June 2026 | 7:30 PM - 8:30 PM",
          NOW_INSIDE_RANGE,
        ),
      ).toBeNull();
    });

    it("returns null when range is entirely in the past", () => {
      const result = parseRecurringWithMonthRange(
        "Every Thursday, January to February 2020 | 7:30 PM - 8:30 PM",
        NOW_INSIDE_RANGE,
      );
      expect(result).toBeNull();
    });

    it("returns null when 'now' is past the range (regression for 2026-06-29 flake)", () => {
      // The bug we saw: running on Mon 2026-06-29 with range Apr-Jun 2026 sent
      // the cursor to Thu 2026-07-02 (> rangeEnd 2026-06-30). Asserting that
      // shape explicitly so a future refactor that "fixes" it by ignoring the
      // out-of-range cursor reads as an intentional spec change.
      const result = parseRecurringWithMonthRange(
        "Every Thursday, April to June 2026 | 7:30 PM - 8:30 PM",
        new Date("2026-06-29T00:00:00+08:00"),
      );
      expect(result).toBeNull();
    });
  });

  describe("parseAmPm", () => {
    it("parses AM time correctly", () => {
      expect(parseAmPm("9:30 AM")).toBe("09:30");
    });

    it("parses PM time correctly", () => {
      expect(parseAmPm("2:30 PM")).toBe("14:30");
    });

    it("handles 12:00 PM (noon)", () => {
      expect(parseAmPm("12:00 PM")).toBe("12:00");
    });

    it("handles 12:00 AM (midnight)", () => {
      expect(parseAmPm("12:00 AM")).toBe("00:00");
    });

    it("handles 12:30 AM correctly", () => {
      expect(parseAmPm("12:30 AM")).toBe("00:30");
    });

    it("handles 12:45 PM correctly", () => {
      expect(parseAmPm("12:45 PM")).toBe("12:45");
    });

    it("handles lowercase am/pm", () => {
      expect(parseAmPm("9:30 am")).toBe("09:30");
      expect(parseAmPm("2:30 pm")).toBe("14:30");
    });

    it("handles 11:59 PM", () => {
      expect(parseAmPm("11:59 PM")).toBe("23:59");
    });

    it("handles 1:00 AM", () => {
      expect(parseAmPm("1:00 AM")).toBe("01:00");
    });

    it("returns null for invalid input", () => {
      expect(parseAmPm("invalid")).toBeNull();
    });

    it("returns null for empty string", () => {
      expect(parseAmPm("")).toBeNull();
    });

    it("returns null for time without AM/PM", () => {
      expect(parseAmPm("14:30")).toBeNull();
    });

    it("trims whitespace", () => {
      expect(parseAmPm("  9:30 AM  ")).toBe("09:30");
    });

    it("handles single-digit hour", () => {
      expect(parseAmPm("5:00 PM")).toBe("17:00");
    });

    it("handles double-digit hour", () => {
      expect(parseAmPm("10:15 AM")).toBe("10:15");
    });
  });
});
