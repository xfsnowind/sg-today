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
