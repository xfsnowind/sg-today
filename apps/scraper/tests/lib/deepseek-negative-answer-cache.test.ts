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
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));

const { callDeepSeekWithFailure } = vi.hoisted(() => ({ callDeepSeekWithFailure: vi.fn() }));
vi.mock("../../src/lib/deepseek/deepseek.js", () => ({
  callDeepSeekWithFailure,
  // Existing suites set up `callDeepSeek`; keep it delegating so both shapes
  // stay usable from one mock (same adapter trick as category-batch-cache.test.ts).
  callDeepSeek: async (...a: unknown[]) => (await callDeepSeekWithFailure(...a)).response,
}));
vi.mock("../../src/lib/rules/rule-engine.js", () => ({
  saveRule: vi.fn(),
  // Not covered: these cases exercise the learning path itself.
  isCoveredByActiveRule: async () => false,
}));
vi.mock("../../src/lib/rules/rule-validator.js", () => ({ validateRuleBeforePersist: vi.fn() }));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn(),
  putCachedDeepSeekDate: vi.fn(),
}));

import { processAutoFix } from "../../src/lib/autofix/auto-fix.js";
import {
  getCachedDeepSeekDate,
  putCachedDeepSeekDate,
} from "../../src/lib/deepseek/deepseek-cache.js";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getCachedDeepSeekDate).mockResolvedValue(null);
  vi.mocked(putCachedDeepSeekDate).mockResolvedValue(undefined);
});

/** The Rally On Tour shape: confident, and confidently dateless. */
const NO_DATE = {
  response: {
    extracted: { start_date: null, start_time: null, end_date: null, end_time: null },
    is_reusable: false,
    confidence: 95,
    rule: null,
  },
};

describe("caching a negative date answer", () => {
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
