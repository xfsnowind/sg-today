import { describe, it, expect, vi } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/rule-engine.js", () => ({
  loadRules: vi.fn().mockResolvedValue([]),
  tryRules: vi.fn().mockReturnValue(null),
}));

import { extractDateTime, registerHandler } from "../../src/lib/date-handler.js";

describe("extractDateTime", () => {
  it("returns result from shared parser when DB rules miss", async () => {
    const result = await extractDateTime("Every Thursdays : 8PM to 10.30PM", "sistic");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("20:00");
    expect(result!.end).toBe("22:30");
  });

  it("returns null for unparseable text", async () => {
    const result = await extractDateTime("TBA", "sistic");
    expect(result).toBeNull();
  });

  it("returns null for empty text", async () => {
    const result = await extractDateTime("", "sistic");
    expect(result).toBeNull();
  });

  it("returns null for very short text", async () => {
    const result = await extractDateTime("hi", "sistic");
    expect(result).toBeNull();
  });

  it("returns result for multi-session dates", async () => {
    const result = await extractDateTime(
      "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>",
      "sistic",
    );
    expect(result).not.toBeNull();
    expect(result!.date).toBeDefined();
  });

  it("returns result for single-time sessions", async () => {
    const result = await extractDateTime(
      "<p>Sun, 12 Apr 2026 10.30AM</p><p>Thu, 30 Apr 2026, 1PM</p>",
      "sistic",
    );
    expect(result).not.toBeNull();
    expect(result!.start).toBeDefined();
  });

  it("returns result for time range format", async () => {
    const result = await extractDateTime("Tuesday - Sunday : 11AM - 6PM", "sistic");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("11:00");
    expect(result!.end).toBe("18:00");
  });

  it("calls a registered custom handler", async () => {
    const customHandler = vi.fn().mockReturnValue({
      start: "15:00",
      end: "17:00",
      date: "2026-05-20",
      endDate: null,
    });
    registerHandler("custom-source", async () => ({ handle: customHandler }));

    const result = await extractDateTime("some text for custom source", "custom-source");
    expect(customHandler).toHaveBeenCalledWith("some text for custom source", undefined);
    expect(result).not.toBeNull();
    expect(result!.start).toBe("15:00");
  });

  it("catches handler error and continues to next layer", async () => {
    registerHandler("error-source", async () => ({
      handle: () => {
        throw new Error("Handler exploded");
      },
    }));

    // Text that won't match shared parsers either, so returns null without crashing
    const result = await extractDateTime("some unparseable text here", "error-source");
    expect(result).toBeNull();
  });

  it("falls back to shared parsers for explicit-date text when source handler returns null (Layer 3.5)", async () => {
    registerHandler("layer35-source", async () => ({
      handle: () => null,
    }));

    const result = await extractDateTime("Fri, 16 May 2026 2PM - 4PM", "layer35-source");
    expect(result).not.toBeNull();
    expect(result!.date).toBe("2026-05-16");
    expect(result!.start).toBe("14:00");
    expect(result!.end).toBe("16:00");
  });
});
