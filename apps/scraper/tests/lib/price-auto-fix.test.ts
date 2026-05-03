import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/deepseek.js", () => ({ callDeepSeekPrice: vi.fn() }));
vi.mock("../../src/lib/price-runner.js", () => ({
  savePricePattern: vi.fn(),
  clearPricePatternCache: vi.fn(),
}));

import { processPriceAutoFix } from "../../src/lib/price-auto-fix.js";
import { callDeepSeekPrice } from "../../src/lib/deepseek.js";
import { savePricePattern } from "../../src/lib/price-runner.js";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("processPriceAutoFix", () => {
  it("resolves with rule saved active when reusable + confidence >= 80", async () => {
    vi.mocked(callDeepSeekPrice).mockResolvedValue({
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
    vi.mocked(callDeepSeekPrice).mockResolvedValue({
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
    vi.mocked(callDeepSeekPrice).mockResolvedValue({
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
    vi.mocked(callDeepSeekPrice).mockResolvedValue({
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
    vi.mocked(callDeepSeekPrice).mockResolvedValue({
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
    vi.mocked(callDeepSeekPrice).mockResolvedValue({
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
    vi.mocked(callDeepSeekPrice).mockResolvedValue(null);

    const result = await processPriceAutoFix("visitsg", "anything");

    expect(result.resolved).toBe(false);
    expect(result.deepseekResponse).toBeNull();
  });
});
