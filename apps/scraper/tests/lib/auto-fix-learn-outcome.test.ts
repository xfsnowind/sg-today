/**
 * `processAutoFix` must report its phase-2 verdict too.
 *
 * `auto-fix.ts` is the SECOND `learnRule: true` call site — and by volume the
 * main one, since `applyDateAutoFix` routes every source through it (nparks,
 * gbtb, sports-hub, the `upsert` backstop), whereas
 * `learnRuleFromInlineCall` covers sistic alone.
 *
 * Reporting only the sistic site left the digest self-contradicting. The "Date
 * (N calls, incl. M rule-learning)" label counts learn calls off `kind`, which
 * `callDeepSeek` stamps for BOTH sites, while "Rule learning: N of M saved"
 * counts `learn_outcomes`, which only sistic wrote. So:
 *
 *   - a slow-group run that learns via auto-fix and not via sistic prints
 *     "incl. 3 rule-learning" with NO Rule learning section at all — the exact
 *     ambiguity this feature exists to remove, relocated from sistic to every
 *     other source;
 *   - a mixed run prints "incl. 3 rule-learning" above "1 of 1 saved", two
 *     numbers openly disagreeing about the same run.
 *
 * `processAutoFix` already computes the verdict (`ruleSaved` / `ruleSaveError`)
 * to return to its caller; this pins that it also reaches the digest, and that
 * each gate maps to the same `reason` vocabulary the sistic path uses — two
 * spellings for one rejection would defeat grouping them.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

// vi.hoisted: the deepseek-cache mock below is now async (it spreads the real
// module to keep the cache-write policy unstubbed), which moves factory
// evaluation ahead of plain top-level consts.
const { callDeepSeek } = vi.hoisted(() => ({ callDeepSeek: vi.fn() }));
const saveRule = vi.fn();
const isRuleBodySafe = vi.fn();
const isRegexPatternSafe = vi.fn();
const validateRuleBeforePersist = vi.fn();
const recordLearnOutcome = vi.fn();

vi.mock("../../src/lib/deepseek/deepseek.js", () => ({
  callDeepSeek: (...a: unknown[]) => callDeepSeek(...a),
  callDeepSeekWithFailure: async (...a: unknown[]) => ({ response: await callDeepSeek(...a) }),
}));
vi.mock("../../src/lib/rules/rule-engine.js", () => ({
  saveRule: (...a: unknown[]) => saveRule(...a),
  // Not covered: these cases exercise the learning path itself.
  isCoveredByActiveRule: async () => false,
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
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn().mockResolvedValue(null),
  putCachedDeepSeekDate: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  recordLearnOutcome: (...a: unknown[]) => recordLearnOutcome(...a),
  recordDateCacheHit: vi.fn(),
}));

const RULE = {
  pattern_name: "nparks_weekend_walk",
  regex_pattern: "Every (Sat|Sun)",
  extract_function: "return null;",
  examples: ["Every Sat, 8am"],
};

/** A phase-1 answer that clears the pre-gate, so phase 2 runs. */
const PHASE1 = {
  extracted: { start_date: "2026-09-05", start_time: "08:00", end_date: null, end_time: null },
  confidence: 95,
  is_reusable: true,
};

async function run() {
  const { processAutoFix } = await import("../../src/lib/autofix/auto-fix.js");
  return processAutoFix("nparks", "Every Sat, 8am", { title: "Rail Corridor Walk" });
}

describe("processAutoFix reports its rule-learning verdict", () => {
  beforeEach(() => {
    vi.resetModules();
    // Phase 1 then phase 2; phase 2 carries the rule.
    callDeepSeek
      .mockReset()
      .mockResolvedValueOnce(PHASE1)
      .mockResolvedValueOnce({ ...PHASE1, rule: RULE });
    saveRule.mockReset().mockResolvedValue(undefined);
    isRuleBodySafe.mockReset().mockReturnValue(true);
    isRegexPatternSafe.mockReset().mockReturnValue(true);
    validateRuleBeforePersist.mockReset().mockResolvedValue(true);
    recordLearnOutcome.mockReset();
  });

  it("records a saved rule with its pattern name", async () => {
    await run();

    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "nparks",
        title: "Rail Corridor Walk",
        saved: true,
        pattern_name: "nparks_weekend_walk",
      }),
    );
  });

  it("maps an unsafe body to the same reason the sistic path uses", async () => {
    isRuleBodySafe.mockReturnValue(false);

    await run();

    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ saved: false, reason: "unsafe-body" }),
    );
  });

  it("maps a ReDoS-prone regex to unsafe-regex", async () => {
    isRegexPatternSafe.mockReturnValue(false);

    await run();

    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ saved: false, reason: "unsafe-regex" }),
    );
  });

  it("maps a validator rejection to failed-validation", async () => {
    validateRuleBeforePersist.mockResolvedValue(false);

    await run();

    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ saved: false, reason: "failed-validation" }),
    );
  });

  it("records a phase-2 call that returned no rule", async () => {
    callDeepSeek
      .mockReset()
      .mockResolvedValueOnce(PHASE1)
      .mockResolvedValueOnce({ ...PHASE1, rule: null });

    await run();

    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ saved: false, reason: "no-rule" }),
    );
  });

  it("records a saveRule failure", async () => {
    saveRule.mockRejectedValue(new Error("unique violation"));

    await run();

    expect(recordLearnOutcome).toHaveBeenCalledWith(
      expect.objectContaining({ saved: false, reason: "error" }),
    );
  });

  it("records nothing when the pre-gate skipped phase 2 entirely", async () => {
    // No call spent, so no cost to report. Same rule as the sistic path: logging
    // free skips buries the rows that cost money.
    callDeepSeek.mockReset().mockResolvedValueOnce({ ...PHASE1, is_reusable: false });

    await run();

    expect(callDeepSeek).toHaveBeenCalledTimes(1);
    expect(recordLearnOutcome).not.toHaveBeenCalled();
  });

  it("records nothing when the phase-2 call itself was short-circuited", async () => {
    // Phase 1 answered from a cached/keyed run, then SKIP_DEEPSEEK=1 or a missing
    // API key made phase 2 return null before issuing a request. No call spent, so
    // a `no-rule` row would be a phantom rejection — the same trap as the inline
    // path. A spent-but-empty phase 2 returns a response OBJECT with `rule: null`,
    // which the test above covers.
    callDeepSeek.mockReset().mockResolvedValueOnce(PHASE1).mockResolvedValueOnce(null);

    await run();

    expect(recordLearnOutcome).not.toHaveBeenCalled();
  });

  it("records nothing when phase 1 produced no answer at all", async () => {
    // Covers SKIP_DEEPSEEK / missing API key, where `callDeepSeek` returns null
    // before issuing any request. A `no-rule` row here would be a phantom cost in
    // a deterministic audit run that made zero calls.
    callDeepSeek.mockReset().mockResolvedValueOnce(null);

    await run();

    expect(recordLearnOutcome).not.toHaveBeenCalled();
  });

  it("never lets a broken recorder disturb the date it already resolved", async () => {
    recordLearnOutcome.mockImplementation(() => {
      throw new Error("stats broken");
    });

    const result = await run();

    expect(result.startTime).toBeTruthy();
    expect(result.ruleSaved).toBe(true);
  });
});
