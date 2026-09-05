/**
 * A cached "no single date" answer must keep the event in the review queue.
 *
 * This is the regression the negative-answer cache could have caused, pinned so
 * it cannot happen quietly. `applyDateAutoFix` decides whether to queue an
 * event by testing `result.deepseekResponse !== null` — a proxy for "an answer
 * exists" that held only while a negative answer could never come from the
 * cache (the cached branch has no response object to replay, so it returns
 * null). Make negatives cacheable without fixing that test and the second run
 * onward would:
 *
 *   - leave `review_status` unset instead of "needs_review", and
 *   - drop the event from the digest's "Needs review" count,
 *
 * while /admin/review still listed it. A cost fix would have quietly shrunk the
 * operator's queue — the exact shape of thing this codebase keeps rediscovering
 * from the digest weeks later.
 *
 * The 2026-09-05 subject was "1 need review", and that one event (sportshub
 * "The Rally On Tour", raw_date_text "Multiple dates", confidence 95) is the
 * only row in the live queue. It must still be there tomorrow, for free.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

const { processAutoFix, recordDateAutoResolved, recordDateNeedsReview } = vi.hoisted(() => ({
  processAutoFix: vi.fn(),
  recordDateAutoResolved: vi.fn(),
  recordDateNeedsReview: vi.fn(),
}));

vi.mock("../../src/lib/auto-fix.js", () => ({ processAutoFix }));
vi.mock("../../src/lib/autofix-buffer.js", () => ({
  recordDateAutoResolved,
  recordDateNeedsReview,
  recordPriceFix: vi.fn(),
}));
vi.mock("../../src/lib/price-auto-fix.js", () => ({
  processPriceAutoFix: vi.fn(),
  PRICE_ASK_TTL_DAYS: 30,
}));
vi.mock("../../src/lib/deepseek.js", () => ({
  callDeepSeek: vi.fn(),
  callDeepSeekWithFailure: vi.fn(),
}));
vi.mock("../../src/lib/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn(),
  putCachedDeepSeekDate: vi.fn(),
}));
vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/scrape-session-dedup.js", () => ({
  dedupedDeepSeekCall: (_k: string, _t: string, fn: () => unknown) => fn(),
}));

import { applyDateAutoFix } from "../../src/lib/inline-autofix.js";

function rallyOnTour(): ScraperEvent {
  return {
    title: "The Rally On Tour",
    source: "sportshub",
    source_id: "rally-on-tour",
    raw_date_text: "Multiple dates",
  } as unknown as ScraperEvent;
}

beforeEach(() => vi.clearAllMocks());

describe("applyDateAutoFix with a cached negative answer", () => {
  it("queues the event for review off a CACHED answer (no response object)", async () => {
    vi.mocked(processAutoFix).mockResolvedValue({
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      // Cache hit: there is no response object to hand back...
      deepseekResponse: null,
      // ...but an answer exists, and it is why we did not pay for a call.
      answered: true,
      confidence: 95,
    });

    const event = rallyOnTour();
    await applyDateAutoFix(event, "sportshub");

    expect(event.review_status).toBe("needs_review");
    expect(recordDateNeedsReview).toHaveBeenCalledWith({
      title: "The Rally On Tour",
      source: "sportshub",
      rawText: "Multiple dates",
      confidence: 95,
    });
  });

  it("still reports a FRESH negative answer identically", async () => {
    vi.mocked(processAutoFix).mockResolvedValue({
      resolved: false,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      startTime: null,
      endTime: null,
      deepseekResponse: { extracted: {}, confidence: 95 },
      answered: true,
      confidence: 95,
    });

    const event = rallyOnTour();
    await applyDateAutoFix(event, "sportshub");

    expect(event.review_status).toBe("needs_review");
    expect(recordDateNeedsReview).toHaveBeenCalledOnce();
  });

  it("leaves the event untouched when NO answer exists (no key / truncated)", async () => {
    vi.mocked(processAutoFix).mockResolvedValue({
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

    const event = rallyOnTour();
    await applyDateAutoFix(event, "sportshub");

    // SKIP_DEEPSEEK / missing key / a doubly-truncated prompt: no work happened,
    // so claiming "a human must look at this" would be inventing a verdict.
    expect(event.review_status).toBeUndefined();
    expect(recordDateNeedsReview).not.toHaveBeenCalled();
  });
});
