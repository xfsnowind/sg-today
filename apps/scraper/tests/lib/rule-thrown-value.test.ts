/**
 * #276: a value a learned rule THROWS must not run its own code on the host.
 *
 * The sandbox bounds the body with a 50 ms vm timeout, but whatever the body
 * throws comes out of the vm as is. The failure recorder then turned it into
 * text with `String(err)` (after an `instanceof Error`), on the main thread
 * with no timeout. So a thrown object with a looping `toString`, or a Proxy
 * whose traps loop, hung the whole scrape, and one whose getter threw made the
 * recorder throw out of `tryRules` instead of recording the rule. Node's own
 * `vm.runInContext` also read the thrown value's `stack` on the host, after
 * the timeout, so a looping `stack` getter hung before the recorder was reached.
 *
 * The bodies below loop for real (`while (true) {}`), with no wall-clock wait.
 * `withinBound` keeps a regression from hanging the test run: it calls the
 * host code under an outer vm watchdog, which V8 enforces on ALL JavaScript
 * running in the meantime, host frames included. A host-side hang therefore
 * fails the test with "Script execution timed out after 2000ms".
 */
import vm from "node:vm";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { DateFormatRule } from "@sg-today/types";

/** Far above the 50 ms sandbox timeout, far below the 20 s test timeout. */
const BOUND_MS = 2000;

/**
 * `run()` under the outer watchdog. What it throws is turned into text under
 * the same watchdog, and the value itself is dropped: a hostile value reaching
 * vitest's reporter, or node's `stack` read when the outer script ends, would
 * hang the test run outside any bound.
 */
function withinBound<T>(run: () => T): T {
  const scope: { run: () => T; value?: T; thrown?: string } = { run };
  vm.runInNewContext(
    "try { value = run(); } catch (e) { try { thrown = String(e); } catch { thrown = '(no text)'; } }",
    scope,
    { timeout: BOUND_MS, displayErrors: false },
  );
  if (scope.thrown !== undefined) throw new Error(`threw ${scope.thrown}`);
  return scope.value as T;
}

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { drainRuleFailures } from "../../src/lib/rules/learned-rules.js";

import { tryRules } from "../../src/lib/rules/rule-engine.js";
import {
  tryPricePatterns,
  clearPricePatternCache,
  type PricePattern,
} from "../../src/lib/price/price-runner.js";
import { isRuleBodySafe } from "../../src/lib/rules/rule-safety.js";

const LOOPING_TO_STRING = "throw { toString: function () { while (true) {} } };";
const THROWING_GETTER = "throw { get toString() { throw new Error('no text'); } };";
const LOOPING_PROXY =
  "throw new Proxy({}, { get: function () { while (true) {} }, getPrototypeOf: function () { while (true) {} } });";

const LOOPING_STACK = "{ get stack() { while (true) {} } }";

const NO_TEXT = expect.stringMatching(
  /^extract_logic threw a value that could not be turned into text/,
);

/** Body, and the text the digest records for it. */
const HOSTILE = [
  ["an object whose toString loops", LOOPING_TO_STRING, NO_TEXT],
  ["an object whose toString getter throws", THROWING_GETTER, NO_TEXT],
  ["a Proxy whose traps loop", LOOPING_PROXY, NO_TEXT],
  // Its text is fine; only node's own read of `stack` hung.
  ["an object whose stack getter loops", `throw ${LOOPING_STACK};`, "[object Object]"],
  [
    "an object whose toString getter throws one whose stack getter loops",
    `throw { get toString() { throw ${LOOPING_STACK}; } };`,
    NO_TEXT,
  ],
] as const;

const TEXT = "6/27/2026";

function dateRule(over: Partial<DateFormatRule> = {}): DateFormatRule {
  return {
    id: "r1",
    source: "esplanade",
    pattern_name: "hostile",
    regex_pattern: "\\d{1,2}/\\d{1,2}/\\d{4}",
    extract_logic: "return { start: null, end: null, date: '2026-06-27', endDate: null };",
    example_input: null,
    example_output: null,
    priority: 5,
    is_active: true,
    auto_generated: true,
    created_at: "2026-05-02T00:00:00Z",
    ...over,
  } as DateFormatRule;
}

function pricePattern(over: Partial<PricePattern> = {}): PricePattern {
  return {
    id: "p1",
    source: "visitsg",
    pattern_name: "hostile",
    regex_pattern: "from\\s+\\$\\d+",
    extract_logic: "return { min: 10, max: 10, currency: 'SGD' };",
    priority: 5,
    is_active: true,
    ...over,
  };
}

let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  drainRuleFailures();
  clearPricePatternCache();
  db.reset();
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  warnSpy.mockRestore();
});

describe("a hostile value thrown by a learned date rule", () => {
  it.each(HOSTILE)("passes the static gate that guards persist: %s", (_, body) => {
    expect(isRuleBodySafe(body)).toBe(true);
  });

  it.each(HOSTILE)("is recorded and logged, and the next rule still runs: %s", (_, body, error) => {
    const rules = [dateRule({ extract_logic: body }), dateRule({ id: "r2", pattern_name: "good" })];

    expect(withinBound(() => tryRules(rules, TEXT))?.date).toBe("2026-06-27");
    const failures = drainRuleFailures();
    expect(failures).toEqual([
      { kind: "date", source: "esplanade", patternName: "hostile", error, count: 1 },
    ]);
    expect(warnSpy.mock.calls.map((c) => String(c[0]))).toEqual([
      `[rule-engine] date rule extract_logic FAILED for esplanade/hostile: ${failures[0].error}`,
    ]);
  });
});

describe("a hostile value thrown by a learned price rule", () => {
  it("is recorded instead of throwing out of tryPricePatterns", async () => {
    // tryPricePatterns is async, so withinBound cannot bound it: this shape
    // throws rather than loops. The looping shapes share the same sandbox call.
    db.reset({
      price_patterns: [
        pricePattern({ extract_logic: THROWING_GETTER }),
        pricePattern({ id: "p2", pattern_name: "good", priority: 1 }),
      ],
    });

    await expect(tryPricePatterns("visitsg", "Tickets from $10")).resolves.toEqual({
      min: 10,
      max: 10,
      currency: "SGD",
    });
    expect(drainRuleFailures()).toEqual([
      {
        kind: "price",
        source: "visitsg",
        patternName: "hostile",
        error: NO_TEXT,
        count: 1,
      },
    ]);
  });
});

describe("the recorded text of an ordinary throw", () => {
  it.each([
    ["an Error", "throw new Error('boom');", "Error: boom"],
    ["a TypeError", "return null.x;", "TypeError: Cannot read properties of null (reading 'x')"],
    ["a string", "throw 'bad input';", "bad input"],
    ["a runaway loop", "while (true) {}", "Error: Script execution timed out after 50ms"],
    ["a syntax error", "return { unclosed:", expect.stringMatching(/^SyntaxError: /)],
  ])("is unchanged for %s", (_, body, error) => {
    withinBound(() => tryRules([dateRule({ extract_logic: body })], TEXT));

    expect(drainRuleFailures()).toEqual([
      { kind: "date", source: "esplanade", patternName: "hostile", error, count: 1 },
    ]);
  });
});
