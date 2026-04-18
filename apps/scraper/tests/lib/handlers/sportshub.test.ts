import { describe, it, expect } from "vitest";
import { parseDateString, handle } from "../../../src/lib/handlers/sportshub.js";

describe("sportshub handler", () => {
  describe("parseDateString", () => {
    it("parses 'DD Mon YYYY - DD Mon YYYY' range", () => {
      const [start, end] = parseDateString("3 May 2026 - 5 May 2026");
      expect(start).toBe("2026-05-03T00:00:00.000Z");
      expect(end).toBe("2026-05-05T00:00:00.000Z");
    });

    it("parses range with day-of-week after year", () => {
      const [start, end] = parseDateString("3 May 2026, Sunday - 5 May 2026, Tuesday");
      expect(start).toBe("2026-05-03T00:00:00.000Z");
      expect(end).toBe("2026-05-05T00:00:00.000Z");
    });

    it("parses range with en-dash separator", () => {
      const [start, end] = parseDateString("1 Jun 2026 \u2013 30 Jun 2026");
      expect(start).toBe("2026-06-01T00:00:00.000Z");
      expect(end).toBe("2026-06-30T00:00:00.000Z");
    });

    it("parses range with em-dash separator", () => {
      const [start, end] = parseDateString("1 Jun 2026 \u2014 30 Jun 2026");
      expect(start).toBe("2026-06-01T00:00:00.000Z");
      expect(end).toBe("2026-06-30T00:00:00.000Z");
    });

    it("parses range spanning years", () => {
      const [start, end] = parseDateString("20 Dec 2025 - 10 Jan 2026");
      expect(start).toBe("2025-12-20T00:00:00.000Z");
      expect(end).toBe("2026-01-10T00:00:00.000Z");
    });

    it("parses single date 'DD Mon YYYY'", () => {
      const [start, end] = parseDateString("15 Apr 2026");
      expect(start).toBe("2026-04-15T00:00:00.000Z");
      expect(end).toBeNull();
    });

    it("parses single date with day-of-week prefix text", () => {
      // The regex matches first occurrence of DD Mon YYYY
      const [start, end] = parseDateString("3 May 2026, Sunday");
      expect(start).toBe("2026-05-03T00:00:00.000Z");
      expect(end).toBeNull();
    });

    it("returns [null, null] for invalid input", () => {
      const [start, end] = parseDateString("no date here");
      expect(start).toBeNull();
      expect(end).toBeNull();
    });

    it("returns [null, null] for empty string", () => {
      const [start, end] = parseDateString("");
      expect(start).toBeNull();
      expect(end).toBeNull();
    });

    it("returns [null, null] for unknown month abbreviation", () => {
      const [start, end] = parseDateString("15 Xyz 2026");
      expect(start).toBeNull();
      expect(end).toBeNull();
    });

    it("handles extra whitespace", () => {
      const [start, end] = parseDateString("  3  May  2026  ");
      expect(start).toBe("2026-05-03T00:00:00.000Z");
      expect(end).toBeNull();
    });

    it("handles case-insensitive months", () => {
      const [start, end] = parseDateString("3 MAY 2026 - 5 JUN 2026");
      expect(start).toBe("2026-05-03T00:00:00.000Z");
      expect(end).toBe("2026-06-05T00:00:00.000Z");
    });

    it("parses compact same-month range 'DD - DD Mon YYYY'", () => {
      const [start, end] = parseDateString("22 - 24 May 2026, Friday to Sunday");
      expect(new Date(start!).toISOString()).toContain("2026-05-22");
      expect(end).not.toBeNull();
      expect(new Date(end!).toISOString()).toContain("2026-05-24");
    });

    it("parses compact range '10 - 13 Dec 2026'", () => {
      const [start, end] = parseDateString("10 - 13 Dec 2026, Thursday to Sunday");
      expect(new Date(start!).toISOString()).toContain("2026-12-10");
      expect(end).not.toBeNull();
      expect(new Date(end!).toISOString()).toContain("2026-12-13");
    });
  });

  describe("handle", () => {
    it("extracts date from valid single date", () => {
      const result = handle("3 May 2026, Sunday");
      expect(result).toEqual({
        date: "2026-05-03",
        start: null,
        endDate: null,
        end: null,
      });
    });

    it("extracts date range", () => {
      const result = handle("3 May 2026 - 10 May 2026");
      expect(result).toEqual({
        date: "2026-05-03",
        start: null,
        endDate: "2026-05-10",
        end: null,
      });
    });

    it("returns null for unparseable text", () => {
      const result = handle("no date here at all");
      expect(result).toBeNull();
    });

    it("returns null for empty string", () => {
      const result = handle("");
      expect(result).toBeNull();
    });

    it("sets endDate to null when single date provided", () => {
      const result = handle("15 Apr 2026");
      expect(result).toEqual({
        date: "2026-04-15",
        start: null,
        endDate: null,
        end: null,
      });
    });

    it("always returns null for start and end time", () => {
      // Sports Hub times come from detail page, not raw_date_text
      const result = handle("3 May 2026 - 5 May 2026");
      expect(result?.start).toBeNull();
      expect(result?.end).toBeNull();
    });

    it("extracts compact same-month date range", () => {
      const result = handle("22 - 24 May 2026, Friday to Sunday");
      expect(result).toEqual({
        date: "2026-05-22",
        start: null,
        endDate: "2026-05-24",
        end: null,
      });
    });
  });
});
