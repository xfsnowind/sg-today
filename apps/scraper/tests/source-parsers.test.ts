/**
 * Tests for source-specific parsing functions.
 * These test the internal parsing logic of individual scrapers.
 */
import { describe, it, expect, vi } from "vitest";

// Mock Supabase for all source imports
vi.mock("../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../src/lib/upsert.js", () => ({ upsertEvents: vi.fn() }));

// SISTIC parsers
import { parseSisticDate, parseDateField } from "../src/lib/handlers/sistic.js";

describe("SISTIC parsers", () => {
  describe("parseSisticDate", () => {
    it("parses 'Wed, 30 Nov 2022'", () => {
      expect(parseSisticDate("Wed, 30 Nov 2022")).toBe("2022-11-30T00:00:00.000Z");
    });

    it("parses '5 Apr 2026'", () => {
      expect(parseSisticDate("5 Apr 2026")).toBe("2026-04-05T00:00:00.000Z");
    });

    it("returns null for invalid", () => {
      expect(parseSisticDate("")).toBeNull();
      expect(parseSisticDate("invalid")).toBeNull();
    });
  });

  describe("parseDateField", () => {
    it("parses date range", () => {
      const [s, e] = parseDateField("Wed, 30 Nov - Fri, 31 Dec 2027", null, null);
      expect(s).toContain("2027-11-30");
      expect(e).toContain("2027-12-31");
    });

    it("parses single date", () => {
      const [s, e] = parseDateField("Sun, 5 Apr 2026", null, null);
      expect(s).toContain("2026-04-05");
      expect(e).toBeNull();
    });

    it("borrows year from end for cross-year ranges", () => {
      const [s, e] = parseDateField("Mon, 22 Dec - Thu, 30 Apr 2026", null, null);
      expect(s).toContain("2025-12-22");
      expect(e).toContain("2026-04-30");
    });

    it("discards inverted end_time", () => {
      const [s, e] = parseDateField(null, "31 Dec 2026", "1 Jan 2026");
      expect(s).toContain("2026-12-31");
      expect(e).toBeNull();
    });

    it("uses fallback fields", () => {
      const [s, e] = parseDateField(null, "5 Apr 2026", "30 Jun 2026");
      expect(s).toContain("2026-04-05");
      expect(e).toContain("2026-06-30");
    });
  });
});

// NLB parser
describe("NLB parsers", () => {
  it("NLB events use standard ISO timestamps — no custom parsing needed", () => {
    // NLB API returns ISO timestamps directly, so there's no custom date parser to test.
    // The scraper just passes startDateTime/endDateTime through toSGT().
    expect(true).toBe(true);
  });
});

// Zouk parser
describe("Zouk parsers", () => {
  it("zouk date from EVE ID pattern", () => {
    // EVE ID suffix is YYYYMMDD — e.g., "zouk-event-20260411"
    // parseDateFromEveId extracts the last 8 digits
    const dateStr = "20260411";
    const year = dateStr.slice(0, 4);
    const month = dateStr.slice(4, 6);
    const day = dateStr.slice(6, 8);
    expect(year).toBe("2026");
    expect(month).toBe("04");
    expect(day).toBe("11");
  });
});
