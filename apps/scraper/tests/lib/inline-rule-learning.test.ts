/**
 * sistic / eventbrite inline date calls now learn reusable rules (2026-08-10).
 *
 * The gap this closes: phase-2 rule learning lives inside `processAutoFix`, but
 * sistic and eventbrite call `callDeepSeek` DIRECTLY (sources/sistic.ts:284,
 * sources/eventbrite.ts:432) and only read `extracted` + `confidence`. So those
 * two sources could NEVER learn a rule, at any confidence — the 2026-08-10 fast
 * run made 8 date calls (5 sistic + 3 eventbrite) and triggered zero phase-2
 * calls, which looked like a broken threshold but was structural.
 *
 * Consequence: a recurring SISTIC format re-paid for DeepSeek on every single
 * scrape forever, because nothing ever wrote it into `date_format_rules` where
 * `tryRules` would have caught it for free.
 *
 * Deliberately a SEPARATE opt-in helper rather than folding these call sites
 * into processAutoFix: those paths return a {start,end,date,endDate} shape and
 * own their own answer-cache handling, so rerouting them would be a much larger
 * behavioural change than the fix requires. See CLAUDE.md's ADD-over-MODIFY rule.
 *
 * Phase 2 stays best-effort: a failure must never disturb the date that phase 1
 * already produced.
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
    // A one-off format is exactly what phase 2 must not spend a 5-minute
    // rule-generation window on.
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
    // The whole point of splitting the phases: losing the rule must not lose
    // the date. A throw here would propagate into the scraper's date path.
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

  // SECURITY: these three gates are the same ones processAutoFix applies. A
  // learned extract_function is executed by tryRules on EVERY subsequent scrape,
  // so a helper that skipped them would be a way to write unvetted JS into
  // date_format_rules — strictly worse than not learning at all.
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
  // Guard test: if either call site stops requesting rule learning, those
  // sources silently stop learning again with no other failing test — the same
  // invisible regression this fix addresses.
  it("sistic and eventbrite both invoke the learner", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    for (const f of ["src/sources/sistic.ts", "src/sources/eventbrite.ts"]) {
      const src = readFileSync(resolve(process.cwd(), f), "utf8");
      expect(src, `${f} must call learnRuleFromInlineCall`).toMatch(/learnRuleFromInlineCall/);
    }
  });
});
