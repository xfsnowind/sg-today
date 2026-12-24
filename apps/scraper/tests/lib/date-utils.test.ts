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
    expect(parseTimeToHHMM("no time here")).toBeNull();
  });
  it("parses '6.30PM'", () => {
    expect(parseTimeToHHMM("6.30PM")).toBe("18:30");
  });
  it("parses '4.15PM'", () => {
    expect(parseTimeToHHMM("4.15PM")).toBe("16:15");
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
  it("returns null for single time", () => {
    expect(parseTimeRange("8PM")).toBeNull();
  });
  it("returns null for same start and end", () => {
    expect(parseTimeRange("8PM to 8PM")).toBeNull();
  });
  it("parses '9.00am - 9.00pm'", () => {
    expect(parseTimeRange("9.00am - 9.00pm")).toEqual({ start: "09:00", end: "21:00" });
  });
  it("parses '2pm to 7pm'", () => {
    expect(parseTimeRange("2pm to 7pm")).toEqual({ start: "14:00", end: "19:00" });
  });
  it("returns null for no time", () => {
    expect(parseTimeRange("no time info")).toBeNull();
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

/**
 * `parseISODateTime` must accept MILLISECONDS, because that is the shape three
 * sources actually emit — and rejecting it sent 453 events to DeepSeek to be
 * told the date that was already sitting in the string.
 *
 * Measured 2026-09-06 by running the real `extractDateTime` chain over all
 * 11,998 rows carrying `raw_date_text`: 548 (4.6%) fall through every layer to
 * the DeepSeek backstop, and **453 of those 548 (82.7%)** are a complete ISO
 * timestamp:
 *
 *   luma:262  esplanade:102  natgallery:89
 *   "2026-10-25T11:00:00.000Z"   "2026-04-16T10:00:00.000+08:00"
 *
 * The regex made seconds optional (`(?::\d{2})?`) but never allowed the
 * fractional part, so `...:00.000Z` failed to match, `parseISODateTime`
 * returned null, and Layer 0 — the cheapest, most reliable layer in the whole
 * chain — handed the work to a paid LLM call. DeepSeek answered these
 * correctly (12/12 in a live probe, confidence 100), which is exactly why the
 * defect was invisible: the dates were right, only the bill and the latency
 * were wrong.
 *
 * A local parser is strictly better here than a correct LLM answer: no cost, no
 * network, no confidence gate, and no dependence on a provider's reasoning
 * budget. This is also the fix that makes the "should date calls disable
 * thinking?" question mostly moot — it removes 83% of the calls rather than
 * making each one cheaper.
 */
describe("parseISODateTime — fractional seconds", () => {
  it("parses the UTC millisecond form luma and esplanade emit", () => {
    // 11:00 UTC = 19:00 SGT, same calendar day.
    expect(parseISODateTime("2026-10-25T11:00:00.000Z")).toEqual({
      date: "2026-10-25",
      start: "19:00",
      endDate: null,
      end: null,
    });
  });

  it("parses the +08:00 millisecond form natgallery emits", () => {
    // Already SGT — the offset branch must not shift it.
    expect(parseISODateTime("2026-04-16T10:00:00.000+08:00")).toEqual({
      date: "2026-04-16",
      start: "10:00",
      endDate: null,
      end: null,
    });
  });

  it("crosses the date boundary correctly when UTC and SGT differ", () => {
    // 2026-08-21 17:00 UTC = 2026-08-22 01:00 SGT. Getting this wrong would
    // file the event on the previous day, which is the failure mode the
    // sgt-time wrapper exists to prevent.
    expect(parseISODateTime("2026-08-21T17:00:00.000Z")).toEqual({
      date: "2026-08-22",
      start: "01:00",
      endDate: null,
      end: null,
    });
  });

  it("accepts any fractional precision, not just three digits", () => {
    // Nothing guarantees millisecond precision specifically; a source could
    // emit 1, 6, or 9 digits and the parser must not care.
    for (const frac of [".0", ".00", ".000", ".123456", ".123456789"]) {
      expect(parseISODateTime(`2026-10-25T11:00:00${frac}Z`)).toEqual({
        date: "2026-10-25",
        start: "19:00",
        endDate: null,
        end: null,
      });
    }
  });

  it("still handles a space and no seconds", () => {
    // Regression guard: like the forms above without a fraction, this one reached
    // Layer 0 before the change.
    expect(parseISODateTime("2026-09-06 14:30")).toEqual({
      date: "2026-09-06",
      start: "14:30",
      endDate: null,
      end: null,
    });
  });

  it("still rejects text that is not an ISO timestamp", () => {
    // The parser must stay a NARROW Layer 0. Anything it accepts skips the DB
    // rules, the shared parsers and the source handler entirely, so a
    // permissive match here silently overrides logic that exists because a real
    // event tripped over it.
    for (const bad of [
      "2 May • 10:00am •",
      "11 May – 7 Jun 2026",
      "3, 9, 23 May • 04:00pm •",
      "Multiple dates",
    ]) {
      expect(parseISODateTime(bad)).toBeNull();
    }
  });

  it("does NOT range-check the numbers — documented, pre-existing", () => {
    // `2026-13-45` (month 13, day 45) is accepted, and was accepted before the
    // fractional-seconds fix too — the pattern has never validated ranges, it
    // only matches shape. Pinned as the current contract rather than silently
    // changed: tightening it would be a MODIFY of Layer 0, which short-circuits
    // the DB rules, the shared parsers and the source handler, so a stricter
    // match changes which layer owns a string. Downstream, `clampHHMM` in
    // date-handler.ts bounds the hour and Postgres rejects an impossible date,
    // so the blast radius today is a failed row rather than a wrong one.
    expect(parseISODateTime("2026-13-45T99:99:99.000Z")).not.toBeNull();
  });

  it("gives no four-digit year for the 0001-01-01 of an unset date", () => {
    expect(parseISODateTime("0001-01-01T00:00:00Z")?.date).not.toMatch(/^\d{4}-/);
  });
});
