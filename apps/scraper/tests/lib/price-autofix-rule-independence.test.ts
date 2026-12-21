/**
 * A learned price pattern must be saved on its own merits, not gated on whether
 * THIS answer's price was usable.
 *
 * Why (measured on production 2026-08-11): `processPriceAutoFix` computed
 * `usable = min != null && max != null` and put BOTH the price application and
 * the rule save inside `if (confidence >= 70 && (usable || isFree))`. A one-sided
 * answer therefore discarded everything. The real call, replayed:
 *
 *   prose      "…all priced below S$15,000."
 *   confidence 90
 *   is_reusable true
 *   extracted  { min: null, max: 15000, currency: "SGD", isFree: false }
 *   rule       { pattern_name: "priced_below_amount", regex_pattern: …, … }
 *
 * `min` is null, so `usable` was false and the rule was thrown away — which is
 * why `price_patterns` held 0 rows after months of scrapes. The rule's value does
 * not depend on this event's price being complete: `priced_below_amount` is a
 * reusable regex either way, and once it lands `tryPricePatterns` intercepts the
 * prose BEFORE DeepSeek, which is what actually stops the repeat billing.
 *
 * The price application stays gated (a one-sided price is a separate decision,
 * deliberately not changed here — for these two production snippets writing
 * `price_max` would record a WRONG ticket price: "priced below S$15,000" is the
 * artwork price and "$10 minimum spend" is an F&B condition).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockCallDeepSeekPrice, mockSavePricePattern } = vi.hoisted(() => ({
  mockCallDeepSeekPrice: vi.fn(),
  mockSavePricePattern: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/deepseek.js", () => ({ callDeepSeekPrice: mockCallDeepSeekPrice }));
vi.mock("../../src/lib/price-runner.js", () => ({
  savePricePattern: mockSavePricePattern,
  clearPricePatternCache: vi.fn(),
}));
vi.mock("../../src/lib/deepseek-price-cache.js", () => ({
  getCachedDeepSeekPrice: vi.fn().mockResolvedValue(null),
  putCachedDeepSeekPrice: vi.fn().mockResolvedValue(undefined),
  PRICE_CACHE_TTL_DAYS: 30,
}));

import { processPriceAutoFix } from "../../src/lib/price-auto-fix.js";

const SAFE_RULE = {
  pattern_name: "priced_below_amount",
  regex_pattern: "(?:below|under)\\s+S?\\$?\\s*([\\d,]+)",
  extract_function:
    "var m = text.match(/(?:below|under)\\s+S?\\$?\\s*([\\d,]+)/i); return m ? { min: null, max: parseFloat(m[1].replace(/,/g, '')), currency: 'SGD', isFree: false } : null;",
  examples: ["all priced below S$15,000"],
};

/** What `callDeepSeekPrice` resolves to when the call answered. */
function answer(over: Record<string, unknown> = {}) {
  return {
    response: {
      extracted: { min: null, max: 15000, currency: "SGD", isFree: false },
      is_reusable: true,
      confidence: 90,
      rule: SAFE_RULE,
      ...over,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSavePricePattern.mockResolvedValue(undefined);
});

describe("processPriceAutoFix saves the rule independently of price usability", () => {
  it("saves the rule for a max-only answer (the production case)", async () => {
    mockCallDeepSeekPrice.mockResolvedValue(answer());

    const result = await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(mockSavePricePattern).toHaveBeenCalledTimes(1);
    expect(result.ruleSaved).toBe(true);
  });

  it("saves the rule for a min-only answer ('from $20')", async () => {
    mockCallDeepSeekPrice.mockResolvedValue(
      answer({ extracted: { min: 20, max: null, currency: "SGD", isFree: false } }),
    );

    await processPriceAutoFix("visitsg", "tickets from $20");

    expect(mockSavePricePattern).toHaveBeenCalledTimes(1);
  });

  it("activates the rule on is_reusable + confidence >= 80 even when the price was unusable", async () => {
    mockCallDeepSeekPrice.mockResolvedValue(answer());

    const result = await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(mockSavePricePattern).toHaveBeenCalledWith("visitsg", SAFE_RULE, { is_active: true });
    expect(result.ruleSavedActive).toBe(true);
  });

  it("still saves it INACTIVE when not reusable, rather than dropping it", async () => {
    mockCallDeepSeekPrice.mockResolvedValue(answer({ is_reusable: false }));

    await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(mockSavePricePattern).toHaveBeenCalledWith("visitsg", SAFE_RULE, { is_active: false });
  });

  it("does NOT apply a one-sided price to the event — that decision is unchanged", async () => {
    // Deliberately preserved: writing price_max=15000 here would record the
    // ARTWORK price as the ticket price.
    mockCallDeepSeekPrice.mockResolvedValue(answer());

    const result = await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(result.resolved).toBe(false);
    expect(result.price).toBeNull();
  });

  it("still applies a two-sided price, unchanged", async () => {
    mockCallDeepSeekPrice.mockResolvedValue(
      answer({ extracted: { min: 20, max: 50, currency: "SGD", isFree: false } }),
    );

    const result = await processPriceAutoFix("visitsg", "tickets $20 to $50");

    expect(result.resolved).toBe(true);
    expect(result.price).toEqual({ min: 20, max: 50, currency: "SGD", isFree: false });
    expect(mockSavePricePattern).toHaveBeenCalledTimes(1);
  });

  it("does not save a rule below the RESOLVE confidence floor", async () => {
    // A low-confidence answer's rule is as doubtful as its price.
    mockCallDeepSeekPrice.mockResolvedValue(answer({ confidence: 40 }));

    await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(mockSavePricePattern).not.toHaveBeenCalled();
  });

  it("still enforces the safety gates on a rule from an unusable answer", async () => {
    // SECURITY: price-runner executes these bodies on every scrape, so widening
    // WHEN a rule is saved must not widen WHAT is accepted.
    mockCallDeepSeekPrice.mockResolvedValue(
      answer({ rule: { ...SAFE_RULE, extract_function: "return process.exit(1);" } }),
    );

    const result = await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(mockSavePricePattern).not.toHaveBeenCalled();
    expect(result.ruleSaveError).toMatch(/isRuleBodySafe/);
  });

  it("still rejects a ReDoS-prone regex from an unusable answer", async () => {
    mockCallDeepSeekPrice.mockResolvedValue(
      answer({ rule: { ...SAFE_RULE, regex_pattern: "(a+)+$" } }),
    );

    const result = await processPriceAutoFix("visitsg", "aaaa");

    expect(mockSavePricePattern).not.toHaveBeenCalled();
    expect(result.ruleSaveError).toMatch(/isRegexPatternSafe/);
  });

  it("reports a save failure without throwing", async () => {
    mockCallDeepSeekPrice.mockResolvedValue(answer());
    mockSavePricePattern.mockRejectedValue(new Error("db down"));

    const result = await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(result.ruleSaved).toBe(false);
    expect(result.ruleSaveError).toMatch(/db down/);
  });
});
