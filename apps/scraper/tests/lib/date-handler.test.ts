import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));

const mockLoadRules = vi.fn().mockResolvedValue([]);
const mockTryRules = vi.fn().mockReturnValue(null);
vi.mock("../../src/lib/rule-engine.js", () => ({
  loadRules: (...args: unknown[]) => mockLoadRules(...args),
  tryRules: (...args: unknown[]) => mockTryRules(...args),
}));

import { extractDateTime, registerHandler, scheduleToISO } from "../../src/lib/date-handler.js";

// The session parsers pick the next session from the current day, so the cases
// that depend on it hold the clock at noon SGT on Sunday 12 Apr 2026.
const SUN_12_APR_NOON_SGT = new Date("2026-04-12T04:00:00Z");

afterEach(() => {
  vi.useRealTimers();
});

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
    vi.useFakeTimers({ now: SUN_12_APR_NOON_SGT, toFake: ["Date"] });
    const result = await extractDateTime(
      "<p>Fri, 03 Apr 2026 10AM - 12.30PM</p><p>Sat, 25 Apr 2026 4.15PM - 6.45PM</p>",
      "sistic",
    );
    expect(result).toEqual({
      start: "16:15",
      end: "18:45",
      date: "2026-04-25",
      endDate: "2026-04-25",
    });
  });

  it("returns result for single-time sessions", async () => {
    vi.useFakeTimers({ now: SUN_12_APR_NOON_SGT, toFake: ["Date"] });
    const result = await extractDateTime(
      "<p>Sun, 12 Apr 2026 10.30AM</p><p>Thu, 30 Apr 2026, 1PM</p>",
      "sistic",
    );
    expect(result).toEqual({
      start: "10:30",
      end: null,
      date: "2026-04-12",
      endDate: "2026-04-30",
    });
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

  it("returns DB rule result when tryRules matches (line 64)", async () => {
    const ruleResult = {
      date: "2026-08-01",
      start: "19:00",
      end: "21:00",
      endDate: null,
    };
    mockTryRules.mockReturnValueOnce(ruleResult);
    const result = await extractDateTime("some text that rules match", "sistic");
    expect(result).toBe(ruleResult);
  });

  it("returns ISO datetime result for YYYY-MM-DDTHH:MM input (line 58)", async () => {
    const result = await extractDateTime("2026-06-15T14:30", "sistic");
    expect(result).not.toBeNull();
    expect(result!.date).toBe("2026-06-15");
    expect(result!.start).toBe("14:30");
    expect(result!.endDate).toBeNull();
    expect(result!.end).toBeNull();
  });

  it("returns ISO date-only result for YYYY-MM-DD input", async () => {
    const result = await extractDateTime("2026-06-15", "sistic");
    expect(result).not.toBeNull();
    expect(result!.date).toBe("2026-06-15");
    expect(result!.start).toBeNull();
  });

  it("catches loadRules failure and continues (line 64)", async () => {
    mockLoadRules.mockRejectedValueOnce(new Error("DB connection failed"));
    // Non-ISO text that shared parsers can handle
    const result = await extractDateTime("Every Friday : 7PM to 9PM", "sistic");
    expect(result).not.toBeNull();
    expect(result!.start).toBe("19:00");
    expect(result!.end).toBe("21:00");
  });

  it("returns shared parser result with date for non-explicit-date text via context eventDate (line 75)", async () => {
    // Text has no explicit calendar date but parseMultiSessionNotes can produce a date
    // when given eventDate context — e.g. "Sat, 10AM - 12PM" with eventDate for year resolution
    const result = await extractDateTime("Every Saturday : 10AM to 12PM", "unknown-source", {
      eventDate: "2026-07-04",
    });
    expect(result).not.toBeNull();
    expect(result!.start).toBe("10:00");
    expect(result!.end).toBe("12:00");
  });

  it("passes context.eventDate to shared parsers for explicit-date text at Layer 3.5 (line 94)", async () => {
    registerHandler("ctx-source", async () => ({
      handle: () => null,
    }));

    const result = await extractDateTime("Sat, 04 Jul 2026 3PM - 5PM", "ctx-source", {
      eventDate: "2026-07-04",
    });
    expect(result).not.toBeNull();
    expect(result!.date).toBe("2026-07-04");
    expect(result!.start).toBe("15:00");
    expect(result!.end).toBe("17:00");
  });
});

describe("scheduleToISO", () => {
  it("converts a full ScheduleResult to ISO timestamp pair", () => {
    const result = scheduleToISO({
      date: "2026-06-15",
      start: "14:30",
      end: "16:00",
      endDate: null,
    });
    expect(result).toEqual(["2026-06-15T14:30:00+08:00", "2026-06-15T16:00:00+08:00"]);
  });

  it("returns null when date is null (line 110)", () => {
    const result = scheduleToISO({
      date: null,
      start: "14:30",
      end: "16:00",
      endDate: null,
    });
    expect(result).toBeNull();
  });

  it("defaults start time to midnight when start is null", () => {
    const result = scheduleToISO({
      date: "2026-06-15",
      start: null,
      end: null,
      endDate: null,
    });
    expect(result).toEqual(["2026-06-15T00:00:00+08:00", null]);
  });

  it("uses endDate with end time when both are provided", () => {
    const result = scheduleToISO({
      date: "2026-06-15",
      start: "14:30",
      end: "10:00",
      endDate: "2026-06-20",
    });
    expect(result).toEqual(["2026-06-15T14:30:00+08:00", "2026-06-20T10:00:00+08:00"]);
  });

  it("uses endDate with midnight when endDate is set but end time is null (line 110 branch)", () => {
    const result = scheduleToISO({
      date: "2026-06-15",
      start: "14:30",
      end: null,
      endDate: "2026-06-20",
    });
    expect(result).toEqual(["2026-06-15T14:30:00+08:00", "2026-06-20T00:00:00+08:00"]);
  });

  it("returns null endTime when no endDate and no end time", () => {
    const result = scheduleToISO({
      date: "2026-06-15",
      start: "09:00",
      end: null,
      endDate: null,
    });
    expect(result).toEqual(["2026-06-15T09:00:00+08:00", null]);
  });

  it("falls back to same date for endDate when endDate is undefined", () => {
    const result = scheduleToISO({
      date: "2026-06-15",
      start: "09:00",
      end: "17:00",
      endDate: null,
    });
    expect(result).toEqual(["2026-06-15T09:00:00+08:00", "2026-06-15T17:00:00+08:00"]);
  });
});
