import { describe, it, expect } from "vitest";
import {
  MONTH_MAP,
  MONTH_RE,
  parseDayMonthYear,
  parseTimeToHHMM,
  parseTimeRange,
  parseISODateTime,
  parseDateRangeString,
  ymd,
  ymdIfReal,
} from "../../src/lib/dates/date-utils.js";

describe("MONTH_MAP", () => {
  it("maps jan to 0 and dec to 11", () => {
    expect(MONTH_MAP.jan).toBe(0);
    expect(MONTH_MAP.dec).toBe(11);
  });

  it("has all 12 months", () => {
    expect(Object.keys(MONTH_MAP)).toHaveLength(12);
  });

  it("gives the names a regex can look for", () => {
    expect(MONTH_RE).toBe("jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec");
  });
});

describe("ymd", () => {
  it("counts the month from 0 and pads both parts", () => {
    expect(ymd(2027, 0, 5)).toBe("2027-01-05");
    expect(ymd(2026, 11, 31)).toBe("2026-12-31");
  });

  it("writes a day the calendar does not have, where ymdIfReal gives null", () => {
    expect(ymd(2027, 1, 29)).toBe("2027-02-29");
    expect(ymdIfReal(2027, 1, 29)).toBeNull();
    expect(ymdIfReal(2028, 1, 29)).toBe("2028-02-29");
  });
});

describe("parseDayMonthYear", () => {
  it("parses '5 Apr 2026'", () => {
    expect(parseDayMonthYear("5 Apr 2026")).toBe("2026-04-05T00:00:00.000Z");
  });

  it("parses 'Wed, 30 Nov 2022'", () => {
    expect(parseDayMonthYear("Wed, 30 Nov 2022")).toBe("2022-11-30T00:00:00.000Z");
  });

  it("strips day-of-week prefix", () => {
    expect(parseDayMonthYear("Sat, 1 Mar 2026")).toBe("2026-03-01T00:00:00.000Z");
  });

  it("returns null for empty string", () => {
    expect(parseDayMonthYear("")).toBeNull();
  });

  it("returns null for invalid month", () => {
    expect(parseDayMonthYear("5 Xyz 2026")).toBeNull();
  });

  it("returns null when Date.UTC produces NaN", () => {
    const origUTC = Date.UTC;
    Date.UTC = (() => NaN) as typeof Date.UTC;
    try {
      const result = parseDayMonthYear("5 Apr 2026");
      expect(result).toBeNull();
    } finally {
      Date.UTC = origUTC;
    }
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
  it("returns null for no time", () => {
    expect(parseTimeToHHMM("hello")).toBeNull();
  });
});

describe("parseTimeRange", () => {
  it("parses '8PM to 10.30PM'", () => {
    expect(parseTimeRange("8PM to 10.30PM")).toEqual({ start: "20:00", end: "22:30" });
  });
  it("parses '11AM - 6PM'", () => {
    expect(parseTimeRange("11AM - 6PM")).toEqual({ start: "11:00", end: "18:00" });
  });
  it("returns null for single time", () => {
    expect(parseTimeRange("8PM")).toBeNull();
  });
  it("returns null for same start and end", () => {
    expect(parseTimeRange("8PM to 8PM")).toBeNull();
  });
});

describe("parseISODateTime", () => {
  it("parses full ISO datetime with SGT timezone", () => {
    const result = parseISODateTime("2026-04-18T13:00:00+08:00");
    expect(result).toEqual({ date: "2026-04-18", start: "13:00", endDate: null, end: null });
  });

  it("parses ISO datetime without timezone", () => {
    const result = parseISODateTime("2026-04-18T13:00:00");
    expect(result).toEqual({ date: "2026-04-18", start: "13:00", endDate: null, end: null });
  });

  it("parses ISO datetime with space separator", () => {
    const result = parseISODateTime("2026-04-18 13:00:00");
    expect(result).toEqual({ date: "2026-04-18", start: "13:00", endDate: null, end: null });
  });

  it("parses date-only ISO format", () => {
    const result = parseISODateTime("2026-04-18");
    expect(result).toEqual({ date: "2026-04-18", start: null, endDate: null, end: null });
  });

  it("returns null for non-ISO text", () => {
    expect(parseISODateTime("Every Thursday")).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(parseISODateTime("")).toBeNull();
  });

  it("parses ISO with Z timezone", () => {
    // UTC 05:00 = SGT 13:00
    expect(parseISODateTime("2026-04-18T05:00:00Z")).toEqual({
      date: "2026-04-18",
      start: "13:00",
      endDate: null,
      end: null,
    });
  });

  it("converts non-SGT timezone to SGT", () => {
    const result = parseISODateTime("2026-04-18T05:00:00+00:00");
    expect(result).not.toBeNull();
    // UTC+0 05:00 = SGT 13:00
    expect(result!.start).toBe("13:00");
  });

  it("reads 16:00 UTC as 00:00 of the next SGT day", () => {
    expect(parseISODateTime("2026-12-31T15:59:59Z")).toMatchObject({
      date: "2026-12-31",
      start: "23:59",
    });
    expect(parseISODateTime("2026-12-31T16:00:00Z")).toMatchObject({
      date: "2027-01-01",
      start: "00:00",
    });
    expect(parseISODateTime("2026-12-31T21:30:00+05:30")).toMatchObject({
      date: "2027-01-01",
      start: "00:00",
    });
  });

  it("rolls a day that is not on the calendar into the next month", () => {
    expect(parseISODateTime("2026-02-30T10:00:00Z")).toMatchObject({
      date: "2026-03-02",
      start: "18:00",
    });
  });

  it("handles whitespace", () => {
    const result = parseISODateTime("  2026-04-18T13:00:00  ");
    expect(result).toEqual({ date: "2026-04-18", start: "13:00", endDate: null, end: null });
  });

  it("falls back to raw date/time when non-SGT timezone produces invalid date", () => {
    // Regex matches but Date("9999-99-99T99:99:99+00:00") is Invalid Date (NaN)
    const result = parseISODateTime("9999-99-99T99:99:99+00:00");
    // When isNaN branch is hit, it falls through to return raw date/start
    expect(result).not.toBeNull();
    expect(result!.date).toBe("9999-99-99");
    expect(result!.start).toBe("99:99");
  });
});

describe("parseDateRangeString", () => {
  it("parses full date range DD Mon YYYY - DD Mon YYYY", () => {
    const [start, end] = parseDateRangeString("1 Apr 2026 - 30 Jun 2026");
    expect(start).toBe("2026-04-01T00:00:00.000Z");
    expect(end).toBe("2026-06-30T00:00:00.000Z");
  });

  it("parses range without year on start: DD Mon - DD Mon YYYY", () => {
    const [start, end] = parseDateRangeString("15 Mar - 30 Apr 2026");
    expect(start).toBe("2026-03-15T00:00:00.000Z");
    expect(end).toBe("2026-04-30T00:00:00.000Z");
  });

  it("parses same-month range: DD - DD Mon YYYY", () => {
    const [start, end] = parseDateRangeString("1 - 15 Apr 2026");
    expect(start).toBe("2026-04-01T00:00:00.000Z");
    expect(end).toBe("2026-04-15T00:00:00.000Z");
  });

  it("parses single date: DD Mon YYYY", () => {
    const [start, end] = parseDateRangeString("15 Apr 2026");
    expect(start).toBe("2026-04-15T00:00:00.000Z");
    expect(end).toBeNull();
  });

  it("parses US-format date: Month DD, YYYY", () => {
    const [start, end] = parseDateRangeString("April 15, 2026");
    expect(start).toBe("2026-04-15T00:00:00.000Z");
    expect(end).toBeNull();
  });

  it("falls back to today for unparseable text", () => {
    const [start, end] = parseDateRangeString("TBA");
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    expect(start).toBe(today.toISOString());
    expect(end).toBeNull();
  });

  it("handles en-dash and em-dash", () => {
    const [start, end] = parseDateRangeString("1 Apr 2026 \u2013 30 Jun 2026");
    expect(start).toBe("2026-04-01T00:00:00.000Z");
    expect(end).toBe("2026-06-30T00:00:00.000Z");
  });

  it("parses full month name", () => {
    const [start, end] = parseDateRangeString("15 September 2026");
    expect(start).toBe("2026-09-15T00:00:00.000Z");
    expect(end).toBeNull();
  });
});
