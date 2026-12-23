import { describe, it, expect } from "vitest";
import {
  parseDateString,
  handle,
  extractKallangDate,
  extractKallangJsonLdInstant,
  needsTimeEnrichment,
} from "../../../src/lib/handlers/sportshub.js";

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

  describe("extractKallangDate", () => {
    it("returns null for empty html", () => {
      expect(extractKallangDate("")).toBeNull();
    });

    it("returns null when no JSON-LD or labelled date found", () => {
      expect(extractKallangDate("<html><body>Just some text</body></html>")).toBeNull();
    });

    it("extracts startDate from Event JSON-LD", () => {
      const html = `<html><head><script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Event",
        name: "PGL Major Singapore",
        startDate: "2026-12-13T10:00:00+08:00",
        endDate: "2026-12-21T22:00:00+08:00",
      })}</script></head></html>`;
      expect(extractKallangDate(html)).toEqual({
        start: "2026-12-13",
        end: "2026-12-21",
      });
    });

    it("extracts startDate from MusicEvent JSON-LD", () => {
      const html = `<script type="application/ld+json">${JSON.stringify({
        "@type": "MusicEvent",
        startDate: "2026-05-23",
      })}</script>`;
      expect(extractKallangDate(html)).toEqual({ start: "2026-05-23", end: null });
    });

    it("extracts Event nested in @graph", () => {
      const html = `<script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@graph": [
          { "@type": "Organization", name: "The Kallang" },
          { "@type": "SportsEvent", startDate: "2026-05-23" },
        ],
      })}</script>`;
      expect(extractKallangDate(html)).toEqual({ start: "2026-05-23", end: null });
    });

    it("goes on to the next Event when the first has a placeholder date", () => {
      const html = `<script type="application/ld+json">${JSON.stringify([
        { "@type": "Event", startDate: "0001-01-01T00:00:00", endDate: "2026-05-24" },
        { "@type": "MusicEvent", startDate: "2026-05-23" },
      ])}</script>`;
      expect(extractKallangDate(html)).toEqual({ start: "2026-05-23", end: null });
    });

    it("ignores invalid JSON-LD and falls back to prose", () => {
      const html = `
        <script type="application/ld+json">{not valid json</script>
        <p>Date: 23 May 2026</p>
      `;
      expect(extractKallangDate(html)).toEqual({ start: "2026-05-23", end: null });
    });

    it("ignores non-Event JSON-LD nodes", () => {
      const html = `<script type="application/ld+json">${JSON.stringify({
        "@type": "Organization",
        name: "Kallang",
        startDate: "2026-12-13",
      })}</script>`;
      expect(extractKallangDate(html)).toBeNull();
    });

    it("extracts 'Date: DD Mon YYYY' label from prose", () => {
      const html = `<div>Some intro <strong>Date:</strong> 23 May 2026, Saturday</div>`;
      expect(extractKallangDate(html)).toEqual({ start: "2026-05-23", end: null });
    });

    it("extracts 'Date: DD Mon YYYY - DD Mon YYYY' range", () => {
      const html = `<div>Date: 13 Dec 2026 - 21 Dec 2026</div>`;
      expect(extractKallangDate(html)).toEqual({
        start: "2026-12-13",
        end: "2026-12-21",
      });
    });

    it("extracts compact same-month range 'Date: DD - DD Mon YYYY'", () => {
      const html = `<div>Date: 13 - 21 Dec 2026</div>`;
      expect(extractKallangDate(html)).toEqual({
        start: "2026-12-13",
        end: "2026-12-21",
      });
    });

    it("extracts 'Saturday, 23 May 2026' weekday-prefixed date", () => {
      const html = `<h2>Saturday, 23 May 2026</h2>`;
      expect(extractKallangDate(html)).toEqual({ start: "2026-05-23", end: null });
    });

    it("does not match arbitrary 'DD Mon YYYY' in body without label or weekday", () => {
      // Conservative: bare body text shouldn't override the card date.
      const html = `<p>Past performances on 1 Jan 2024 were held here.</p>`;
      expect(extractKallangDate(html)).toBeNull();
    });

    it("prefers JSON-LD when both prose and JSON-LD are present", () => {
      const html = `
        <script type="application/ld+json">${JSON.stringify({
          "@type": "Event",
          startDate: "2026-12-13",
        })}</script>
        <p>Date: 1 Jan 2030</p>
      `;
      expect(extractKallangDate(html)).toEqual({ start: "2026-12-13", end: null });
    });
  });

  // Distinct helper because extractKallangDate intentionally drops the time
  // component (date-only contract). extractKallangJsonLdInstant exposes the
  // full ISO start (and optional end) when JSON-LD provides one, so the
  // sportshub enrichment pipeline can use it to fix single-day concerts
  // whose listing card carries only a date (G.E.M. 2026-05-23 audit).
  describe("extractKallangJsonLdInstant", () => {
    it("returns null for empty html", () => {
      expect(extractKallangJsonLdInstant("")).toBeNull();
    });

    it("returns null when no JSON-LD present", () => {
      expect(extractKallangJsonLdInstant("<html><body>Just text</body></html>")).toBeNull();
    });

    it("returns null when JSON-LD startDate is date-only (no time component)", () => {
      const html = `<script type="application/ld+json">${JSON.stringify({
        "@type": "Event",
        startDate: "2026-05-23",
      })}</script>`;
      expect(extractKallangJsonLdInstant(html)).toBeNull();
    });

    it("extracts full ISO from MusicEvent JSON-LD with SGT offset", () => {
      const html = `<script type="application/ld+json">${JSON.stringify({
        "@type": "MusicEvent",
        startDate: "2026-05-23T20:00:00+08:00",
        endDate: "2026-05-23T20:00:00+08:00",
      })}</script>`;
      expect(extractKallangJsonLdInstant(html)).toEqual({
        start: "2026-05-23T20:00:00+08:00",
        end: "2026-05-23T20:00:00+08:00",
      });
    });

    it("extracts start when JSON-LD has time but no endDate", () => {
      const html = `<script type="application/ld+json">${JSON.stringify({
        "@type": "Event",
        startDate: "2026-06-13T19:30:00+08:00",
      })}</script>`;
      expect(extractKallangJsonLdInstant(html)).toEqual({
        start: "2026-06-13T19:30:00+08:00",
        end: null,
      });
    });

    it("goes on to the next Event when the first has a date without a time", () => {
      const html = `<script type="application/ld+json">${JSON.stringify([
        { "@type": "Event", startDate: "2026-05-22", endDate: "2026-05-24T22:00:00+08:00" },
        { "@type": ["Thing", "Festival"], startDate: "2026-05-23T20:00:00+08:00" },
      ])}</script>`;
      expect(extractKallangJsonLdInstant(html)).toEqual({
        start: "2026-05-23T20:00:00+08:00",
        end: null,
      });
    });

    it("ignores malformed startDate strings", () => {
      const html = `<script type="application/ld+json">${JSON.stringify({
        "@type": "Event",
        startDate: "not a date",
      })}</script>`;
      expect(extractKallangJsonLdInstant(html)).toBeNull();
    });

    it("extracts from @graph wrapper", () => {
      const html = `<script type="application/ld+json">${JSON.stringify({
        "@graph": [
          { "@type": "Organization", name: "Kallang" },
          { "@type": "SportsEvent", startDate: "2026-12-13T10:00:00+08:00" },
        ],
      })}</script>`;
      expect(extractKallangJsonLdInstant(html)).toEqual({
        start: "2026-12-13T10:00:00+08:00",
        end: null,
      });
    });
  });

  describe("needsTimeEnrichment", () => {
    // An event "needs" detail-page time enrichment when its start_time is a
    // date-only midnight PLACEHOLDER (no real show clock). Three serialised
    // forms all mean the same thing and must ALL be detected:

    it("UTC-midnight literal (card had no time → parseDateString date-only)", () => {
      expect(needsTimeEnrichment("2026-07-24T00:00:00.000Z")).toBe(true);
    });

    it("SGT-midnight literal (applyDateAutoFix +08:00 date-only fallback)", () => {
      expect(needsTimeEnrichment("2026-07-24T00:00:00+08:00")).toBe(true);
    });

    // THE BUG (audit 2026-06-22): DeepSeek auto-resolve writes an SGT-midnight
    // that gets normalised to the UTC wire form `…T16:00:00+00:00` (= SGT
    // next-day 00:00). The old check read the LITERAL native hour (16) and so
    // returned false, skipping enrichment — MAMAMOO/EXO/etc. stayed at
    // midnight even though the detail JSON-LD carried 20:00.
    it("SGT-midnight serialised as UTC 16:00 (+00:00) — the regression", () => {
      expect(needsTimeEnrichment("2026-07-30T16:00:00+00:00")).toBe(true);
      expect(needsTimeEnrichment("2026-07-30T16:00:00.000Z")).toBe(true);
    });

    it("does NOT flag a real show time (8pm SGT)", () => {
      expect(needsTimeEnrichment("2026-07-31T20:00:00+08:00")).toBe(false);
    });

    it("does NOT flag a real show time expressed in UTC (12:00Z = 20:00 SGT)", () => {
      expect(needsTimeEnrichment("2026-07-31T12:00:00.000Z")).toBe(false);
    });

    it("flags a null/empty start_time", () => {
      expect(needsTimeEnrichment(null)).toBe(true);
      expect(needsTimeEnrichment(undefined)).toBe(true);
    });
  });
});
