/**
 * Cost accounting for on-sale extraction calls (#61 Task 5).
 *
 * 🚨 `total_api_calls` is NOT fed by `recordCallDetail`. It is computed at
 * `deepseek-stats.ts` as `dateTotal + categoryBatches + priceTotal`, so a new
 * call kind that only logs a call DETAIL appears in the token table and the
 * per-call log while `total_api_calls` UNDER-REPORTS the run's spend. That is
 * the same misattribution class as the 2026-08-14 note in that file.
 *
 * So on-sale calls get their own per-source counter, and it is summed into
 * `total_api_calls` alongside the other three.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  getStats,
  recordCallDetail,
  recordDateCall,
  recordOnSaleCall,
  recordOnSaleCacheHit,
  resetStats,
} from "../../src/lib/deepseek/deepseek-stats.js";

beforeEach(() => resetStats());

describe("on-sale call accounting", () => {
  it("counts an on-sale call per source", () => {
    recordOnSaleCall("sportshub");
    recordOnSaleCall("sportshub");
    expect(getStats().onsale_calls_by_source).toEqual({ sportshub: 2 });
  });

  it("includes on-sale calls in total_api_calls", () => {
    // 🚨 The under-reporting guard. Without this the digest's headline call
    // count silently excludes every on-sale call.
    recordDateCall("sistic");
    recordOnSaleCall("sportshub");
    recordOnSaleCall("sportshub");
    expect(getStats().total_api_calls).toBe(3);
  });

  it("counts cache hits separately and NOT in total_api_calls", () => {
    // A cache hit issues no HTTP request, so folding it into the call count
    // would report spend that never happened — the mirror of the bug above.
    recordOnSaleCacheHit("sportshub");
    recordOnSaleCacheHit("sportshub");
    recordOnSaleCacheHit("sportshub");
    const stats = getStats();
    expect(stats.onsale_cache_hits_by_source).toEqual({ sportshub: 3 });
    expect(stats.total_api_calls).toBe(0);
  });

  it("accepts `onsale` as a call kind and buckets its tokens", () => {
    recordCallDetail({
      source: "sportshub",
      source_id: "bts-world-tour",
      kind: "onsale",
      title: "BTS World Tour 'Arirang'",
      outcome: "resolved",
      usage: { prompt: 900, completion: 120, total: 1020 },
      attempts: 1,
    });

    const stats = getStats();
    expect(stats.token_usage_by_source?.sportshub?.onsale).toEqual({
      calls: 1,
      prompt: 900,
      completion: 120,
      total: 1020,
    });
    expect(stats.calls?.[0].kind).toBe("onsale");
  });

  it("clears both counters on reset", () => {
    recordOnSaleCall("sportshub");
    recordOnSaleCacheHit("sportshub");
    resetStats();
    const stats = getStats();
    expect(stats.onsale_calls_by_source).toEqual({});
    expect(stats.onsale_cache_hits_by_source).toEqual({});
  });
});
