import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

// PR 6a — the price fallback mandai and visitsg share: a priceless, paid event
// whose description holds price prose tries the source's learned price
// patterns, then hands the prose to applyPriceAutoFix (DeepSeek, inline).
// The real price-prose reader and price-pattern runner run; the patterns come
// from the supabase fake. Only applyPriceAutoFix, the DeepSeek boundary, is
// mocked. Lives in its own file so the global vi.mock for inline-autofix.js
// doesn't bleed into the scrape tests.

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
const { applyPriceAutoFixMock } = vi.hoisted(() => ({
  applyPriceAutoFixMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/autofix/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
  applyPriceAutoFix: applyPriceAutoFixMock,
}));

import { enrichMandaiPriceFromPatterns } from "../../src/sources/mandai.js";
import { enrichPriceFromPatterns } from "../../src/sources/stb.js";
import { clearPricePatternCache } from "../../src/lib/price/price-runner.js";

const SOURCES = [
  {
    source: "mandai",
    enrich: enrichMandaiPriceFromPatterns,
    description: "Adults: $35, Kids: $20",
  },
  {
    source: "visitsg",
    enrich: enrichPriceFromPatterns,
    description: "Adults: $25, Premium: $50",
  },
] as const;

/** A learned pattern for `source` that reads "Adults $40, Concession $25". */
function learnedPattern(source: string) {
  return {
    id: `${source}-adults-concession`,
    source,
    pattern_name: "adults and concession",
    regex_pattern: "Adults \\$\\d+, Concession \\$\\d+",
    extract_logic: 'return { min: 25, max: 40, currency: "SGD", isFree: false };',
    priority: 5,
    is_active: true,
  };
}

describe.each(SOURCES)("$source price fallback (PR 6a)", ({ source, enrich, description }) => {
  function makeEvent(overrides: Partial<ScraperEvent> = {}): ScraperEvent {
    return {
      title: "Wildlife Workshop",
      description,
      start_time: "2026-04-13T12:00:00.000Z",
      end_time: null,
      is_free: false,
      is_sold_out: false,
      category: ["family"],
      source,
      source_id: "ev-001",
      image_url: null,
      raw_date_text: null,
      ...overrides,
    } as ScraperEvent;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    applyPriceAutoFixMock.mockResolvedValue(undefined);
    db.reset();
    clearPricePatternCache();
  });

  it("calls applyPriceAutoFix with the prose when no learned pattern reads it", async () => {
    const ev = makeEvent();
    await enrich([ev]);

    expect(applyPriceAutoFixMock).toHaveBeenCalledTimes(1);
    expect(applyPriceAutoFixMock).toHaveBeenCalledWith(ev, source, description);
    expect(ev.price_min ?? null).toBeNull();
  });

  it("does NOT write raw_price_text on the event (replaced by applyPriceAutoFix)", async () => {
    const ev = makeEvent({ description: "Tickets from $30" });
    await enrich([ev]);

    expect((ev as Record<string, unknown>).raw_price_text ?? null).toBeNull();
    expect(applyPriceAutoFixMock).toHaveBeenCalledWith(ev, source, "Tickets from $30");
  });

  it("applies a learned pattern (no DeepSeek) when one reads the prose", async () => {
    db.reset({ price_patterns: [learnedPattern(source)] });
    const ev = makeEvent({ description: "Adults $40, Concession $25" });
    await enrich([ev]);

    expect(ev.price_min).toBe(25);
    expect(ev.price_max).toBe(40);
    expect(ev.currency).toBe("SGD");
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });

  it("leaves an event that already has a price alone", async () => {
    db.reset({ price_patterns: [learnedPattern(source)] });
    const ev = makeEvent({
      price_min: 50,
      price_max: 50,
      description: "Adults $40, Concession $25",
    });
    await enrich([ev]);

    expect(ev.price_min).toBe(50);
    expect(ev.price_max).toBe(50);
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });

  it("skips applyPriceAutoFix when the description holds no price prose", async () => {
    const ev = makeEvent({ description: "Meet our newest resident at the otter habitat." });
    await enrich([ev]);

    expect(ev.price_min ?? null).toBeNull();
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });

  it("skips applyPriceAutoFix when the event is free", async () => {
    db.reset({ price_patterns: [learnedPattern(source)] });
    const ev = makeEvent({ is_free: true, description: "Adults $40, Concession $25" });
    await enrich([ev]);

    expect(ev.price_min ?? null).toBeNull();
    expect(applyPriceAutoFixMock).not.toHaveBeenCalled();
  });
});
