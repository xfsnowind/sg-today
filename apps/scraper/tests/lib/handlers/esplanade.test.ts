import { describe, it, expect } from "vitest";
import { parseDateString, handle } from "../../../src/lib/handlers/esplanade.js";
import { parseDateRangeString } from "../../../src/lib/dates/date-utils.js";

describe("parseDateString (re-export of parseDateRangeString)", () => {
  it("is the same function as parseDateRangeString", () => {
    expect(parseDateString).toBe(parseDateRangeString);
  });

  it("parses a standard date range '1 Apr - 23 Aug 2026'", () => {
    const [start, end] = parseDateString("1 Apr - 23 Aug 2026");
    expect(start).toBe("2026-04-01T00:00:00.000Z");
    expect(end).toBe("2026-08-23T00:00:00.000Z");
  });

  it("parses a range with both years '1 Apr 2026 - 23 Aug 2026'", () => {
    const [start, end] = parseDateString("1 Apr 2026 - 23 Aug 2026");
    expect(start).toBe("2026-04-01T00:00:00.000Z");
    expect(end).toBe("2026-08-23T00:00:00.000Z");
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
