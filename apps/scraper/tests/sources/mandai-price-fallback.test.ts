import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

// PR 6a — focused tests for `enrichMandaiPriceFromPatterns`'s new
// applyPriceAutoFix wiring. Lives in its own file so the global
// vi.mock for inline-autofix.js doesn't bleed into mandai.test.ts's
// scrapeMandai-via-fetch tests.

const { applyPriceAutoFixMock, tryPricePatternsMock, extractPriceProseMock } = vi.hoisted(() => ({
  applyPriceAutoFixMock: vi.fn().mockResolvedValue(undefined),
  tryPricePatternsMock: vi.fn(),
  extractPriceProseMock: vi.fn(),
}));

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
  applyPriceAutoFix: applyPriceAutoFixMock,
}));
vi.mock("../../src/lib/price-runner.js", () => ({
  tryPricePatterns: tryPricePatternsMock,
}));
vi.mock("../../src/lib/price-prose.js", () => ({
  extractPriceProse: extractPriceProseMock,
}));

import { enrichMandaiPriceFromPatterns } from "../../src/sources/mandai.js";

function makeEvent(overrides: Partial<ScraperEvent> = {}): ScraperEvent {
  return {
    title: "Mandai Wildlife Workshop",
    description: "Adults: $35, Kids: $20",
    start_time: "2026-04-13T12:00:00.000Z",
    end_time: null,
    is_free: false,
    is_sold_out: false,
    category: ["family"],
    source: "mandai",
    source_id: "ev-001",
    image_url: null,
    raw_date_text: null,
    ...overrides,
  } as ScraperEvent;
}

describe("enrichMandaiPriceFromPatterns (PR 6a — mandai price wiring)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    applyPriceAutoFixMock.mockResolvedValue(undefined);
  });

  it("calls applyPriceAutoFix when learned pattern misses and prose is non-empty", async () => {
    extractPriceProseMock.mockReturnValueOnce("Adults: $35, Kids: $20");
    tryPricePatternsMock.mockResolvedValueOnce(null);

    const ev = makeEvent();
    await enrichMandaiPriceFromPatterns([ev]);

    expect(applyPriceAutoFixMock).toHaveBeenCalledTimes(1);
    expect(applyPriceAutoFixMock).toHaveBeenCalledWith(ev, "mandai", "Adults: $35, Kids: $20");
  });

  it("does NOT write raw_price_text on the event (replaced by applyPriceAutoFix)", async () => {
    extractPriceProseMock.mockReturnValueOnce("Tickets from $30");
    tryPricePatternsMock.mockResolvedValueOnce(null);

    const ev = makeEvent();
    await enrichMandaiPriceFromPatterns([ev]);

    expect((ev as Record<string, unknown>).raw_price_text ?? null).toBeNull();
  });

  it("applies learned pattern (no DeepSeek) when tryPricePatterns hits", async () => {
    extractPriceProseMock.mockReturnValueOnce("Adults $40, Concession $25");
    tryPricePatternsMock.mockResolvedValueOnce({
      min: 25,
      max: 40,
      currency: "SGD",
      isFree: false,
    });

    const ev = makeEvent();
    await enrichMandaiPriceFromPatterns([ev]);

    expect(ev.price_min).toBe(25);
    expect(ev.price_max).toBe(40);
    expect(ev.currency).toBe("SGD");
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });

  it("skips both learned-pattern and applyPriceAutoFix when event already has a price", async () => {
    const ev = makeEvent({ price_min: 50, price_max: 50 });
    await enrichMandaiPriceFromPatterns([ev]);

    expect(extractPriceProseMock).not.toHaveBeenCalled();
    expect(tryPricePatternsMock).not.toHaveBeenCalled();
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });

  it("skips applyPriceAutoFix when description has no extractable prose", async () => {
    extractPriceProseMock.mockReturnValueOnce(null);

    const ev = makeEvent();
    await enrichMandaiPriceFromPatterns([ev]);

    expect(tryPricePatternsMock).not.toHaveBeenCalled();
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });

  it("skips applyPriceAutoFix when event is_free=true", async () => {
    const ev = makeEvent({ is_free: true });
    await enrichMandaiPriceFromPatterns([ev]);

    expect(extractPriceProseMock).not.toHaveBeenCalled();
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });
});
