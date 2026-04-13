import { describe, it, expect } from "vitest";
import { parseSentosaDate, handle } from "../../../src/lib/handlers/sentosa.js";

describe("parseSentosaDate", () => {
  it("parses a valid ISO-like date as SGT", () => {
    const result = parseSentosaDate("2026-04-01T00:00:00");
    // "2026-04-01T00:00:00+08:00" in UTC is "2026-03-31T16:00:00.000Z"
    expect(result).toBe("2026-03-31T16:00:00.000Z");
  });

  it("parses a date with time component", () => {
    const result = parseSentosaDate("2026-06-15T14:30:00");
    // "2026-06-15T14:30:00+08:00" in UTC is "2026-06-15T06:30:00.000Z"
    expect(result).toBe("2026-06-15T06:30:00.000Z");
  });

  it("parses midnight as SGT correctly", () => {
    const result = parseSentosaDate("2026-12-25T00:00:00");
    // Midnight SGT = previous day 16:00 UTC
    expect(result).toBe("2026-12-24T16:00:00.000Z");
  });

  it("returns current date ISO for empty string", () => {
    const before = new Date();
    const result = parseSentosaDate("");
    const after = new Date();
    const parsed = new Date(result);
    expect(parsed.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(parsed.getTime()).toBeLessThanOrEqual(after.getTime() + 1000);
  });

  it("returns current date ISO for invalid date string", () => {
    const before = new Date();
    const result = parseSentosaDate("not-a-date");
    const after = new Date();
    const parsed = new Date(result);
    expect(parsed.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(parsed.getTime()).toBeLessThanOrEqual(after.getTime() + 1000);
  });

  it("always returns a valid ISO string", () => {
    const inputs = ["2026-04-01T00:00:00", "2026-12-31T23:59:59", "", "garbage"];
    for (const input of inputs) {
      const result = parseSentosaDate(input);
      expect(() => new Date(result)).not.toThrow();
      expect(new Date(result).toISOString()).toBe(result);
    }
  });

  it("handles Date constructor throwing in try block", () => {
    const OrigDate = globalThis.Date;
    const MockDate = function (...args: unknown[]) {
      if (args.length === 1 && typeof args[0] === "string" && args[0].includes("throw-trigger")) {
        throw new Error("forced");
      }
      // @ts-expect-error -- calling original constructor
      return new OrigDate(...args);
    } as unknown as DateConstructor;
    MockDate.prototype = OrigDate.prototype;
    MockDate.now = OrigDate.now;
    MockDate.UTC = OrigDate.UTC;
    MockDate.parse = OrigDate.parse;
    globalThis.Date = MockDate;

    try {
      // "throw-trigger" will be passed as "throw-trigger+08:00" to new Date(), which throws
      const result = parseSentosaDate("throw-trigger");
      // Should fall through to final fallback: new Date().toISOString()
      expect(new OrigDate(result).toISOString()).toBe(result);
    } finally {
      globalThis.Date = OrigDate;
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
