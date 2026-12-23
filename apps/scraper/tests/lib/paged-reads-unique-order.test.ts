// `unstableTies`: Postgres keeps no order between two requests for rows that
// tie, so a paged read without a unique sort key returns some rows twice and
// misses as many (#466).
import { expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({ unstableTies: true });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import {
  clearCategoryKeywordCache,
  loadCategoryKeywords,
} from "../../src/lib/category/category-keyword-cache.js";
import { loadEndedRowIds } from "../../src/lib/store/ended-rows.js";
import { loadKnownOnSaleIds } from "../../src/lib/onsale/on-sale-state.js";

const ROWS = 1500; // two pages at PostgREST's 1,000-row clamp

function seedEvents(fields: Record<string, unknown>) {
  db.reset({
    events: Array.from({ length: ROWS }, (_, id) => ({
      id,
      source: "sistic",
      source_id: `show-${id}`,
      status: "active",
      ...fields,
    })),
  });
}

it("loadEndedRowIds reads every ended row", async () => {
  seedEvents({
    start_time: "2020-01-01T12:00:00.000Z",
    end_time: "2020-01-02T12:00:00.000Z",
    updated_at: new Date().toISOString(),
  });
  expect((await loadEndedRowIds("sistic")).size).toBe(ROWS);
});

it("loadKnownOnSaleIds reads every row with a release time", async () => {
  seedEvents({ on_sale_at: "2026-12-01T02:00:00.000Z" });
  expect((await loadKnownOnSaleIds("sistic")).size).toBe(ROWS);
});

it("loadCategoryKeywords reads every rule of one priority", async () => {
  clearCategoryKeywordCache();
  db.reset({
    category_keywords: Array.from({ length: ROWS }, (_, id) => ({
      id,
      keyword: `keyword-${id}`,
      category: "arts",
      source: null,
      match_scope: "title",
      priority: 5,
      is_active: true,
    })),
  });
  expect(new Set((await loadCategoryKeywords()).map((r) => r.keyword)).size).toBe(ROWS);
});
