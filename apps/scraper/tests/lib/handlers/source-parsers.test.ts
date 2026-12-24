/**
 * Tests for source-specific parsing functions.
 * These test the internal parsing logic of individual scrapers.
 */
import { describe, it, expect } from "vitest";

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
