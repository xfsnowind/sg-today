import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/deepseek/deepseek.js", () => ({ callDeepSeekPrice: vi.fn() }));
vi.mock("../../src/lib/price/price-runner.js", () => ({ savePricePattern: vi.fn() }));

import { processPriceAutoFix } from "../../src/lib/price/price-auto-fix.js";
import { callDeepSeekPrice } from "../../src/lib/deepseek/deepseek.js";
import { savePricePattern } from "../../src/lib/price/price-runner.js";

/** The call came back with this answer (null: no call was made). */
function answerWith(response: Awaited<ReturnType<typeof callDeepSeekPrice>>["response"]) {
  vi.mocked(callDeepSeekPrice).mockResolvedValue({ response });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("processPriceAutoFix", () => {
  it("resolves with rule saved active when reusable + confidence >= 80", async () => {
    answerWith({
      extracted: { min: 25, max: 50, currency: "SGD", isFree: false },
      is_reusable: true,
      confidence: 95,
      rule: {
        pattern_name: "stb_tickets_from",
        regex_pattern: "tickets?\\s+from\\s+\\$\\d+",
        extract_function: "return null;",
        examples: ["Tickets from $25"],
      },
    });
    vi.mocked(savePricePattern).mockResolvedValue();

    const result = await processPriceAutoFix("visitsg", "Tickets from $25 to $50");

    expect(result.resolved).toBe(true);
    expect(result.price).toEqual({ min: 25, max: 50, currency: "SGD", isFree: false });
    expect(result.ruleSaved).toBe(true);
    expect(result.ruleSavedActive).toBe(true);
    expect(savePricePattern).toHaveBeenCalledWith(
      "visitsg",
      expect.objectContaining({ pattern_name: "stb_tickets_from" }),
      { is_active: true },
    );
  });

  it("resolves with rule saved INACTIVE when one-off (is_reusable=false) but confidence ≥ 80", async () => {
    answerWith({
      extracted: { min: 25, max: 25, currency: "SGD", isFree: false },
      is_reusable: false,
      confidence: 90,
      rule: {
        pattern_name: "one_off",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(savePricePattern).mockResolvedValue();

    const result = await processPriceAutoFix("mandai", "$25 per pax");

    expect(result.resolved).toBe(true);
    expect(result.ruleSavedActive).toBe(false);
    expect(savePricePattern).toHaveBeenCalledWith(
      "mandai",
      expect.objectContaining({ pattern_name: "one_off" }),
      { is_active: false },
    );
  });

  it("resolves event but saves rule INACTIVE when 70 ≤ confidence < 80", async () => {
    answerWith({
      extracted: { min: 12, max: 25, currency: "SGD", isFree: false },
      is_reusable: true,
      confidence: 72,
      rule: {
        pattern_name: "low_conf",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(savePricePattern).mockResolvedValue();

    const result = await processPriceAutoFix("visitsg", "ambiguous price text");

    expect(result.resolved).toBe(true);
    expect(result.ruleSavedActive).toBe(false);
    expect(savePricePattern).toHaveBeenCalledWith(
      "visitsg",
      expect.objectContaining({ pattern_name: "low_conf" }),
      { is_active: false },
    );
  });

  it("does NOT resolve and does NOT save when confidence < 70", async () => {
    answerWith({
      extracted: { min: 0, max: 0, currency: "SGD", isFree: false },
      is_reusable: false,
      confidence: 50,
      rule: null,
    });

    const result = await processPriceAutoFix("visitsg", "very vague");

    expect(result.resolved).toBe(false);
    expect(result.ruleSaved).toBe(false);
    expect(savePricePattern).not.toHaveBeenCalled();
  });

  it("resolves but skips saveRule when DeepSeek didn't propose one", async () => {
    answerWith({
      extracted: { min: 100, max: 100, currency: "SGD", isFree: false },
      is_reusable: false,
      confidence: 90,
      rule: null,
    });

    const result = await processPriceAutoFix("visitsg", "anything");

    expect(result.resolved).toBe(true);
    expect(result.ruleSaved).toBe(false);
    expect(savePricePattern).not.toHaveBeenCalled();
  });

  it("captures saveRule throw without breaking resolved status", async () => {
    answerWith({
      extracted: { min: 25, max: 25, currency: "SGD", isFree: false },
      is_reusable: true,
      confidence: 95,
      rule: {
        pattern_name: "broken",
        regex_pattern: ".*",
        extract_function: "return null;",
        examples: [],
      },
    });
    vi.mocked(savePricePattern).mockRejectedValue(new Error("RLS denied write"));

    const result = await processPriceAutoFix("visitsg", "Tickets from $25");

    expect(result.resolved).toBe(true);
    expect(result.ruleSaved).toBe(false);
    expect(result.ruleSaveError).toContain("RLS denied write");
  });

  it("returns resolved=false when DeepSeek returns null", async () => {
    answerWith(null);

    const result = await processPriceAutoFix("visitsg", "anything");

    expect(result.resolved).toBe(false);
    expect(result.deepseekResponse).toBeNull();
  });
});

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
describe("processPriceAutoFix saves the rule independently of price usability", () => {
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
    vi.mocked(savePricePattern).mockResolvedValue(undefined);
  });

  it("saves the rule for a max-only answer (the production case)", async () => {
    vi.mocked(callDeepSeekPrice).mockResolvedValue(answer());

    const result = await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(savePricePattern).toHaveBeenCalledTimes(1);
    expect(result.ruleSaved).toBe(true);
  });

  it("saves the rule for a min-only answer ('from $20')", async () => {
    vi.mocked(callDeepSeekPrice).mockResolvedValue(
      answer({ extracted: { min: 20, max: null, currency: "SGD", isFree: false } }),
    );

    await processPriceAutoFix("visitsg", "tickets from $20");

    expect(savePricePattern).toHaveBeenCalledTimes(1);
  });

  it("activates the rule on is_reusable + confidence >= 80 even when the price was unusable", async () => {
    vi.mocked(callDeepSeekPrice).mockResolvedValue(answer());

    const result = await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(savePricePattern).toHaveBeenCalledWith("visitsg", SAFE_RULE, { is_active: true });
    expect(result.ruleSavedActive).toBe(true);
  });

  it("still saves it INACTIVE when not reusable, rather than dropping it", async () => {
    vi.mocked(callDeepSeekPrice).mockResolvedValue(answer({ is_reusable: false }));

    await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(savePricePattern).toHaveBeenCalledWith("visitsg", SAFE_RULE, { is_active: false });
  });

  it("does NOT apply a one-sided price to the event — that decision is unchanged", async () => {
    // Deliberately preserved: writing price_max=15000 here would record the
    // ARTWORK price as the ticket price.
    vi.mocked(callDeepSeekPrice).mockResolvedValue(answer());

    const result = await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(result.resolved).toBe(false);
    expect(result.price).toBeNull();
  });

  it("still applies a two-sided price, unchanged", async () => {
    vi.mocked(callDeepSeekPrice).mockResolvedValue(
      answer({ extracted: { min: 20, max: 50, currency: "SGD", isFree: false } }),
    );

    const result = await processPriceAutoFix("visitsg", "tickets $20 to $50");

    expect(result.resolved).toBe(true);
    expect(result.price).toEqual({ min: 20, max: 50, currency: "SGD", isFree: false });
    expect(savePricePattern).toHaveBeenCalledTimes(1);
  });

  it("does not save a rule below the RESOLVE confidence floor", async () => {
    // A low-confidence answer's rule is as doubtful as its price.
    vi.mocked(callDeepSeekPrice).mockResolvedValue(answer({ confidence: 40 }));

    await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(savePricePattern).not.toHaveBeenCalled();
  });

  it("still enforces the safety gates on a rule from an unusable answer", async () => {
    // SECURITY: price-runner executes these bodies on every scrape, so widening
    // WHEN a rule is saved must not widen WHAT is accepted.
    vi.mocked(callDeepSeekPrice).mockResolvedValue(
      answer({ rule: { ...SAFE_RULE, extract_function: "return process.exit(1);" } }),
    );

    const result = await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(savePricePattern).not.toHaveBeenCalled();
    expect(result.ruleSaveError).toMatch(/isRuleBodySafe/);
  });

  it("still rejects a ReDoS-prone regex from an unusable answer", async () => {
    vi.mocked(callDeepSeekPrice).mockResolvedValue(
      answer({ rule: { ...SAFE_RULE, regex_pattern: "(a+)+$" } }),
    );

    const result = await processPriceAutoFix("visitsg", "aaaa");

    expect(savePricePattern).not.toHaveBeenCalled();
    expect(result.ruleSaveError).toMatch(/isRegexPatternSafe/);
  });

  it("reports a save failure without throwing", async () => {
    vi.mocked(callDeepSeekPrice).mockResolvedValue(answer());
    vi.mocked(savePricePattern).mockRejectedValue(new Error("db down"));

    const result = await processPriceAutoFix("visitsg", "all priced below S$15,000");

    expect(result.ruleSaved).toBe(false);
    expect(result.ruleSaveError).toMatch(/db down/);
  });
});
