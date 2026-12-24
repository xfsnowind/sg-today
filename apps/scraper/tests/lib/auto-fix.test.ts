import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
// Phase 1 asks via `callDeepSeekWithFailure` (it needs the failure kind to decide
// whether a no-answer is cacheable), phase 2 via `callDeepSeek`. `beforeEach` makes
// the first delegate to the second, so phase 1 is call 0 and phase 2 is call 1 of
// one spy. A case about a failed request answers `callDeepSeekWithFailure` itself.
vi.mock("../../src/lib/deepseek/deepseek.js", () => ({
  callDeepSeek: vi.fn(),
  callDeepSeekWithFailure: vi.fn(),
}));
vi.mock("../../src/lib/rules/rule-engine.js", () => ({
  saveRule: vi.fn(),
  isCoveredByActiveRule: vi.fn(),
}));
vi.mock("../../src/lib/rules/rule-validator.js", () => ({
  validateRuleBeforePersist: vi.fn(),
}));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn(),
  putCachedDeepSeekDate: vi.fn(),
}));

// The real counters, with one seam: a recorder that throws.
vi.mock("../../src/lib/deepseek/deepseek-stats.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../src/lib/deepseek/deepseek-stats.js")>();
  return { ...real, recordLearnOutcome: vi.fn(real.recordLearnOutcome) };
});

import { processAutoFix } from "../../src/lib/autofix/auto-fix.js";
import { callDeepSeek, callDeepSeekWithFailure } from "../../src/lib/deepseek/deepseek.js";
import { getStats, recordLearnOutcome, resetStats } from "../../src/lib/deepseek/deepseek-stats.js";
import { isCoveredByActiveRule, saveRule } from "../../src/lib/rules/rule-engine.js";
import { validateRuleBeforePersist } from "../../src/lib/rules/rule-validator.js";
import {
  getCachedDeepSeekDate,
  putCachedDeepSeekDate,
} from "../../src/lib/deepseek/deepseek-cache.js";

beforeEach(() => {
  vi.clearAllMocks();
  resetStats();
  // `mockReset`, not only `clearAllMocks`: that one keeps a queued answer that a
  // case did not use, and the next case would get it as its first.
  vi.mocked(callDeepSeek).mockReset();
  vi.mocked(callDeepSeekWithFailure).mockImplementation(async (...a) => ({
    response: await callDeepSeek(...a),
  }));
  vi.mocked(saveRule).mockReset().mockResolvedValue(undefined);
  // Not covered: most cases exercise the learning path itself.
  vi.mocked(isCoveredByActiveRule).mockResolvedValue(false);
  // Default: cache miss + put resolves. Tests that exercise cache hits
  // override these per-case via vi.mocked(...).mockResolvedValueOnce.
  vi.mocked(getCachedDeepSeekDate).mockResolvedValue(null);
  vi.mocked(putCachedDeepSeekDate).mockResolvedValue(undefined);
  // I8: default — validator accepts. Tests that exercise rejection
  // (the P0c smoking-gun scenario) override per-case via mockResolvedValueOnce.
  vi.mocked(validateRuleBeforePersist).mockResolvedValue(true);
});

describe("processAutoFix", () => {
  it("resolves with rule saved when reusable + high confidence", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "10:30", end_date: null, end_time: null },
      is_reusable: true,
      confidence: 95,
      rule: {
        pattern_name: "test",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });

    const result = await processAutoFix("sistic", "Sat, 07 Apr 2026 10.30AM");
    expect(result.resolved).toBe(true);
    expect(result.learned?.saved).toBe(true);
    expect(result.startTime).toBe("2026-04-07T10:30:00+08:00");
    expect(saveRule).toHaveBeenCalledOnce();
  });

  it("resolves without rule for one-off format", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "14:00", end_date: null, end_time: null },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });

    const result = await processAutoFix("sistic", "TBA around 2pm");
    expect(result.resolved).toBe(true);
    expect(result.learned).toBeNull();
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("starts and ends at midnight when the answer gives no time", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: {
        start_date: "2026-12-26",
        start_time: null,
        end_date: "2026-12-27",
        end_time: null,
      },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });

    const result = await processAutoFix("sistic", "26 - 27 Dec 2026");
    expect(result.startTime).toBe("2026-12-26T00:00:00+08:00");
    expect(result.endTime).toBe("2026-12-27T00:00:00+08:00");
  });

  it("fails when confidence below threshold", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: null, start_time: null, end_date: null, end_time: null },
      is_reusable: false,
      confidence: 20,
      rule: null,
    });

    const result = await processAutoFix("sistic", "Coming Soon");
    expect(result.resolved).toBe(false);
    expect(result.answer).toMatchObject({ kind: "answered", confidence: 20 });
  });

  it("fails when DeepSeek returns null", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue(null);
    const result = await processAutoFix("sistic", "anything");
    expect(result.resolved).toBe(false);
    expect(result.answer).toEqual({ kind: "skipped" });
    expect(callDeepSeek).toHaveBeenCalledTimes(1);
  });

  it("builds correct end_time when both date and time provided", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: {
        start_date: "2026-04-07",
        start_time: "09:00",
        end_date: "2026-06-01",
        end_time: "18:00",
      },
      is_reusable: false,
      confidence: 85,
      rule: null,
    });

    const result = await processAutoFix(
      "nparks",
      "Sat, 07 Apr - Mon, 01 Jun 2026 09:00AM - 06:00PM",
    );
    expect(result.endTime).toBe("2026-06-01T18:00:00+08:00");
  });

  it("uses midnight fallback when start_date provided but no start_time", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: {
        start_date: "2026-05-10",
        start_time: null,
        end_date: null,
        end_time: null,
      },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });

    const result = await processAutoFix("sistic", "10 May 2026 all day");
    expect(result.resolved).toBe(true);
    expect(result.startTime).toBe("2026-05-10T00:00:00+08:00");
  });

  it("uses midnight fallback when end_date provided but no end_time", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: {
        start_date: "2026-05-10",
        start_time: "09:00",
        end_date: "2026-06-15",
        end_time: null,
      },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });

    const result = await processAutoFix("sistic", "10 May - 15 Jun 2026");
    expect(result.resolved).toBe(true);
    expect(result.startTime).toBe("2026-05-10T09:00:00+08:00");
    expect(result.endTime).toBe("2026-06-15T00:00:00+08:00");
  });

  it("reports the error when saveRule throws but still marks event resolved", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "10:30", end_date: null, end_time: null },
      is_reusable: true,
      confidence: 95,
      rule: {
        pattern_name: "broken",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: ["x"],
      },
    });
    vi.mocked(saveRule).mockRejectedValue(
      new Error("saveRule failed: extract_logic NOT NULL violation"),
    );

    const result = await processAutoFix("sistic", "Sat, 07 Apr 2026 10.30AM");

    expect(result.resolved).toBe(true);
    expect(result.learned).toMatchObject({
      saved: false,
      error: expect.stringContaining("extract_logic NOT NULL violation"),
    });
    expect(result.startTime).toBe("2026-04-07T10:30:00+08:00");
  });

  it("reports the saved rule on the happy path", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "10:30", end_date: null, end_time: null },
      is_reusable: true,
      confidence: 95,
      rule: {
        pattern_name: "ok",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(saveRule).mockResolvedValue(undefined);

    const result = await processAutoFix("sistic", "Sat, 07 Apr 2026 10.30AM");

    expect(result.resolved).toBe(true);
    expect(result.learned).toEqual({ saved: true, patternName: "ok" });
  });

  // --- Issue #8: tiered thresholds + is_active=false bypass -----------------

  it("saves rule as ACTIVE when reusable + confidence >= 80", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "10:30", end_date: null, end_time: null },
      is_reusable: true,
      confidence: 85,
      rule: {
        pattern_name: "active_rule",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(saveRule).mockResolvedValue(undefined);

    const result = await processAutoFix("sistic", "Sat, 07 Apr 2026 10.30AM");

    expect(result.resolved).toBe(true);
    expect(result.learned?.saved).toBe(true);
    expect(saveRule).toHaveBeenCalledWith(
      "sistic",
      expect.objectContaining({ pattern_name: "active_rule" }),
      { is_active: true },
    );
  });

  it("no longer learns a rule for a ONE-OFF format, even at high confidence", async () => {
    // BEHAVIOUR CHANGE (2026-08-10, two-phase autofix): this used to persist the
    // candidate as is_active=false for an admin to promote via /admin/rules.
    // Rule generation now costs a SECOND HTTP call, and it is only spent when
    // the rule would go live (reusable AND confidence >= 80). A one-off format
    // could only ever produce an inactive rule, and generating those is exactly
    // what pushed the single bundled call past the 30s deadline — taking the
    // event's DATE down with it. The date still resolves; only the unused
    // inactive-rule write is gone.
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "14:00", end_date: null, end_time: null },
      is_reusable: false,
      confidence: 85,
      rule: null,
    });

    const result = await processAutoFix("sistic", "TBA around 2pm");

    expect(result.resolved).toBe(true);
    expect(result.startTime).toBe("2026-04-07T14:00:00+08:00");
    expect(result.learned).toBeNull();
    expect(saveRule).not.toHaveBeenCalled();
    // And no second call was made to generate a rule nobody would activate.
    expect(callDeepSeek).toHaveBeenCalledTimes(1);
  });

  it("still resolves at 70 <= confidence < 80, but no longer learns a rule", async () => {
    // BEHAVIOUR CHANGE (2026-08-10, two-phase autofix): the borderline band used
    // to persist an is_active=false rule. It no longer spends a second call on
    // a candidate derived from an answer we ourselves consider borderline. The
    // low-confidence RESOLVE bypass (issue #8) is unaffected — the event still
    // gets its date, which is what that tier exists for.
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "19:00", end_date: null, end_time: null },
      is_reusable: true,
      confidence: 72,
      rule: null,
    });

    const result = await processAutoFix("sistic", "ambiguous date text");

    expect(result.resolved).toBe(true);
    expect(result.startTime).toBe("2026-04-07T19:00:00+08:00");
    expect(result.learned).toBeNull();
    expect(saveRule).not.toHaveBeenCalled();
    expect(callDeepSeek).toHaveBeenCalledTimes(1);
  });

  it("does NOT resolve and does NOT save when confidence < 70", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "19:00", end_date: null, end_time: null },
      is_reusable: false,
      confidence: 68,
      rule: {
        pattern_name: "too_low",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(saveRule).mockResolvedValue(undefined);

    const result = await processAutoFix("sistic", "very vague text");

    expect(result.resolved).toBe(false);
    expect(result.learned).toBeNull();
    expect(saveRule).not.toHaveBeenCalled();
  });

  // --- I8: pre-persist rule validation wiring -------------------------------

  it("I8: skips saveRule when validateRuleBeforePersist returns false (P0c poisoning guard)", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "00:00", end_date: null, end_time: null },
      is_reusable: true,
      confidence: 90,
      rule: {
        pattern_name: "poisoned_midnight",
        regex_pattern: ".*",
        extract_function:
          "return { date: '2026-04-07', start: '00:00', end: null, endDate: null };",
        examples: ["any"],
      },
    });
    vi.mocked(validateRuleBeforePersist).mockResolvedValueOnce(false);
    vi.mocked(saveRule).mockResolvedValue(undefined);

    const result = await processAutoFix("nparks", "21 June 2026 10:00 AM");

    // Event itself still resolves on the extracted timestamp — only the
    // rule write is gated. Next scrape gets another DeepSeek pass.
    expect(result.resolved).toBe(true);
    expect(saveRule).not.toHaveBeenCalled();
    expect(result.learned).toMatchObject({
      saved: false,
      error: expect.stringContaining("rule rejected"),
    });
  });

  it("I8: calls saveRule when validateRuleBeforePersist returns true (default healthy path)", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "10:30", end_date: null, end_time: null },
      is_reusable: true,
      confidence: 90,
      rule: {
        pattern_name: "healthy",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(validateRuleBeforePersist).mockResolvedValueOnce(true);
    vi.mocked(saveRule).mockResolvedValue(undefined);

    const result = await processAutoFix("nparks", "Sat, 07 Apr 2026 10.30AM");

    expect(saveRule).toHaveBeenCalledOnce();
    expect(result.learned).toEqual({ saved: true, patternName: "healthy" });
  });

  it("resolves but does NOT call saveRule when DeepSeek returns rule=null", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "20:00", end_date: null, end_time: null },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });

    const result = await processAutoFix("sistic", "rule-less response");

    expect(result.resolved).toBe(true);
    expect(result.learned).toBeNull();
    expect(saveRule).not.toHaveBeenCalled();
  });

  describe("deepseek_date_cache integration", () => {
    it("returns cached answer without calling DeepSeek when cache hits", async () => {
      vi.mocked(getCachedDeepSeekDate).mockResolvedValue({
        startTime: "2026-04-07T10:30:00+08:00",
        endTime: "2026-04-07T12:00:00+08:00",
        confidence: 95,
        isRecurring: false,
        occurrenceDates: null,
      });

      const result = await processAutoFix("sistic", "Sat, 07 Apr 2026 10.30AM");

      expect(callDeepSeek).not.toHaveBeenCalled();
      expect(result.resolved).toBe(true);
      expect(result.startTime).toBe("2026-04-07T10:30:00+08:00");
      expect(result.endTime).toBe("2026-04-07T12:00:00+08:00");
      expect(saveRule).not.toHaveBeenCalled();
    });

    it("writes a confident answer to the cache after a fresh DeepSeek call", async () => {
      vi.mocked(callDeepSeek).mockResolvedValue({
        extracted: {
          start_date: "2026-04-07",
          start_time: "10:30",
          end_date: null,
          end_time: null,
        },
        is_reusable: true,
        confidence: 95,
        rule: null,
      });

      await processAutoFix("sistic", "Sat, 07 Apr 2026 10.30AM");

      expect(putCachedDeepSeekDate).toHaveBeenCalledWith(
        "sistic",
        "Sat, 07 Apr 2026 10.30AM",
        expect.objectContaining({
          startTime: "2026-04-07T10:30:00+08:00",
          endTime: null,
          confidence: 95,
        }),
      );
    });

    it("does NOT write to cache when confidence is below ACTIVATE threshold", async () => {
      vi.mocked(callDeepSeek).mockResolvedValue({
        extracted: {
          start_date: "2026-04-07",
          start_time: "10:30",
          end_date: null,
          end_time: null,
        },
        is_reusable: false,
        confidence: 75,
        rule: null,
      });

      const result = await processAutoFix("sistic", "borderline format");

      expect(result.resolved).toBe(true);
      expect(putCachedDeepSeekDate).not.toHaveBeenCalled();
    });

    it("falls through to DeepSeek when cache read throws", async () => {
      vi.mocked(getCachedDeepSeekDate).mockRejectedValue(new Error("supabase down"));
      vi.mocked(callDeepSeek).mockResolvedValue({
        extracted: {
          start_date: "2026-04-07",
          start_time: "10:30",
          end_date: null,
          end_time: null,
        },
        is_reusable: true,
        confidence: 95,
        rule: null,
      });

      const result = await processAutoFix("sistic", "Sat, 07 Apr 2026 10.30AM");

      // The point of this test is the FALL-THROUGH: a cache read that throws
      // must not stop the DeepSeek request. (Call count is not the contract —
      // this response is reusable at confidence 95, so two-phase autofix also
      // spends a phase-2 call to learn the rule.)
      expect(callDeepSeek).toHaveBeenCalled();
      expect(result.resolved).toBe(true);
    });
  });
});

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

/** A phase-1 response. `rule_feasible` is omitted unless a test sets it. */
function phase1(over: Record<string, unknown> = {}) {
  return { extracted: EXTRACTED, is_reusable: true, confidence: 95, rule: null, ...over };
}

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
describe("processAutoFix: two-phase", () => {
  it("phase 1 asks for extraction only — no rule generation", async () => {
    vi.mocked(callDeepSeek).mockResolvedValueOnce(phase1({ is_reusable: false }));

    await processAutoFix("nparks", "Sat, 05 Sep 2026 10:00AM - 12:00PM");

    const firstCtx = vi.mocked(callDeepSeek).mock.calls[0][2] ?? {};
    expect(firstCtx.learnRule).toBeFalsy();
  });

  it("runs phase 2 only when phase 1 says the format is reusable", async () => {
    vi.mocked(callDeepSeek)
      .mockResolvedValueOnce(phase1({ is_reusable: true }))
      .mockResolvedValueOnce(phase1({ is_reusable: true, rule: RULE }));

    const r = await processAutoFix("nparks", "raw");

    expect(callDeepSeek).toHaveBeenCalledTimes(2);
    expect(vi.mocked(callDeepSeek).mock.calls[1][2]?.learnRule).toBe(true);
    expect(r.learned?.saved).toBe(true);
    expect(saveRule).toHaveBeenCalled();
  });

  it("keeps the date when phase 2 times out — the whole point of the split", async () => {
    vi.mocked(callDeepSeek)
      .mockResolvedValueOnce(phase1({ is_reusable: true }))
      // Phase 2 returns null: 30s abort, all retries exhausted.
      .mockResolvedValueOnce(null);

    const r = await processAutoFix("nparks", "raw");

    // Date survives.
    expect(r.resolved).toBe(true);
    expect(r.startTime).toBe("2026-09-05T10:00:00+08:00");
    // Rule simply wasn't learned this round.
    expect(r.learned).toBeNull();
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("skips phase 2 when phase 1 could not extract a date", async () => {
    vi.mocked(callDeepSeek).mockResolvedValueOnce(
      phase1({ extracted: { ...EXTRACTED, start_date: null }, confidence: 40 }),
    );

    const r = await processAutoFix("nparks", "raw");

    expect(r.resolved).toBe(false);
    // No date -> a rule learned from it would be worthless.
    expect(callDeepSeek).toHaveBeenCalledTimes(1);
  });
});

/**
 * Phase 2 is gated on `rule_feasible`, not `is_reusable`.
 *
 * The two questions are not the same, and only one of them predicts whether the
 * expensive call can end in a saved rule:
 *
 *   is_reusable    "is this format a consistent pattern other events would use?"
 *   rule_feasible  "could a single regex + short JS function reliably parse this
 *                   format's date AND time from the text alone?"
 *
 * A format can be perfectly consistent and still be impossible to express as a
 * rule — the date lives in an adjacent field, the year is implied by context, the
 * text names a weekday but no date. Those answer `is_reusable: true` and then
 * either return no rule or return one that cannot survive
 * `validateRuleBeforePersist`. Every such call is spent before we learn anything.
 *
 * This matters because every OTHER gate in the phase-2 path — isRuleBodySafe,
 * isRegexPatternSafe, validateRuleBeforePersist — runs AFTER the money is gone.
 * `rule_feasible` is the only one that can decline before spending, which is what
 * CLAUDE.md's "every DeepSeek call must be able to pay for itself" requires.
 *
 * `rule_feasible` is the model's own optimistic self-assessment, so it reduces
 * waste rather than eliminating it. The three post-call safety gates are
 * unchanged and stay mandatory: a learned `extract_function` is executed by
 * `tryRules` on every subsequent scrape.
 *
 * Backward compatibility is load-bearing. A response from the older prompt has no
 * `rule_feasible` field, and treating absent as false would silently stop ALL
 * rule learning for as long as a stale prompt were deployed — the exact class of
 * invisible regression this suite exists to catch. Absent falls back to
 * `is_reusable`; only an explicit `false` blocks.
 *
 * The prompt that asks the question is pinned in
 * `deepseek-split-rule-learning.test.ts`.
 */
describe("processAutoFix: rule_feasible gates phase 2", () => {
  function run(over: Record<string, unknown> = {}) {
    vi.mocked(callDeepSeek)
      .mockResolvedValueOnce(phase1(over))
      .mockResolvedValueOnce(phase1({ ...over, rule: RULE }));
    return processAutoFix("nparks", "Sat, 05 Sep 2026 10:00AM - 12:00PM");
  }

  it("skips phase 2 when rule_feasible is false, even though is_reusable is true", async () => {
    // The case that motivated this: a consistent format the model itself says it
    // cannot turn into a regex + function. Under the old gate this spent a full
    // code-generation call to be told the same thing.
    const r = await run({ rule_feasible: false, is_reusable: true });

    expect(callDeepSeek).toHaveBeenCalledTimes(1);
    expect(saveRule).not.toHaveBeenCalled();
    // The date still commits — phase 1 already answered it.
    expect(r.resolved).toBe(true);
    expect(r.startTime).toBe("2026-09-05T10:00:00+08:00");
  });

  it("runs phase 2 when rule_feasible is true", async () => {
    const r = await run({ rule_feasible: true });

    expect(callDeepSeek).toHaveBeenCalledTimes(2);
    expect(vi.mocked(callDeepSeek).mock.calls[1][2]?.learnRule).toBe(true);
    expect(r.learned?.saved).toBe(true);
  });

  it("falls back to is_reusable when rule_feasible is absent", async () => {
    // Prompt-rollout safety: an older deployed prompt returns no such field, and
    // treating that as false would stop all rule learning with nothing failing.
    const r = await run();

    expect(callDeepSeek).toHaveBeenCalledTimes(2);
    expect(r.learned?.saved).toBe(true);
  });

  it("still declines when rule_feasible is absent and is_reusable is false", async () => {
    await run({ is_reusable: false });

    expect(callDeepSeek).toHaveBeenCalledTimes(1);
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("declines on rule_feasible=false regardless of a true is_reusable and high confidence", async () => {
    // rule_feasible must be authoritative when present, not merely one of two
    // votes — otherwise the cheaper signal never actually saves a call.
    await run({ rule_feasible: false, is_reusable: true, confidence: 100 });

    expect(callDeepSeek).toHaveBeenCalledTimes(1);
  });

  it("still enforces the confidence floor when rule_feasible is true", async () => {
    // Feasibility is orthogonal to correctness: a rule learned from an extraction
    // we do not trust would encode that mistake for every future scrape.
    await run({ rule_feasible: true, confidence: 75 });

    expect(callDeepSeek).toHaveBeenCalledTimes(1);
    expect(saveRule).not.toHaveBeenCalled();
  });
});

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
describe("processAutoFix: phase 2 skipped when an active rule already covers the text", () => {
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
    vi.mocked(callDeepSeek)
      .mockResolvedValueOnce(phase1())
      .mockResolvedValueOnce(phase1({ rule: RULE }));
    return processAutoFix("sportshub", "13 Oct 2026", {
      title: "Avenged Sevenfold Asia Tour 2026",
    });
  }

  it("spends no learn call and saves no clone when the text is already covered", async () => {
    vi.mocked(isCoveredByActiveRule).mockResolvedValue(true);

    const r = await run();

    expect(isCoveredByActiveRule).toHaveBeenCalledWith("sportshub", "13 Oct 2026");
    expect(callDeepSeek).toHaveBeenCalledTimes(1);
    expect(saveRule).not.toHaveBeenCalled();
    // No call was spent, so there is no learn verdict to report.
    expect(getStats().learn_outcomes).toEqual([]);
    // Phase 1's date still commits.
    expect(r.resolved).toBe(true);
    expect(r.startTime).toBe("2026-10-13T00:00:00+08:00");
  });

  it("still learns when no active rule covers the text", async () => {
    vi.mocked(isCoveredByActiveRule).mockResolvedValue(false);

    const r = await run();

    expect(callDeepSeek).toHaveBeenCalledTimes(2);
    expect(vi.mocked(callDeepSeek).mock.calls[1][2]?.learnRule).toBe(true);
    expect(r.learned?.saved).toBe(true);
  });

  it("learns as before when the coverage check itself fails", async () => {
    // Fail-open to the previous behaviour: a broken check must not silently
    // stop all rule learning.
    vi.mocked(isCoveredByActiveRule).mockRejectedValue(new Error("db down"));

    const r = await run();

    expect(callDeepSeek).toHaveBeenCalledTimes(2);
    expect(r.learned?.saved).toBe(true);
  });

  it("does not consult coverage when phase 2 was never wanted", async () => {
    vi.mocked(isCoveredByActiveRule).mockResolvedValue(false);
    vi.mocked(callDeepSeek).mockResolvedValueOnce(phase1({ rule_feasible: false }));

    await processAutoFix("sportshub", "13 Oct 2026");

    expect(isCoveredByActiveRule).not.toHaveBeenCalled();
  });
});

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
 * `processAutoFix` already computes the verdict (`learned`) to return to its
 * caller; this pins that it also reaches the digest, and that
 * each gate maps to the same `reason` vocabulary the sistic path uses — two
 * spellings for one rejection would defeat grouping them.
 */
describe("processAutoFix reports its rule-learning verdict", () => {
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
    return processAutoFix("nparks", "Every Sat, 8am", { title: "Rail Corridor Walk" });
  }

  /** The answers to phase 1 and phase 2, in place of the ones queued so far. */
  function answer(...replies: unknown[]) {
    const ask = vi.mocked(callDeepSeek).mockReset();
    for (const reply of replies) ask.mockResolvedValueOnce(reply as never);
  }

  beforeEach(() => {
    // Phase 1 then phase 2; phase 2 carries the rule.
    answer(PHASE1, { ...PHASE1, rule: RULE });
  });

  it("records a saved rule with its pattern name", async () => {
    await run();

    expect(getStats().learn_outcomes).toEqual([
      expect.objectContaining({
        source: "nparks",
        title: "Rail Corridor Walk",
        saved: true,
        pattern_name: "nparks_weekend_walk",
      }),
    ]);
  });

  it("maps an unsafe body to the same reason the sistic path uses", async () => {
    answer(PHASE1, { ...PHASE1, rule: { ...RULE, extract_function: "return process.env;" } });

    await run();

    expect(getStats().learn_outcomes).toEqual([
      expect.objectContaining({ saved: false, reason: "unsafe-body" }),
    ]);
  });

  it("maps a ReDoS-prone regex to unsafe-regex", async () => {
    answer(PHASE1, { ...PHASE1, rule: { ...RULE, regex_pattern: "(a+)+$" } });

    await run();

    expect(getStats().learn_outcomes).toEqual([
      expect.objectContaining({ saved: false, reason: "unsafe-regex" }),
    ]);
  });

  it("maps a validator rejection to failed-validation", async () => {
    vi.mocked(validateRuleBeforePersist).mockResolvedValue(false);

    await run();

    expect(getStats().learn_outcomes).toEqual([
      expect.objectContaining({ saved: false, reason: "failed-validation" }),
    ]);
  });

  it("records a phase-2 call that returned no rule", async () => {
    answer(PHASE1, { ...PHASE1, rule: null });

    await run();

    expect(getStats().learn_outcomes).toEqual([
      expect.objectContaining({ saved: false, reason: "no-rule" }),
    ]);
  });

  it("records a saveRule failure", async () => {
    vi.mocked(saveRule).mockRejectedValue(new Error("unique violation"));

    await run();

    expect(getStats().learn_outcomes).toEqual([
      expect.objectContaining({ saved: false, reason: "error" }),
    ]);
  });

  it("records nothing when the pre-gate skipped phase 2 entirely", async () => {
    // No call spent, so no cost to report. Same rule as the sistic path: logging
    // free skips buries the rows that cost money.
    answer({ ...PHASE1, is_reusable: false });

    await run();

    expect(callDeepSeek).toHaveBeenCalledTimes(1);
    expect(getStats().learn_outcomes).toEqual([]);
  });

  it("records nothing when the phase-2 call itself was short-circuited", async () => {
    // Phase 1 answered from a cached/keyed run, then SKIP_DEEPSEEK=1 or a missing
    // API key made phase 2 return null before issuing a request. No call spent, so
    // a `no-rule` row would be a phantom rejection — the same trap as the inline
    // path. A spent-but-empty phase 2 returns a response OBJECT with `rule: null`,
    // which the test above covers.
    answer(PHASE1, null);

    await run();

    expect(getStats().learn_outcomes).toEqual([]);
  });

  it("records nothing when phase 1 produced no answer at all", async () => {
    // Covers SKIP_DEEPSEEK / missing API key, where `callDeepSeek` returns null
    // before issuing any request. A `no-rule` row here would be a phantom cost in
    // a deterministic audit run that made zero calls.
    answer(null);

    await run();

    expect(getStats().learn_outcomes).toEqual([]);
  });

  it("never lets a broken recorder disturb the date it already resolved", async () => {
    vi.mocked(recordLearnOutcome).mockImplementationOnce(() => {
      throw new Error("stats broken");
    });

    const result = await run();

    expect(result.startTime).toBeTruthy();
    expect(result.learned?.saved).toBe(true);
  });
});

/**
 * An answer of "this text names no single day" is an ANSWER, and must be paid
 * for once.
 *
 * Measured 2026-09-05 against the live cache: `deepseek_date_cache` held 125
 * rows across sportshub / eventbrite / sistic / onepa and **zero** of them had
 * a null `start_time`. Every write site is nested inside a
 * `confidence >= 80 && extracted.start_date` branch, so in the cache's entire
 * history no negative answer has ever been stored. The visible cost that day:
 * sportshub's "The Rally On Tour" (raw_date_text `"Multiple dates"`) spent
 * 1,048 tokens to be told — with confidence 95 — that the prose names no day,
 * and will spend it again every run forever, while sitting in /admin/review as
 * the queue's only entry.
 *
 * This is the failure CLAUDE.md already names for the category cache
 * ("confirming answers must be cached, not just corrections"), one table over.
 *
 * The trap, and why `DateAnswer` has the kind `answered`: `applyDateAutoFix`
 * once read "there is no response" as "no call happened", to decide whether to
 * queue the event for review. A negative answer FROM CACHE has no response
 * either, so serving one would silently stop queueing the event — the digest's
 * "Needs review" count would fall to 0 while /admin/review still held the row.
 * So the caching fix is only safe together with a result that says an answer
 * exists, whatever its provenance. That is pinned in
 * `date-backstop-cached-negative.test.ts`.
 */
describe("caching a negative date answer", () => {
  /** The Rally On Tour shape: confident, and confidently dateless. */
  const NO_DATE = {
    response: {
      extracted: { start_date: null, start_time: null, end_date: null, end_time: null },
      is_reusable: false,
      confidence: 95,
      rule: null,
    },
  };

  it("stores a confident 'no single date' answer so it is bought once", async () => {
    vi.mocked(callDeepSeekWithFailure).mockResolvedValue(NO_DATE);

    const result = await processAutoFix("sportshub", "Multiple dates");

    expect(putCachedDeepSeekDate).toHaveBeenCalledWith("sportshub", "Multiple dates", {
      startTime: null,
      endTime: null,
      confidence: 95,
    });
    // Still not a resolution — the event has no date and belongs in review.
    expect(result.resolved).toBe(false);
    expect(result.startTime).toBeNull();
    // ...but an answer DOES exist, which is what keeps it in the queue.
    expect(result.answer).toMatchObject({ kind: "answered", dates: null, confidence: 95 });
  });

  it("serves the cached negative without spending a call", async () => {
    vi.mocked(getCachedDeepSeekDate).mockResolvedValue({
      startTime: null,
      endTime: null,
      confidence: 95,
      isRecurring: false,
      occurrenceDates: null,
    });

    const result = await processAutoFix("sportshub", "Multiple dates");

    expect(callDeepSeekWithFailure).not.toHaveBeenCalled();
    expect(result.resolved).toBe(false);
    expect(result.answer).toMatchObject({ kind: "answered", dates: null, confidence: 95 });
  });

  it("does NOT cache a borderline (70-79) negative", async () => {
    vi.mocked(callDeepSeekWithFailure).mockResolvedValue({
      response: { ...NO_DATE.response, confidence: 75 },
    });

    await processAutoFix("sportshub", "sometime in spring");

    // Same ACTIVATE gate the dated path uses: a shaky negative frozen for
    // CACHE_TTL_DAYS (60) would keep a real date out of the site for two
    // months, which is worse than re-asking.
    expect(putCachedDeepSeekDate).not.toHaveBeenCalled();
  });

  it("stores an escalated-and-still-truncated prompt as unanswerable", async () => {
    vi.mocked(callDeepSeekWithFailure).mockResolvedValue({
      response: null,
      failure: "truncated",
    });

    const result = await processAutoFix("gbtb", "Thu, 22 Oct – Sun, 29 Nov 2026 / Various Timings");

    // confidence 0 = "we asked twice, at 1x and 3x the ceiling, and got nothing
    // usable". Every consumer gates on >= 70 or >= 80, so 0 reads correctly as
    // unusable without needing a magic sentinel of its own.
    expect(putCachedDeepSeekDate).toHaveBeenCalledWith(
      "gbtb",
      "Thu, 22 Oct – Sun, 29 Nov 2026 / Various Timings",
      { startTime: null, endTime: null, confidence: 0 },
    );
    expect(result.resolved).toBe(false);
    expect(result.answer).toEqual({ kind: "unanswered" });
  });

  it("never caches a transport failure", async () => {
    for (const failure of ["http", "timeout", "network", "unparseable", "no-content"] as const) {
      vi.clearAllMocks();
      vi.mocked(getCachedDeepSeekDate).mockResolvedValue(null);
      vi.mocked(callDeepSeekWithFailure).mockResolvedValue({ response: null, failure });

      await processAutoFix("nparks", "9, 16, 23 May");

      // A 403 or a timeout says nothing about the prompt. Caching it would
      // suppress the retry that would have worked, for 60 days.
      expect(putCachedDeepSeekDate, `failure=${failure}`).not.toHaveBeenCalled();
    }
  });
});
