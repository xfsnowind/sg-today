// `unstableTies`: Postgres keeps no order between two requests for rows that
// tie, so a read without a unique sort key returns some rows twice and misses
// as many (#444).
import { expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({ unstableTies: true });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { findAbandonedRows } from "../../src/lib/store/abandoned-rows.js";

it("findAbandonedRows reads every row once, over several pages", async () => {
  db.reset({
    events: Array.from({ length: 1500 }, (_, id) => ({
      id,
      source: "sportshub",
      source_id: `gone-${id}`,
      title: `Show ${id}`,
      status: "active",
      start_time: "2099-12-17T12:00:00.000Z",
      updated_at: "2026-09-01T00:00:00.000Z",
    })),
  });

  const stale = await findAbandonedRows("sportshub", new Set(["listed"]));

  expect(new Set(stale.map((r) => r.source_id)).size).toBe(1500);
});
