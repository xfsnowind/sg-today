import { describe, it, expect } from "vitest";
import { parseDate, handle } from "../../../src/lib/handlers/stb.js";

// A card gives a day and no time, so parseDate returns that day's SGT midnight.
// Deliberately changed (#261): it was UTC midnight, "2026-04-15T00:00:00.000Z",
// which is 08:00 SGT, and the site showed "8:00 am" for a time nobody published.
describe("parseDate", () => {
  it("parses a valid MM-DD-YYYY date", () => {
    const result = parseDate("04-15-2026");
    expect(result).toBe("2026-04-15T00:00:00+08:00");
  });

  it("parses January 1st correctly", () => {
    const result = parseDate("01-01-2026");
    expect(result).toBe("2026-01-01T00:00:00+08:00");
  });

  it("parses December 31st correctly", () => {
    const result = parseDate("12-31-2026");
    expect(result).toBe("2026-12-31T00:00:00+08:00");
  });

  it("parses leap year date Feb 29", () => {
    const result = parseDate("02-29-2024");
    expect(result).toBe("2024-02-29T00:00:00+08:00");
  });

  // Deliberately changed (#269): a DD-MM-YYYY "15-04-2026" fits the MM-DD-YYYY
  // regex, and `Date.UTC(2026, 14, 4)` rolled month 15 over into March of the
  // NEXT year — an event dated 11 months out with nothing to show for it. The
  // calendar now decides, and a card STB dates unreadably is reported by
  // `reportUndatedCards` instead of being dated wrongly.
  it("rejects an out-of-range month (15-04-2026), which used to read as 4 Mar 2027", () => {
    expect(parseDate("15-04-2026")).toBeNull();
  });

  it("rejects a day its month does not have", () => {
    // Date.UTC rolled these into the next month without a word.
    expect(parseDate("04-31-2026")).toBeNull();
    expect(parseDate("02-30-2026")).toBeNull();
    expect(parseDate("02-29-2027")).toBeNull();
    expect(parseDate("00-10-2026")).toBeNull();
    expect(parseDate("06-00-2026")).toBeNull();
  });

  it("still parses 29 Feb of a leap year", () => {
    expect(parseDate("02-29-2028")).toBe("2028-02-29T00:00:00+08:00");
  });

  it("returns null for YYYY-MM-DD format", () => {
    expect(parseDate("2026-04-15")).toBeNull();
  });

  it("returns null for single-digit month format", () => {
    expect(parseDate("4-15-2026")).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(parseDate("")).toBeNull();
  });

  it("returns null for non-date string", () => {
    expect(parseDate("hello world")).toBeNull();
  });

  it("returns null for date without dashes", () => {
    expect(parseDate("04152026")).toBeNull();
  });

  it("returns null for date with slashes", () => {
    expect(parseDate("04/15/2026")).toBeNull();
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
