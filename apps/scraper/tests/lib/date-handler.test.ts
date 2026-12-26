import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { DateFormatRule } from "@sg-today/types";

// Learned rules are `date_format_rules` rows in the shared PostgREST fake, read
// and run by the real rule engine.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import {
  extractDateTime,
  registerHandler,
  scheduleToISO,
} from "../../src/lib/dates/date-handler.js";
import { drainRuleReadFailures } from "../../src/lib/rules/learned-rules.js";
import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";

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

  it("answers what the source's own handler makes of the text and the listing's dates", async () => {
    registerHandler("custom-source", async () => ({
      handle: (text, hints) => ({
        date: hints?.startDate ?? null,
        start: text === "doors at three" ? "15:00" : null,
        end: null,
        endDate: hints?.endDate ?? null,
      }),
    }));
    const hints = { startDate: "2026-05-20", endDate: "2026-05-22" };

    expect(await extractDateTime("doors at three", "custom-source", hints)).toEqual({
      date: "2026-05-20",
      start: "15:00",
      end: null,
      endDate: "2026-05-22",
    });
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

  it("dates undated recurring text by the clock", async () => {
    // A weekly schedule's next session is the next Saturday from today.
    const result = await extractDateTime("Every Saturday : 10AM to 12PM", "unknown-source");
    expect(result).toEqual({ start: "10:00", end: "12:00", date: "2026-04-18", endDate: null });
  });

  describe("a source handler that fails is reported in the digest (#292)", () => {
    beforeEach(() => {
      resetStructureWarnings();
      vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("records a handler that throws once per source, with a count, and still falls through", async () => {
      registerHandler("throwing-source", async () => ({
        handle: () => {
          throw new TypeError("Cannot read properties of undefined (reading 'match')");
        },
      }));

      const first = await extractDateTime("Sun, 17 May 2026 10AM - 1PM", "throwing-source");
      await extractDateTime("Sat, 23 May 2026 2PM - 4PM", "throwing-source");
      await extractDateTime("doors open after sunset", "throwing-source");

      // The shared parser still dates the text the handler failed on.
      expect(first).toEqual({
        start: "10:00",
        end: "13:00",
        date: "2026-05-17",
        endDate: "2026-05-17",
      });
      const warnings = drainStructureWarnings();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatchObject({ source: "throwing-source", count: 3 });
      expect(warnings[0].sample).toContain("Cannot read properties of undefined");
      // A parser break, so it escalates the subject like a learned rule that throws.
      expect(warnings[0].kind).toBeUndefined();
      expect(warnings[0].truncation).toBeUndefined();
      expect(String(vi.mocked(console.error).mock.calls[0])).toContain("throwing-source");
    });

    it("records a handler module that fails to load once per run, apart from a throwing handler", async () => {
      const loader = vi.fn(async () => {
        throw new Error("Cannot find module './handlers/broken.js'");
      });
      registerHandler("unloadable-source", loader);
      registerHandler("throwing-source-2", async () => ({
        handle: () => {
          throw new Error("boom");
        },
      }));

      const first = await extractDateTime("Sun, 17 May 2026 10AM - 1PM", "unloadable-source");
      await extractDateTime("Sat, 23 May 2026 2PM - 4PM", "unloadable-source");
      await extractDateTime("Fri, 29 May 2026 7PM - 9PM", "unloadable-source");
      await extractDateTime("Sun, 17 May 2026 10AM - 1PM", "throwing-source-2");

      expect(first).toEqual({
        start: "10:00",
        end: "13:00",
        date: "2026-05-17",
        endDate: "2026-05-17",
      });
      const warnings = drainStructureWarnings();
      const load = warnings.filter((w) => w.source === "unloadable-source");
      const thrown = warnings.filter((w) => w.source === "throwing-source-2");
      expect(load).toHaveLength(1);
      expect(load[0].count).toBe(1);
      expect(load[0].sample).toContain("Cannot find module");
      expect(thrown).toHaveLength(1);
      expect(load[0].selector).not.toBe(thrown[0].selector);
      expect(load[0].detail).not.toBe(thrown[0].detail);
    });

    it("records nothing for a handler that returns null or an answer", async () => {
      registerHandler("quiet-source", async () => ({ handle: () => null }));
      registerHandler("answering-source", async () => ({
        handle: () => ({ start: "15:00", end: null, date: "2026-05-20", endDate: null }),
      }));

      await extractDateTime("Fri, 16 May 2026 2PM - 4PM", "quiet-source");
      await extractDateTime("some text", "answering-source");

      expect(drainStructureWarnings()).toEqual([]);
    });
  });

  // Without the source the digest would not say whose day it is.
  it("reports a day that does not exist under the source of the text", async () => {
    expect(await extractDateTime("29 Feb 2026 7PM", "calendar-source")).toBeNull();
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ source: "calendar-source" }),
    ]);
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

  // #399 — the end clock belongs to the morning after the last night.
  it.each([
    ["one night", "2026-12-26", null, "22:00", "02:00", "2026-12-27T02:00:00+08:00"],
    [
      "one night, end date given",
      "2026-12-26",
      "2026-12-26",
      "22:00",
      "02:00",
      "2026-12-27T02:00:00+08:00",
    ],
    [
      "nights 26 to 28 Dec",
      "2026-12-26",
      "2026-12-28",
      "22:00",
      "02:00",
      "2026-12-29T02:00:00+08:00",
    ],
    ["until midnight", "2026-12-31", null, "21:00", "00:00", "2027-01-01T00:00:00+08:00"],
    [
      "one night, end date already the next morning",
      "2026-12-31",
      "2027-01-01",
      "22:00",
      "02:00",
      "2027-01-01T02:00:00+08:00",
    ],
  ])("ends past midnight on the next day: %s", (_case, date, endDate, start, end, expected) => {
    expect(scheduleToISO({ date, start, end, endDate })).toEqual([
      `${date}T${start}:00+08:00`,
      expected,
    ]);
  });

  it("reads an nparks night that names its next morning as one night", async () => {
    const parsed = await extractDateTime(
      "Thu, 31 Dec 2026 - Fri, 01 Jan 2027 10:00PM - 02:00AM",
      "nparks",
    );
    expect(scheduleToISO(parsed!)).toEqual([
      "2026-12-31T22:00:00+08:00",
      "2027-01-01T02:00:00+08:00",
    ]);
  });

  it("takes the end day a parser knows as it is", () => {
    const two = { date: "2026-12-26", start: "22:00", end: "02:00", endDate: "2026-12-27" };
    expect(scheduleToISO({ ...two, endDay: "2026-12-28" })?.[1]).toBe("2026-12-28T02:00:00+08:00");
  });

  it.each([
    ["an end at 08:00 or later", "22:00", "09:00", "2026-12-26T09:00:00+08:00"],
    ["no start clock", null, "02:00", "2026-12-26T02:00:00+08:00"],
    ["midnight to midnight", "00:00", "00:00", "2026-12-26T00:00:00+08:00"],
  ])("keeps the end on its own day: %s", (_case, start, end, expected) => {
    expect(scheduleToISO({ date: "2026-12-26", start, end, endDate: null })?.[1]).toBe(expected);
  });

  // A parser that doubles a "18:00 PM" gave 30:00, and Postgres refused the whole batch.
  it.each([
    ["24:00", "2026-06-15T23:00:00+08:00"],
    ["30:15", "2026-06-15T23:15:00+08:00"],
  ])("writes an hour past 23 as 23: %s", (end, expected) => {
    expect(
      scheduleToISO({ date: "2026-06-15", start: "18:00", end, endDate: "2026-06-15" })?.[1],
    ).toBe(expected);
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

  it("gives no time for a day or a minute that does not exist", () => {
    const iso = (date: string, start: string | null, endDate: string | null = null) =>
      scheduleToISO({ date, start, end: null, endDate });
    expect(iso("2027-02-29", "19:30")).toEqual([null, null]);
    expect(iso("2026-06-15", "19:75")).toEqual([null, null]);
    expect(iso("2026-06-15", "19:30", "2026-06-31")).toEqual(["2026-06-15T19:30:00+08:00", null]);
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
