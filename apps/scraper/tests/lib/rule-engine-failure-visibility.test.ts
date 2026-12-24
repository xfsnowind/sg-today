/**
 * A rule whose `extract_logic` THROWS must be counted and logged, not silently
 * swallowed.
 *
 * Why (measured 2026-08-10): `tryRules` had a bare `catch { /* Skip broken
 * rules *\/ }`. That is the only reason a total failure of the rule layer went
 * unnoticed for months — ALL 244 active `date_format_rules` threw on their own
 * `example_input` (the sandbox wraps bodies as `(function(text){BODY})(...)`
 * while DeepSeek stores complete function expressions, so 205 of them were an
 * anonymous function DECLARATION → `SyntaxError: Function statements require a
 * function name`). `/admin/rules` showed "244 active", every scrape re-paid
 * DeepSeek for formats it had supposedly learned, and no test failed.
 *
 * A skip is a legitimate outcome (a rule for a different format), so this must
 * not throw. But an EXECUTION failure is a defect in the rule and has to surface
 * — counted for the digest and logged once per rule.
 *
 * #91: the count was kept but nothing read it. The orchestrator now drains it
 * per scrape into the digest's health section (tests/lib/orchestrator.test.ts).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: { from: vi.fn() } }));

import { drainRuleFailures } from "../../src/lib/rules/learned-rules.js";

import { tryRules } from "../../src/lib/rules/rule-engine.js";
import type { DateFormatRule } from "@sg-today/types";

function makeRule(over: Partial<DateFormatRule> = {}): DateFormatRule {
  return {
    id: "r1",
    source: "esplanade",
    pattern_name: "test_rule",
    regex_pattern: "\\d{1,2}/\\d{1,2}/\\d{4}",
    extract_logic: "return { start: '08:00', end: null, date: '2026-06-27', endDate: null };",
    example_input: null,
    example_output: null,
    priority: 5,
    is_active: true,
    auto_generated: true,
    created_at: "2026-05-02T00:00:00Z",
    ...over,
  } as DateFormatRule;
}

let warnSpy: ReturnType<typeof vi.spyOn>;

/** Throws recorded so far, summed over rules; drains, as the orchestrator does. */
const totalThrows = () => drainRuleFailures().reduce((n, f) => n + f.count, 0);

beforeEach(() => {
  drainRuleFailures();
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warnSpy.mockRestore();
});

describe("tryRules surfaces execution failures", () => {
  it("counts a rule whose body throws", () => {
    // NOTE: `function(text){...}` is deliberately NOT the example here. That was
    // the production failure shape, but the sandbox now executes it correctly
    // (rule-sandbox-function-expression.test.ts) — so it is no longer a throw.
    // Use a body that genuinely cannot run: a syntax error.
    const rules = [makeRule({ extract_logic: "return { unclosed:" })];
    tryRules(rules, "6/27/2026");

    expect(drainRuleFailures()).toEqual([
      {
        kind: "date",
        source: "esplanade",
        patternName: "test_rule",
        error: expect.stringMatching(/Unexpected|SyntaxError/),
        count: 1,
      },
    ]);
  });

  it("logs the failing rule so it is visible in the scrape log", () => {
    tryRules([makeRule({ extract_logic: "throw new Error('boom');" })], "6/27/2026");
    expect(warnSpy).toHaveBeenCalled();
    const msg = warnSpy.mock.calls.map((c) => String(c[0])).join(" ");
    expect(msg).toMatch(/esplanade/);
    expect(msg).toMatch(/test_rule/);
  });

  it("still returns null rather than throwing — a broken rule must not abort the scrape", () => {
    expect(
      tryRules([makeRule({ extract_logic: "throw new Error('boom');" })], "6/27/2026"),
    ).toBeNull();
  });

  it("keeps trying later rules after one throws", () => {
    const rules = [
      makeRule({ id: "bad", pattern_name: "bad", extract_logic: "throw new Error('boom');" }),
      makeRule({ id: "good", pattern_name: "good" }),
    ];
    const result = tryRules(rules, "6/27/2026");
    expect(result?.date).toBe("2026-06-27");
    // The throw is still recorded even though a later rule succeeded.
    expect(totalThrows()).toBe(1);
  });

  it("does NOT count a non-matching rule as a failure", () => {
    // A rule for another format is a normal skip, not a defect. Counting these
    // would bury the real signal — most rules legitimately don't match most text.
    tryRules([makeRule({ regex_pattern: "never_matches_xyz" })], "6/27/2026");
    expect(totalThrows()).toBe(0);
  });

  it("does NOT count a rule that runs but yields no date", () => {
    // Also a normal outcome: tryRules requires a date and moves on.
    tryRules(
      [makeRule({ extract_logic: "return { start:'08:00', end:null, date:null, endDate:null };" })],
      "6/27/2026",
    );
    expect(totalThrows()).toBe(0);
  });

  it("logs each failing rule only once per run, not once per input", () => {
    const rules = [makeRule({ extract_logic: "throw new Error('boom');" })];
    tryRules(rules, "6/27/2026");
    tryRules(rules, "7/28/2026");
    tryRules(rules, "8/29/2026");
    // Counting every occurrence is right; spamming the log 3x for one broken
    // rule is not — a source with 100 broken rules would drown the scrape log.
    expect(totalThrows()).toBe(3);
    const esplanadeWarnings = warnSpy.mock.calls.filter((c) => String(c[0]).includes("test_rule"));
    expect(esplanadeWarnings).toHaveLength(1);
  });

  it("drainRuleFailures clears the record, so the next scrape counts and logs afresh", () => {
    const rules = [makeRule({ extract_logic: "throw new Error('boom');" })];
    tryRules(rules, "6/27/2026");
    expect(drainRuleFailures()).toMatchObject([{ patternName: "test_rule", error: "Error: boom" }]);
    expect(drainRuleFailures()).toEqual([]);
    tryRules(rules, "7/28/2026");
    expect(totalThrows()).toBe(1);
    expect(warnSpy.mock.calls.filter((c) => String(c[0]).includes("test_rule"))).toHaveLength(2);
  });

  it("keeps one record per rule, with the first error, even when two rules throw", () => {
    tryRules(
      [
        makeRule({ id: "a", pattern_name: "a", extract_logic: "throw new Error('first');" }),
        makeRule({ id: "b", pattern_name: "b", extract_logic: "throw new Error('other');" }),
      ],
      "6/27/2026",
    );
    tryRules(
      [makeRule({ id: "a", pattern_name: "a", extract_logic: "throw new Error('later');" })],
      "7/28/2026",
    );
    expect(drainRuleFailures()).toEqual([
      { kind: "date", source: "esplanade", patternName: "a", error: "Error: first", count: 2 },
      { kind: "date", source: "esplanade", patternName: "b", error: "Error: other", count: 1 },
    ]);
  });

  it("logs but does not count a candidate the validator is still judging", () => {
    tryRules([makeRule({ extract_logic: "throw new Error('boom');" })], "6/27/2026", {
      candidate: true,
    });
    expect(drainRuleFailures()).toEqual([]);
    expect(warnSpy).toHaveBeenCalled();
  });
});
