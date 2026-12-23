/**
 * A rejected learned rule must be VISIBLE in the digest, not just in the log.
 *
 * `learnRuleFromInlineCall` spends a full rule-generation call (5-10k output
 * tokens — 15,402 of sistic's 17,442 in the 2026-08-14 fast run) and then runs the
 * candidate past three gates. Every rejection path was `console.warn` + `return
 * false`, so the digest said `resolved` and named no cost.
 *
 * This matters more here than it would elsewhere because rejection is the EXPECTED
 * outcome: CLAUDE.md records that sistic prose is "largely one-off", so the gates
 * are supposed to reject most candidates. The steady state was therefore thousands
 * of tokens per run, every run, reported as success with nothing persisted — the
 * same failure shape as the bare `catch {}` that let `/admin/rules` claim 244
 * active rules while none of them could execute.
 *
 * So the helper reports its own verdict via `recordLearnOutcome`, which is what
 * the digest renders. The DeepSeek-side `kind: "learn"` split
 * (deepseek-learn-accounting.test.ts) covers the token attribution; this covers
 * what happened to the rule afterwards.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const callDeepSeek = vi.fn();
const saveRule = vi.fn();
const isRuleBodySafe = vi.fn();
const isRegexPatternSafe = vi.fn();
const validateRuleBeforePersist = vi.fn();
const recordLearnOutcome = vi.fn();

vi.mock("../../src/lib/deepseek/deepseek.js", () => ({
  callDeepSeek: (...a: unknown[]) => callDeepSeek(...a),
}));
vi.mock("../../src/lib/rules/rule-engine.js", () => ({
  saveRule: (...a: unknown[]) => saveRule(...a),
}));
vi.mock("../../src/lib/rules/rule-safety.js", () => ({
  isRuleBodySafe: (...a: unknown[]) => isRuleBodySafe(...a),
}));
vi.mock("@sg-today/rule-safety", () => ({
  isRegexPatternSafe: (...a: unknown[]) => isRegexPatternSafe(...a),
}));
vi.mock("../../src/lib/rules/rule-validator.js", () => ({
  validateRuleBeforePersist: (...a: unknown[]) => validateRuleBeforePersist(...a),
}));
vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  recordLearnOutcome: (...a: unknown[]) => recordLearnOutcome(...a),
}));

const GOOD_RULE = {
  pattern_name: "sistic_weekly_series",
  regex_pattern: "Every (Fri|Sat)",
  extract_function: "return null;",
  examples: ["Every Fri & Sat, 7pm"],
};

async function learn(overrides: Record<string, unknown> = {}) {
  const { learnRuleFromInlineCall } = await import("../../src/lib/inline-rule-learning.js");
  return learnRuleFromInlineCall("sistic", "Every Fri & Sat, 7pm", {
    is_reusable: true,
    confidence: 95,
    title: "dollar0926",
    ...overrides,
  });
}

describe("learned-rule verdicts reach the digest", () => {
  beforeEach(() => {
    vi.resetModules();
    callDeepSeek.mockReset().mockResolvedValue({ rule: GOOD_RULE });
    saveRule.mockReset().mockResolvedValue(undefined);
    isRuleBodySafe.mockReset().mockReturnValue(true);
    isRegexPatternSafe.mockReset().mockReturnValue(true);
    validateRuleBeforePersist.mockReset().mockResolvedValue(true);
    recordLearnOutcome.mockReset();
  });

  it("records a saved rule with its pattern name", async () => {
    await expect(learn()).resolves.toBe(true);

    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "sistic",
        title: "dollar0926",
        saved: true,
        pattern_name: "sistic_weekly_series",
      }),
    );
  });

  it("records the gate that rejected an unsafe body", async () => {
    isRuleBodySafe.mockReturnValue(false);

    await expect(learn()).resolves.toBe(false);

    // The reason must be specific: "unsafe body" is a security signal worth
    // noticing, while "one-off format" is routine and expected.
    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ saved: false, reason: "unsafe-body" }),
    );
  });

  it("records the gate that rejected a ReDoS-prone regex", async () => {
    isRegexPatternSafe.mockReturnValue(false);

    await expect(learn()).resolves.toBe(false);

    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ saved: false, reason: "unsafe-regex" }),
    );
  });

  it("records a rule that failed semantic validation", async () => {
    validateRuleBeforePersist.mockResolvedValue(false);

    await expect(learn()).resolves.toBe(false);

    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ saved: false, reason: "failed-validation" }),
    );
  });

  it("records a phase-2 call that returned no rule", async () => {
    callDeepSeek.mockResolvedValue({ rule: null });

    await expect(learn()).resolves.toBe(false);

    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ saved: false, reason: "no-rule" }),
    );
  });

  it("records a phase-2 failure", async () => {
    callDeepSeek.mockRejectedValue(new Error("aborted"));

    await expect(learn()).resolves.toBe(false);

    // A timed-out learn call is billed and produced nothing; that is exactly the
    // spend an operator needs to see.
    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ saved: false, reason: "error" }),
    );
  });

  it("records a saveRule failure as not-saved", async () => {
    saveRule.mockRejectedValue(new Error("unique violation"));

    await expect(learn()).resolves.toBe(false);

    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ saved: false, reason: "error" }),
    );
  });

  it("records nothing when callDeepSeek short-circuited without issuing a request", async () => {
    // `callDeepSeek` returns null BEFORE any HTTP call under SKIP_DEEPSEEK=1 (the
    // `audit-local.sh` default) and when DEEPSEEK_API_KEY is unset. A `no-rule`
    // row here is a phantom cost: it violates `recordLearnOutcome`'s own contract
    // ("only once a call has actually been spent") and would seed
    // `tmp/deepseek-stats.json` with rejections for a deterministic audit run that
    // made zero calls. Distinguishable from a real empty answer because a spent
    // call returns a response OBJECT whose `rule` is null, not null itself.
    callDeepSeek.mockResolvedValue(null);

    await expect(learn()).resolves.toBe(false);

    expect(recordLearnOutcome).not.toHaveBeenCalled();
  });

  it("records nothing when the gate short-circuits before spending a call", async () => {
    // A non-reusable format never reaches DeepSeek, so there is no spend to
    // report. Logging a verdict here would bury the rows that cost money among
    // hundreds of free skips — the same signal-burying as counting non-matches as
    // rule failures.
    await expect(learn({ is_reusable: false })).resolves.toBe(false);

    expect(callDeepSeek).not.toHaveBeenCalled();
    expect(recordLearnOutcome).not.toHaveBeenCalled();
  });

  it("never throws even if the recorder itself fails", async () => {
    // The caller has already committed a date. Telemetry must not be able to
    // break the scrape it is describing.
    recordLearnOutcome.mockImplementation(() => {
      throw new Error("stats broken");
    });

    await expect(learn()).resolves.not.toThrow();
  });
});
