import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  recordDateCall,
  recordCategoryCall,
  recordPriceCall,
  getStats,
  resetStats,
  dumpStats,
} from "../../src/lib/deepseek-stats.js";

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
