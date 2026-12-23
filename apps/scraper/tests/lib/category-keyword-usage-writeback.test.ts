/**
 * `touchCategoryKeywords` writes `last_used_at` for the anchors that fired.
 *
 * Why (2026-08-11): the column has had no writer since it was created, so all
 * 1,506 production rows are null and `/admin/category-keywords` has never shown
 * its "last used …" line. Firing telemetry is the prerequisite for retiring dead
 * anchors on evidence rather than on a title-match snapshot.
 *
 * Shape constraints this pins:
 *  - ONE round-trip per batch, not one per event. A slow-group scrape upserts
 *    hundreds of events and Step 0 fires on many of them; per-event writes would
 *    add hundreds of requests to every scrape for pure telemetry.
 *  - Best-effort: a failure must never fail the upsert. The events are already
 *    correctly categorised — losing a timestamp is strictly less bad than losing
 *    the scrape.
 *  - Matched on `keyword` only, so every row sharing that anchor (one per
 *    category — 1,506 rows over 1,291 distinct anchors) is touched together.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { from, update, inFn } = vi.hoisted(() => {
  const inFn = vi.fn();
  const update = vi.fn(() => ({ in: inFn }));
  return { inFn, update, from: vi.fn(() => ({ update })) };
});

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: { from } }));

import { touchCategoryKeywords } from "../../src/lib/category/category-keyword-cache.js";

beforeEach(() => {
  vi.clearAllMocks();
  inFn.mockResolvedValue({ error: null });
});

describe("touchCategoryKeywords", () => {
  it("writes last_used_at for every fired anchor in one request", async () => {
    await touchCategoryKeywords(new Set(["morning exercise", "durian party"]));

    expect(from).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledWith("category_keywords");
    expect(update).toHaveBeenCalledTimes(1);
    const [patch] = update.mock.calls[0];
    expect(Object.keys(patch)).toEqual(["last_used_at"]);
    expect(typeof (patch as { last_used_at: string }).last_used_at).toBe("string");
    // Matched by keyword so all category rows for that anchor are touched.
    expect(inFn).toHaveBeenCalledWith("keyword", ["morning exercise", "durian party"]);
  });

  it("is a no-op when nothing fired — no empty IN() request", async () => {
    await touchCategoryKeywords(new Set());
    expect(from).not.toHaveBeenCalled();
  });

  it("swallows a write failure — telemetry must never fail the scrape", async () => {
    inFn.mockResolvedValue({ error: { message: "boom" } });
    await expect(touchCategoryKeywords(new Set(["x"]))).resolves.toBeUndefined();
  });

  it("swallows a thrown network error too", async () => {
    inFn.mockRejectedValue(new Error("network down"));
    await expect(touchCategoryKeywords(new Set(["x"]))).resolves.toBeUndefined();
  });
});
