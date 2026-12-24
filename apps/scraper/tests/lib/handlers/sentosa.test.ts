import { describe, it, expect, beforeEach } from "vitest";
import { parseSentosaDate, parseSentosaEnd, handle } from "../../../src/lib/handlers/sentosa.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../../src/lib/health/structure-warnings.js";

describe("parseSentosaDate", () => {
  it("floors a bare SGT date to SGT midnight (date-only)", () => {
    const result = parseSentosaDate("2026-04-01T00:00:00");
    // 1 Apr 2026 SGT midnight = 31 Mar 16:00 UTC
    expect(result).toBe("2026-03-31T16:00:00.000Z");
  });

  it("DELIBERATELY DROPS the time-of-day component — Sentosa never has a reliable session time", () => {
    // Behaviour change (2026-06-17): the old parseSentosaDate preserved the
    // wall-clock ("2026-06-15T14:30:00" → 06:30Z). It no longer does — Sentosa's
    // structured time is an unreliable feature-window, so we keep only the SGT
    // calendar date and floor to midnight. 15 Jun 2026 SGT midnight = 14 Jun
    // 16:00 UTC. The result must NOT carry the 14:30 (06:30Z) time anymore.
    const result = parseSentosaDate("2026-06-15T14:30:00");
    expect(result).toBe("2026-06-14T16:00:00.000Z");
    expect(result).not.toBe("2026-06-15T06:30:00.000Z");
  });

  it("floors an explicit SGT-midnight input to SGT midnight", () => {
    const result = parseSentosaDate("2026-12-25T00:00:00");
    // Midnight SGT = previous day 16:00 UTC
    expect(result).toBe("2026-12-24T16:00:00.000Z");
  });

  it("parses a UTC 'Z' input as-is then floors to its SGT calendar date", () => {
    // The JSS fallback path (page __JSS_STATE__) ships startDate as
    // "2026-06-20T10:00:00Z". The old code appended "+08:00" → Invalid Date
    // → silent fallback to the scrape wall-clock (the "4:06 am" bug). Now it
    // parses the Z input (10:00Z = 18:00 SGT, still 20 Jun in SGT) and floors
    // to 20 Jun SGT midnight = 19 Jun 16:00 UTC. The time-of-day is dropped.
    const result = parseSentosaDate("2026-06-20T10:00:00Z");
    expect(result).toBe("2026-06-19T16:00:00.000Z");
  });

  it("parses an explicit numeric offset as-is then floors to its SGT calendar date", () => {
    const result = parseSentosaDate("2026-06-20T10:00:00+08:00");
    // 10:00 SGT on 20 Jun → floored to 20 Jun SGT midnight = 19 Jun 16:00 UTC
    expect(result).toBe("2026-06-19T16:00:00.000Z");
  });

  // Fallback shape (empty / invalid input): today's SGT midnight, NOT the
  // scrape wall-clock. Asserting "is the SGT midnight of today" rather than a
  // ±window because SGT midnight is hours away from the test's now().
  function todaySgtMidnight(): string {
    const ymd = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Singapore",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    return new Date(`${ymd}T00:00:00+08:00`).toISOString();
  }

  it("returns today's SGT midnight for empty string", () => {
    expect(parseSentosaDate("")).toBe(todaySgtMidnight());
  });

  it("returns today's SGT midnight for invalid date string", () => {
    expect(parseSentosaDate("not-a-date")).toBe(todaySgtMidnight());
  });

  it("reads a year that is not four digits in SGT (1, 10000) as no date", () => {
    expect(parseSentosaDate("0001-01-01T00:00:00Z")).toBe(todaySgtMidnight());
    expect(parseSentosaDate("9999-12-31T23:59:59Z")).toBe(todaySgtMidnight());
  });

  it("floors 16:00 UTC to the SGT day that starts there", () => {
    expect(parseSentosaDate("2026-06-20T15:59:59Z")).toBe("2026-06-19T16:00:00.000Z");
    expect(parseSentosaDate("2026-06-20T16:00:00Z")).toBe("2026-06-20T16:00:00.000Z");
  });

  it("always returns a valid ISO string", () => {
    const inputs = ["2026-04-01T00:00:00", "2026-12-31T23:59:59", "", "garbage"];
    for (const input of inputs) {
      const result = parseSentosaDate(input);
      expect(() => new Date(result)).not.toThrow();
      expect(new Date(result).toISOString()).toBe(result);
    }
  });

  it("handles Date constructor throwing in try block", () => {
    const OrigDate = globalThis.Date;
    const MockDate = function (...args: unknown[]) {
      if (args.length === 1 && typeof args[0] === "string" && args[0].includes("throw-trigger")) {
        throw new Error("forced");
      }
      // @ts-expect-error -- calling original constructor
      return new OrigDate(...args);
    } as unknown as DateConstructor;
    MockDate.prototype = OrigDate.prototype;
    MockDate.now = OrigDate.now;
    MockDate.UTC = OrigDate.UTC;
    MockDate.parse = OrigDate.parse;
    globalThis.Date = MockDate;

    try {
      // "throw-trigger" will be passed as "throw-trigger+08:00" to new Date(), which throws
      const result = parseSentosaDate("throw-trigger");
      // Should fall through to final fallback: new Date().toISOString()
      expect(new OrigDate(result).toISOString()).toBe(result);
    } finally {
      globalThis.Date = OrigDate;
    }
  });
});

describe("handle", () => {
  it("always returns null", () => {
    expect(handle("any text")).toBeNull();
  });

  it("returns null with context", () => {
    expect(handle("some raw text", { key: "value" })).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(handle("")).toBeNull();
  });
});

/** #598: `Date` reads "2027-02-30" as 2 March. */
describe("sentosa: a day that is not on the calendar", () => {
  beforeEach(() => resetStructureWarnings());
  const named = () =>
    drainStructureWarnings().map((w) => {
      expect(w).toMatchObject({ source: "sentosa", kind: "unwritten" });
      return w.detail;
    });

  it.each([["2027-02-30T00:00:00"], ["2027-04-31T10:00:00Z"], ["2027-02-29"]])(
    "gives no start for '%s'",
    (raw) => {
      expect(parseSentosaDate(raw)).toBeNull();
      expect(named()).toEqual([]);
    },
  );

  // Two events with the same bad day are two lines: neither is written.
  it("names each event that has such a start", () => {
    parseSentosaDate("2027-02-30T00:00:00", "Beach Festival");
    parseSentosaDate("2027-02-30T00:00:00", "Night Run");
    expect(named()).toEqual([
      '"30 Feb 2027" is not on the calendar, so "Beach Festival" was not written',
      '"30 Feb 2027" is not on the calendar, so "Night Run" was not written',
    ]);
  });

  it.each([
    ["2027-04-31T00:00:00", "2027-04-29T16:00:00.000Z"],
    ["2027-02-30T10:00:00Z", "2027-02-27T16:00:00.000Z"],
  ])("ends '%s' on the last day of that month", (raw, end) => {
    expect(parseSentosaEnd(raw, "Beach Festival")).toBe(end);
    expect(named()).toEqual([expect.stringMatching(/, so the event ends on 2027-0(4-30|2-28)$/)]);
  });

  it("reads real days as before", () => {
    expect(parseSentosaDate("2028-02-29T00:00:00")).toBe("2028-02-28T16:00:00.000Z");
    expect(parseSentosaEnd("2028-02-29T00:00:00", "Beach Festival")).toBe(
      "2028-02-28T16:00:00.000Z",
    );
    // The placeholder of a date that was never set, and one `Date` refuses.
    const today = parseSentosaDate("");
    for (const raw of ["0001-01-01T00:00:00", "2027-02-32T00:00:00", "2027-13-01T00:00:00"]) {
      expect(parseSentosaDate(raw)).toBe(today);
      expect(parseSentosaEnd(raw, "Beach Festival")).toBe(today);
    }
    expect(named()).toEqual([]);
  });
});
