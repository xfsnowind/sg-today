import { describe, expect, it } from "vitest";
import {
  formatSgtDayShort,
  formatSgtIso,
  formatSgtShort,
  isEventOver,
  isSGTMidnight,
  isValidIsoDay,
  parseDayRange,
  sgtParts,
  startOfSgtDay,
} from "@sg-today/types";

// packages/types has no test run of its own. The rest of time.ts is covered by
// the callers' tests.

const ms = (iso: string) => Date.parse(iso);

describe("formatSgtShort", () => {
  it("renders the slot in SGT, not UTC", () => {
    // Workers have no tz database, so the offset is applied by hand — a bug here
    // would put the wrong time in every alert.
    expect(formatSgtShort(1_788_134_400_000)).toBe("Mon 31 Aug 08:00");
  });

  it("handles a 17:30 slot and a month boundary", () => {
    expect(formatSgtShort(1_788_514_200_000)).toBe("Fri 4 Sep 17:30");
  });

  it("changes the day, the month and the year at 16:00 UTC", () => {
    expect(formatSgtShort(ms("2026-12-31T15:59:59.999Z"))).toBe("Thu 31 Dec 23:59");
    expect(formatSgtShort(ms("2026-12-31T16:00:00Z"))).toBe("Fri 1 Jan 00:00");
    expect(formatSgtDayShort(ms("2026-12-31T16:00:00Z"))).toBe("Fri 1 Jan");
  });
});

describe("sgtParts", () => {
  it("reads the weekday and the clock in SGT", () => {
    // Saturday 15:59:58 UTC is still Saturday in Singapore, two seconds later is Sunday.
    expect(sgtParts(ms("2026-12-26T15:59:58Z"))).toEqual({
      weekday: 6,
      hour: 23,
      minute: 59,
      second: 58,
    });
    expect(sgtParts(ms("2026-12-26T16:00:00Z"))).toEqual({
      weekday: 0,
      hour: 0,
      minute: 0,
      second: 0,
    });
  });
});

describe("startOfSgtDay", () => {
  it("is the last 16:00 UTC at or before the instant", () => {
    const start = (iso: string) => startOfSgtDay(new Date(iso)).toISOString();
    expect(start("2026-12-26T15:59:59.999Z")).toBe("2026-12-25T16:00:00.000Z");
    expect(start("2026-12-26T16:00:00.000Z")).toBe("2026-12-26T16:00:00.000Z");
    expect(start("2026-12-27T00:00:00.000Z")).toBe("2026-12-26T16:00:00.000Z"); // 08:00 SGT
  });

  it("gives an invalid date for an invalid date", () => {
    expect(startOfSgtDay(new Date("not-a-date")).getTime()).toBeNaN();
  });
});

describe("formatSgtIso", () => {
  it("writes the day and the time with the SGT offset", () => {
    expect(formatSgtIso("2026-12-26", "19:30")).toBe("2026-12-26T19:30:00+08:00");
  });

  it("is midnight without a time", () => {
    expect(formatSgtIso("2026-12-26", null)).toBe("2026-12-26T00:00:00+08:00");
  });
});

describe("isValidIsoDay", () => {
  it("takes a real calendar day, and only as YYYY-MM-DD", () => {
    expect(isValidIsoDay("2026-12-31")).toBe(true);
    expect(isValidIsoDay("2028-02-29")).toBe(true);
    for (const bad of ["2026-02-29", "2026-13-01", "2026-1-1", "2026-12-31T00:00", " ", ""]) {
      expect(isValidIsoDay(bad), bad).toBe(false);
    }
  });

  it("refuses what is not a string", () => {
    for (const bad of [null, undefined, 20261231, ["2026-12-31"], new Date(0)]) {
      expect(isValidIsoDay(bad)).toBe(false);
    }
  });
});

describe("parseDayRange", () => {
  it("keeps both days of a range, and a range of one day", () => {
    expect(parseDayRange("2026-12-24", "2026-12-26")).toEqual({
      from: "2026-12-24",
      to: "2026-12-26",
    });
    expect(parseDayRange("2026-12-24", "2026-12-24")).toEqual({
      from: "2026-12-24",
      to: "2026-12-24",
    });
  });

  it("drops only the bound that is not a real day", () => {
    expect(parseDayRange("2026-13-01", "2026-12-26")).toEqual({ from: null, to: "2026-12-26" });
    expect(parseDayRange("2026-12-24", "tomorrow")).toEqual({ from: "2026-12-24", to: null });
    expect(parseDayRange(null, undefined)).toEqual({ from: null, to: null });
  });

  it("drops a bound before the year 1000 (#555)", () => {
    expect(parseDayRange("0999-12-31", "2026-12-26")).toEqual({ from: null, to: "2026-12-26" });
    expect(parseDayRange("2026-12-24", "0050-01-01")).toEqual({ from: "2026-12-24", to: null });
    expect(parseDayRange("1000-01-01", null)).toEqual({ from: "1000-01-01", to: null });
  });

  it("drops an inverted pair whole", () => {
    expect(parseDayRange("2026-12-26", "2026-12-24")).toEqual({ from: null, to: null });
  });
});

describe("isEventOver, an end at midnight (#182)", () => {
  const sgt = (at: string) => `${at}:00+08:00`;
  const overAt = (source: string, start: string, end: string, now: string, session?: string) =>
    isEventOver(
      { source, start_time: sgt(start), end_time: sgt(end), _occurrence_date: session },
      ms(sgt(now)),
    );

  // The shapes the sources store. The last column is the last day of the event.
  it.each([
    ["dates only", "sentosa", "2026-12-04T00:00", "2026-12-31T00:00", "2026-12-31"],
    ["two days without a clock", "sportshub", "2027-01-30T00:00", "2027-01-31T00:00", "2027-01-31"],
    ["one day without a clock", "visitsg", "2026-12-25T00:00", "2026-12-25T00:00", "2026-12-25"],
    ["a run from a clock time", "sistic", "2026-12-23T18:00", "2026-12-30T00:00", "2026-12-30"],
    ["the same of another source", "nlb", "2026-11-03T09:00", "2026-11-23T00:00", "2026-11-23"],
    ["two nights at SISTIC", "sistic", "2026-12-30T20:00", "2026-12-31T00:00", "2026-12-31"],
    ["an end before its start", "nparks", "2026-01-12T09:00", "2026-01-12T00:00", "2026-01-12"],
  ])("%s: %s from %s to %s is on through its last day", (_, source, start, end, lastDay) => {
    expect(overAt(source, start, end, `${lastDay}T00:01`)).toBe(false);
    expect(overAt(source, start, end, `${lastDay}T23:59`)).toBe(false);
    const nextDay = new Date(ms(sgt(`${lastDay}T00:00`)) + 24 * 3_600_000 + 60_000).toISOString();
    expect(
      isEventOver({ source, start_time: sgt(start), end_time: sgt(end) }, Date.parse(nextDay)),
    ).toBe(true);
  });

  it.each([
    ["eventbrite", "2026-12-31T20:00"],
    ["meetup", "2026-12-31T17:00"],
    ["onepa", "2026-12-31T09:00"],
  ])("a party of %s from %s to 12 am is over at midnight", (source, start) => {
    expect(overAt(source, start, "2027-01-01T00:00", "2026-12-31T23:59")).toBe(false);
    expect(overAt(source, start, "2027-01-01T00:00", "2027-01-01T00:01")).toBe(true);
  });

  it("one session ends at its clock time, at SISTIC too", () => {
    const session = ["sistic", "2026-12-30T22:30", "2026-12-31T00:00"] as const;
    expect(overAt(...session, "2026-12-30T23:59", "2026-12-30")).toBe(false);
    expect(overAt(...session, "2026-12-31T00:01", "2026-12-30")).toBe(true);
  });
});

describe("isSGTMidnight", () => {
  describe("returns true for SGT midnight", () => {
    it("explicit +08:00 offset at 00:00 (NatGallery placeholder shape)", () => {
      // 2025-04-02T00:00:00.000+08:00 — the exact shape NatGallery JSON-LD uses
      expect(isSGTMidnight("2025-04-02T00:00:00.000+08:00")).toBe(true);
    });

    it("16:00 UTC = 00:00 SGT next day", () => {
      expect(isSGTMidnight("2026-04-12T16:00:00Z")).toBe(true);
    });

    it("date-only string (parsed as UTC midnight = 08:00 SGT) is NOT SGT midnight", () => {
      // 2026-04-13 = 2026-04-13T00:00:00Z = 2026-04-13T08:00:00 SGT
      expect(isSGTMidnight("2026-04-13")).toBe(false);
    });
  });

  describe("returns false for non-midnight SGT", () => {
    it("UTC midnight is 08:00 SGT", () => {
      expect(isSGTMidnight("2026-04-13T00:00:00Z")).toBe(false);
    });

    it("noon UTC is 20:00 SGT", () => {
      expect(isSGTMidnight("2026-04-13T12:00:00Z")).toBe(false);
    });

    it("01:00 SGT", () => {
      expect(isSGTMidnight("2026-04-13T01:00:00+08:00")).toBe(false);
    });

    it("23:59 SGT", () => {
      expect(isSGTMidnight("2026-04-13T23:59:00+08:00")).toBe(false);
    });

    it("11:33 SGT (OUTBOUND placeholder shape)", () => {
      expect(isSGTMidnight("2025-05-26T11:33:00.000+08:00")).toBe(false);
    });

    it("00:01 SGT (one minute past midnight)", () => {
      expect(isSGTMidnight("2026-04-13T00:01:00+08:00")).toBe(false);
    });
  });

  describe("equivalent representations of the same SGT instant", () => {
    it("0000 SGT == 1600 UTC previous day == 1100 EST same day", () => {
      // All three represent 2026-04-13T00:00 SGT
      expect(isSGTMidnight("2026-04-13T00:00:00+08:00")).toBe(true);
      expect(isSGTMidnight("2026-04-12T16:00:00Z")).toBe(true);
      expect(isSGTMidnight("2026-04-12T11:00:00-05:00")).toBe(true);
    });
  });

  describe("edge cases", () => {
    it("returns false for null/undefined/empty", () => {
      expect(isSGTMidnight(null)).toBe(false);
      expect(isSGTMidnight(undefined)).toBe(false);
      expect(isSGTMidnight("")).toBe(false);
    });

    it("returns false for malformed strings", () => {
      expect(isSGTMidnight("not-a-date")).toBe(false);
    });

    it("non-zero seconds at SGT midnight is NOT midnight (we require :00:00)", () => {
      expect(isSGTMidnight("2026-04-13T00:00:30+08:00")).toBe(false);
    });

    it("year boundary SGT midnight", () => {
      expect(isSGTMidnight("2026-01-01T00:00:00+08:00")).toBe(true);
    });

    it("leap-year SGT midnight", () => {
      expect(isSGTMidnight("2024-02-29T00:00:00+08:00")).toBe(true);
    });
  });
});
