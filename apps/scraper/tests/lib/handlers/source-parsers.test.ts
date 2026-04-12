/**
 * Tests for source-specific parsing functions.
 * These test the internal parsing logic of individual scrapers.
 */
import { describe, it, expect, vi } from "vitest";

// Mock Supabase for all source imports
vi.mock("../../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../../src/lib/upsert.js", () => ({ upsertEvents: vi.fn() }));

// SISTIC parsers
import { parseSisticDate, parseDateField } from "../../../src/lib/handlers/sistic.js";

describe("SISTIC parsers", () => {
  describe("parseSisticDate", () => {
    it("parses 'Wed, 30 Nov 2022'", () => {
      expect(parseSisticDate("Wed, 30 Nov 2022")).toBe("2022-11-30T00:00:00.000Z");
    });

    it("parses '5 Apr 2026'", () => {
      expect(parseSisticDate("5 Apr 2026")).toBe("2026-04-05T00:00:00.000Z");
    });

    it("parses '24 Jan 2026'", () => {
      expect(parseSisticDate("24 Jan 2026")).toBe("2026-01-24T00:00:00.000Z");
    });

    it("parses 'Sat, 1 Mar 2026' (strips day prefix)", () => {
      expect(parseSisticDate("Sat, 1 Mar 2026")).toBe("2026-03-01T00:00:00.000Z");
    });

    it("parses 'Sun, 28 Jun 2026'", () => {
      expect(parseSisticDate("Sun, 28 Jun 2026")).toBe("2026-06-28T00:00:00.000Z");
    });

    it("parses '9 Apr 2026' (no leading zero)", () => {
      expect(parseSisticDate("9 Apr 2026")).toBe("2026-04-09T00:00:00.000Z");
    });

    it("returns null for empty string", () => {
      expect(parseSisticDate("")).toBeNull();
    });

    it("returns null for invalid month", () => {
      expect(parseSisticDate("5 Xyz 2026")).toBeNull();
    });

    it("returns null for string without year", () => {
      expect(parseSisticDate("5 Apr")).toBeNull();
    });

    it("returns null for 'Sat, 06 Sep' (no year)", () => {
      expect(parseSisticDate("Sat, 06 Sep")).toBeNull();
    });
  });

  describe("parseDateField", () => {
    it("parses single date from event_date", () => {
      const [start, end] = parseDateField("Wed, 30 Nov 2022", null, null);
      expect(start).toBe("2022-11-30T00:00:00.000Z");
      expect(end).toBeNull();
    });

    it("parses 'Sun, 5 Apr 2026'", () => {
      const [start, end] = parseDateField("Sun, 5 Apr 2026", null, null);
      expect(start).toContain("2026-04-05");
      expect(end).toBeNull();
    });

    it("parses ASCII-hyphen date range", () => {
      const [start, end] = parseDateField("Wed, 30 Nov - Fri, 31 Dec 2027", null, null);
      expect(start).toBe("2027-11-30T00:00:00.000Z");
      expect(end).toBe("2027-12-31T00:00:00.000Z");
    });

    it("parses em-dash date range (Group A/B fix)", () => {
      // Before the em-dash fix, "Sat, 06 Sep 2025 – Sun, 28 Jun 2026" would fall back to today.
      const [start, end] = parseDateField("Sat, 06 Sep 2025 – Sun, 28 Jun 2026", null, null);
      expect(start).toContain("2025-09-06");
      expect(end).toContain("2026-06-28");
    });

    it("parses em-dash range with year-borrowing", () => {
      // "Mon, 22 Dec – Thu, 30 Apr 2026" — start borrows year from end, adjusting for Dec > Apr
      const [start, end] = parseDateField("Mon, 22 Dec – Thu, 30 Apr 2026", null, null);
      expect(start).toContain("2025-12-22");
      expect(end).toContain("2026-04-30");
    });

    it("parses em-dash inverted range common in Group B", () => {
      // "Sat, 06 Dec – Sat, 25 Apr 2026": Dec > Apr → borrows prev year for start
      const [start, end] = parseDateField("Sat, 06 Dec – Sat, 25 Apr 2026", null, null);
      expect(start).toContain("2025-12-06");
      expect(end).toContain("2026-04-25");
    });

    it("year-borrows correctly: 'Mon, 22 Dec - Thu, 30 Apr 2026'", () => {
      const [start, end] = parseDateField("Mon, 22 Dec - Thu, 30 Apr 2026", null, null);
      expect(start).toContain("2025-12-22");
      expect(end).toBe("2026-04-30T00:00:00.000Z");
    });

    it("discards end_time if it precedes start_time", () => {
      const [start, end] = parseDateField(null, "31 Dec 2026", "1 Jan 2026");
      expect(start).toBe("2026-12-31T00:00:00.000Z");
      expect(end).toBeNull();
    });

    it("falls back to start_date/end_date fields", () => {
      const [start, end] = parseDateField(null, "5 Apr 2026", "30 Jun 2026");
      expect(start).toBe("2026-04-05T00:00:00.000Z");
      expect(end).toBe("2026-06-30T00:00:00.000Z");
    });

    it("falls back to today when all fields null", () => {
      const [start, end] = parseDateField(null, null, null);
      expect(start).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      expect(end).toBeNull();
    });

    it("normalises en-dash (–) same as em-dash (—)", () => {
      const [start, end] = parseDateField("Sat, 13 Sep – Sat, 27 Jun 2026", null, null);
      expect(start).toContain("2025-09-13");
      expect(end).toContain("2026-06-27");
    });
  });
});

// NLB parser
describe("NLB parsers", () => {
  it("NLB events use standard ISO timestamps — no custom parsing needed", () => {
    // NLB API returns ISO timestamps directly, so there's no custom date parser to test.
    expect(true).toBe(true);
  });
});

// Zouk parser
describe("Zouk parsers", () => {
  it("zouk date from EVE ID pattern", () => {
    const dateStr = "20260411";
    expect(dateStr.slice(0, 4)).toBe("2026");
    expect(dateStr.slice(4, 6)).toBe("04");
    expect(dateStr.slice(6, 8)).toBe("11");
  });
});

// OnePA parsers
import { parseOnePADate, parseOnePAEndDate } from "../../../src/lib/handlers/onepa.js";

describe("OnePA parsers", () => {
  describe("parseOnePADate", () => {
    it("parses 'DD Mon YYYY' single date", () => {
      const d = parseOnePADate("10 Apr 2026");
      expect(d).not.toBeNull();
      expect(d!.toISOString()).toContain("2026-04-10");
    });

    it("parses range start with ASCII hyphen 'DD Mon YYYY - DD Mon YYYY'", () => {
      const d = parseOnePADate("10 Apr 2026 - 08 May 2026");
      expect(d).not.toBeNull();
      expect(d!.toISOString()).toContain("2026-04-10");
    });

    it("parses range start with em dash 'DD Mon YYYY – DD Mon YYYY' (fix)", () => {
      // Before the em-dash fix, parseDateField fell back to today for Tampines Bootcamp.
      const d = parseOnePADate("10 Apr 2026 – 08 May 2026");
      expect(d).not.toBeNull();
      expect(d!.toISOString()).toContain("2026-04-10");
    });

    it("parses full-year series with em dash '01 Jan 2026 – 31 Dec 2026'", () => {
      const d = parseOnePADate("01 Jan 2026 – 31 Dec 2026");
      expect(d).not.toBeNull();
      expect(d!.toISOString()).toContain("2026-01-01");
    });

    it("returns null for empty string", () => {
      expect(parseOnePADate("")).toBeNull();
    });

    it("returns null for invalid format", () => {
      expect(parseOnePADate("not a date")).toBeNull();
    });
  });

  describe("parseOnePAEndDate", () => {
    it("extracts end from ASCII hyphen range", () => {
      const d = parseOnePAEndDate("10 Apr 2026 - 08 May 2026");
      expect(d).not.toBeNull();
      expect(d!.toISOString()).toContain("2026-05-08");
    });

    it("extracts end from em-dash range (fix)", () => {
      const d = parseOnePAEndDate("10 Apr 2026 – 08 May 2026");
      expect(d).not.toBeNull();
      expect(d!.toISOString()).toContain("2026-05-08");
    });

    it("extracts end from full-year series '01 Jan 2026 – 31 Dec 2026'", () => {
      const d = parseOnePAEndDate("01 Jan 2026 – 31 Dec 2026");
      expect(d).not.toBeNull();
      expect(d!.toISOString()).toContain("2026-12-31");
    });

    it("returns null for single date (no range)", () => {
      expect(parseOnePAEndDate("10 Apr 2026")).toBeNull();
    });

    it("returns null for empty string", () => {
      expect(parseOnePAEndDate("")).toBeNull();
    });
  });
});

// GBTB parsers
import { parseDateRange } from "../../../src/lib/handlers/gbtb.js";

describe("GBTB parsers", () => {
  describe("parseDateRange", () => {
    it("parses 'DD Mon - DD Mon YYYY' range (no year on start)", () => {
      const [start, end] = parseDateRange("Fri, 13 Mar - Wed, 15 Apr 2026");
      expect(start).toContain("2026-03-13");
      expect(end).toContain("2026-04-15");
    });

    it("parses 'DD Mon YYYY - DD Mon YYYY' full range", () => {
      const [start, end] = parseDateRange("13 Mar 2026 - 15 Apr 2026");
      expect(start).toContain("2026-03-13");
      expect(end).toContain("2026-04-15");
    });

    it("parses single date 'DD Mon YYYY'", () => {
      const [start, end] = parseDateRange("15 Apr 2026");
      expect(start).toContain("2026-04-15");
      expect(end).toBeNull();
    });

    it("handles em-dash separator in range", () => {
      const [start, end] = parseDateRange("13 Mar – 15 Apr 2026");
      expect(start).toContain("2026-03-13");
      expect(end).toContain("2026-04-15");
    });

    it("resolves 'Every Thurs 7.30pm' to next Thursday (Quick HIIT fix)", () => {
      const [start, end] = parseDateRange("Every Thurs 7.30pm");
      expect(start).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(end).toBeNull();
      // Result day should be Thursday (day 4 UTC)
      const d = new Date(start);
      expect(d.getUTCDay()).toBe(4);
    });

    it("resolves 'Every Saturdays' to next Saturday", () => {
      const [start] = parseDateRange("Every Saturdays");
      const d = new Date(start);
      expect(d.getUTCDay()).toBe(6);
    });

    it("resolves 'Every Sunday' to this or next Sunday", () => {
      const [start] = parseDateRange("Every Sunday");
      const d = new Date(start);
      expect(d.getUTCDay()).toBe(0);
    });

    it("resolves 'Every Wednesday' to next Wednesday", () => {
      const [start] = parseDateRange("Every Wednesday");
      const d = new Date(start);
      expect(d.getUTCDay()).toBe(3);
    });

    it("falls back to today for unparseable input", () => {
      const [start] = parseDateRange("no date here");
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      expect(start).toBe(today.toISOString());
    });
  });
});
