/**
 * `fetchAllRows` — count-driven page walk for admin table reads.
 *
 * The invariant that matters: exhaustion is decided by the exact `count`, never
 * by "did I get fewer rows than I asked for". PostgREST clamps every response at
 * `db-max-rows`, so a full-but-clamped page is indistinguishable from a short
 * final page — that ambiguity is what hid 491 of 1,491 category_keywords rows.
 */
import { describe, it, expect, vi } from "vitest";
import { fetchAllRows } from "@/lib/fetch-all-rows";

/** Server stub that clamps every response at `cap`, like PostgREST does. */
function server(total: number, cap: number) {
  const all = Array.from({ length: total }, (_, i) => i);
  const windows: Array<[number, number]> = [];
  return {
    windows,
    fetchPage: async (from: number, to: number) => {
      windows.push([from, to]);
      const size = Math.min(to - from + 1, cap);
      return { rows: all.slice(from, from + size), count: total };
    },
  };
}

describe("fetchAllRows", () => {
  it("collects every row when the total exceeds the page size", async () => {
    const s = server(1491, 1000);
    const { rows, truncated } = await fetchAllRows<number>(s.fetchPage, 1000);
    expect(rows).toHaveLength(1491);
    expect(truncated).toBe(false);
    expect(s.windows).toHaveLength(2);
  });

  it("keeps windows contiguous even when the server clamps below pageSize", async () => {
    // pageSize deliberately ABOVE the server cap — the exact shape that made a
    // page*pageSize stride skip rows.
    const s = server(2500, 1000);
    const { rows } = await fetchAllRows<number>(s.fetchPage, 2000);
    expect(rows).toHaveLength(2500);
    // No duplicates and no gaps: the collected rows must be 0..2499 in order.
    expect(rows).toEqual(Array.from({ length: 2500 }, (_, i) => i));
  });

  it("exits in one round-trip when everything fits a page", async () => {
    const s = server(244, 1000);
    const { rows } = await fetchAllRows<number>(s.fetchPage, 1000);
    expect(rows).toHaveLength(244);
    expect(s.windows).toHaveLength(1);
  });

  it("handles an empty table without a second probe", async () => {
    const fetchPage = vi.fn().mockResolvedValue({ rows: [], count: 0 });
    const { rows, truncated } = await fetchAllRows<number>(fetchPage, 1000);
    expect(rows).toEqual([]);
    expect(truncated).toBe(false);
    expect(fetchPage).toHaveBeenCalledOnce();
  });

  it("falls back to the short-page signal when no count is available", async () => {
    const all = Array.from({ length: 150 }, (_, i) => i);
    const fetchPage = async (from: number, to: number) => ({
      rows: all.slice(from, to + 1),
      count: null,
    });
    const { rows } = await fetchAllRows<number>(fetchPage, 100);
    expect(rows).toHaveLength(150);
  });

  it("reports truncated when it hits the safety cap", async () => {
    // A server that always returns a full page and an ever-growing count would
    // loop forever without the backstop.
    const fetchPage = async (from: number, to: number) => ({
      rows: Array.from({ length: to - from + 1 }, (_, i) => from + i),
      count: Number.MAX_SAFE_INTEGER,
    });
    const { truncated } = await fetchAllRows<number>(fetchPage, 10, 3);
    expect(truncated).toBe(true);
  });
});
