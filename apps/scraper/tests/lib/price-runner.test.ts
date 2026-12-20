import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/supabase.js", () => ({
  supabase: { from: (...args: unknown[]) => mockFrom(...args) },
}));

import {
  loadPricePatterns,
  clearPricePatternCache,
  tryPricePatterns,
  type PricePattern,
} from "../../src/lib/price-runner.js";
import { drainRuleFailures } from "../../src/lib/rule-engine.js";

function makePattern(overrides: Partial<PricePattern> = {}): PricePattern {
  return {
    id: "p1",
    source: "visitsg",
    pattern_name: "tickets_from_x",
    regex_pattern: "tickets?\\s+from\\s+\\$(\\d+)",
    extract_logic:
      "const m = text.match(/tickets?\\s+from\\s+\\$(\\d+)/i); if (!m) return null; return { min: parseInt(m[1], 10), max: parseInt(m[1], 10), currency: 'SGD' };",
    priority: 5,
    is_active: true,
    ...overrides,
  };
}

beforeEach(() => {
  clearPricePatternCache();
  mockFrom.mockReset();
});

describe("loadPricePatterns", () => {
  function mockSelect(data: PricePattern[] | null) {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data }),
          }),
        }),
      }),
    });
  }

  it("fetches per-source rules ordered by priority", async () => {
    mockSelect([makePattern()]);
    const got = await loadPricePatterns("visitsg");
    expect(got).toHaveLength(1);
    expect(mockFrom).toHaveBeenCalledWith("price_patterns");
  });

  it("caches per-source", async () => {
    mockSelect([makePattern()]);
    await loadPricePatterns("visitsg");
    mockFrom.mockClear();
    await loadPricePatterns("visitsg");
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("clearCache forces re-fetch", async () => {
    mockSelect([makePattern({ pattern_name: "v1" })]);
    await loadPricePatterns("visitsg");
    clearPricePatternCache();
    mockFrom.mockClear();
    mockSelect([makePattern({ pattern_name: "v2" })]);
    const fresh = await loadPricePatterns("visitsg");
    expect(fresh[0].pattern_name).toBe("v2");
    expect(mockFrom).toHaveBeenCalled();
  });

  it("returns [] when supabase data is null", async () => {
    mockSelect(null);
    expect(await loadPricePatterns("visitsg")).toEqual([]);
  });
});

describe("tryPricePatterns", () => {
  function mockReturn(data: PricePattern[]) {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data }),
          }),
        }),
      }),
    });
  }

  it("returns extracted price when regex matches and JS body executes", async () => {
    mockReturn([makePattern()]);
    const result = await tryPricePatterns("visitsg", "Tickets from $25 — book now");
    expect(result).toEqual({ min: 25, max: 25, currency: "SGD" });
  });

  it("returns null when no regex matches", async () => {
    mockReturn([makePattern()]);
    expect(await tryPricePatterns("visitsg", "no price here")).toBeNull();
  });

  it("tries rules in priority order — first match wins", async () => {
    mockReturn([
      makePattern({
        pattern_name: "specific",
        priority: 10,
        regex_pattern: "from\\s+\\$(\\d+)\\s+to\\s+\\$(\\d+)",
        extract_logic:
          "const m = text.match(/from\\s+\\$(\\d+)\\s+to\\s+\\$(\\d+)/i); if (!m) return null; return { min: parseInt(m[1], 10), max: parseInt(m[2], 10), currency: 'SGD' };",
      }),
      makePattern({ pattern_name: "generic", priority: 5 }),
    ]);
    const result = await tryPricePatterns(
      "visitsg",
      "from $20 to $80 — Tickets from $20 available",
    );
    expect(result).toEqual({ min: 20, max: 80, currency: "SGD" });
  });

  it("skips a rule whose extract_logic throws", async () => {
    mockReturn([
      makePattern({
        pattern_name: "broken",
        priority: 10,
        regex_pattern: ".*",
        extract_logic: "throw new Error('boom');",
      }),
      makePattern({ pattern_name: "ok", priority: 5 }),
    ]);
    const result = await tryPricePatterns("visitsg", "Tickets from $25");
    expect(result).toEqual({ min: 25, max: 25, currency: "SGD" });
  });

  // #130: the throw was swallowed by a bare `catch { return null }`, so a dead
  // price rule layer read exactly like "no rule matched". It now goes into the
  // same per-rule record as a learned date rule, which the digest drains.
  it("records a rule whose extract_logic throws, once per rule, for the digest", async () => {
    drainRuleFailures();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockReturn([
      makePattern({
        pattern_name: "tiered_sgd",
        regex_pattern: "\\$\\d+",
        extract_logic: "throw new Error('text.match(...) is null');",
      }),
    ]);

    expect(await tryPricePatterns("visitsg", "Tickets from $12 for Singaporeans")).toBeNull();
    expect(await tryPricePatterns("visitsg", "Tickets from $30 for tourists")).toBeNull();

    expect(drainRuleFailures()).toEqual([
      {
        kind: "price",
        source: "visitsg",
        patternName: "tiered_sgd",
        error: "Error: text.match(...) is null",
        count: 2,
      },
    ]);
    const logged = warn.mock.calls.map((c) => c.join(" "));
    expect(logged.filter((l) => l.includes("visitsg/tiered_sgd"))).toHaveLength(1);
    warn.mockRestore();
  });

  it("does not record a rule that runs and returns nothing", async () => {
    drainRuleFailures();
    mockReturn([makePattern({ regex_pattern: ".*", extract_logic: "return null;" })]);
    expect(await tryPricePatterns("visitsg", "anything")).toBeNull();
    expect(drainRuleFailures()).toEqual([]);
  });

  it("returns null when extract_logic returns null", async () => {
    mockReturn([
      makePattern({
        regex_pattern: ".*",
        extract_logic: "return null;",
      }),
    ]);
    expect(await tryPricePatterns("visitsg", "anything")).toBeNull();
  });

  it("rejects results without finite numeric min/max", async () => {
    mockReturn([
      makePattern({
        regex_pattern: ".*",
        extract_logic: "return { min: NaN, max: 10, currency: 'SGD' };",
      }),
    ]);
    expect(await tryPricePatterns("visitsg", "anything")).toBeNull();
  });

  it("defaults currency to SGD when extract_logic omits it", async () => {
    mockReturn([
      makePattern({
        regex_pattern: ".*",
        extract_logic: "return { min: 10, max: 10 };",
      }),
    ]);
    expect(await tryPricePatterns("visitsg", "any")).toEqual({
      min: 10,
      max: 10,
      currency: "SGD",
    });
  });

  it("propagates isFree when extract_logic returns it", async () => {
    mockReturn([
      makePattern({
        regex_pattern: ".*",
        extract_logic: "return { min: 0, max: 0, currency: 'SGD', isFree: true };",
      }),
    ]);
    expect(await tryPricePatterns("visitsg", "free admission")).toEqual({
      min: 0,
      max: 0,
      currency: "SGD",
      isFree: true,
    });
  });
});
