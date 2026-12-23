import { describe, it, expect } from "vitest";
import { fetchAllPages, inChunks, readErrorMessage } from "../src";

// M1 (round-3): the recurring-occurrence query used a single .limit(CAP), so a
// window with more than CAP occurrences silently dropped its furthest days.
// fetchAllPages walks pages until a short page proves exhaustion, only flagging
// `truncated` if it hits the safety page cap.
describe("fetchAllPages (M1 occurrence pagination)", () => {
  it("accumulates across pages until the exact count is reached", async () => {
    const all = Array.from({ length: 23 }, (_, i) => i);
    const calls: number[] = [];
    const { rows, truncated } = await fetchAllPages(
      (offset, size) => {
        calls.push(offset);
        return Promise.resolve({ rows: all.slice(offset, offset + size), total: all.length });
      },
      10,
      50,
    );
    expect(rows).toEqual(all); // 10 + 10 + 3
    expect(truncated).toBe(false);
    expect(calls).toEqual([0, 10, 20]); // stopped once rows.length reached total (23)
  });

  it("reads on after a full page, and stops at a short one, when no count is available", async () => {
    const all = Array.from({ length: 150 }, (_, i) => i);
    const calls: number[] = [];
    const { rows, truncated } = await fetchAllPages((offset, size) => {
      calls.push(offset);
      return Promise.resolve({ rows: all.slice(offset, offset + size), total: null });
    }, 100);
    expect(rows).toEqual(all);
    expect(truncated).toBe(false);
    expect(calls).toEqual([0, 100]);
  });

  it("flags truncation when the safety page cap is hit", async () => {
    // Every page is full and total never reached → stops at maxPages.
    const { rows, truncated } = await fetchAllPages(
      (_offset, size) =>
        Promise.resolve({ rows: Array.from({ length: size }, () => 1), total: 999 }),
      10,
      3,
    );
    expect(rows).toHaveLength(30); // 3 pages × 10
    expect(truncated).toBe(true);
  });

  it("asks once for an empty table", async () => {
    const calls: number[] = [];
    const { rows, truncated } = await fetchAllPages((offset) => {
      calls.push(offset);
      return Promise.resolve({ rows: [], total: 0 });
    });
    expect(rows).toEqual([]);
    expect(truncated).toBe(false);
    expect(calls).toEqual([0]);
  });

  it("walks 50 pages of 1000 rows unless told otherwise", async () => {
    const sizes: number[] = [];
    const { truncated } = await fetchAllPages((_offset, size) => {
      sizes.push(size);
      return Promise.resolve({ rows: [1], total: 999 });
    });
    expect(sizes).toEqual(Array.from({ length: 50 }, () => 1000));
    expect(truncated).toBe(true);
  });

  it("rejects when a page fails, so a partial walk never looks complete", async () => {
    const walk = fetchAllPages((offset) =>
      offset === 0
        ? Promise.resolve({ rows: [1], total: 2 })
        : Promise.reject(new Error("HTTP 503")),
    );
    await expect(walk).rejects.toThrow("HTTP 503");
  });

  // STAB-3 (round-5): PostgREST clamps EVERY response to the project's
  // db-max-rows. Exhaustion is driven by the exact `total` (count:"exact"),
  // NOT page-fullness — so pagination is robust to the server clamping a page
  // below the requested pageSize (the old `batch.length < pageSize` heuristic
  // silently truncated whenever pageSize exceeded the server cap).
  describe("is robust to the server clamping pages below pageSize (STAB-3)", () => {
    const serverMaxRows = 500;
    const clampedFetch = (total: number) => (offset: number, size: number) =>
      Promise.resolve({
        rows: Array.from(
          { length: Math.min(size, serverMaxRows, Math.max(0, total - offset)) },
          (_, i) => offset + i,
        ),
        total,
      });

    it("retrieves every row even when the server cap is BELOW pageSize", async () => {
      // pageSize 1000 > server cap 500: every page clamps to 500, but the exact
      // total drives the walk so all 1500 rows are collected (the old heuristic
      // would have stopped after page 0 with only 500).
      const { rows, truncated } = await fetchAllPages(clampedFetch(1500), 1000, 10);
      // No gaps and no repeats, not just the right number of rows.
      expect(rows).toEqual(Array.from({ length: 1500 }, (_, i) => i));
      expect(truncated).toBe(false);
    });

    it("exits in a single round-trip when the whole window fits one page", async () => {
      const calls: number[] = [];
      const { rows } = await fetchAllPages(
        (offset, size) => {
          calls.push(offset);
          return Promise.resolve({
            rows: Array.from({ length: Math.min(size, 40 - offset) }, (_, i) => offset + i),
            total: 40,
          });
        },
        1000,
        10,
      );
      expect(rows).toHaveLength(40);
      expect(calls).toEqual([0]); // total (40) collected on page 0 → no extra request
    });
  });
});

describe("inChunks", () => {
  const ids = ["a", "b", "c", "d", "e"];

  it("hands over every id once, in order, and at most `size` at a time", async () => {
    const chunks = await inChunks(ids, 2, (chunk) => Promise.resolve(chunk));
    expect(chunks).toEqual([["a", "b"], ["c", "d"], ["e"]]);
  });

  it("starts a chunk only after the one before it is done", async () => {
    const log: string[] = [];
    await inChunks(ids, 2, async (chunk) => {
      log.push(`start ${chunk[0]}`);
      await Promise.resolve();
      log.push(`end ${chunk[0]}`);
    });
    expect(log).toEqual(["start a", "end a", "start c", "end c", "start e", "end e"]);
  });

  it("stops at the first chunk that rejects", async () => {
    const seen: string[] = [];
    const run = inChunks(ids, 2, (chunk) => {
      seen.push(chunk[0]);
      return chunk[0] === "c" ? Promise.reject(new Error("read failed")) : Promise.resolve();
    });
    await expect(run).rejects.toThrow("read failed");
    expect(seen).toEqual(["a", "c"]);
  });

  it("makes no request for an empty list", async () => {
    expect(await inChunks([], 2, () => Promise.reject(new Error("asked")))).toEqual([]);
  });
});

describe("readErrorMessage", () => {
  it("names the HTTP status when the answer had no body", () => {
    expect(readErrorMessage({ message: "" }, 503)).toBe("HTTP 503");
    expect(readErrorMessage({ message: "permission denied" }, 403)).toBe("permission denied");
  });
});
