/**
 * sistic / eventbrite inline date calls now learn reusable rules.
 *
 * Phase-2 learning lives inside `processAutoFix`, but these two sources call
 * `callDeepSeek` directly and read only `extracted` + `confidence` — so they
 * could NEVER learn a rule at any confidence, and re-paid for DeepSeek on every
 * scrape. Kept as a separate opt-in helper (ADD-over-MODIFY) because those paths
 * own their own return shape and answer cache. Best-effort: a phase-2 failure
 * must never disturb the date phase 1 already produced.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const callDeepSeek = vi.fn();
const saveRule = vi.fn();
const isRuleBodySafe = vi.fn();
const isRegexPatternSafe = vi.fn();
const validateRuleBeforePersist = vi.fn();

vi.mock("../../src/lib/deepseek.js", () => ({
  callDeepSeek: (...a: unknown[]) => callDeepSeek(...a),
}));
vi.mock("../../src/lib/rule-engine.js", () => ({
  saveRule: (...a: unknown[]) => saveRule(...a),
}));
vi.mock("../../src/lib/rule-safety.js", () => ({
  isRuleBodySafe: (...a: unknown[]) => isRuleBodySafe(...a),
}));
vi.mock("@sg-today/rule-safety", () => ({
  isRegexPatternSafe: (...a: unknown[]) => isRegexPatternSafe(...a),
}));
vi.mock("../../src/lib/rule-validator.js", () => ({
  validateRuleBeforePersist: (...a: unknown[]) => validateRuleBeforePersist(...a),
}));

const GOOD_RULE = {
  pattern_name: "sistic_weekly_series",
  regex_pattern: "Every (Fri|Sat)",
  extract_function: "return null;",
  examples: ["Every Fri & Sat, 7pm"],
};

describe("learnRuleFromInlineCall", () => {
  beforeEach(() => {
    vi.resetModules();
    callDeepSeek.mockReset();
    saveRule.mockReset();
    saveRule.mockResolvedValue(undefined);
    // Default: all safety gates pass, so each test can fail exactly one.
    isRuleBodySafe.mockReset().mockReturnValue(true);
    isRegexPatternSafe.mockReset().mockReturnValue(true);
    validateRuleBeforePersist.mockReset().mockResolvedValue(true);
  });

  it("learns a rule when the format is reusable and confidence is high", async () => {
    callDeepSeek.mockResolvedValue({ rule: GOOD_RULE });
    const { learnRuleFromInlineCall } = await import("../../src/lib/inline-rule-learning.js");

    const learned = await learnRuleFromInlineCall("sistic", "Every Fri & Sat, 7pm", {
      is_reusable: true,
      confidence: 90,
      title: "super0826",
    });

    expect(learned).toBe(true);
    // Must request phase 2 explicitly — without learnRule the prompt omits the
    // rule task entirely and `rule` comes back null.
    expect(callDeepSeek).toHaveBeenCalledWith(
      "sistic",
      "Every Fri & Sat, 7pm",
      expect.objectContaining({ learnRule: true }),
    );
    expect(saveRule).toHaveBeenCalledWith("sistic", GOOD_RULE, { is_active: true });
  });

  it("does not call DeepSeek at all when the format is not reusable", async () => {
    // A one-off format must not burn a 5-minute rule-generation window.
    const { learnRuleFromInlineCall } = await import("../../src/lib/inline-rule-learning.js");

    const learned = await learnRuleFromInlineCall("sistic", "raw", {
      is_reusable: false,
      confidence: 95,
      title: "one-off",
    });

    expect(learned).toBe(false);
    expect(callDeepSeek).not.toHaveBeenCalled();
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("does not learn below the activation threshold", async () => {
    const { learnRuleFromInlineCall } = await import("../../src/lib/inline-rule-learning.js");

    const learned = await learnRuleFromInlineCall("eventbrite", "raw", {
      is_reusable: true,
      confidence: 79,
      title: "borderline",
    });

    expect(learned).toBe(false);
    expect(callDeepSeek).not.toHaveBeenCalled();
  });

  it("swallows a phase-2 timeout so the caller's date survives", async () => {
    // A throw here would propagate into the scraper's already-settled date path.
    callDeepSeek.mockRejectedValue(new Error("aborted"));
    const { learnRuleFromInlineCall } = await import("../../src/lib/inline-rule-learning.js");

    await expect(
      learnRuleFromInlineCall("sistic", "raw", {
        is_reusable: true,
        confidence: 95,
        title: "timeout",
      }),
    ).resolves.toBe(false);
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("swallows a saveRule failure", async () => {
    callDeepSeek.mockResolvedValue({ rule: GOOD_RULE });
    saveRule.mockRejectedValue(new Error("unique violation"));
    const { learnRuleFromInlineCall } = await import("../../src/lib/inline-rule-learning.js");

    await expect(
      learnRuleFromInlineCall("sistic", "raw", {
        is_reusable: true,
        confidence: 95,
        title: "dup",
      }),
    ).resolves.toBe(false);
  });

  // SECURITY: a learned extract_function is executed by tryRules on EVERY
  // subsequent scrape, so skipping any of these three gates would be a path for
  // unvetted generated JS into date_format_rules.
  it("refuses a rule whose body fails isRuleBodySafe", async () => {
    callDeepSeek.mockResolvedValue({
      rule: { ...GOOD_RULE, extract_function: "return process.env;" },
    });
    isRuleBodySafe.mockReturnValue(false);
    const { learnRuleFromInlineCall } = await import("../../src/lib/inline-rule-learning.js");

    const learned = await learnRuleFromInlineCall("sistic", "raw", {
      is_reusable: true,
      confidence: 95,
      title: "unsafe-body",
    });

    expect(learned).toBe(false);
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("refuses a ReDoS-prone regex_pattern", async () => {
    callDeepSeek.mockResolvedValue({ rule: { ...GOOD_RULE, regex_pattern: "(a+)+$" } });
    isRegexPatternSafe.mockReturnValue(false);
    const { learnRuleFromInlineCall } = await import("../../src/lib/inline-rule-learning.js");

    const learned = await learnRuleFromInlineCall("sistic", "raw", {
      is_reusable: true,
      confidence: 95,
      title: "redos",
    });

    expect(learned).toBe(false);
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("refuses a rule that fails validateRuleBeforePersist", async () => {
    callDeepSeek.mockResolvedValue({ rule: GOOD_RULE });
    validateRuleBeforePersist.mockResolvedValue(false);
    const { learnRuleFromInlineCall } = await import("../../src/lib/inline-rule-learning.js");

    const learned = await learnRuleFromInlineCall("sistic", "raw", {
      is_reusable: true,
      confidence: 95,
      title: "invalid",
    });

    expect(learned).toBe(false);
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("handles phase 2 returning no rule", async () => {
    callDeepSeek.mockResolvedValue({ rule: null });
    const { learnRuleFromInlineCall } = await import("../../src/lib/inline-rule-learning.js");

    await expect(
      learnRuleFromInlineCall("sistic", "raw", {
        is_reusable: true,
        confidence: 95,
        title: "no-rule",
      }),
    ).resolves.toBe(false);
    expect(saveRule).not.toHaveBeenCalled();
  });
});

describe("inline call sites are wired to phase 2", () => {
  // Guard test: if the call site stops requesting rule learning, sistic silently
  // stops learning again with no other failing test — the same invisible
  // regression this fix addresses.
  it("sistic invokes the learner", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const src = readFileSync(resolve(process.cwd(), "src/sources/sistic.ts"), "utf8");
    expect(src, "sistic.ts must call learnRuleFromInlineCall").toMatch(/learnRuleFromInlineCall/);
  });

  // BEHAVIOUR CHANGE (2026-08-10): eventbrite was REMOVED from this guard. Its
  // DeepSeek call mines a per-event description, not a reusable date format, and
  // its `raw_date_text` shape is already handled by date-handler Layer 0 — so a
  // learned rule is unreachable by construction and every phase-2 call was pure
  // spend. Asserted in the negative by
  // tests/lib/inline-rule-learning-text.test.ts so this cannot silently return.
  it("eventbrite deliberately does NOT invoke the learner", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const src = readFileSync(resolve(process.cwd(), "src/sources/eventbrite.ts"), "utf8");
    expect(src).not.toMatch(/learnRuleFromInlineCall/);
  });
});
