import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  recordDateCall,
  recordDateCacheHit,
  recordCategoryCall,
  recordCategoryCacheHit,
  recordPriceCall,
  recordOnSaleCall,
  recordOnSaleCacheHit,
  recordCallDetail,
  getStats,
  resetStats,
  dumpStats,
} from "../../src/lib/deepseek/deepseek-stats.js";

beforeEach(() => {
  resetStats();
});

describe("deepseek-stats", () => {
  it("starts with all-zero counters", () => {
    const s = getStats();
    expect(s.date_calls_by_source).toEqual({});
    expect(s.category_batches).toBe(0);
    expect(s.category_events).toBe(0);
    expect(s.price_calls_by_source).toEqual({});
    expect(s.total_api_calls).toBe(0);
  });

  it("recordPriceCall accumulates per source independently of date", () => {
    recordPriceCall("visitsg");
    recordPriceCall("visitsg");
    recordPriceCall("mandai");
    recordDateCall("visitsg");

    const s = getStats();
    expect(s.price_calls_by_source).toEqual({ visitsg: 2, mandai: 1 });
    expect(s.date_calls_by_source).toEqual({ visitsg: 1 });
    // total = 1 (date) + 0 (cat) + 3 (price) = 4
    expect(s.total_api_calls).toBe(4);
  });

  it("recordDateCall accumulates per source", () => {
    recordDateCall("sistic");
    recordDateCall("sistic");
    recordDateCall("eventbrite");

    const s = getStats();
    expect(s.date_calls_by_source).toEqual({ sistic: 2, eventbrite: 1 });
    expect(s.total_api_calls).toBe(3);
  });

  it("recordCategoryCall counts batches and events separately", () => {
    recordCategoryCall(20);
    recordCategoryCall(15);

    const s = getStats();
    expect(s.category_batches).toBe(2);
    expect(s.category_events).toBe(35);
    expect(s.total_api_calls).toBe(2); // 2 batches = 2 API calls
  });

  it("totals combine date and category calls", () => {
    recordDateCall("sistic");
    recordDateCall("eventbrite");
    recordCategoryCall(40);

    const s = getStats();
    expect(s.date_calls_by_source).toEqual({ sistic: 1, eventbrite: 1 });
    expect(s.category_batches).toBe(1);
    expect(s.category_events).toBe(40);
    expect(s.total_api_calls).toBe(3);
  });

  it("counts every kind of call in the total, and no cache hit", () => {
    recordDateCall("sistic");
    recordDateCall("sistic", "occurrence");
    recordDateCall("sistic", "learn");
    recordPriceCall("sistic");
    recordOnSaleCall("sistic");
    recordCategoryCall(20);
    recordDateCacheHit("sistic");
    recordCategoryCacheHit("sistic");
    recordCategoryCacheHit("nlb", true);
    recordOnSaleCacheHit("sistic");

    expect(getStats()).toMatchObject({
      date_calls_by_source: { sistic: 1 },
      occurrence_calls_by_source: { sistic: 1 },
      learn_calls_by_source: { sistic: 1 },
      price_calls_by_source: { sistic: 1 },
      onsale_calls_by_source: { sistic: 1 },
      category_batches: 1,
      total_api_calls: 6,
      date_cache_hits_by_source: { sistic: 1 },
      category_cache_hits_by_source: { sistic: 1, nlb: 1 },
      category_cache_title_hits_by_source: { nlb: 1 },
      onsale_cache_hits_by_source: { sistic: 1 },
    });
  });

  it("resetStats clears counters", () => {
    recordDateCall("sistic");
    recordCategoryCall(10);
    resetStats();

    const s = getStats();
    expect(s.total_api_calls).toBe(0);
    expect(s.date_calls_by_source).toEqual({});
    expect(s.category_batches).toBe(0);
    expect(s.category_events).toBe(0);
  });

  it("starts with an empty call log and no token usage", () => {
    const s = getStats();
    expect(s.calls).toEqual([]);
    expect(s.token_usage_by_source).toEqual({});
    expect(s.total_tokens).toEqual({ prompt: 0, completion: 0, total: 0 });
  });

  it("recordCallDetail appends one call-log entry per call, preserving order", () => {
    recordCallDetail({
      source: "sistic",
      kind: "date",
      title: "Wicked The Musical",
      outcome: "resolved",
      usage: { prompt: 1000, completion: 240, total: 1240 },
    });
    recordCallDetail({
      source: "visitsg",
      kind: "price",
      title: "Night Safari Trail",
      outcome: "low-confidence",
      usage: { prompt: 500, completion: 110, total: 610 },
    });

    const s = getStats();
    expect(s.calls).toHaveLength(2);
    expect(s.calls[0]).toEqual({
      source: "sistic",
      kind: "date",
      title: "Wicked The Musical",
      outcome: "resolved",
      usage: { prompt: 1000, completion: 240, total: 1240 },
    });
    expect(s.calls[1].source).toBe("visitsg");
    expect(s.calls[1].kind).toBe("price");
  });

  it("recordCallDetail accepts a call with no usage (provider omitted the usage block)", () => {
    recordCallDetail({ source: "onepa", kind: "date", title: "Mystery", outcome: "failed" });

    const s = getStats();
    expect(s.calls[0].usage).toBeUndefined();
    // A usage-less call must not corrupt the token aggregates.
    expect(s.total_tokens).toEqual({ prompt: 0, completion: 0, total: 0 });
    expect(s.token_usage_by_source).toEqual({});
  });

  it("aggregates token usage per source and per kind", () => {
    recordCallDetail({
      source: "sistic",
      kind: "date",
      title: "A",
      outcome: "resolved",
      usage: { prompt: 100, completion: 20, total: 120 },
    });
    recordCallDetail({
      source: "sistic",
      kind: "date",
      title: "B",
      outcome: "resolved",
      usage: { prompt: 300, completion: 40, total: 340 },
    });
    recordCallDetail({
      source: "sistic",
      kind: "price",
      title: "C",
      outcome: "resolved",
      usage: { prompt: 50, completion: 10, total: 60 },
    });
    recordCallDetail({
      source: "visitsg",
      kind: "price",
      title: "D",
      outcome: "resolved",
      usage: { prompt: 70, completion: 30, total: 100 },
    });

    const s = getStats();
    expect(s.token_usage_by_source.sistic).toEqual({
      date: { calls: 2, prompt: 400, completion: 60, total: 460 },
      price: { calls: 1, prompt: 50, completion: 10, total: 60 },
    });
    expect(s.token_usage_by_source.visitsg).toEqual({
      price: { calls: 1, prompt: 70, completion: 30, total: 100 },
    });
    expect(s.total_tokens).toEqual({ prompt: 520, completion: 100, total: 620 });
  });

  it("records category batches under a synthetic source bucket with the batch size", () => {
    recordCallDetail({
      source: "category-batch",
      kind: "category",
      title: "20 events",
      outcome: "resolved",
      usage: { prompt: 8000, completion: 1200, total: 9200 },
    });

    const s = getStats();
    expect(s.token_usage_by_source["category-batch"]).toEqual({
      category: { calls: 1, prompt: 8000, completion: 1200, total: 9200 },
    });
  });

  it("resetStats clears the call log and token aggregates", () => {
    recordCallDetail({
      source: "sistic",
      kind: "date",
      title: "A",
      outcome: "resolved",
      usage: { prompt: 100, completion: 20, total: 120 },
    });
    resetStats();

    const s = getStats();
    expect(s.calls).toEqual([]);
    expect(s.token_usage_by_source).toEqual({});
    expect(s.total_tokens).toEqual({ prompt: 0, completion: 0, total: 0 });
  });

  it("getStats returns a deep copy — mutating the snapshot cannot corrupt live state", () => {
    recordCallDetail({
      source: "sistic",
      kind: "date",
      title: "A",
      outcome: "resolved",
      usage: { prompt: 100, completion: 20, total: 120 },
    });

    const first = getStats();
    first.calls.push({ source: "hax", kind: "date", title: "x", outcome: "failed" });
    first.token_usage_by_source.sistic.date.total = 99999;

    const second = getStats();
    expect(second.calls).toHaveLength(1);
    expect(second.token_usage_by_source.sistic.date.total).toBe(120);
  });

  it("dumpStats writes the current snapshot to disk as JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "ds-stats-"));
    const path = join(dir, "stats.json");

    recordDateCall("sistic");
    recordDateCall("sistic");
    recordCategoryCall(20);
    dumpStats(path);

    const written = JSON.parse(readFileSync(path, "utf8"));
    expect(written.date_calls_by_source).toEqual({ sistic: 2 });
    expect(written.category_batches).toBe(1);
    expect(written.category_events).toBe(20);
    expect(written.total_api_calls).toBe(3);

    rmSync(dir, { recursive: true });
  });
});

/**
 * "Calls by source" must not file every kind under `date`, and must add up.
 *
 * The 2026-09-05 digest printed:
 *
 *   Kind  Source      Calls
 *   date  eventbrite      2
 *   date  gbtb            1     <-- an OCCURRENCE call
 *   date  sportshub       1
 *   date  sistic          1
 *                     ─────
 *                         5     against a reported "Total API calls: 7"
 *
 * Two separate defects in one small table. `recordDateCall` is called
 * unconditionally inside `callDeepSeek`, so occurrence-backstop and
 * rule-learning calls land in the date bucket — gbtb's row says its date
 * extraction cost a call when the cost belongs to the occurrence backstop. And
 * the table reads only the date and price buckets, so the two category
 * batches — 24,342 tokens, 80% of the day's spend — appear nowhere in it.
 *
 * `token_usage_by_source` already splits by kind correctly (the digest's token
 * table shows `gbtb / occurrence`), which is what makes the mismatch a
 * reporting bug rather than a missing measurement. The `DeepSeekCallKind`
 * doc-comment records the same misfiling happening once before, for `learn`,
 * on 2026-08-14 — filed as `date`, it blamed extraction for 88% of sistic's
 * bill.
 *
 * The sum invariant is pinned deliberately: a table of per-source counts that
 * silently omits a whole kind is exactly what happened here, twice.
 */
describe("per-kind call buckets", () => {
  it("files an occurrence call under occurrence, not date", () => {
    recordDateCall("gbtb", "occurrence");
    recordDateCall("sportshub", "date");

    const s = getStats();
    expect(s.occurrence_calls_by_source).toEqual({ gbtb: 1 });
    expect(s.date_calls_by_source).toEqual({ sportshub: 1 });
  });

  it("files a rule-learning call under learn", () => {
    recordDateCall("sistic", "learn");

    const s = getStats();
    expect(s.learn_calls_by_source).toEqual({ sistic: 1 });
    expect(s.date_calls_by_source).toEqual({});
  });

  it("defaults to date when no kind is given", () => {
    recordDateCall("nparks");
    expect(getStats().date_calls_by_source).toEqual({ nparks: 1 });
  });

  it("keeps total_api_calls counting every kind exactly once", () => {
    recordDateCall("sportshub", "date");
    recordDateCall("eventbrite", "date");
    recordDateCall("gbtb", "occurrence");
    recordDateCall("sistic", "learn");
    recordPriceCall("nparks");
    recordCategoryCall(9);
    recordCategoryCall(15);

    // 2 date + 1 occurrence + 1 learn + 1 price + 2 category batches.
    // Splitting the buckets must not change the headline number the audit
    // report reads.
    expect(getStats().total_api_calls).toBe(7);
  });

  it("reproduces the 2026-09-05 shape and adds up to 7", () => {
    recordDateCall("eventbrite", "date");
    recordDateCall("eventbrite", "date");
    recordDateCall("sportshub", "date");
    recordDateCall("sistic", "date");
    recordDateCall("gbtb", "occurrence");
    recordCategoryCall(9);
    recordCategoryCall(15);

    const s = getStats();
    const perSource =
      Object.values(s.date_calls_by_source).reduce((a, b) => a + b, 0) +
      Object.values(s.occurrence_calls_by_source).reduce((a, b) => a + b, 0) +
      Object.values(s.learn_calls_by_source).reduce((a, b) => a + b, 0) +
      Object.values(s.price_calls_by_source).reduce((a, b) => a + b, 0) +
      s.category_batches;

    expect(perSource).toBe(s.total_api_calls);
    expect(s.total_api_calls).toBe(7);
    expect(s.date_calls_by_source.gbtb).toBeUndefined();
  });
});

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

/**
 * Reasoning tokens must SURVIVE into the digest aggregates, not merely be
 * attached to a call row.
 *
 * The first cut of this change populated `usage.reasoning` in `readUsage` and
 * summed it across attempts, and three separate places then told a future
 * reader to check it when a bill moves:
 *
 *   - `category-batch.ts`: "the fix is NOT to raise these first — check
 *     `reasoning` in the digest's usage row"
 *   - `CLAUDE.md`: "`usage.reasoning` is the first thing to read when a bill
 *     moves"
 *   - the header of category-batch-thinking-disabled.test.ts
 *
 * But `recordCallDetail`'s aggregation dropped the field on the floor, so every
 * one of those instructions pointed at nothing. The call-row tests stayed green
 * throughout, because they assert on the ARGUMENT handed to `recordCallDetail`
 * rather than on what `getStats()` keeps — green tests, unmet purpose, which is
 * the silent-failure shape CLAUDE.md warns about ("a 200 is not a working
 * scraper", one module over).
 *
 * So these cases read the real aggregation, which is the only thing a digest
 * reader ever sees.
 */
describe("reasoning tokens in the digest aggregates", () => {
  it("sums reasoning into total_tokens and the per-source bucket", () => {
    // The two real 2026-09-06 category batches: one thinking-heavy, one not.
    recordCallDetail({
      source: "category-batch",
      kind: "category",
      title: "10 events",
      outcome: "resolved",
      usage: { prompt: 500, completion: 8_887, total: 9_387, reasoning: 8_587 },
      attempts: 1,
    });
    recordCallDetail({
      source: "category-batch",
      kind: "category",
      title: "6 events",
      outcome: "resolved",
      usage: { prompt: 300, completion: 116, total: 416, reasoning: 0 },
      attempts: 1,
    });

    const stats = getStats();
    expect(stats.total_tokens?.completion).toBe(8_887 + 116);
    // The number that says WHY the completion total is what it is. Without it,
    // 9,003 completion tokens looks like output volume rather than 95%
    // deliberation, and the wrong lever gets pulled.
    expect(stats.total_tokens?.reasoning).toBe(8_587);
    expect(stats.token_usage_by_source?.["category-batch"]?.category?.reasoning).toBe(8_587);
  });

  it("keeps the aggregate absent when no call reported reasoning", () => {
    recordCallDetail({
      source: "sistic",
      kind: "date",
      title: "some-event",
      outcome: "resolved",
      usage: { prompt: 100, completion: 50, total: 150 },
      attempts: 1,
    });

    const stats = getStats();
    // Absent must not collapse to 0: one says "the provider told us nothing",
    // the other claims we measured a generation that did not think. Only the
    // second is evidence that disabling thinking worked.
    expect(stats.total_tokens?.reasoning).toBeUndefined();
    expect(stats.token_usage_by_source?.["sistic"]?.date?.reasoning).toBeUndefined();
  });

  it("carries a partial measurement rather than dropping or zero-filling it", () => {
    // One call reported reasoning, one did not. Dropping the field would
    // understate what we did measure; treating the silent call as 0 would claim
    // a measurement we never got. The sum of what exists is a lower bound.
    recordCallDetail({
      source: "category-batch",
      kind: "category",
      title: "measured",
      outcome: "resolved",
      usage: { prompt: 100, completion: 900, total: 1_000, reasoning: 800 },
      attempts: 1,
    });
    recordCallDetail({
      source: "category-batch",
      kind: "category",
      title: "unmeasured",
      outcome: "resolved",
      usage: { prompt: 100, completion: 200, total: 300 },
      attempts: 1,
    });

    expect(getStats().total_tokens?.reasoning).toBe(800);
  });
});

describe("digest telemetry", () => {
  it("reports title-key hits separately from exact hits", async () => {
    // A sibling's answer is a real saving, but it is NOT the same event's own
    // answer. Folding both into one number would hide how much of the cache is
    // reuse-by-similarity — and hide it breaking if normalisation regressed.
    recordCategoryCacheHit("eventbrite");
    recordCategoryCacheHit("onepa", true);
    recordCategoryCacheHit("onepa", true);
    const s = getStats();
    expect(s.category_cache_hits_by_source).toEqual({ eventbrite: 1, onepa: 2 });
    expect(s.category_cache_title_hits_by_source).toEqual({ onepa: 2 });
  });
});
