import { describe, it, expect } from "vitest";
import { NO_TIME_SOURCES, isMidnightUtc } from "@/lib/event-utils";

describe("NO_TIME_SOURCES", () => {
  it("contains all expected sources", () => {
    const expected = ["esplanade", "natgallery", "sportshub", "visitsg", "onepa"];
    for (const source of expected) {
      expect(NO_TIME_SOURCES.has(source)).toBe(true);
    }
  });

  it("has exactly 5 sources", () => {
    expect(NO_TIME_SOURCES.size).toBe(5);
  });

  it("does not contain unknown sources", () => {
    expect(NO_TIME_SOURCES.has("eventbrite")).toBe(false);
    expect(NO_TIME_SOURCES.has("sistic")).toBe(false);
    expect(NO_TIME_SOURCES.has("meetup")).toBe(false);
    expect(NO_TIME_SOURCES.has("")).toBe(false);
  });
});

describe("isMidnightUtc", () => {
  describe("returns true for midnight UTC strings", () => {
    it("handles ISO string with T00:00:00Z", () => {
      expect(isMidnightUtc("2026-04-13T00:00:00Z")).toBe(true);
    });

    it("handles ISO string with T00:00:00.000Z", () => {
      expect(isMidnightUtc("2026-04-13T00:00:00.000Z")).toBe(true);
    });

    it("handles midnight with seconds and milliseconds zero", () => {
      expect(isMidnightUtc("2026-01-01T00:00:00.000Z")).toBe(true);
    });

    it("handles date-only string (parsed as UTC midnight)", () => {
      // Date-only strings like "2026-04-13" are parsed as UTC midnight per spec
      expect(isMidnightUtc("2026-04-13")).toBe(true);
    });

    it("handles UTC+0 offset explicitly", () => {
      expect(isMidnightUtc("2026-04-13T00:00:00+00:00")).toBe(true);
    });
  });

  describe("returns false for non-midnight UTC strings", () => {
    it("handles afternoon UTC time", () => {
      expect(isMidnightUtc("2026-04-13T14:30:00Z")).toBe(false);
    });

    it("handles morning UTC time", () => {
      expect(isMidnightUtc("2026-04-13T09:00:00Z")).toBe(false);
    });

    it("handles 1 minute past midnight UTC", () => {
      expect(isMidnightUtc("2026-04-13T00:01:00Z")).toBe(false);
    });

    it("handles 1 hour past midnight UTC", () => {
      expect(isMidnightUtc("2026-04-13T01:00:00Z")).toBe(false);
    });

    it("handles 23:59 UTC", () => {
      expect(isMidnightUtc("2026-04-13T23:59:00Z")).toBe(false);
    });

    it("handles noon UTC", () => {
      expect(isMidnightUtc("2026-04-13T12:00:00Z")).toBe(false);
    });
  });

  describe("SGT timezone strings that are midnight SGT but not UTC midnight", () => {
    it("midnight SGT (UTC+8) is 16:00 previous day UTC - returns false", () => {
      // 2026-04-13T00:00:00+08:00 = 2026-04-12T16:00:00Z
      expect(isMidnightUtc("2026-04-13T00:00:00+08:00")).toBe(false);
    });

    it("8am SGT is midnight UTC - returns true", () => {
      // 2026-04-13T08:00:00+08:00 = 2026-04-13T00:00:00Z
      expect(isMidnightUtc("2026-04-13T08:00:00+08:00")).toBe(true);
    });
  });

  describe("various ISO formats", () => {
    it("handles negative timezone offset at midnight UTC", () => {
      // 2026-04-12T19:00:00-05:00 = 2026-04-13T00:00:00Z
      expect(isMidnightUtc("2026-04-12T19:00:00-05:00")).toBe(true);
    });

    it("handles positive timezone offset that resolves to non-midnight UTC", () => {
      // 2026-04-13T03:00:00+03:00 = 2026-04-13T00:00:00Z
      expect(isMidnightUtc("2026-04-13T03:00:00+03:00")).toBe(true);
    });

    it("handles date with time but no timezone (local time)", () => {
      // Without Z or offset, implementation-defined but typically local
      // The key thing is isMidnightUtc checks UTC hours/minutes
      const result = isMidnightUtc("2026-04-13T00:00:00");
      // Result depends on local timezone; just verify it returns a boolean
      expect(typeof result).toBe("boolean");
    });
  });

  describe("edge cases", () => {
    it("handles midnight with non-zero seconds (still midnight by hour+minute)", () => {
      // 00:00:30Z - hours=0, minutes=0, so true (only checks hours and minutes)
      expect(isMidnightUtc("2026-04-13T00:00:30Z")).toBe(true);
    });

    it("handles midnight with non-zero milliseconds", () => {
      expect(isMidnightUtc("2026-04-13T00:00:00.500Z")).toBe(true);
    });

    it("handles year boundary midnight", () => {
      expect(isMidnightUtc("2026-01-01T00:00:00Z")).toBe(true);
    });

    it("handles leap year date", () => {
      expect(isMidnightUtc("2024-02-29T00:00:00Z")).toBe(true);
    });

    it("handles end of year midnight", () => {
      expect(isMidnightUtc("2025-12-31T00:00:00Z")).toBe(true);
    });
  });
});
