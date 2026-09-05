import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

// Hoisted mocks for processAutoFix, processPriceAutoFix, and
// callDeepSeek so the inline-autofix wrapper tests don't have to mount
// supabase + DeepSeek + saveRule + savePricePattern.
const { processAutoFixMock, processPriceAutoFixMock, callDeepSeekMock } = vi.hoisted(() => ({
  processAutoFixMock: vi.fn(),
  processPriceAutoFixMock: vi.fn(),
  callDeepSeekMock: vi.fn(),
}));

vi.mock("../../src/lib/auto-fix.js", () => ({
  processAutoFix: processAutoFixMock,
}));

vi.mock("../../src/lib/price-auto-fix.js", () => ({
  processPriceAutoFix: processPriceAutoFixMock,
}));

vi.mock("../../src/lib/deepseek.js", () => ({
  callDeepSeek: callDeepSeekMock,
  // The occurrence backstop asks via the failure-aware entry point (it needs to
  // know a truncation from a timeout before caching). Delegating to the same
  // spy keeps every `callDeepSeekMock` setup in this file meaning what it did.
  callDeepSeekWithFailure: async (...a: unknown[]) => ({
    response: await callDeepSeekMock(...a),
  }),
}));

// Default supabase mock is permissive — every chained query returns
// `{ data: null }` / `{ count: 0 }` so existing tests assume no prior
// DB occurrences. Tests that need richer behaviour (issue: skip
// DeepSeek when DB already has occurrences) override `supabaseFromMock`
// per-test.
const { supabaseFromMock } = vi.hoisted(() => ({
  supabaseFromMock: vi.fn(),
}));

const { getCachedMock, putCachedMock } = vi.hoisted(() => ({
  // Default to a cache MISS so every pre-existing test keeps exercising the
  // live DeepSeek path it was written for.
  getCachedMock: vi.fn(async () => null),
  putCachedMock: vi.fn(async () => undefined),
}));
vi.mock("../../src/lib/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: getCachedMock,
  putCachedDeepSeekDate: putCachedMock,
}));

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: supabaseFromMock,
  },
}));

import {
  applyDateAutoFix,
  applyPriceAutoFix,
  applyOccurrenceAutoFix,
} from "../../src/lib/inline-autofix.js";
import { clearScrapeSessionDedup } from "../../src/lib/scrape-session-dedup.js";

/**
 * Reset supabase.from() to a permissive default: events lookup returns
 * no row, occurrence count returns 0. Tests that need richer behaviour
 * call `supabaseFromMock.mockImplementation(...)` after this.
 */
function resetSupabaseMockToDefault() {
  supabaseFromMock.mockReset();
  supabaseFromMock.mockImplementation((table: string) => {
    if (table === "events") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    }
    if (table === "event_occurrences") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
      };
    }
    return {
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
  });
}

function makeEvent(overrides: Partial<ScraperEvent> = {}): ScraperEvent {
  return {
    title: "Test Event",
    start_time: "2026-04-10T00:00:00+08:00",
    end_time: null,
    is_free: false,
    is_sold_out: false,
    category: ["others"],
    source: "nparks",
    source_id: "test-1",
    raw_date_text: "Sun, 5 Apr 2026, 2pm",
    review_status: null,
    ...overrides,
  } as ScraperEvent;
}

describe("applyDateAutoFix", () => {
  beforeEach(() => {
    processAutoFixMock.mockReset();
    resetSupabaseMockToDefault();
    clearScrapeSessionDedup();
  });

  afterEach(() => {
    clearScrapeSessionDedup();
  });

  it("is a no-op when raw_date_text is null", async () => {
    const event = makeEvent({ raw_date_text: null });
    const before = { ...event };

    await applyDateAutoFix(event, "nparks");

    expect(processAutoFixMock).not.toHaveBeenCalled();
    expect(event).toEqual(before);
  });

  it("applies start_time + sets review_status='auto_resolved' on confident DeepSeek answer", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: true,
      ruleSaved: true,
      ruleSavedActive: true,
      ruleSaveError: null,
      startTime: "2026-04-05T14:00:00+08:00",
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: true, confidence: 90, rule: null },
      answered: true,
      confidence: 90,
    });

    const event = makeEvent();
    await applyDateAutoFix(event, "nparks");

    // Title is forwarded so the email digest's per-event DeepSeek call log can
    // label the call with the event rather than a raw-text excerpt.
    expect(processAutoFixMock).toHaveBeenCalledWith("nparks", "Sun, 5 Apr 2026, 2pm", {
      title: "Test Event",
    });
    expect(event.start_time).toBe("2026-04-05T14:00:00+08:00");
    expect(event.review_status).toBe("auto_resolved");
  });

  it("applies end_time when DeepSeek provides one", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: true,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: "2026-04-05T14:00:00+08:00",
      endTime: "2026-04-05T16:00:00+08:00",
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 75, rule: null },
      answered: true,
      confidence: 75,
    });

    const event = makeEvent();
    await applyDateAutoFix(event, "nparks");

    expect(event.end_time).toBe("2026-04-05T16:00:00+08:00");
  });

  it("sets review_status='needs_review' when DeepSeek answered but resolved=false (low confidence)", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 40, rule: null },
      answered: true,
      confidence: 40,
    });

    const event = makeEvent();
    const originalStart = event.start_time;
    await applyDateAutoFix(event, "nparks");

    expect(event.start_time).toBe(originalStart);
    expect(event.review_status).toBe("needs_review");
  });

  it("is a no-op when DeepSeek is short-circuited (deepseekResponse=null)", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      deepseekResponse: null, // SKIP_DEEPSEEK or DEEPSEEK_API_KEY missing
      answered: false,
      confidence: null,
    });

    const event = makeEvent({ review_status: null });
    await applyDateAutoFix(event, "nparks");

    expect(event.review_status).toBeNull();
  });

  it("dedups identical (source, raw_date_text) within one scrape session", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: true,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: "2026-04-05T14:00:00+08:00",
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 80, rule: null },
      answered: true,
      confidence: 80,
    });

    const e1 = makeEvent({ source_id: "a" });
    const e2 = makeEvent({ source_id: "b" });
    const e3 = makeEvent({ source_id: "c" });

    await Promise.all([
      applyDateAutoFix(e1, "nparks"),
      applyDateAutoFix(e2, "nparks"),
      applyDateAutoFix(e3, "nparks"),
    ]);

    expect(processAutoFixMock).toHaveBeenCalledTimes(1);
    expect(e1.start_time).toBe("2026-04-05T14:00:00+08:00");
    expect(e2.start_time).toBe("2026-04-05T14:00:00+08:00");
    expect(e3.start_time).toBe("2026-04-05T14:00:00+08:00");
  });
});

describe("applyPriceAutoFix", () => {
  beforeEach(() => {
    // Reset BOTH date and price mocks — the cross-namespace test below
    // exercises applyDateAutoFix too, so leftover call counts from the
    // applyDateAutoFix describe would otherwise leak in.
    processAutoFixMock.mockReset();
    processPriceAutoFixMock.mockReset();
    resetSupabaseMockToDefault();
    clearScrapeSessionDedup();
  });

  afterEach(() => {
    clearScrapeSessionDedup();
  });

  it("is a no-op when snippet is empty", async () => {
    const event = makeEvent({ price_min: null, price_max: null });
    const before = { ...event };

    await applyPriceAutoFix(event, "visitsg", "");

    expect(processPriceAutoFixMock).not.toHaveBeenCalled();
    expect(event).toEqual(before);
  });

  it("applies price_min, price_max, currency, is_free on confident DeepSeek answer", async () => {
    processPriceAutoFixMock.mockResolvedValue({
      resolved: true,
      price: { min: 25, max: 50, currency: "SGD", isFree: false },
      ruleSaved: true,
      ruleSavedActive: true,
      ruleSaveError: null,
      deepseekResponse: { extracted: {}, is_reusable: true, confidence: 90, rule: null },
    });

    const event = makeEvent({
      price_min: null,
      price_max: null,
      is_free: false,
    });
    await applyPriceAutoFix(event, "visitsg", "Adults: $25, Premium: $50");

    // Title forwarded for the digest's per-event call log.
    expect(processPriceAutoFixMock).toHaveBeenCalledWith("visitsg", "Adults: $25, Premium: $50", {
      title: "Test Event",
    });
    expect(event.price_min).toBe(25);
    expect(event.price_max).toBe(50);
    expect(event.currency).toBe("SGD");
    expect(event.is_free).toBe(false);
  });

  it("sets is_free=true when extracted.isFree is true (free admission)", async () => {
    processPriceAutoFixMock.mockResolvedValue({
      resolved: true,
      price: { min: 0, max: 0, currency: "SGD", isFree: true },
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 85, rule: null },
    });

    const event = makeEvent({ is_free: false, price_min: null });
    await applyPriceAutoFix(event, "mandai", "Free admission");

    expect(event.is_free).toBe(true);
    expect(event.price_min).toBe(0);
    expect(event.price_max).toBe(0);
  });

  it("is a no-op when DeepSeek answered but resolved=false (low confidence)", async () => {
    processPriceAutoFixMock.mockResolvedValue({
      resolved: false,
      price: null,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 40, rule: null },
    });

    const event = makeEvent({
      price_min: null,
      price_max: null,
      is_free: false,
    });
    await applyPriceAutoFix(event, "visitsg", "Pricing TBC");

    expect(event.price_min ?? null).toBeNull();
    expect(event.price_max ?? null).toBeNull();
    expect(event.is_free).toBe(false);
  });

  it("is a no-op when DeepSeek is short-circuited (deepseekResponse=null)", async () => {
    processPriceAutoFixMock.mockResolvedValue({
      resolved: false,
      price: null,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      deepseekResponse: null, // SKIP_DEEPSEEK or DEEPSEEK_API_KEY missing
    });

    const event = makeEvent({
      price_min: null,
      price_max: null,
      is_free: false,
    });
    await applyPriceAutoFix(event, "visitsg", "$30 admission");

    expect(event.price_min ?? null).toBeNull();
    expect(event.is_free).toBe(false);
  });

  it("dedups identical (source, snippet) within one scrape session", async () => {
    processPriceAutoFixMock.mockResolvedValue({
      resolved: true,
      price: { min: 15, max: 15, currency: "SGD", isFree: false },
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 80, rule: null },
    });

    const e1 = makeEvent({ source_id: "a", price_min: null });
    const e2 = makeEvent({ source_id: "b", price_min: null });
    const e3 = makeEvent({ source_id: "c", price_min: null });

    await Promise.all([
      applyPriceAutoFix(e1, "visitsg", "$15 ticket"),
      applyPriceAutoFix(e2, "visitsg", "$15 ticket"),
      applyPriceAutoFix(e3, "visitsg", "$15 ticket"),
    ]);

    expect(processPriceAutoFixMock).toHaveBeenCalledTimes(1);
    expect(e1.price_min).toBe(15);
    expect(e2.price_min).toBe(15);
    expect(e3.price_min).toBe(15);
  });

  it("does NOT collide with applyDateAutoFix's dedup map even for identical strings", async () => {
    // Theoretical key-collision test: same source, same string passed
    // both as raw_date_text and as price snippet. Verify both helpers
    // produce their own DeepSeek call (separate dedup namespaces).
    processAutoFixMock.mockResolvedValue({
      resolved: true,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: "2026-04-05T14:00:00+08:00",
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 80, rule: null },
      answered: true,
      confidence: 80,
    });
    processPriceAutoFixMock.mockResolvedValue({
      resolved: true,
      price: { min: 25, max: 25, currency: "SGD", isFree: false },
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 80, rule: null },
    });

    // Pathological: same source, same string fed to both helpers.
    const e1 = makeEvent({ raw_date_text: "$25" });
    const e2 = makeEvent({ price_min: null });

    await applyDateAutoFix(e1, "visitsg");
    await applyPriceAutoFix(e2, "visitsg", "$25");

    // Both DeepSeek call sites fired exactly once — neither cached the
    // other's promise.
    expect(processAutoFixMock).toHaveBeenCalledTimes(1);
    expect(processPriceAutoFixMock).toHaveBeenCalledTimes(1);
  });
});

describe("applyOccurrenceAutoFix", () => {
  beforeEach(() => {
    callDeepSeekMock.mockReset();
    processAutoFixMock.mockReset();
    processPriceAutoFixMock.mockReset();
    // Reset to a cache MISS, not just mockReset() — a bare reset leaves the
    // mock returning undefined, and the implementation awaits a promise.
    getCachedMock.mockReset().mockResolvedValue(null);
    putCachedMock.mockReset().mockResolvedValue(undefined);
    resetSupabaseMockToDefault();
    clearScrapeSessionDedup();
  });

  afterEach(() => {
    clearScrapeSessionDedup();
  });

  it("is a no-op when raw_date_text is null", async () => {
    const event = makeEvent({ raw_date_text: null });

    await applyOccurrenceAutoFix(event, "esplanade");

    expect(callDeepSeekMock).not.toHaveBeenCalled();
    expect(event._pendingOccurrences ?? null).toBeNull();
  });

  it("is a no-op when event already has _pendingOccurrences", async () => {
    const event = makeEvent({
      raw_date_text: "Every Saturday",
      _pendingOccurrences: [{ date: "2026-04-13", start_time: "10:00", end_time: "12:00" }],
    });

    await applyOccurrenceAutoFix(event, "esplanade");

    expect(callDeepSeekMock).not.toHaveBeenCalled();
  });

  it("mutates _pendingOccurrences with single row on confident DeepSeek answer", async () => {
    callDeepSeekMock.mockResolvedValue({
      extracted: {
        start_date: "2026-04-13",
        start_time: "10:00",
        end_time: "12:00",
      },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });

    const event = makeEvent({ raw_date_text: "Every Saturday until June" });
    await applyOccurrenceAutoFix(event, "esplanade");

    // Title forwarded for the digest's per-event call log.
    expect(callDeepSeekMock).toHaveBeenCalledWith("esplanade", "Every Saturday until June", {
      title: "Test Event",
      kind: "occurrence",
    });
    expect(event._pendingOccurrences).toEqual([
      { date: "2026-04-13", start_time: "10:00", end_time: "12:00" },
    ]);
  });

  it("handles missing start_time / end_time in DeepSeek response (date-only single occurrence)", async () => {
    callDeepSeekMock.mockResolvedValue({
      extracted: { start_date: "2026-04-13" },
      is_reusable: false,
      confidence: 85,
      rule: null,
    });

    const event = makeEvent({ raw_date_text: "Saturdays in April" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(event._pendingOccurrences).toEqual([
      { date: "2026-04-13", start_time: null, end_time: null },
    ]);
  });

  it("is a no-op when DeepSeek confidence is below 80 (stricter threshold than date autofix)", async () => {
    callDeepSeekMock.mockResolvedValue({
      extracted: { start_date: "2026-04-13", start_time: "10:00", end_time: null },
      is_reusable: false,
      confidence: 75, // ≥ 70 (date threshold) but < 80 (occurrence threshold)
      rule: null,
    });

    const event = makeEvent({ raw_date_text: "Some recurring text" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(event._pendingOccurrences ?? null).toBeNull();
  });

  // 🚨 The 70–79 band is the expensive one: too low to apply, and until now
  // never cached, so every scrape re-asked and re-paid forever. That is
  // exactly the shape CLAUDE.md names — "confirming answers must be cached,
  // not just corrections — caching only changes IS the bug that re-billed 89%
  // of suspicious events every run".
  //
  // Measured 2026-09-04: one gbtb event ("Various Timings" over a 39-day
  // span) cost 11,243 tokens, scored 70–79, was discarded, and left no cache
  // row — so it was billed again on the next run.
  it("caches an answer it REJECTS, so the same text is never re-billed", async () => {
    getCachedMock.mockResolvedValue(null);
    putCachedMock.mockClear();
    callDeepSeekMock.mockResolvedValue({
      extracted: { start_date: "2026-04-13", start_time: "10:00", end_time: null },
      is_reusable: false,
      confidence: 75,
      rule: null,
    });

    const event = makeEvent({ raw_date_text: "Various Timings" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(event._pendingOccurrences ?? null).toBeNull();
    expect(putCachedMock).toHaveBeenCalledTimes(1);
    // Namespaced so a rejected occurrence answer cannot be served to the date
    // path, which applies at a LOWER threshold (70) and would accept it.
    expect(putCachedMock.mock.calls[0][0]).toBe("occurrence:esplanade");
  });

  it("serves a cached answer instead of calling DeepSeek again", async () => {
    getCachedMock.mockResolvedValue({
      startTime: null,
      endTime: null,
      confidence: 75,
      occurrenceDates: null,
    });
    callDeepSeekMock.mockClear();

    const event = makeEvent({ raw_date_text: "Various Timings" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(callDeepSeekMock).not.toHaveBeenCalled();
  });

  it("is a no-op when DeepSeek returns null (SKIP_DEEPSEEK / no API key)", async () => {
    callDeepSeekMock.mockResolvedValue(null);

    const event = makeEvent({ raw_date_text: "Some recurring text" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(event._pendingOccurrences ?? null).toBeNull();
  });

  it("is a no-op when DeepSeek answer has no start_date", async () => {
    callDeepSeekMock.mockResolvedValue({
      extracted: { start_time: "10:00" }, // start_date missing
      is_reusable: false,
      confidence: 95,
      rule: null,
    });

    const event = makeEvent({ raw_date_text: "Time but no date prose" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(event._pendingOccurrences ?? null).toBeNull();
  });

  it("dedups identical (source, raw_date_text) within one scrape session", async () => {
    callDeepSeekMock.mockResolvedValue({
      extracted: { start_date: "2026-04-13", start_time: "10:00", end_time: null },
      is_reusable: false,
      confidence: 85,
      rule: null,
    });

    const e1 = makeEvent({ raw_date_text: "Every Saturday", source_id: "a" });
    const e2 = makeEvent({ raw_date_text: "Every Saturday", source_id: "b" });
    const e3 = makeEvent({ raw_date_text: "Every Saturday", source_id: "c" });

    await Promise.all([
      applyOccurrenceAutoFix(e1, "esplanade"),
      applyOccurrenceAutoFix(e2, "esplanade"),
      applyOccurrenceAutoFix(e3, "esplanade"),
    ]);

    expect(callDeepSeekMock).toHaveBeenCalledTimes(1);
    expect(e1._pendingOccurrences).toBeDefined();
    expect(e2._pendingOccurrences).toBeDefined();
    expect(e3._pendingOccurrences).toBeDefined();
  });

  it("does NOT collide with applyDateAutoFix's dedup map (separate occurrence: namespace)", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: true,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: "2026-04-13T10:00:00+08:00",
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 80, rule: null },
      answered: true,
      confidence: 80,
    });
    callDeepSeekMock.mockResolvedValue({
      extracted: { start_date: "2026-04-13", start_time: "10:00", end_time: null },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });

    // Same source, byte-identical raw_date_text fed to both helpers.
    const e1 = makeEvent({ raw_date_text: "Every Saturday" });
    const e2 = makeEvent({ raw_date_text: "Every Saturday" });

    await applyDateAutoFix(e1, "esplanade");
    await applyOccurrenceAutoFix(e2, "esplanade");

    // Both DeepSeek call sites fired exactly once — neither cached the
    // other's promise (date dedup uses bare source; occurrence dedup
    // uses 'occurrence:${source}' prefix).
    expect(processAutoFixMock).toHaveBeenCalledTimes(1);
    expect(callDeepSeekMock).toHaveBeenCalledTimes(1);
  });

  it("skips DeepSeek when DB already has occurrences for the event", async () => {
    // Regression guard: prior scrape persisted 8 occurrences via
    // parseOccurrenceText. This scrape's parseOccurrenceText fails, so
    // applyOccurrenceAutoFix is reached. Without the DB guard, DeepSeek
    // would return 1 row and the post-loop's DELETE+INSERT would shrink
    // the schedule from 8 → 1.
    supabaseFromMock.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: "uuid-existing" }, error: null }),
        };
      }
      if (table === "event_occurrences") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ count: 8, error: null }),
        };
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    });

    const event = makeEvent({
      source_id: "X1",
      is_recurring: true,
      raw_date_text: "every Sat",
    });

    await applyOccurrenceAutoFix(event, "esplanade");

    expect(callDeepSeekMock).not.toHaveBeenCalled();
    expect(event._pendingOccurrences ?? null).toBeNull();
  });

  it("calls DeepSeek when event is new (no DB row)", async () => {
    // Brand-new event — events lookup returns null, so the DB guard
    // doesn't short-circuit. DeepSeek runs and populates the backstop
    // single occurrence as usual.
    supabaseFromMock.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        };
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    });
    callDeepSeekMock.mockResolvedValue({
      extracted: { start_date: "2026-04-13", start_time: "10:00", end_time: "12:00" },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });

    const event = makeEvent({
      source_id: "NEW1",
      is_recurring: true,
      raw_date_text: "Every Saturday",
    });

    await applyOccurrenceAutoFix(event, "esplanade");

    expect(callDeepSeekMock).toHaveBeenCalledWith("esplanade", "Every Saturday", {
      title: "Test Event",
      kind: "occurrence",
    });
    expect(event._pendingOccurrences).toEqual([
      { date: "2026-04-13", start_time: "10:00", end_time: "12:00" },
    ]);
  });
});

describe("autofix-buffer integration — applyDateAutoFix", () => {
  beforeEach(async () => {
    processAutoFixMock.mockReset();
    resetSupabaseMockToDefault();
    clearScrapeSessionDedup();
    const { resetAutoFixBuffer } = await import("../../src/lib/autofix-buffer.js");
    resetAutoFixBuffer();
  });

  it("records auto-resolved item with ruleSaved=true into the buffer", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: true,
      ruleSaved: true,
      ruleSavedActive: true,
      ruleSaveError: null,
      startTime: "2026-04-05T14:00:00+08:00",
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: true, confidence: 90, rule: null },
      answered: true,
      confidence: 90,
    });

    const event = makeEvent({ title: "Spring Workshop" });
    await applyDateAutoFix(event, "nparks");

    const { getAutoFixSnapshot } = await import("../../src/lib/autofix-buffer.js");
    const s = getAutoFixSnapshot();
    expect(s.date.autoResolved).toHaveLength(1);
    expect(s.date.autoResolved[0]).toMatchObject({
      title: "Spring Workshop",
      source: "nparks",
      time: "2026-04-05T14:00:00+08:00",
      ruleSaved: true,
    });
    expect(s.date.rulesSaved).toBe(1);
  });

  it("records auto-resolved item with ruleSaved=false (low-confidence rule)", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: true,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: "2026-04-05T14:00:00+08:00",
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 75, rule: null },
      answered: true,
      confidence: 75,
    });

    const event = makeEvent({ title: "Edge-case Show" });
    await applyDateAutoFix(event, "sistic");

    const { getAutoFixSnapshot } = await import("../../src/lib/autofix-buffer.js");
    const s = getAutoFixSnapshot();
    expect(s.date.autoResolved).toHaveLength(1);
    expect(s.date.autoResolved[0].ruleSaved).toBe(false);
    expect(s.date.rulesSaved).toBe(0);
  });

  it("records needs-review item when DeepSeek returned low confidence (resolved=false)", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: false, confidence: 40, rule: null },
      answered: true,
      confidence: 40,
    });

    const event = makeEvent({ title: "Ambiguous Date Event", raw_date_text: "Sat, 2 May" });
    await applyDateAutoFix(event, "gbtb");

    const { getAutoFixSnapshot } = await import("../../src/lib/autofix-buffer.js");
    const s = getAutoFixSnapshot();
    expect(s.date.needsReview).toHaveLength(1);
    expect(s.date.needsReview[0]).toMatchObject({
      title: "Ambiguous Date Event",
      source: "gbtb",
      rawText: "Sat, 2 May",
      confidence: 40,
    });
    expect(s.date.autoResolved).toEqual([]);
  });

  it("does NOT record when DeepSeek is short-circuited (deepseekResponse=null)", async () => {
    processAutoFixMock.mockResolvedValue({
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      deepseekResponse: null,
      answered: false,
      confidence: null,
    });

    const event = makeEvent();
    await applyDateAutoFix(event, "nparks");

    const { getAutoFixSnapshot } = await import("../../src/lib/autofix-buffer.js");
    const s = getAutoFixSnapshot();
    expect(s.date.autoResolved).toEqual([]);
    expect(s.date.needsReview).toEqual([]);
  });

  it("does NOT record when raw_date_text is null", async () => {
    const event = makeEvent({ raw_date_text: null });
    await applyDateAutoFix(event, "nparks");

    const { getAutoFixSnapshot } = await import("../../src/lib/autofix-buffer.js");
    const s = getAutoFixSnapshot();
    expect(s.date.autoResolved).toEqual([]);
    expect(s.date.needsReview).toEqual([]);
  });

  it("applyPriceAutoFix records PriceFixItem with old/new prices on resolved=true", async () => {
    const { resetAutoFixBuffer, getAutoFixSnapshot } =
      await import("../../src/lib/autofix-buffer.js");
    resetAutoFixBuffer();

    processPriceAutoFixMock.mockResolvedValue({
      resolved: true,
      price: { min: 25, max: 50, currency: "SGD", isFree: false },
      ruleSaved: true,
      ruleSavedActive: true,
      ruleSaveError: null,
      deepseekResponse: { extracted: {}, is_reusable: true, confidence: 90, rule: null },
    });

    const event = makeEvent({
      title: "Adults: $25, Premium: $50 Show",
      price_min: null,
      price_max: null,
      is_free: false,
    });
    await applyPriceAutoFix(event, "visitsg", "Adults: $25, Premium: $50");

    const s = getAutoFixSnapshot();
    expect(s.price.fixed).toHaveLength(1);
    expect(s.price.fixed[0]).toMatchObject({
      title: "Adults: $25, Premium: $50 Show",
      source: "visitsg",
      oldPrice: { min: null, max: null, isFree: false },
      newPrice: { min: 25, max: 50, currency: "SGD" },
      ruleSaved: true,
    });
    expect(s.price.rulesSaved).toBe(1);
  });

  it("applyPriceAutoFix does NOT record when DeepSeek short-circuits or returns low confidence", async () => {
    const { resetAutoFixBuffer, getAutoFixSnapshot } =
      await import("../../src/lib/autofix-buffer.js");
    resetAutoFixBuffer();

    processPriceAutoFixMock.mockResolvedValue({
      resolved: false,
      price: null,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      deepseekResponse: null, // short-circuited
    });

    const event = makeEvent({ price_min: null, price_max: null });
    await applyPriceAutoFix(event, "mandai", "Adults: $20");

    const s = getAutoFixSnapshot();
    expect(s.price.fixed).toEqual([]);
    expect(s.price.rulesSaved).toBe(0);
  });

  it("dedup-shared inline-autofix records every patched event but counts rule save once", async () => {
    // Two events share `raw_date_text` so the dedup wrapper invokes
    // processAutoFix only once. Both events get patched. The buffer
    // should still see BOTH per-event entries (so the email lists every
    // event whose date was fixed), but the `rulesSaved` counter must
    // reflect only the actual DB write — one rule for the whole format,
    // not five "rules saved" for five events sharing it.
    processAutoFixMock.mockResolvedValue({
      resolved: true,
      ruleSaved: true,
      ruleSavedActive: true,
      ruleSaveError: null,
      startTime: "2026-04-05T14:00:00+08:00",
      endTime: null,
      deepseekResponse: { extracted: {}, is_reusable: true, confidence: 90, rule: null },
      answered: true,
      confidence: 90,
    });

    const e1 = makeEvent({ title: "Series A", source_id: "a" });
    const e2 = makeEvent({ title: "Series B", source_id: "b" });
    await Promise.all([applyDateAutoFix(e1, "nparks"), applyDateAutoFix(e2, "nparks")]);

    expect(processAutoFixMock).toHaveBeenCalledTimes(1);
    const { getAutoFixSnapshot } = await import("../../src/lib/autofix-buffer.js");
    const s = getAutoFixSnapshot();
    expect(s.date.autoResolved).toHaveLength(2);
    expect(s.date.rulesSaved).toBe(1);
    // Originator carries ruleSaved=true, sibling carries ruleSaved=false
    // (the rule was saved by the first call; the sibling shared the
    // result but did not trigger a separate DB write).
    const ruleSavedFlags = s.date.autoResolved.map((r) => r.ruleSaved).sort();
    expect(ruleSavedFlags).toEqual([false, true]);
  });
});

/**
 * A recurring event whose per-day schedule is ALREADY known must not be sent to
 * DeepSeek, and must not land in the review queue (2026-08-26).
 *
 * Four sportshub rows sat in /admin/review every single day — "Fan Swap Zone at
 * Kallang Wave Mall", "OCBC-Great Eastern Pickleball Series", "National Stadium
 * Experience", "BTS World Tour 'Arirang'" — all with `raw_date_text: "Multiple
 * dates"` and `confidence 95`.
 *
 * Nothing was broken. The AEM card carries a machine `dates[]` array, so
 * cardToEvent already built 8/6/4 exact `_pendingOccurrences` before DeepSeek was
 * ever consulted. But the prose "Multiple dates" names no day, so DeepSeek
 * correctly answered "I cannot reduce this to a single date" — high confidence,
 * no `start_date`. `processAutoFix` maps that to `resolved: false`, which
 * `applyDateAutoFix` turned into `needs_review`.
 *
 * So the pipeline paid for a DeepSeek call to be told something it already knew,
 * then flagged a complete event for human review. Verified against production:
 * all three recurring rows had their full occurrence set in `event_occurrences`.
 *
 * The occurrences ARE the date answer. An event carrying them needs neither the
 * call nor the queue.
 */
describe("applyDateAutoFix — events with a known per-day schedule", () => {
  beforeEach(() => {
    processAutoFixMock.mockReset();
    callDeepSeekMock.mockReset();
    resetSupabaseMockToDefault();
    clearScrapeSessionDedup();
  });

  const recurringEvent = (): ScraperEvent =>
    ({
      title: "Fan Swap Zone at Kallang Wave Mall",
      source: "sportshub",
      source_id: "kwm-fan-swap-zone",
      // Date-only placeholder: first and last day, no clock time. This is what
      // makes sports-hub.ts route the event to applyDateAutoFix at all.
      start_time: "2026-10-03T00:00:00.000Z",
      end_time: "2026-12-22T00:00:00.000Z",
      raw_date_text: "Multiple dates",
      is_recurring: true,
      _pendingOccurrences: [
        { date: "2026-10-03" },
        { date: "2026-10-17" },
        { date: "2026-10-18" },
        { date: "2026-12-17" },
        { date: "2026-12-19" },
        { date: "2026-12-22" },
      ],
    }) as unknown as ScraperEvent;

  it("does not call DeepSeek when _pendingOccurrences already lists the days", async () => {
    const event = recurringEvent();
    await applyDateAutoFix(event, "sportshub");
    expect(processAutoFixMock).not.toHaveBeenCalled();
  });

  it("does not flag the event for review", async () => {
    const event = recurringEvent();
    await applyDateAutoFix(event, "sportshub");
    // The four rows this fixes had review_status="needs_review" set here every
    // run, so they never left the queue no matter how often an admin cleared it.
    expect(event.review_status).not.toBe("needs_review");
  });

  it("leaves the parent span untouched", async () => {
    // The placeholder span is still the right value for the parent row: the
    // occurrences carry the per-day truth, and getEvents renders recurring
    // events FROM event_occurrences.
    const event = recurringEvent();
    await applyDateAutoFix(event, "sportshub");
    expect(event.start_time).toBe("2026-10-03T00:00:00.000Z");
    expect(event.end_time).toBe("2026-12-22T00:00:00.000Z");
  });

  it("still calls DeepSeek for a single-occurrence event", async () => {
    // One occurrence is not a schedule — it is the ordinary case where the date
    // pipeline resolved one day and DeepSeek may still add a real clock time.
    processAutoFixMock.mockResolvedValue({
      resolved: false,
      deepseekResponse: { confidence: 40 },
      answered: true,
      confidence: 40,
      ruleSaved: false,
    });
    const event = recurringEvent();
    event._pendingOccurrences = [{ date: "2026-10-03" }];
    await applyDateAutoFix(event, "sportshub");
    expect(processAutoFixMock).toHaveBeenCalled();
  });

  it("still calls DeepSeek when there are no occurrences at all", async () => {
    // The genuinely-unresolved case must keep its backstop. "National Stadium
    // Experience" is this shape: contiguous run, no occurrence rows.
    processAutoFixMock.mockResolvedValue({
      resolved: false,
      deepseekResponse: { confidence: 95 },
      answered: true,
      confidence: 95,
      ruleSaved: false,
    });
    const event = recurringEvent();
    delete (event as { _pendingOccurrences?: unknown })._pendingOccurrences;
    await applyDateAutoFix(event, "sportshub");
    expect(processAutoFixMock).toHaveBeenCalled();
    expect(event.review_status).toBe("needs_review");
  });
});

describe("autofix-buffer integration — applyOccurrenceAutoFix", () => {
  // The occurrence backstop reported NOTHING to the digest. `outcomeFor` in
  // deepseek.ts labels a call `resolved` on confidence >= 70, and its comment
  // justifies that by saying a stricter call site's "accept/reject decision is
  // already visible in the auto-resolved / needs-review sections".
  //
  // That premise held for applyDateAutoFix, which calls
  // recordDateAutoResolved / recordDateNeedsReview — but applyOccurrenceAutoFix
  // called neither. So an answer in the 70–79 band printed `resolved` in the
  // email while being silently discarded, and nothing anywhere said so. That
  // is how one 11,243-token call (36% of the day's spend, gbtb "Various
  // Timings") read as a success while persisting nothing.
  //
  // Fixed as an ADD: `outcomeFor` is untouched (deliberate, tested, and
  // correct on its own terms); the backstop now feeds the same buffer the date
  // path already does, which makes the existing "Needs review" section true.
  beforeEach(async () => {
    callDeepSeekMock.mockReset();
    getCachedMock.mockReset().mockResolvedValue(null);
    putCachedMock.mockReset().mockResolvedValue(undefined);
    resetSupabaseMockToDefault();
    clearScrapeSessionDedup();
    const { resetAutoFixBuffer } = await import("../../src/lib/autofix-buffer.js");
    resetAutoFixBuffer();
  });

  it("reports a discarded 70–79 answer to the digest instead of staying silent", async () => {
    callDeepSeekMock.mockResolvedValue({
      extracted: { start_date: "2026-04-13", start_time: "10:00", end_time: null },
      is_reusable: false,
      confidence: 75,
      rule: null,
    });

    const event = makeEvent({
      title: "Race to Sustainability! 2026",
      raw_date_text: "Thu, 22 Oct – Sun, 29 Nov 2026  Various Timings",
    });
    await applyOccurrenceAutoFix(event, "gbtb");

    // Still discarded — this ADD does not lower the bar.
    expect(event._pendingOccurrences ?? null).toBeNull();

    const { getAutoFixSnapshot } = await import("../../src/lib/autofix-buffer.js");
    const s = getAutoFixSnapshot();
    expect(s.date.needsReview).toHaveLength(1);
    expect(s.date.needsReview[0]).toMatchObject({
      title: "Race to Sustainability! 2026",
      source: "gbtb",
      confidence: 75,
    });
  });

  it("does not report when the answer is accepted", async () => {
    callDeepSeekMock.mockResolvedValue({
      extracted: { start_date: "2026-04-13", start_time: "10:00", end_time: null },
      is_reusable: false,
      confidence: 95,
      rule: null,
    });

    const event = makeEvent({ raw_date_text: "Every Saturday" });
    await applyOccurrenceAutoFix(event, "gbtb");

    expect(event._pendingOccurrences).toHaveLength(1);
    const { getAutoFixSnapshot } = await import("../../src/lib/autofix-buffer.js");
    expect(getAutoFixSnapshot().date.needsReview).toHaveLength(0);
  });

  it("does not report a cache hit — the tokens were already paid once", async () => {
    // A cached rejection must not re-appear in the digest every day; the
    // decision was reported on the run that actually paid for it.
    getCachedMock.mockResolvedValue({
      startTime: null,
      endTime: null,
      confidence: 75,
      occurrenceDates: null,
    });

    const event = makeEvent({ raw_date_text: "Various Timings" });
    await applyOccurrenceAutoFix(event, "gbtb");

    const { getAutoFixSnapshot } = await import("../../src/lib/autofix-buffer.js");
    expect(getAutoFixSnapshot().date.needsReview).toHaveLength(0);
  });
});
