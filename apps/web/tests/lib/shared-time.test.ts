import { describe, expect, it } from "vitest";
import {
  formatSgtDayShort,
  formatSgtIso,
  formatSgtShort,
  isValidIsoDay,
  parseDayRange,
  sgtParts,
  startOfSgtDay,
} from "@sg-today/types";

// packages/types has no test run of its own. The rest of time.ts is covered by
// lib/event-utils.test.ts and the callers' tests.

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
