/**
 * Phase 2 is skipped when an ACTIVE rule already parses the raw text.
 *
 * Measured 2026-10-11: all five sportshub rules learned after the 2026-08-10
 * executor fix (`day_range_month_year_ce7447415b`, `day_month_abbr_year_single_date`,
 * `day_range_month_year_2e0ad3bd69`, `day_month_abbrev_year`, `day_month_name_year`)
 * had an `example_input` an OLDER active rule already parsed. sportshub applies a
 * pipeline result only when it carries a clock time, so a date-only text like
 * "13 Oct 2026" reaches `applyDateAutoFix` whether or not a rule covers it — and
 * every new text shape bought a learn call plus one more clone of a covered format.
 * A clone cannot change the outcome: it is just another candidate for the same
 * text, and which one wins is decided by row order, not by which is right.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { callDeepSeek } = vi.hoisted(() => ({ callDeepSeek: vi.fn() }));
const saveRule = vi.fn();
const isCoveredByActiveRule = vi.fn();
const validateRuleBeforePersist = vi.fn();
const recordLearnOutcome = vi.fn();

vi.mock("../../src/lib/deepseek/deepseek.js", () => ({
  callDeepSeek,
  callDeepSeekWithFailure: async (...a: unknown[]) => ({ response: await callDeepSeek(...a) }),
}));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn(async () => null),
  putCachedDeepSeekDate: vi.fn(async () => {}),
}));
vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  recordDateCacheHit: vi.fn(),
  recordLearnOutcome,
}));
vi.mock("../../src/lib/rules/rule-engine.js", () => ({ saveRule, isCoveredByActiveRule }));
vi.mock("../../src/lib/rules/rule-validator.js", () => ({ validateRuleBeforePersist }));

const RULE = {
  pattern_name: "day_month_name_year",
  regex_pattern: "^\\s*(\\d{1,2})\\s+([A-Za-z]{3,9})\\.?\\s+(\\d{4})\\s*$",
  extract_function: "return null;",
  examples: ["13 Oct 2026"],
};

function phase1(over: Record<string, unknown> = {}) {
  return {
    extracted: { start_date: "2026-10-13", start_time: null, end_date: null, end_time: null },
    is_reusable: true,
    rule_feasible: true,
    confidence: 95,
    rule: null,
    ...over,
  };
}

async function run() {
  callDeepSeek.mockResolvedValueOnce(phase1()).mockResolvedValueOnce(phase1({ rule: RULE }));
  const { processAutoFix } = await import("../../src/lib/autofix/auto-fix.js");
  return processAutoFix("sportshub", "13 Oct 2026", { title: "Avenged Sevenfold Asia Tour 2026" });
}

describe("processAutoFix: phase 2 skipped when an active rule already covers the text", () => {
  beforeEach(() => {
    callDeepSeek.mockReset();
    saveRule.mockReset();
    isCoveredByActiveRule.mockReset();
    recordLearnOutcome.mockReset();
    validateRuleBeforePersist.mockReset();
    validateRuleBeforePersist.mockResolvedValue({ ok: true });
    saveRule.mockResolvedValue(undefined);
  });

  it("spends no learn call and saves no clone when the text is already covered", async () => {
    isCoveredByActiveRule.mockResolvedValue(true);

    const r = await run();

    expect(isCoveredByActiveRule).toHaveBeenCalledWith("sportshub", "13 Oct 2026");
    expect(callDeepSeek).toHaveBeenCalledTimes(1);
    expect(saveRule).not.toHaveBeenCalled();
    // No call was spent, so there is no learn verdict to report.
    expect(recordLearnOutcome).not.toHaveBeenCalled();
    // Phase 1's date still commits.
    expect(r.resolved).toBe(true);
    expect(r.startTime).toBe("2026-10-13T00:00:00+08:00");
  });

  it("still learns when no active rule covers the text", async () => {
    isCoveredByActiveRule.mockResolvedValue(false);

    const r = await run();

    expect(callDeepSeek).toHaveBeenCalledTimes(2);
    expect(callDeepSeek.mock.calls[1][2].learnRule).toBe(true);
    expect(r.learned?.saved).toBe(true);
  });

  it("learns as before when the coverage check itself fails", async () => {
    // Fail-open to the previous behaviour: a broken check must not silently
    // stop all rule learning.
    isCoveredByActiveRule.mockRejectedValue(new Error("db down"));

    const r = await run();

    expect(callDeepSeek).toHaveBeenCalledTimes(2);
    expect(r.learned?.saved).toBe(true);
  });

  it("does not consult coverage when phase 2 was never wanted", async () => {
    isCoveredByActiveRule.mockResolvedValue(false);
    callDeepSeek.mockResolvedValueOnce(phase1({ rule_feasible: false }));
    const { processAutoFix } = await import("../../src/lib/autofix/auto-fix.js");

    await processAutoFix("sportshub", "13 Oct 2026");

    expect(isCoveredByActiveRule).not.toHaveBeenCalled();
  });
});
