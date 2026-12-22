import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { DateFormatRule } from "@sg-today/types";

// Learned rules are `date_format_rules` rows in the shared PostgREST fake, read
// and run by the real rule engine.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/supabase.js", () => ({ supabase: db.client }));

import { extractDateTime, registerHandler, scheduleToISO } from "../../src/lib/date-handler.js";
import { clearRuleCache, drainRuleReadFailures } from "../../src/lib/rule-engine.js";

// The shared parser dates a weekday and picks the next session from the current
// day, so the clock is held at noon SGT on Sunday 12 Apr 2026.
const SUN_12_APR_NOON_SGT = new Date("2026-04-12T04:00:00Z");

/** Read by the shared parser as the next Friday, 17 Apr 2026, 19:00-21:00. */
const EVERY_FRIDAY = "Every Friday : 7PM to 9PM";

/** An active learned sistic rule for `EVERY_FRIDAY` that answers a date the shared parser never would. */
function everyFridayRule(): DateFormatRule {
  return {
    id: "rule-1",
    source: "sistic",
    pattern_name: "every_friday",
    regex_pattern: "^Every Friday",
    extract_logic: 'return { date: "2026-04-24", start: "19:30", end: "21:30", endDate: null };',
    example_input: EVERY_FRIDAY,
    example_output: null,
    priority: 5,
    is_active: true,
    auto_generated: true,
    created_at: "2026-04-01T00:00:00Z",
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: SUN_12_APR_NOON_SGT, toFake: ["Date"] });
  db.reset();
  clearRuleCache();
  drainRuleReadFailures();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("extractDateTime", () => {
  it("returns result from shared parser when DB rules miss", async () => {
    const result = await extractDateTime("Every Thursdays : 8PM to 10.30PM", "sistic");
    expect(result).toEqual({ start: "20:00", end: "22:30", date: "2026-04-16", endDate: null });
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
    expect(result).toEqual({
      start: "16:15",
      end: "18:45",
      date: "2026-04-25",
      endDate: "2026-04-25",
    });
  });

  it("returns result for single-time sessions", async () => {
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
    // Tuesday to Sunday, read on a Sunday: today's session.
    const result = await extractDateTime("Tuesday - Sunday : 11AM - 6PM", "sistic");
    expect(result).toEqual({ start: "11:00", end: "18:00", date: "2026-04-12", endDate: null });
  });

  it("calls a registered custom handler", async () => {
    const answer = { start: "15:00", end: "17:00", date: "2026-05-20", endDate: null };
    const customHandler = vi.fn().mockReturnValue(answer);
    registerHandler("custom-source", async () => ({ handle: customHandler }));

    const result = await extractDateTime("some text for custom source", "custom-source");
    expect(customHandler).toHaveBeenCalledWith("some text for custom source", undefined);
    expect(result).toEqual(answer);
  });

  it("catches handler error and continues to next layer", async () => {
    registerHandler("error-source", async () => ({
      handle: () => {
        throw new Error("Handler exploded");
      },
    }));

    // Explicit-date text the shared parser reads once the handler has failed.
    const result = await extractDateTime("Sun, 17 May 2026 10AM - 1PM", "error-source");
    expect(result).toEqual({
      start: "10:00",
      end: "13:00",
      date: "2026-05-17",
      endDate: "2026-05-17",
    });
  });

  it("falls back to shared parsers for explicit-date text when source handler returns null (Layer 3.5)", async () => {
    registerHandler("layer35-source", async () => ({
      handle: () => null,
    }));

    const result = await extractDateTime("Fri, 16 May 2026 2PM - 4PM", "layer35-source");
    expect(result).toEqual({
      start: "14:00",
      end: "16:00",
      date: "2026-05-16",
      endDate: "2026-05-16",
    });
  });

  it("returns a learned DB rule's answer over the shared parser's for text both read", async () => {
    db.reset({ date_format_rules: [everyFridayRule()] });

    const result = await extractDateTime(EVERY_FRIDAY, "sistic");
    expect(result).toEqual({ date: "2026-04-24", start: "19:30", end: "21:30", endDate: null });
  });

  it("returns ISO datetime result for YYYY-MM-DDTHH:MM input", async () => {
    const result = await extractDateTime("2026-06-15T14:30", "sistic");
    expect(result).toEqual({ date: "2026-06-15", start: "14:30", endDate: null, end: null });
  });

  it("returns ISO date-only result for YYYY-MM-DD input", async () => {
    const result = await extractDateTime("2026-06-15", "sistic");
    expect(result).toEqual({ date: "2026-06-15", start: null, endDate: null, end: null });
  });

  it("skips the learned rules when their read fails and continues to the shared parser", async () => {
    db.reset({ date_format_rules: [everyFridayRule()] });
    db.fault = (req) =>
      req.table === "date_format_rules"
        ? { error: { message: "DB connection failed" } }
        : undefined;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await extractDateTime(EVERY_FRIDAY, "sistic");
    expect(result).toEqual({ start: "19:00", end: "21:00", date: "2026-04-17", endDate: null });
  });

  it("dates undated recurring text by the clock even when given an eventDate", async () => {
    // eventDate only sets the year of grouped dates; a weekly schedule's next
    // session is the next Saturday from today.
    const result = await extractDateTime("Every Saturday : 10AM to 12PM", "unknown-source", {
      eventDate: "2026-07-04",
    });
    expect(result).toEqual({ start: "10:00", end: "12:00", date: "2026-04-18", endDate: null });
  });

  it("passes context.eventDate to shared parsers for explicit-date text at Layer 3.5", async () => {
    registerHandler("ctx-source", async () => ({
      handle: () => null,
    }));

    const result = await extractDateTime("Sat, 04 Jul 2026 3PM - 5PM", "ctx-source", {
      eventDate: "2026-07-04",
    });
    expect(result).toEqual({
      start: "15:00",
      end: "17:00",
      date: "2026-07-04",
      endDate: "2026-07-04",
    });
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

  it("returns null when date is null", () => {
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

  it("uses endDate with midnight when endDate is set but end time is null", () => {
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

  it("ends on the start date when endDate is null but an end time is set", () => {
    const result = scheduleToISO({
      date: "2026-06-15",
      start: "09:00",
      end: "17:00",
      endDate: null,
    });
    expect(result).toEqual(["2026-06-15T09:00:00+08:00", "2026-06-15T17:00:00+08:00"]);
  });
});
