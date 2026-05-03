import { describe, it, expect, vi, beforeEach } from "vitest";
import type { EventInsert } from "@sg-today/types";

// PR 6a — focused tests for `enrichPriceFromPatterns`'s new
// applyPriceAutoFix wiring. Lives in its own file so the global
// vi.mock for inline-autofix.js doesn't bleed into stb.test.ts's
// scrapeVisitSG-via-fetch tests.

const { applyPriceAutoFixMock, tryPricePatternsMock, extractPriceProseMock } = vi.hoisted(() => ({
  applyPriceAutoFixMock: vi.fn().mockResolvedValue(undefined),
  tryPricePatternsMock: vi.fn(),
  extractPriceProseMock: vi.fn(),
}));

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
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

import { enrichPriceFromPatterns } from "../../src/sources/stb.js";

function makeInsert(overrides: Partial<EventInsert> = {}): EventInsert {
  return {
    title: "Some VisitSG Event",
    description: "Tickets from $25",
    start_time: "2026-04-13T12:00:00.000Z",
    end_time: null,
    is_free: false,
    is_sold_out: false,
    category: ["others"],
    source: "visitsg",
    source_id: "ev-001",
    image_url: null,
    raw_date_text: null,
    ...overrides,
  } as EventInsert;
}

describe("enrichPriceFromPatterns (PR 6a — visitsg price wiring)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    applyPriceAutoFixMock.mockResolvedValue(undefined);
  });

  it("calls applyPriceAutoFix when learned pattern misses and prose is non-empty", async () => {
    extractPriceProseMock.mockReturnValueOnce("Adults: $25, Premium: $50");
    tryPricePatternsMock.mockResolvedValueOnce(null);

    const ev = makeInsert();
    await enrichPriceFromPatterns([ev]);

    expect(applyPriceAutoFixMock).toHaveBeenCalledTimes(1);
    expect(applyPriceAutoFixMock).toHaveBeenCalledWith(ev, "visitsg", "Adults: $25, Premium: $50");
  });

  it("does NOT write raw_price_text on the event (replaced by applyPriceAutoFix)", async () => {
    extractPriceProseMock.mockReturnValueOnce("Tickets from $30");
    tryPricePatternsMock.mockResolvedValueOnce(null);

    const ev = makeInsert();
    await enrichPriceFromPatterns([ev]);

    // Old behaviour wrote ev.raw_price_text = prose so the cron could
    // pick it up. PR 6a replaces that with the inline applyPriceAutoFix
    // call; the cron path is no longer fed for visitsg events.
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

    const ev = makeInsert();
    await enrichPriceFromPatterns([ev]);

    expect(ev.price_min).toBe(25);
    expect(ev.price_max).toBe(40);
    expect(ev.currency).toBe("SGD");
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });

  it("skips both learned-pattern and applyPriceAutoFix when event already has a price", async () => {
    const ev = makeInsert({ price_min: 50, price_max: 50 });
    await enrichPriceFromPatterns([ev]);

    expect(extractPriceProseMock).not.toHaveBeenCalled();
    expect(tryPricePatternsMock).not.toHaveBeenCalled();
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });

  it("skips applyPriceAutoFix when description has no extractable prose", async () => {
    extractPriceProseMock.mockReturnValueOnce(null);

    const ev = makeInsert();
    await enrichPriceFromPatterns([ev]);

    expect(tryPricePatternsMock).not.toHaveBeenCalled();
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });

  it("skips applyPriceAutoFix when event is_free=true", async () => {
    const ev = makeInsert({ is_free: true });
    await enrichPriceFromPatterns([ev]);

    expect(extractPriceProseMock).not.toHaveBeenCalled();
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });
});
