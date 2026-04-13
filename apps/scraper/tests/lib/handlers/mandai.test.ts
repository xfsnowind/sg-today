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

  it("handles Date constructor throwing in first try block", () => {
    const OrigDate = globalThis.Date;
    let callCount = 0;
    // Replace Date so the first non-fallback new Date(label) call throws
    const MockDate = function (...args: unknown[]) {
      if (args.length === 1 && args[0] === "throw-me") {
        callCount++;
        if (callCount === 1) throw new Error("forced");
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
      const result = parseMandaiDate("throw-me");
      // Should fall through to regex extraction, which won't match, then fallback
      expect(new OrigDate(result).toISOString()).toBe(result);
    } finally {
      globalThis.Date = OrigDate;
    }
  });

  it("handles Date constructor throwing in regex extraction block", () => {
    const OrigDate = globalThis.Date;
    let callCount = 0;
    const MockDate = function (...args: unknown[]) {
      callCount++;
      // The string "Event on 15 Apr 2026" will first try new Date("Event on 15 Apr 2026") which
      // returns Invalid Date (NaN), then extract "15 Apr 2026" via regex and try new Date("15 Apr 2026").
      // We want the second new Date() call to throw.
      if (args.length === 1 && args[0] === "15 Apr 2026" && callCount > 1) {
        throw new Error("forced in regex block");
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
      // "Event on 15 Apr 2026" — first Date("Event on 15 Apr 2026") is NaN,
      // regex extracts "15 Apr 2026", second Date("15 Apr 2026") throws
      const result = parseMandaiDate("Event on 15 Apr 2026");
      // Falls through to final fallback: new Date().toISOString()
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
