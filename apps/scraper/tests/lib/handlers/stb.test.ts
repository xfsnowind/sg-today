import { describe, it, expect } from "vitest";
import { parseDate, handle } from "../../../src/lib/handlers/stb.js";

describe("parseDate", () => {
  it("parses a valid MM-DD-YYYY date", () => {
    const result = parseDate("04-15-2026");
    expect(result).toBe("2026-04-15T00:00:00.000Z");
  });

  it("parses January 1st correctly", () => {
    const result = parseDate("01-01-2026");
    expect(result).toBe("2026-01-01T00:00:00.000Z");
  });

  it("parses December 31st correctly", () => {
    const result = parseDate("12-31-2026");
    expect(result).toBe("2026-12-31T00:00:00.000Z");
  });

  it("parses leap year date Feb 29", () => {
    const result = parseDate("02-29-2024");
    expect(result).toBe("2024-02-29T00:00:00.000Z");
  });

  // Pinned as it is today, not as it should be: a DD-MM-YYYY "15-04-2026" fits
  // the MM-DD-YYYY regex, and parseDate does not check the month range, so
  // Date.UTC(2026, 14, 4) rolls month 15 over into March of the next year.
  it("rolls an out-of-range month over instead of rejecting it (15-04-2026)", () => {
    expect(parseDate("15-04-2026")).toBe("2027-03-04T00:00:00.000Z");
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
