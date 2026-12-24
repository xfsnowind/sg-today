/**
 * Tests for sgt-time.ts — the Luxon wrapper introduced in roadmap I1.
 *
 * These tests document the invariants the rest of the migration relies on,
 * especially the "T16:00:00Z artefact" pattern that bit sportshub: reading
 * a SGT-midnight calendar date via UTC hours used to shift the date back
 * one day; with Luxon's zoned DateTime that bug class is eliminated.
 */

import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import {
  addDays,
  dayDiff,
  fromISO,
  fromSGTWallClock,
  sgtDate,
  sgtDateParts,
  SGT,
  sgtMidnightMs,
  toUtcIso,
  weekdayOf,
} from "../../src/lib/dates/sgt-time.js";

describe("fromSGTWallClock", () => {
  it("parses an ISO without offset as SGT wall-clock (hour preserved)", () => {
    const d = fromSGTWallClock("2026-06-21T19:00");
    expect(d.zoneName).toBe(SGT);
    expect(d.hour).toBe(19);
    expect(d.minute).toBe(0);
  });

  it("converts SGT 19:00 to UTC 11:00 via toISO()", () => {
    const d = fromSGTWallClock("2026-06-21T19:00");
    expect(d.toUTC().toISO()).toBe("2026-06-21T11:00:00.000Z");
  });

  it("treats a date-only string as SGT midnight (hour=0)", () => {
    const d = fromSGTWallClock("2026-06-21");
    expect(d.zoneName).toBe(SGT);
    expect(d.hour).toBe(0);
    expect(d.minute).toBe(0);
  });

  it("SGT midnight converts to UTC 16:00 of the previous day (the sportshub T16:00 pattern)", () => {
    // This is exactly the input shape that produced the original bug: a
    // calendar date with no time, treated as SGT wall-clock midnight, then
    // serialised to UTC for DB storage. The result IS on the previous UTC
    // calendar day — Luxon preserves the SGT identity even after the UTC
    // conversion, so callers asking for SGT date parts still see 2026-06-21.
    const d = fromSGTWallClock("2026-06-21T00:00");
    expect(toUtcIso(d)).toBe("2026-06-20T16:00:00.000Z");
  });
});

describe("fromISO", () => {
  it("preserves an explicit +08:00 offset in the parsed DateTime", () => {
    const d = fromISO("2026-06-21T19:00:00+08:00");
    expect(d.hour).toBe(19);
    expect(d.offset).toBe(8 * 60); // minutes east of UTC
  });

  it("parses a Z suffix as UTC", () => {
    const d = fromISO("2026-06-21T11:00:00.000Z");
    expect(d.zoneName).toBe("UTC");
    expect(d.hour).toBe(11);
  });

  it("round-trips +08:00 input back to a Z-suffix UTC string", () => {
    const d = fromISO("2026-06-21T19:00:00+08:00");
    expect(toUtcIso(d)).toBe("2026-06-21T11:00:00.000Z");
  });
});

describe("toUtcIso", () => {
  it("emits the `Z` suffix shape upsertEvents expects", () => {
    const d = DateTime.fromObject({ year: 2026, month: 6, day: 21, hour: 11 }, { zone: "UTC" });
    expect(toUtcIso(d)).toBe("2026-06-21T11:00:00.000Z");
  });
});

describe("sgtDate", () => {
  it("is the SGT day of an instant whose UTC day is the day before", () => {
    expect(sgtDate("2027-01-08T23:00:00.000Z")).toBe("2027-01-09"); // 07:00 SGT
    expect(sgtDate("2027-01-08T16:00:00.000Z")).toBe("2027-01-09"); // SGT midnight
    expect(sgtDate("2027-01-09T00:00:00+08:00")).toBe("2027-01-09");
  });

  it("is the same day as the UTC date from 08:00 SGT on", () => {
    expect(sgtDate("2027-01-09T00:00:00.000Z")).toBe("2027-01-09");
    expect(sgtDate("2027-01-09T15:59:00.000Z")).toBe("2027-01-09");
  });

  it("throws on a string that is not an ISO instant", () => {
    expect(() => sgtDate("not a date")).toThrow(RangeError);
  });
});

describe("sgtDateParts", () => {
  it("returns SGT calendar parts when the input is already SGT", () => {
    const d = fromSGTWallClock("2026-06-21T19:00");
    expect(sgtDateParts(d)).toEqual({ yyyy: "2026", mm: "06", dd: "21" });
  });

  it("returns SGT calendar parts when the input is a UTC instant whose SGT day differs", () => {
    // UTC 16:00 = SGT midnight of the NEXT calendar day. The previous
    // Intl.DateTimeFormat("en-CA") call did the right thing here too, but
    // a naive `.getUTCDate()` would return 21 instead of 22 — this test
    // pins the correct behaviour into the Luxon wrapper.
    const d = fromISO("2026-06-21T16:00:00Z");
    expect(sgtDateParts(d)).toEqual({ yyyy: "2026", mm: "06", dd: "22" });
  });

  it("returns SGT calendar parts when the input is an SGT-midnight literal", () => {
    // The other half of the same pattern: a `+08:00` literal at midnight
    // belongs to its SGT calendar day, not the UTC day (which is 16:00 of
    // the day before). With Luxon, this just works.
    const d = fromISO("2026-06-21T00:00:00+08:00");
    expect(sgtDateParts(d)).toEqual({ yyyy: "2026", mm: "06", dd: "21" });
  });

  it("handles an SGT-midnight literal that crosses UTC date boundaries", () => {
    // Edge case: SGT midnight on the 1st of the month — UTC is 16:00 of
    // the LAST day of the previous month. The SGT date parts must still
    // return the 1st of the new month, not the 30th/31st of the prior one.
    const d = fromISO("2026-07-01T00:00:00+08:00");
    expect(sgtDateParts(d)).toEqual({ yyyy: "2026", mm: "07", dd: "01" });
  });
});

describe("arithmetic on SGT days", () => {
  it("adds days across a month, a year and a leap day", () => {
    expect(addDays("2026-10-30", 1)).toBe("2026-10-31");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2026-12-23", 0)).toBe("2026-12-23");
  });

  it("numbers the weekdays from Sunday = 0", () => {
    // 2026-12-20 is a Sunday.
    expect([0, 1, 2, 3, 4, 5, 6].map((n) => weekdayOf(addDays("2026-12-20", n)))).toEqual([
      0, 1, 2, 3, 4, 5, 6,
    ]);
  });

  it("starts a day at 16:00 UTC of the day before", () => {
    expect(new Date(sgtMidnightMs("2026-12-23")).toISOString()).toBe("2026-12-22T16:00:00.000Z");
  });

  it("counts whole days, negative when the first is earlier", () => {
    expect(dayDiff("2027-01-02", "2026-12-30")).toBe(3);
    expect(dayDiff("2026-12-30", "2027-01-02")).toBe(-3);
  });

  it.each(["", "soon", "2026-13-01"])("does not turn %j into a day", (day) => {
    expect(() => addDays(day, 1)).toThrow(RangeError);
    expect(weekdayOf(day)).toBeNaN();
    expect(sgtMidnightMs(day)).toBeNaN();
    expect(dayDiff(day, "2026-12-23")).toBeNaN();
  });
});
