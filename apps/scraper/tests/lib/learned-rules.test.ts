import { describe, expect, it } from "vitest";
import {
  checkRuleCandidate,
  runSandboxedRules,
  type SandboxedRule,
} from "../../src/lib/rules/learned-rules.js";

const SAFE = { regex_pattern: "^\\d{1,2} [A-Z][a-z]{2}$", extract_function: "return null;" };

/**
 * Which rule of a list gets to answer, for the date table and the price table
 * alike. Every rule here would answer if it ran, so a null means it did not.
 */
describe("runSandboxedRules", () => {
  const rule = (name: string, overrides: Partial<SandboxedRule> = {}): SandboxedRule => ({
    source: "test",
    pattern_name: name,
    regex_pattern: ".*",
    extract_logic: `return { by: '${name}' };`,
    is_active: true,
    ...overrides,
  });
  const run = (rules: SandboxedRule[]) =>
    runSandboxedRules("price", rules, "aaa", (raw) => raw as { by: string } | null);

  it("gives the answer of a rule that is active, safe and matches", () => {
    expect(run([rule("a")])).toEqual({ by: "a" });
  });

  it("does not run an inactive rule", () => {
    expect(run([rule("a", { is_active: false })])).toBeNull();
  });

  it("does not run a rule whose regex can backtrack without end", () => {
    expect(run([rule("a", { regex_pattern: "(a+)+$" })])).toBeNull();
  });

  it("does not run a rule whose regex does not match the text", () => {
    expect(run([rule("a", { regex_pattern: "^b" })])).toBeNull();
  });

  it("asks the next rule when one that matched has no answer", () => {
    expect(run([rule("a", { extract_logic: "return null;" }), rule("b")])).toEqual({ by: "b" });
  });
});

/**
 * The gate both rule learners (`processAutoFix`, `processPriceAutoFix`) put a
 * proposed rule through before it is saved. Its message is what the digest
 * prints as the rule's save error.
 */
describe("checkRuleCandidate", () => {
  it("lets a rule through whose body and regex are safe", () => {
    expect(checkRuleCandidate(SAFE)).toBeNull();
  });

  it("rejects a body that reaches for the host", () => {
    expect(checkRuleCandidate({ ...SAFE, extract_function: "return process.env;" })).toEqual({
      reason: "unsafe-body",
      message: "rule rejected by isRuleBodySafe (unsafe extract_logic body)",
    });
  });

  it("rejects a regex that can backtrack without end", () => {
    expect(checkRuleCandidate({ ...SAFE, regex_pattern: "(a+)+$" })).toEqual({
      reason: "unsafe-regex",
      message: "rule rejected by isRegexPatternSafe (ReDoS-prone regex_pattern)",
    });
  });

  it("names the body when both are unsafe", () => {
    const both = { regex_pattern: "(a+)+$", extract_function: "return process.env;" };
    expect(checkRuleCandidate(both)?.reason).toBe("unsafe-body");
  });
});
