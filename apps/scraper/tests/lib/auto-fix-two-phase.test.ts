/**
 * Two-phase auto-fix (2026-08-10).
 *
 * `processAutoFix` is the generic date backstop — ANY source whose date parse
 * fails reaches it, so it is the main source of the 5-7 daily
 * `timeout (final)` groups in the Actions logs. It used to make ONE call that
 * asked for the date AND a reusable rule (a JS function body + regex). A live
 * run against the real API with a production 30s deadline measured:
 *
 *   format                              rule ON        rule OFF
 *   "Every Fri & Sat, 7pm-10pm, ..."    30s TIMEOUT    11.4s -> date OK
 *   "Every Tuesday, 8:00 PM to ..."     30s TIMEOUT    18.6s -> date OK
 *   "Sat, 05 Sep 2026 10:00AM-12:00PM"  16.1s          5.2s
 *
 * So bundling rule generation cost the DATE too: the event ended up with no
 * date at all, even though extraction alone answers in seconds. Splitting into
 * phase 1 (cheap, extraction — must always run) and phase 2 (rule learning,
 * best-effort) means a rule-generation timeout can no longer take the date
 * down with it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// vi.hoisted: the deepseek-cache mock below is now async (it spreads the real
// module to keep the cache-write policy unstubbed), which moves factory
// evaluation ahead of plain top-level consts.
const { callDeepSeek } = vi.hoisted(() => ({ callDeepSeek: vi.fn() }));
const saveRule = vi.fn();
const validateRuleBeforePersist = vi.fn();

vi.mock("../../src/lib/deepseek/deepseek.js", () => ({
  callDeepSeek,
  // Phase 1 goes through the failure-aware entry point; delegate to the same
  // spy so call indices (phase 1 = call 0, phase 2 = call 1) still hold.
  callDeepSeekWithFailure: async (...a: unknown[]) => ({ response: await callDeepSeek(...a) }),
}));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn(async () => null),
  putCachedDeepSeekDate: vi.fn(async () => {}),
}));
// `recordLearnOutcome` is required even though `processAutoFix` wraps it in
// try/catch: without it vitest throws "No export is defined on the mock", the
// catch swallows it into a console.warn, and these tests stay GREEN while never
// exercising the phase-2 verdict reporting they run through. Same stale-mock trap
// CLAUDE.md records for `recordCallDetail` and `touchCategoryKeywords`.
vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  recordDateCacheHit: vi.fn(),
  recordLearnOutcome: vi.fn(),
}));
vi.mock("../../src/lib/rules/rule-engine.js", () => ({
  saveRule,
  // Not covered: these cases exercise the learning path itself.
  isCoveredByActiveRule: async () => false,
}));
vi.mock("../../src/lib/rules/rule-validator.js", () => ({ validateRuleBeforePersist }));

const EXTRACTED = {
  start_date: "2026-09-05",
  start_time: "10:00",
  end_date: null,
  end_time: "12:00",
};

const RULE = {
  pattern_name: "nparks_day",
  regex_pattern: "\\d{2} \\w{3} \\d{4}",
  extract_function: "return null;",
  examples: ["Sat, 05 Sep 2026 10:00AM - 12:00PM"],
};

function phase1(over: Record<string, unknown> = {}) {
  return { extracted: EXTRACTED, is_reusable: true, confidence: 95, rule: null, ...over };
}

describe("processAutoFix: two-phase", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    validateRuleBeforePersist.mockResolvedValue({ ok: true });
    saveRule.mockResolvedValue(undefined);
  });

  it("phase 1 asks for extraction only — no rule generation", async () => {
    callDeepSeek.mockResolvedValueOnce(phase1({ is_reusable: false }));

    const { processAutoFix } = await import("../../src/lib/autofix/auto-fix.js");
    await processAutoFix("nparks", "Sat, 05 Sep 2026 10:00AM - 12:00PM");

    const firstCtx = callDeepSeek.mock.calls[0][2] ?? {};
    expect(firstCtx.learnRule).toBeFalsy();
  });

  it("resolves the date from phase 1 alone", async () => {
    callDeepSeek.mockResolvedValueOnce(phase1({ is_reusable: false }));

    const { processAutoFix } = await import("../../src/lib/autofix/auto-fix.js");
    const r = await processAutoFix("nparks", "raw");

    expect(r.resolved).toBe(true);
    expect(r.startTime).toBe("2026-09-05T10:00:00+08:00");
    // One-off format -> no second call, nothing to learn.
    expect(callDeepSeek).toHaveBeenCalledTimes(1);
  });

  it("runs phase 2 only when phase 1 says the format is reusable", async () => {
    callDeepSeek
      .mockResolvedValueOnce(phase1({ is_reusable: true }))
      .mockResolvedValueOnce(phase1({ is_reusable: true, rule: RULE }));

    const { processAutoFix } = await import("../../src/lib/autofix/auto-fix.js");
    const r = await processAutoFix("nparks", "raw");

    expect(callDeepSeek).toHaveBeenCalledTimes(2);
    expect(callDeepSeek.mock.calls[1][2].learnRule).toBe(true);
    expect(r.learned?.saved).toBe(true);
    expect(saveRule).toHaveBeenCalled();
  });

  it("keeps the date when phase 2 times out — the whole point of the split", async () => {
    callDeepSeek
      .mockResolvedValueOnce(phase1({ is_reusable: true }))
      // Phase 2 returns null: 30s abort, all retries exhausted.
      .mockResolvedValueOnce(null);

    const { processAutoFix } = await import("../../src/lib/autofix/auto-fix.js");
    const r = await processAutoFix("nparks", "raw");

    // Date survives.
    expect(r.resolved).toBe(true);
    expect(r.startTime).toBe("2026-09-05T10:00:00+08:00");
    // Rule simply wasn't learned this round.
    expect(r.learned).toBeNull();
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("skips phase 2 when confidence is below the activate threshold", async () => {
    // 70-79: good enough to apply the date, not good enough to spend a second
    // call learning a rule from it.
    callDeepSeek.mockResolvedValueOnce(phase1({ is_reusable: true, confidence: 75 }));

    const { processAutoFix } = await import("../../src/lib/autofix/auto-fix.js");
    const r = await processAutoFix("nparks", "raw");

    expect(r.resolved).toBe(true);
    expect(callDeepSeek).toHaveBeenCalledTimes(1);
  });

  it("skips phase 2 when phase 1 could not extract a date", async () => {
    callDeepSeek.mockResolvedValueOnce(
      phase1({ extracted: { ...EXTRACTED, start_date: null }, confidence: 40 }),
    );

    const { processAutoFix } = await import("../../src/lib/autofix/auto-fix.js");
    const r = await processAutoFix("nparks", "raw");

    expect(r.resolved).toBe(false);
    // No date -> a rule learned from it would be worthless.
    expect(callDeepSeek).toHaveBeenCalledTimes(1);
  });

  it("does not call DeepSeek at all when phase 1 returns nothing", async () => {
    callDeepSeek.mockResolvedValueOnce(null);

    const { processAutoFix } = await import("../../src/lib/autofix/auto-fix.js");
    const r = await processAutoFix("nparks", "raw");

    expect(r.resolved).toBe(false);
    expect(callDeepSeek).toHaveBeenCalledTimes(1);
  });
});
