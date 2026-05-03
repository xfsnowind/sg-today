import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

// Hoisted mocks for processAutoFix and processPriceAutoFix so the
// inline-autofix wrapper tests don't have to mount supabase + DeepSeek
// + saveRule + savePricePattern.
const { processAutoFixMock, processPriceAutoFixMock } = vi.hoisted(() => ({
  processAutoFixMock: vi.fn(),
  processPriceAutoFixMock: vi.fn(),
}));

vi.mock("../../src/lib/auto-fix.js", () => ({
  processAutoFix: processAutoFixMock,
}));

vi.mock("../../src/lib/price-auto-fix.js", () => ({
  processPriceAutoFix: processPriceAutoFixMock,
}));

vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue({ data: null, error: null }),
    }),
  },
}));

import { applyDateAutoFix, applyPriceAutoFix } from "../../src/lib/inline-autofix.js";
import { clearScrapeSessionDedup } from "../../src/lib/scrape-session-dedup.js";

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
    });

    const event = makeEvent();
    await applyDateAutoFix(event, "nparks");

    expect(processAutoFixMock).toHaveBeenCalledWith("nparks", "Sun, 5 Apr 2026, 2pm");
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

    expect(processPriceAutoFixMock).toHaveBeenCalledWith("visitsg", "Adults: $25, Premium: $50");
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
