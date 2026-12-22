import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { validateExtraction } from "../../src/lib/validator.js";

// "expired" compares end_time with the clock. Held at the 03:00 SGT scrape of
// 22 Dec 2026, so the 2025 rows stay past and the 2027/2028 rows stay future.
const SCRAPE_0300_SGT_22_DEC_2026 = new Date("2026-12-21T19:00:00Z");

describe("validateExtraction", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: SCRAPE_0300_SGT_22_DEC_2026, toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes valid event with specific time", () => {
    const r = validateExtraction({
      start_time: "2028-06-15T03:00:00+00:00",
      end_time: "2028-06-15T10:00:00+00:00",
      source: "sistic",
      raw_date_text: "Thu, 15 Jun 2028 11.00am",
    });
    expect(r.valid).toBe(true);
    expect(r.issues).toHaveLength(0);
  });

  it("flags inverted end_time", () => {
    const r = validateExtraction({
      start_time: "2028-06-15T11:00:00+00:00",
      end_time: "2028-06-15T00:00:00+00:00",
      source: "sistic",
      raw_date_text: null,
    });
    expect(r).toEqual({ valid: false, issues: ["inverted_end"] });
  });

  // #277: an event that has ended is not a bad extraction. Ended rows stay
  // active for the Past archive, and the audit sent every one to autofix.
  it("passes an event that has already ended", () => {
    const r = validateExtraction({
      start_time: "2025-01-01T03:00:00+00:00",
      end_time: "2025-01-02T03:00:00+00:00",
      source: "sistic",
      raw_date_text: null,
    });
    expect(r).toEqual({ valid: true, issues: [] });
  });

  it("allows future events without end_time", () => {
    const r = validateExtraction({
      start_time: "2027-06-01T10:00:00+00:00",
      end_time: null,
      source: "eventbrite",
      raw_date_text: "2027-06-01 18:00",
    });
    expect(r.valid).toBe(true);
  });

  it("flags multiple issues simultaneously", () => {
    const r = validateExtraction({
      start_time: "2025-06-15T00:00:00+08:00",
      end_time: "2025-06-14T00:00:00+00:00", // inverted, and ended (not an issue)
      source: "sistic",
      raw_date_text: "Sun, 15 Jun 2025 7.30pm",
    });
    expect(r).toEqual({ valid: false, issues: ["midnight_sgt", "inverted_end"] });
  });

  describe("SGT midnight start (the date-only placeholder)", () => {
    it("flags it when the raw text names a clock time the start lost", () => {
      // nparks "Seeds, Stone & Spice": end kept 11:30, start fell to 00:00
      const r = validateExtraction({
        start_time: "2027-05-31T16:00:00+00:00",
        end_time: "2027-06-01T03:30:00+00:00",
        source: "nparks",
        raw_date_text: "Tue, 01 Jun 2027 10:00AM - 11:30AM",
      });
      expect(r.issues).toEqual(["midnight_sgt"]);
    });

    it("flags it from nlb when the raw text names a time", () => {
      const r = validateExtraction({
        start_time: "2028-06-15T00:00:00+08:00",
        end_time: null,
        source: "nlb",
        raw_date_text: "2028-06-15T11:10:00",
      });
      expect(r.issues).toEqual(["midnight_sgt"]);
    });

    it("allows a date-only row whose raw text names no clock time", () => {
      const r = validateExtraction({
        start_time: "2027-05-20T16:00:00+00:00",
        end_time: "2027-05-21T16:00:00+00:00",
        source: "sistic",
        raw_date_text: "Fri, 21 May - Sat, 22 May 2027",
      });
      expect(r.valid).toBe(true);
    });

    it("allows a date window whose end is also at SGT midnight (gbtb daily hours)", () => {
      const r = validateExtraction({
        start_time: "2027-08-28T16:00:00+00:00",
        end_time: "2027-08-29T16:00:00+00:00",
        source: "gbtb",
        raw_date_text: "Sun, 29 Aug - Mon, 30 Aug 2027  \n  10.00am - 5.00pm  \n  Flower Dome",
      });
      expect(r.valid).toBe(true);
    });

    it("allows it when the raw text itself names midnight", () => {
      const r = validateExtraction({
        start_time: "2027-07-06T16:00:00+00:00",
        end_time: "2027-07-09T15:30:00+00:00",
        source: "onepa",
        raw_date_text: "2027-07-07T00:00:00+00:00",
      });
      expect(r.valid).toBe(true);
    });

    it("allows it when the raw text names midnight as the start of a range", () => {
      const r = validateExtraction({
        start_time: "2027-05-22T16:00:00+00:00",
        end_time: "2027-05-23T02:45:00+00:00",
        source: "nparks",
        raw_date_text: "Sun, 23 May 2027 12:00AM - 10:45AM",
      });
      expect(r.valid).toBe(true);
    });

    it("does not read a dotted date as a clock time", () => {
      const r = validateExtraction({
        start_time: "2026-05-05T16:00:00+00:00",
        end_time: null,
        source: "eventbrite",
        raw_date_text: "06.05.2026",
      });
      expect(r.valid).toBe(true);
    });

    it("allows it from a date-only source", () => {
      for (const source of ["visitsg", "natgallery"]) {
        const r = validateExtraction({
          start_time: "2028-06-15T00:00:00+08:00",
          end_time: null,
          source,
          raw_date_text: "15 Jun 2028 7pm",
        });
        expect(r.valid).toBe(true);
      }
    });
  });

  describe("UTC midnight start (08:00 SGT)", () => {
    it("allows a real 08:00 start the raw text names", () => {
      for (const raw_date_text of [
        "Sat, 4 Jul 2026 8.00am - 9.00am Cloud Forest",
        "2026-09-12T08:00:00+08:00",
        "2026-06-20T08:00:00+00:00",
        "2027-04-13 08:00",
      ]) {
        const r = validateExtraction({
          start_time: "2026-07-04T00:00:00+00:00",
          end_time: null,
          source: "gbtb",
          raw_date_text,
        });
        expect(r.issues).toHaveLength(0);
      }
    });

    it("flags a date-only row stored at UTC midnight (raw text names no time)", () => {
      const r = validateExtraction({
        start_time: "2026-12-31T00:00:00+00:00",
        end_time: null,
        source: "sistic",
        raw_date_text: "Thu, 31 Dec - Fri, 01 Jan 2027",
      });
      expect(r).toEqual({ valid: false, issues: ["midnight_utc"] });
    });

    it("flags it when the raw text names a different time", () => {
      const r = validateExtraction({
        start_time: "2026-12-31T00:00:00+00:00",
        end_time: null,
        source: "meetup",
        raw_date_text: "2026-12-31T19:30:00+08:00",
      });
      expect(r.issues).toEqual(["midnight_utc"]);
    });

    it("does not take an ISO offset for the 08:00 it names", () => {
      const r = validateExtraction({
        start_time: "2026-12-31T00:00:00+00:00",
        end_time: null,
        source: "nlb",
        raw_date_text: "2026-12-31T11:10:00+08:00",
      });
      expect(r.issues).toEqual(["midnight_utc"]);
    });

    it("allows it from a date-only source", () => {
      const r = validateExtraction({
        start_time: "2028-06-15T00:00:00+00:00",
        end_time: null,
        source: "natgallery",
        raw_date_text: null,
      });
      expect(r.valid).toBe(true);
    });
  });

  it("passes valid event without end_time from time source", () => {
    const r = validateExtraction({
      start_time: "2028-06-15T09:00:00+00:00",
      end_time: null,
      source: "gbtb",
      raw_date_text: null,
    });
    expect(r.valid).toBe(true);
  });
});
