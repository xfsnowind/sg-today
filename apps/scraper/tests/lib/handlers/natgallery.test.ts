import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { parseDateString, handle } from "../../../src/lib/handlers/natgallery.js";

describe("parseDateString", () => {
  // Fix "today" to a known date for deterministic tests
  const FIXED_NOW = new Date("2026-04-13T00:00:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("'Now till' pattern", () => {
    it("parses 'Now till 23 Aug 2026'", () => {
      const [start, end] = parseDateString("Now till 23 Aug 2026");
      expect(start).toBe("2026-04-13T00:00:00.000Z");
      expect(end).toBe("2026-08-23T00:00:00.000Z");
    });

    it("parses 'now to 1 Dec 2026' (case-insensitive)", () => {
      const [start, end] = parseDateString("now to 1 Dec 2026");
      expect(start).toBe("2026-04-13T00:00:00.000Z");
      expect(end).toBe("2026-12-01T00:00:00.000Z");
    });

    it("parses 'Now till 15 Jan 2027'", () => {
      const [start, end] = parseDateString("Now till 15 Jan 2027");
      expect(start).toBe("2026-04-13T00:00:00.000Z");
      expect(end).toBe("2027-01-15T00:00:00.000Z");
    });

    it("parses 'Now - 5 Mar 2026' (dash variant)", () => {
      const [start, end] = parseDateString("Now - 5 Mar 2026");
      expect(start).toBe("2026-04-13T00:00:00.000Z");
      expect(end).toBe("2026-03-05T00:00:00.000Z");
    });

    it("returns [today, null] for 'Now till' with invalid month", () => {
      const [start, end] = parseDateString("Now till 23 Xyz 2026");
      expect(start).toBe("2026-04-13T00:00:00.000Z");
      expect(end).toBeNull();
    });
  });

  describe("standard date ranges (delegated to parseDateRangeString)", () => {
    it("parses '1 Apr - 23 Aug 2026'", () => {
      const [start, end] = parseDateString("1 Apr - 23 Aug 2026");
      expect(start).toBe("2026-04-01T00:00:00.000Z");
      expect(end).toBe("2026-08-23T00:00:00.000Z");
    });

    it("parses '1 Apr 2026 - 23 Aug 2026' (both years explicit)", () => {
      const [start, end] = parseDateString("1 Apr 2026 - 23 Aug 2026");
      expect(start).toBe("2026-04-01T00:00:00.000Z");
      expect(end).toBe("2026-08-23T00:00:00.000Z");
    });

    it("handles en-dash in range '1 Apr \u2013 23 Aug 2026'", () => {
      const [start, end] = parseDateString("1 Apr \u2013 23 Aug 2026");
      expect(start).toBe("2026-04-01T00:00:00.000Z");
      expect(end).toBe("2026-08-23T00:00:00.000Z");
    });

    it("handles em-dash in range '1 Apr \u2014 23 Aug 2026'", () => {
      const [start, end] = parseDateString("1 Apr \u2014 23 Aug 2026");
      expect(start).toBe("2026-04-01T00:00:00.000Z");
      expect(end).toBe("2026-08-23T00:00:00.000Z");
    });
  });

  describe("single dates (delegated to parseDateRangeString)", () => {
    it("parses a single date '23 Aug 2026'", () => {
      const [start, end] = parseDateString("23 Aug 2026");
      // parseDateRangeString should handle single date — start is the date, end is null
      expect(start).toBeTruthy();
    });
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
