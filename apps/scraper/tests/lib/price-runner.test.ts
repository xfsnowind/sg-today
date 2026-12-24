import { describe, it, expect, vi, beforeEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import {
  loadPricePatterns,
  clearPricePatternCache,
  tryPricePatterns,
  type PricePattern,
} from "../../src/lib/price/price-runner.js";
import { drainRuleFailures } from "../../src/lib/rules/learned-rules.js";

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

/** Store these rows, in this order, as the price_patterns table. */
function serve(...patterns: PricePattern[]): void {
  db.reset({ price_patterns: patterns });
}

beforeEach(() => {
  clearPricePatternCache();
  db.reset();
});

describe("loadPricePatterns", () => {
  it("fetches per-source rules ordered by priority", async () => {
    const low = makePattern({ id: "low", priority: 1 });
    const high = makePattern({ id: "high", priority: 10 });
    serve(
      low,
      makePattern({ id: "mandai", source: "mandai", priority: 9 }),
      makePattern({ id: "inactive", priority: 20, is_active: false }),
      high,
    );
    expect(await loadPricePatterns("visitsg")).toEqual([high, low]);
  });

  it("caches per-source", async () => {
    const first = makePattern({ id: "first" });
    serve(first);
    await loadPricePatterns("visitsg");
    db.rows("price_patterns").push({ ...makePattern({ id: "added-later" }) });

    expect(await loadPricePatterns("visitsg")).toEqual([first]);
    expect(db.requests).toHaveLength(1);
    await loadPricePatterns("mandai");
    expect(db.requests).toHaveLength(2);
  });

  it("clearCache forces re-fetch", async () => {
    serve(makePattern({ pattern_name: "v1" }));
    await loadPricePatterns("visitsg");
    db.rows("price_patterns")[0].pattern_name = "v2";
    clearPricePatternCache();
    const fresh = await loadPricePatterns("visitsg");
    expect(fresh).toEqual([makePattern({ pattern_name: "v2" })]);
    expect(db.requests).toHaveLength(2);
  });

  it("returns [] when the source has no active rules", async () => {
    serve(
      makePattern({ id: "inactive", is_active: false }),
      makePattern({ id: "mandai", source: "mandai" }),
    );
    expect(await loadPricePatterns("visitsg")).toEqual([]);
  });
});

describe("tryPricePatterns", () => {
  it("returns extracted price when regex matches and JS body executes", async () => {
    serve(makePattern());
    const result = await tryPricePatterns("visitsg", "Tickets from $25 — book now");
    expect(result).toEqual({ min: 25, max: 25, currency: "SGD" });
  });

  it("returns null when no regex matches", async () => {
    serve(makePattern());
    expect(await tryPricePatterns("visitsg", "no price here")).toBeNull();
  });

  it("tries rules in priority order — first match wins", async () => {
    // Stored lowest priority first, so only the read's order puts "specific" ahead.
    serve(
      makePattern({ id: "generic", pattern_name: "generic", priority: 5 }),
      makePattern({
        id: "specific",
        pattern_name: "specific",
        priority: 10,
        regex_pattern: "from\\s+\\$(\\d+)\\s+to\\s+\\$(\\d+)",
        extract_logic:
          "const m = text.match(/from\\s+\\$(\\d+)\\s+to\\s+\\$(\\d+)/i); if (!m) return null; return { min: parseInt(m[1], 10), max: parseInt(m[2], 10), currency: 'SGD' };",
      }),
    );
    const result = await tryPricePatterns(
      "visitsg",
      "from $20 to $80 — Tickets from $20 available",
    );
    expect(result).toEqual({ min: 20, max: 80, currency: "SGD" });
  });

  it("skips a rule whose extract_logic throws", async () => {
    serve(
      makePattern({
        id: "broken",
        pattern_name: "broken",
        priority: 10,
        regex_pattern: ".*",
        extract_logic: "throw new Error('boom');",
      }),
      makePattern({ id: "ok", pattern_name: "ok", priority: 5 }),
    );
    const result = await tryPricePatterns("visitsg", "Tickets from $25");
    expect(result).toEqual({ min: 25, max: 25, currency: "SGD" });
  });

  // #130: the throw was swallowed by a bare `catch { return null }`, so a dead
  // price rule layer read exactly like "no rule matched". It now goes into the
  // same per-rule record as a learned date rule, which the digest drains.
  it("records a rule whose extract_logic throws, once per rule, for the digest", async () => {
    drainRuleFailures();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    serve(
      makePattern({
        pattern_name: "tiered_sgd",
        regex_pattern: "\\$\\d+",
        extract_logic: "throw new Error('text.match(...) is null');",
      }),
    );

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
    serve(makePattern({ regex_pattern: ".*", extract_logic: "return null;" }));
    expect(await tryPricePatterns("visitsg", "anything")).toBeNull();
    expect(drainRuleFailures()).toEqual([]);
  });

  it("returns null when extract_logic returns null", async () => {
    serve(
      makePattern({
        regex_pattern: ".*",
        extract_logic: "return null;",
      }),
    );
    expect(await tryPricePatterns("visitsg", "anything")).toBeNull();
  });

  it("rejects results without finite numeric min/max", async () => {
    serve(
      makePattern({
        regex_pattern: ".*",
        extract_logic: "return { min: NaN, max: 10, currency: 'SGD' };",
      }),
    );
    expect(await tryPricePatterns("visitsg", "anything")).toBeNull();
  });

  it("defaults currency to SGD when extract_logic omits it", async () => {
    serve(
      makePattern({
        regex_pattern: ".*",
        extract_logic: "return { min: 10, max: 10 };",
      }),
    );
    expect(await tryPricePatterns("visitsg", "any")).toEqual({
      min: 10,
      max: 10,
      currency: "SGD",
    });
  });

  it("propagates isFree when extract_logic returns it", async () => {
    serve(
      makePattern({
        regex_pattern: ".*",
        extract_logic: "return { min: 0, max: 0, currency: 'SGD', isFree: true };",
      }),
    );
    expect(await tryPricePatterns("visitsg", "free admission")).toEqual({
      min: 0,
      max: 0,
      currency: "SGD",
      isFree: true,
    });
  });
});
