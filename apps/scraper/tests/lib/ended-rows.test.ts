/**
 * Which rows a detail-page scraper may skip because the event is over.
 *
 * Why this exists (esplanade, found 2026-12-06). The scraper read the first
 * 200 of the sitemap's 1,164 current-year-or-later event URLs. The sitemap
 * lists the plain `/whats-on/2026/` pages first (alphabetically, most of them
 * past), so every `/whats-on/2027/` page and all 933 festival-and-series pages
 * fell past the cap: the festival rows were last written 2026-09-27, and only
 * 6 esplanade rows were still live in December. The budget went on re-reading
 * shows that had already closed.
 *
 * Skipping a row that ended is what frees that budget. Two guards keep the skip
 * from freezing a row forever:
 *   - a grace period, so an event that ended yesterday is still re-read once;
 *   - a re-check window on `updated_at`, so an ended row is re-read every
 *     RECHECK_DAYS anyway. A date we parsed wrong (esplanade has history: five
 *     rules once read US M/D as D/M) would otherwise put a December show in
 *     March and stop us ever looking again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

type Call = { op: string; args: unknown[] };
let calls: Call[] = [];
let pages: Array<Array<{ source_id: string }>> = [];
let total: number | null = 0;
let dbError: { message: string } | null = null;
let fromThrows = false;

vi.mock("../../src/lib/supabase.js", () => {
  const builder: Record<string, unknown> = {};
  for (const op of ["select", "eq", "or", "gte", "range"]) {
    builder[op] = (...args: unknown[]) => {
      calls.push({ op, args });
      if (op === "range") {
        const page = pages.shift() ?? [];
        return Promise.resolve({
          data: dbError ? null : page,
          count: dbError ? null : total,
          error: dbError,
        });
      }
      return builder;
    };
  }
  return {
    supabase: {
      from: (table: string) => {
        calls.push({ op: "from", args: [table] });
        if (fromThrows) throw new TypeError("supabase.from is not a function");
        return builder;
      },
    },
  };
});

import { loadEndedRowIds, ENDED_GRACE_DAYS, RECHECK_DAYS } from "../../src/lib/ended-rows.js";

const NOW = new Date("2026-12-06T03:00:00.000Z");
const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  calls = [];
  pages = [];
  total = 0;
  dbError = null;
  fromThrows = false;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("loadEndedRowIds", () => {
  it("returns the source ids of rows the query selects", async () => {
    pages = [[{ source_id: "2026-a" }, { source_id: "2026-b" }]];
    total = 2;
    const ids = await loadEndedRowIds("esplanade");
    expect([...ids].sort()).toEqual(["2026-a", "2026-b"]);
  });

  it("filters in the QUERY: this source, ended before the grace cut-off, re-checked recently", async () => {
    pages = [[]];
    await loadEndedRowIds("esplanade");

    const endedBefore = new Date(NOW.getTime() - ENDED_GRACE_DAYS * DAY).toISOString();
    const checkedSince = new Date(NOW.getTime() - RECHECK_DAYS * DAY).toISOString();
    expect(calls.find((c) => c.op === "from")?.args).toEqual(["events"]);
    expect(calls).toContainEqual({ op: "eq", args: ["source", "esplanade"] });
    // A row with no end_time ended when it started.
    expect(calls).toContainEqual({
      op: "or",
      args: [`end_time.lt.${endedBefore},and(end_time.is.null,start_time.lt.${endedBefore})`],
    });
    expect(calls).toContainEqual({ op: "gte", args: ["updated_at", checkedSince] });
  });

  it("keeps the guards meaningful: a grace of days, a re-check within weeks", () => {
    expect(ENDED_GRACE_DAYS).toBeGreaterThanOrEqual(1);
    expect(RECHECK_DAYS).toBeGreaterThan(ENDED_GRACE_DAYS);
    expect(RECHECK_DAYS).toBeLessThanOrEqual(60);
  });

  it("pages by rows received until the count is reached", async () => {
    const big = Array.from({ length: 1000 }, (_, i) => ({ source_id: `p0-${i}` }));
    pages = [big, [{ source_id: "p1-0" }]];
    total = 1001;
    const ids = await loadEndedRowIds("esplanade");
    expect(ids.size).toBe(1001);
    const ranges = calls.filter((c) => c.op === "range").map((c) => c.args);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  // Best-effort, the `loadKnownOnSaleIds` contract: the skip only SAVES
  // requests, so a failed read degrades to "know nothing" (fetch everything,
  // bounded by the caller's budget) — logged, never swallowed.
  it("a DB error returns an empty set and logs it", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    dbError = { message: "connection reset" };
    const ids = await loadEndedRowIds("esplanade");
    expect(ids.size).toBe(0);
    expect(err.mock.calls.some((c) => String(c.join(" ")).includes("connection reset"))).toBe(true);
  });

  it("a thrown client error returns an empty set and logs it", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    fromThrows = true;
    const ids = await loadEndedRowIds("esplanade");
    expect(ids.size).toBe(0);
    expect(err).toHaveBeenCalled();
  });
});
