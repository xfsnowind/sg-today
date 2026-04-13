import { describe, it, expect, vi } from "vitest";
import { parseMandaiDate, handle } from "../../../src/lib/handlers/mandai.js";

describe("parseMandaiDate", () => {
  it("parses a valid date string", () => {
    const result = parseMandaiDate("2026-04-15");
    expect(result).toBe(new Date("2026-04-15").toISOString());
  });

  it("parses a full ISO datetime string", () => {
    const result = parseMandaiDate("2026-06-01T10:00:00Z");
    expect(result).toBe(new Date("2026-06-01T10:00:00Z").toISOString());
  });

  it("parses a human-readable date string like '15 Apr 2026'", () => {
    const result = parseMandaiDate("15 Apr 2026");
    const d = new Date("15 Apr 2026");
    expect(result).toBe(d.toISOString());
  });

  it("takes the first element when given an array", () => {
    const result = parseMandaiDate(["2026-04-15", "2026-04-20"]);
    expect(result).toBe(new Date("2026-04-15").toISOString());
  });

  it("returns current date ISO for undefined input", () => {
    const before = new Date();
    const result = parseMandaiDate(undefined);
    const after = new Date();
    // The result should be a valid ISO string within the current time window
    const parsed = new Date(result);
    expect(parsed.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(parsed.getTime()).toBeLessThanOrEqual(after.getTime() + 1000);
  });

  it("returns current date ISO for an empty array", () => {
    const before = new Date();
    const result = parseMandaiDate([]);
    const after = new Date();
    const parsed = new Date(result);
    expect(parsed.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(parsed.getTime()).toBeLessThanOrEqual(after.getTime() + 1000);
  });

  it("returns current date ISO for an empty string", () => {
    // new Date("") returns Invalid Date, so it should fall through to extraction or fallback
    const before = new Date();
    const result = parseMandaiDate("");
    const after = new Date();
    const parsed = new Date(result);
    expect(parsed.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(parsed.getTime()).toBeLessThanOrEqual(after.getTime() + 1000);
  });

  it("returns current date ISO for completely invalid string", () => {
    const before = new Date();
    const result = parseMandaiDate("not a date at all");
    const after = new Date();
    const parsed = new Date(result);
    expect(parsed.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(parsed.getTime()).toBeLessThanOrEqual(after.getTime() + 1000);
  });

  it("extracts date from text containing a date pattern like '15 Apr 2026'", () => {
    const result = parseMandaiDate("Event on 15 Apr 2026 at the zoo");
    // The regex should extract "15 Apr 2026" from within the string
    const d = new Date("15 Apr 2026");
    expect(result).toBe(d.toISOString());
  });

  it("returns a valid ISO string for any input", () => {
    const inputs: (string | string[] | undefined)[] = [
      "2026-01-01",
      ["2026-12-31"],
      undefined,
      "garbage",
    ];
    for (const input of inputs) {
      const result = parseMandaiDate(input);
      expect(() => new Date(result)).not.toThrow();
      expect(new Date(result).toISOString()).toBe(result);
    }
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
