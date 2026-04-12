import { describe, it, expect } from "vitest";
import { validateExtraction } from "../../src/lib/validator.js";

describe("validateExtraction", () => {
  it("passes valid event with specific time", () => {
    const r = validateExtraction({
      start_time: "2028-06-15T03:00:00+00:00",
      end_time: "2028-06-15T10:00:00+00:00",
      source: "sistic",
    });
    expect(r.valid).toBe(true);
    expect(r.issues).toHaveLength(0);
  });

  it("flags midnight UTC from time-providing source", () => {
    const r = validateExtraction({
      start_time: "2028-06-15T00:00:00.000Z",
      end_time: null,
      source: "sistic",
    });
    expect(r.valid).toBe(false);
    expect(r.issues).toContain("midnight_utc");
  });

  it("allows midnight UTC from date-only source", () => {
    const r = validateExtraction({
      start_time: "2028-06-15T00:00:00.000Z",
      end_time: null,
      source: "visitsg",
    });
    expect(r.valid).toBe(true);
  });

  it("flags inverted end_time", () => {
    const r = validateExtraction({
      start_time: "2028-06-15T11:00:00+00:00",
      end_time: "2028-06-15T00:00:00+00:00",
      source: "sistic",
    });
    expect(r.valid).toBe(false);
    expect(r.issues).toContain("inverted_end");
  });

  it("flags expired event", () => {
    const r = validateExtraction({
      start_time: "2025-01-01T00:00:00+00:00",
      end_time: "2025-01-02T00:00:00+00:00",
      source: "sistic",
    });
    expect(r.valid).toBe(false);
    expect(r.issues).toContain("expired");
  });

  it("allows future events without end_time", () => {
    const r = validateExtraction({
      start_time: "2027-06-01T10:00:00+00:00",
      end_time: null,
      source: "eventbrite",
    });
    expect(r.valid).toBe(true);
  });

  it("allows midnight from nlb (time-providing but API gives ISO)", () => {
    // NLB gives real times — but testing that midnight from a time source IS flagged
    const r = validateExtraction({
      start_time: "2028-06-15T00:00:00.000Z",
      end_time: null,
      source: "nlb",
    });
    expect(r.valid).toBe(false);
    expect(r.issues).toContain("midnight_utc");
  });

  it("allows midnight from natgallery (date-only source)", () => {
    const r = validateExtraction({
      start_time: "2028-06-15T00:00:00.000Z",
      end_time: null,
      source: "natgallery",
    });
    expect(r.valid).toBe(true);
  });

  it("flags multiple issues simultaneously", () => {
    const r = validateExtraction({
      start_time: "2025-06-15T00:00:00.000Z",
      end_time: "2025-06-14T00:00:00+00:00", // inverted AND expired
      source: "sistic",
    });
    expect(r.valid).toBe(false);
    expect(r.issues).toContain("midnight_utc");
    expect(r.issues).toContain("inverted_end");
    expect(r.issues).toContain("expired");
    expect(r.issues.length).toBe(3);
  });

  it("passes valid event without end_time from time source", () => {
    const r = validateExtraction({
      start_time: "2028-06-15T09:00:00+00:00",
      end_time: null,
      source: "gbtb",
    });
    expect(r.valid).toBe(true);
  });
});
