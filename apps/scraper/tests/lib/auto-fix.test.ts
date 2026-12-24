import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
// processAutoFix asks via `callDeepSeekWithFailure` (it needs the failure kind
// to decide whether a no-answer is cacheable). Delegate it to the SAME spy so
// every existing `vi.mocked(callDeepSeek)` setup and call-index assertion in
// this file keeps its meaning — same adapter trick as category-batch-cache.test.ts.
vi.mock("../../src/lib/deepseek/deepseek.js", () => {
  const callDeepSeek = vi.fn();
  return {
    callDeepSeek,
    callDeepSeekWithFailure: async (...a: unknown[]) => ({ response: await callDeepSeek(...a) }),
  };
});
vi.mock("../../src/lib/rules/rule-engine.js", () => ({
  saveRule: vi.fn(),
  // Not covered: these cases exercise the learning path itself.
  isCoveredByActiveRule: async () => false,
}));
vi.mock("../../src/lib/rules/rule-validator.js", () => ({
  validateRuleBeforePersist: vi.fn(),
}));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn(),
  putCachedDeepSeekDate: vi.fn(),
}));

import { processAutoFix } from "../../src/lib/autofix/auto-fix.js";
import { callDeepSeek } from "../../src/lib/deepseek/deepseek.js";
import { saveRule } from "../../src/lib/rules/rule-engine.js";
import { validateRuleBeforePersist } from "../../src/lib/rules/rule-validator.js";
import {
  getCachedDeepSeekDate,
  putCachedDeepSeekDate,
} from "../../src/lib/deepseek/deepseek-cache.js";

beforeEach(() => {
  vi.clearAllMocks();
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
    expect(result.ruleSaved).toBe(true);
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
    expect(result.ruleSaved).toBe(false);
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("starts and ends at midnight when the answer gives an empty time", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: {
        start_date: "2026-12-26",
        start_time: "",
        end_date: "2026-12-27",
        end_time: "",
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
    expect(result.deepseekResponse).not.toBeNull();
  });

  it("fails when DeepSeek returns null", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue(null);
    const result = await processAutoFix("sistic", "anything");
    expect(result.resolved).toBe(false);
    expect(result.deepseekResponse).toBeNull();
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

  it("captures ruleSaveError when saveRule throws but still marks event resolved", async () => {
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
    expect(result.ruleSaved).toBe(false);
    expect(result.ruleSaveError).toContain("extract_logic NOT NULL violation");
    expect(result.startTime).toBe("2026-04-07T10:30:00+08:00");
  });

  it("returns ruleSaveError = null on the happy path", async () => {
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
    expect(result.ruleSaved).toBe(true);
    expect(result.ruleSaveError).toBeNull();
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
    expect(result.ruleSaved).toBe(true);
    expect(result.ruleSavedActive).toBe(true);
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
    expect(result.ruleSaved).toBe(false);
    expect(result.ruleSavedActive).toBe(false);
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
    expect(result.ruleSaved).toBe(false);
    expect(result.ruleSavedActive).toBe(false);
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
    expect(result.ruleSaved).toBe(false);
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
    expect(result.ruleSaved).toBe(false);
    expect(result.ruleSaveError).toContain("rule rejected");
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
    expect(result.ruleSaved).toBe(true);
    expect(result.ruleSaveError).toBeNull();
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
    expect(result.ruleSaved).toBe(false);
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

  function run(over: Record<string, unknown> = {}) {
    vi.mocked(callDeepSeek)
      .mockResolvedValueOnce(phase1(over))
      .mockResolvedValueOnce(phase1({ ...over, rule: RULE }));
    return processAutoFix("nparks", "Sat, 05 Sep 2026 10:00AM - 12:00PM");
  }

  beforeEach(() => {
    // `mockReset` (not `clearAllMocks`) because every test queues TWO
    // `mockResolvedValueOnce` responses but the skip cases consume only one.
    // clearAllMocks wipes the call log and leaves the queue, so the leftover
    // response became the *first* answer in the next test and shifted every
    // assertion by one call.
    vi.mocked(callDeepSeek).mockReset();
    vi.mocked(saveRule).mockReset().mockResolvedValue(undefined);
  });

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
    expect(r.ruleSaved).toBe(true);
  });

  it("falls back to is_reusable when rule_feasible is absent", async () => {
    // Prompt-rollout safety: an older deployed prompt returns no such field, and
    // treating that as false would stop all rule learning with nothing failing.
    const r = await run();

    expect(callDeepSeek).toHaveBeenCalledTimes(2);
    expect(r.ruleSaved).toBe(true);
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
