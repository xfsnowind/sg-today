import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { looksLikePlaceholderInstant } from "../../src/lib/jsonld/jsonld-event-safe.js";

describe("looksLikePlaceholderInstant", () => {
  // A midnight instant 365+ days ahead of the clock is a placeholder, so the
  // clock is held: 03:00 SGT on 22 Dec 2026.
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-21T19:00:00Z"), toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("flags 0001-01-01 sentinel", () => {
    expect(looksLikePlaceholderInstant("0001-01-01T00:00:00+08:00")).toBe(true);
    expect(looksLikePlaceholderInstant("0001-01-01")).toBe(true);
  });

  it("flags far-future placeholder years (>= 2099)", () => {
    expect(looksLikePlaceholderInstant("2099-01-01T00:00:00+08:00")).toBe(true);
    expect(looksLikePlaceholderInstant("2100-01-01")).toBe(true);
  });

  it("flags a midnight instant 365 or more days after now", () => {
    // The natgallery year-roll bug case: midnight ISO that's actually a
    // placeholder sitting > 1 year out.
    expect(looksLikePlaceholderInstant("2031-03-02T00:00:00+08:00")).toBe(true);
    expect(looksLikePlaceholderInstant("2031-03-02T00:00:00.000+08:00")).toBe(true);
  });

  it("returns false for valid concrete dates within a reasonable horizon", () => {
    expect(looksLikePlaceholderInstant("2026-01-15T19:30:00+08:00")).toBe(false);
    // Within ~1 year and a real timestamp: not a placeholder.
    expect(looksLikePlaceholderInstant("2027-06-15T19:30:00+08:00")).toBe(false);
    // A midnight instant inside the 365-day horizon is a date, not a placeholder.
    expect(looksLikePlaceholderInstant("2027-06-15T00:00:00+08:00")).toBe(false);
  });

  it("treats empty / missing / unparseable input as placeholder", () => {
    expect(looksLikePlaceholderInstant("")).toBe(true);
    expect(looksLikePlaceholderInstant("not-a-date")).toBe(true);
  });
});
