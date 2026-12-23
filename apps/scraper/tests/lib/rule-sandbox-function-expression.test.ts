/**
 * `runExtractSandboxed` must execute a stored `extract_logic` whether DeepSeek
 * wrote it as a bare statement body, a `function(text){...}` expression, a NAMED
 * function, or an arrow function.
 *
 * The bug (measured 2026-08-10): the wrapper was
 *
 *     `(function(text){${body}})(text)`
 *
 * which only works when `body` is a STATEMENT LIST. DeepSeek overwhelmingly
 * stores a complete function expression instead, and embedding one as a statement
 * makes it an anonymous function DECLARATION → `SyntaxError: Function statements
 * require a function name`. An arrow body is worse: it parses, evaluates to a
 * function value, and is discarded → `undefined`.
 *
 * Measured across all 244 active production rules:
 *     function(text){...}      150   SyntaxError
 *     function name(text){...}  55   SyntaxError
 *     (text) => {...}            2   returns undefined
 *     bare statements           37   worked
 * -> 0 of 244 rules could extract a date from their OWN example_input. The whole
 * `date_format_rules` layer was dead, hidden by the silent catch in `tryRules`
 * (see rule-engine-failure-visibility.test.ts).
 */
import { describe, it, expect } from "vitest";
import { runExtractSandboxed } from "../../src/lib/rules/rule-safety.js";

const TEXT = "6/27/2026 8:00:00 AM +08:00";
const EXPECTED = { start: "08:00", end: null, date: "2026-06-27", endDate: null };

/** The parse work every shape below performs, so only the WRAPPING differs. */
const INNER = String.raw`
  const m = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)/);
  if (!m) return null;
  let hour = parseInt(m[4], 10);
  if (m[7] === "PM" && hour !== 12) hour += 12;
  if (m[7] === "AM" && hour === 12) hour = 0;
  return {
    start: String(hour).padStart(2, "0") + ":" + m[5],
    end: null,
    date: m[3] + "-" + String(m[1]).padStart(2, "0") + "-" + String(m[2]).padStart(2, "0"),
    endDate: null,
  };
`;

describe("runExtractSandboxed accepts every shape DeepSeek stores", () => {
  it("runs a bare statement body (the only shape that used to work)", () => {
    expect(runExtractSandboxed(INNER, TEXT)).toEqual(EXPECTED);
  });

  it("runs an anonymous function expression — 150 of 244 production rules", () => {
    expect(runExtractSandboxed(`function(text) {${INNER}}`, TEXT)).toEqual(EXPECTED);
  });

  it("runs a NAMED function expression — 55 of 244 production rules", () => {
    expect(runExtractSandboxed(`function extractDate(text) {${INNER}}`, TEXT)).toEqual(EXPECTED);
  });

  it("runs a parenthesised arrow function", () => {
    expect(runExtractSandboxed(`(text) => {${INNER}}`, TEXT)).toEqual(EXPECTED);
  });

  it("runs a bare-parameter arrow function", () => {
    expect(runExtractSandboxed(`text => {${INNER}}`, TEXT)).toEqual(EXPECTED);
  });

  it("runs a concise-body arrow function", () => {
    expect(runExtractSandboxed(`(text) => text.length`, TEXT)).toBe(TEXT.length);
  });

  it("passes the real text through, not a stale closure value", () => {
    const body = `function(text) { return { date: text, start: null, end: null, endDate: null }; }`;
    expect(runExtractSandboxed<{ date: string }>(body, "hello").date).toBe("hello");
  });

  it("still returns null when a function-expression body finds no match", () => {
    expect(runExtractSandboxed(`function(text) {${INNER}}`, "no date here")).toBeNull();
  });

  // --- the security envelope must be unchanged for the new shapes ---

  it("still has no host globals inside a function-expression body", () => {
    expect(() =>
      runExtractSandboxed(`function(text) { return typeof process.exit; }`, TEXT),
    ).toThrow();
  });

  it("still enforces the wall-clock timeout on a function-expression body", () => {
    expect(() => runExtractSandboxed(`function(text) { while (true) {} }`, TEXT)).toThrow();
  });

  it("still rejects a thenable returned from a function-expression body", () => {
    expect(() =>
      runExtractSandboxed(`function(text) { return { then: function(){} }; }`, TEXT),
    ).toThrow(/thenable/);
  });

  it("still rejects an accessor property from a function-expression body", () => {
    expect(() =>
      runExtractSandboxed(`function(text) { return { get date() { return "x"; } }; }`, TEXT),
    ).toThrow(/accessor/);
  });

  it("propagates a throw from inside a function-expression body", () => {
    expect(() => runExtractSandboxed(`function(text) { throw new Error("boom"); }`, TEXT)).toThrow(
      /boom/,
    );
  });

  it("does not mistake a statement body that merely MENTIONS function for an expression", () => {
    // `const f = function(x){...}` starts with `const`, so it stays a statement
    // list. A naive "does it contain 'function('" check would misroute this.
    const body = `const f = function(n) { return n * 2; }; return { start: null, end: null, date: "2026-06-27", endDate: null, doubled: f(4) };`;
    expect(runExtractSandboxed<{ doubled: number }>(body, TEXT).doubled).toBe(8);
  });
});
