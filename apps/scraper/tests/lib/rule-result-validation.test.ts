/**
 * #400: the value a learned date rule returns is parsed where it enters the
 * host, so what `tryRules` hands on is a date `scheduleToISO` can write.
 *
 * Until #400 the host checked only that `result.date` was truthy. A
 * 5,000,010-character `date` came back whole from the sandbox and out of
 * `extractDateTime`, and a `date` of "2026-12-6" (or any other string) gave
 * `scheduleToISO` a null start, which sportshub and nparks write into the
 * NOT NULL `events.start_time`. Now the copy out of the sandbox stops at
 * `MAX_RESULT_TEXT` characters, and `tryRules` takes a date only in the rule
 * contract's `YYYY-MM-DD` (a one-digit month or day is padded) and a time only
 * as `HH:MM` (a one-digit hour is padded). Anything else is a rule failure,
 * recorded for the digest, and the next rule is tried, as for a throw.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: { from: vi.fn() } }));

import { drainRuleFailures } from "../../src/lib/rules/learned-rules.js";

import { tryRules } from "../../src/lib/rules/rule-engine.js";
import { MAX_RESULT_TEXT, runExtractSandboxed } from "../../src/lib/rules/rule-safety.js";
import { scheduleToISO } from "../../src/lib/dates/date-handler.js";
import type { DateFormatRule } from "@sg-today/types";

const TEXT = "Sat 26 Dec 2026, 7.30pm";
const HUGE_DATE = 'return { date: "2026-12-26" + "x".repeat(5000000), start: "19:30", end: null };';

function rule(pattern_name: string, extract_logic: string): DateFormatRule {
  return {
    id: pattern_name,
    source: "sportshub",
    pattern_name,
    regex_pattern: "Dec",
    extract_logic,
    example_input: null,
    example_output: null,
    priority: 5,
    is_active: true,
    auto_generated: true,
    created_at: "2026-12-01T00:00:00Z",
  } as DateFormatRule;
}

/** A rule returning `fields` as its result, written as a literal. */
function returning(pattern_name: string, fields: string): DateFormatRule {
  return rule(pattern_name, `return { ${fields} };`);
}

const GOOD = returning("good", 'date: "2026-12-26", start: "19:30", end: null, endDate: null');

let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  drainRuleFailures();
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warnSpy.mockRestore();
});

describe("the sandbox copies at most MAX_RESULT_TEXT characters of a result", () => {
  it("rejects a 5,000,010-character date field inside the sandbox, with a short reason", () => {
    let error: unknown;
    try {
      runExtractSandboxed(HUGE_DATE, TEXT);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toMatch(/"date"/);
    expect(message).toContain(String(MAX_RESULT_TEXT));
    expect(message.length).toBeLessThan(300);
  });

  it("rejects a huge field name without quoting it", () => {
    const body = 'var r = { date: "2026-12-26" }; r["k".repeat(5000000)] = 1; return r;';
    expect(() => runExtractSandboxed(body, TEXT)).toThrow(
      expect.objectContaining({ message: expect.stringMatching(/^.{0,300}$/s) }),
    );
  });

  it("rejects a returned huge string", () => {
    expect(() => runExtractSandboxed('return "x".repeat(5000000);', TEXT)).toThrow(
      expect.objectContaining({ message: expect.stringMatching(/^.{0,300}$/s) }),
    );
  });

  it("still copies an ordinary result", () => {
    expect(
      runExtractSandboxed('return { date: "2026-12-26", start: "19:30", end: null };', TEXT),
    ).toEqual({ date: "2026-12-26", start: "19:30", end: null });
  });
});

describe("tryRules takes only a date the rule contract allows", () => {
  it("records a 5,000,010-character date as a rule failure and moves on to the next rule", () => {
    const result = tryRules([rule("huge_date", HUGE_DATE), GOOD], TEXT);
    expect(result).toEqual({ date: "2026-12-26", start: "19:30", end: null, endDate: null });
    const failures = drainRuleFailures();
    expect(failures).toEqual([
      expect.objectContaining({ kind: "date", patternName: "huge_date", count: 1 }),
    ]);
    expect(failures[0].error.length).toBeLessThan(300);
  });

  it("pads a one-digit month and day, so scheduleToISO gives a real start", () => {
    const result = tryRules([returning("unpadded", 'date: "2026-1-6", start: "19:30"')], TEXT);
    expect(result).toEqual({ date: "2026-01-06", start: "19:30", end: null, endDate: null });
    expect(scheduleToISO(result!)).toEqual(["2026-01-06T19:30:00+08:00", null]);
    expect(drainRuleFailures()).toEqual([]);
  });

  it("pads a one-digit hour", () => {
    const result = tryRules(
      [returning("one_digit_hour", 'date: "2026-12-26", start: "7:30", end: "9:05"')],
      TEXT,
    );
    expect(result).toEqual({ date: "2026-12-26", start: "07:30", end: "09:05", endDate: null });
  });

  it.each([
    ["not ISO", '"26 Dec 2026"'],
    ["day-first", '"26-12-2026"'],
    ["no such month", '"2026-13-01"'],
    ["no such day", '"2026-02-30"'],
    ["a trailing time", '"2026-12-26T19:30"'],
    ["a number", "20261226"],
    ["a boolean", "true"],
  ])("records a date that is %s as a rule failure", (_why, date) => {
    expect(tryRules([returning("bad_date", `date: ${date}, start: "19:30"`), GOOD], TEXT)).toEqual({
      date: "2026-12-26",
      start: "19:30",
      end: null,
      endDate: null,
    });
    expect(drainRuleFailures()).toEqual([
      expect.objectContaining({ kind: "date", patternName: "bad_date", count: 1 }),
    ]);
  });

  it("records a malformed endDate as a rule failure", () => {
    expect(
      tryRules([returning("bad_end_date", 'date: "2026-12-26", endDate: "2026-12-32"')], TEXT),
    ).toBeNull();
    expect(drainRuleFailures()).toEqual([
      expect.objectContaining({
        patternName: "bad_end_date",
        error: expect.stringMatching(/endDate/),
      }),
    ]);
  });

  it.each([
    ["12-hour", '"7.30pm"'],
    ["no such minute", '"19:75"'],
    ["no such hour", '"25:00"'],
    ["with seconds", '"19:30:00"'],
    ["a number", "1930"],
  ])("records a start or end time that is %s as a rule failure", (_why, time) => {
    expect(
      tryRules([returning("bad_start", `date: "2026-12-26", start: ${time}`)], TEXT),
    ).toBeNull();
    expect(tryRules([returning("bad_end", `date: "2026-12-26", end: ${time}`)], TEXT)).toBeNull();
    expect(drainRuleFailures().map((f) => f.patternName)).toEqual(["bad_start", "bad_end"]);
  });

  it("takes an end of exactly 24:00 as the end of the day, as before #400", () => {
    // A learned rule for "10pm - 12am" can return end "24:00". Until #400 it
    // reached scheduleToISO as is and clampHHMM wrote the end as 23:00; it
    // still reaches it unchanged, so the row written is the same.
    const result = tryRules(
      [returning("midnight_end", 'date: "2026-12-26", start: "22:00", end: "24:00"')],
      TEXT,
    );
    expect(result).toEqual({ date: "2026-12-26", start: "22:00", end: "24:00", endDate: null });
    expect(scheduleToISO(result!)).toEqual([
      "2026-12-26T22:00:00+08:00",
      "2026-12-26T23:00:00+08:00",
    ]);
    expect(drainRuleFailures()).toEqual([]);
  });

  it.each([
    ["start", '"24:00"'],
    ["end", '"24:30"'],
    ["end", '"30:00"'],
  ])("still records %s %s as a rule failure", (field, time) => {
    expect(
      tryRules([returning("past_midnight", `date: "2026-12-26", ${field}: ${time}`)], TEXT),
    ).toBeNull();
    expect(drainRuleFailures()).toEqual([
      expect.objectContaining({
        patternName: "past_midnight",
        error: expect.stringMatching(field),
      }),
    ]);
  });

  it("takes a date-only result, with absent or empty times as null", () => {
    expect(tryRules([returning("date_only", 'date: "2026-12-26", start: ""')], TEXT)).toEqual({
      date: "2026-12-26",
      start: null,
      end: null,
      endDate: null,
    });
    expect(drainRuleFailures()).toEqual([]);
  });

  it("treats date: null as a skip even when the rule gave times", () => {
    expect(
      tryRules([returning("null_date_times", 'date: null, start: "19:30", end: "21:00"')], TEXT),
    ).toBeNull();
    expect(drainRuleFailures()).toEqual([]);
  });

  it.each([["false"], ["0"]])(
    "records date: %s as a rule failure, not a skip (deliberate since #400)",
    (date) => {
      // Until #400 any falsy date was a skip. The learn prompt's contract is
      // YYYY-MM-DD or null, so false or 0 is a rule breaking it, reported.
      expect(tryRules([returning("falsy_date", `date: ${date}`)], TEXT)).toBeNull();
      expect(drainRuleFailures()).toEqual([
        expect.objectContaining({ patternName: "falsy_date", count: 1 }),
      ]);
    },
  );

  it("still treats a result with no date as a skip, not a failure", () => {
    const rules = [
      returning("null_date", "date: null"),
      returning("empty_date", 'date: ""'),
      rule("null_result", "return null;"),
      rule("string_result", 'return "2026-12-26";'),
    ];
    expect(tryRules(rules, TEXT)).toBeNull();
    expect(drainRuleFailures()).toEqual([]);
  });
});
