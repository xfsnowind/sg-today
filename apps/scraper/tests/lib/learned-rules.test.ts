/**
 * `checkRuleCandidate` is the gate both rule learners (`processAutoFix`,
 * `processPriceAutoFix`) put a proposed rule through before it is saved. Its
 * message is what the digest prints as the rule's save error.
 */
import { describe, expect, it } from "vitest";
import { checkRuleCandidate } from "../../src/lib/rules/learned-rules.js";

const SAFE = { regex_pattern: "^\\d{1,2} [A-Z][a-z]{2}$", extract_function: "return null;" };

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
