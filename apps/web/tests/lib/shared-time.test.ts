import { describe, expect, it } from "vitest";
import {
  formatSgtDayShort,
  formatSgtIso,
  formatSgtShort,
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
