import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/deepseek.js", () => ({ callDeepSeek: vi.fn() }));
vi.mock("../../src/lib/rule-engine.js", () => ({ saveRule: vi.fn() }));
vi.mock("../../src/lib/rule-validator.js", () => ({
  validateRuleBeforePersist: vi.fn(),
}));
vi.mock("../../src/lib/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn(),
  putCachedDeepSeekDate: vi.fn(),
}));

import { processAutoFix } from "../../src/lib/auto-fix.js";
import { callDeepSeek } from "../../src/lib/deepseek.js";
import { saveRule } from "../../src/lib/rule-engine.js";
import { validateRuleBeforePersist } from "../../src/lib/rule-validator.js";
import { getCachedDeepSeekDate, putCachedDeepSeekDate } from "../../src/lib/deepseek-cache.js";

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

  it("saves rule as INACTIVE when one-off but confidence >= 80", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "14:00", end_date: null, end_time: null },
      is_reusable: false,
      confidence: 85,
      rule: {
        pattern_name: "one_off_high_conf",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(saveRule).mockResolvedValue(undefined);

    const result = await processAutoFix("sistic", "TBA around 2pm");

    expect(result.resolved).toBe(true);
    expect(result.ruleSaved).toBe(true);
    expect(result.ruleSavedActive).toBe(false);
    expect(saveRule).toHaveBeenCalledWith(
      "sistic",
      expect.objectContaining({ pattern_name: "one_off_high_conf" }),
      { is_active: false },
    );
  });

  it("resolves event AND saves rule as INACTIVE when 70 <= confidence < 80 (low-conf bypass)", async () => {
    vi.mocked(callDeepSeek).mockResolvedValue({
      extracted: { start_date: "2026-04-07", start_time: "19:00", end_date: null, end_time: null },
      is_reusable: true,
      confidence: 72,
      rule: {
        pattern_name: "low_conf_rule",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(saveRule).mockResolvedValue(undefined);

    const result = await processAutoFix("sistic", "ambiguous date text");

    expect(result.resolved).toBe(true);
    expect(result.startTime).toBe("2026-04-07T19:00:00+08:00");
    expect(result.ruleSaved).toBe(true);
    expect(result.ruleSavedActive).toBe(false);
    expect(saveRule).toHaveBeenCalledWith(
      "sistic",
      expect.objectContaining({ pattern_name: "low_conf_rule" }),
      { is_active: false },
    );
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

      expect(callDeepSeek).toHaveBeenCalledOnce();
      expect(result.resolved).toBe(true);
    });
  });
});
