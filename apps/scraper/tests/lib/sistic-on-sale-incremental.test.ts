/**
 * The incremental gate that stops us re-fetching a SISTIC detail page for an
 * event whose release time we already captured (#60).
 *
 * Why the filter must live in the QUERY: `price-auto-fix.ts:155` records the
 * lesson in its own comment — "Without this filter the repeat billing just
 * moves out of the scrape and into every audit run." Here the currency is HTTP
 * detail requests rather than DeepSeek tokens, but the shape is identical.
 *
 * ⚠️ On SISTIC specifically the gate saves nothing today — its listing API
 * carries no clock time, so time enrichment already selects every event.
 * Measured on production 2026-09-03 and explained in lib/onsale/on-sale-state.ts.
 * These tests pin the MECHANISM, which is what has to be right before the
 * blocking half (narrowing `sisticNeedsDetailTime`) can be attempted.
 *
 * Why no TTL and no content hash: a ticket release timestamp is immutable
 * history. Contrast #61, where a promoter may APPEND a presale tier to prose
 * and the same text therefore has to be re-read.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

type Call = { op: string; args: unknown[] };
const calls: Call[] = [];
/** Pages the fake returns, in order; each entry is one PostgREST response. */
let pages: {
  data: { source_id: string }[] | null;
  count: number | null;
  error?: { message: string };
}[] = [];
let pageIdx = 0;
/** When set, `supabase.from` throws — what a misconfigured client really does. */
let fromThrows = false;

// Module-level supabase mock — the paradigm every other DB-reading lib module
// in this repo uses (price-ask-state.ts, category-keyword-cache.ts, upsert.ts).
vi.mock("../../src/lib/store/supabase.js", () => {
  const builder: Record<string, unknown> = {};
  for (const op of ["select", "eq", "not", "order", "range"]) {
    builder[op] = (...args: unknown[]) => {
      calls.push({ op, args });
      // `range` is terminal — it resolves to the page.
      if (op === "range") {
        const page = pages[pageIdx] ?? { data: [], count: 0 };
        pageIdx += 1;
        return Promise.resolve({
          data: page.data,
          count: page.count,
          error: page.error ?? null,
          status: page.error ? 500 : 200,
        });
      }
      return builder;
    };
  }
  return {
    supabase: {
      from: (t: string) => {
        if (fromThrows) throw new TypeError("supabase.from is not a function");
        calls.push({ op: "from", args: [t] });
        return builder;
      },
    },
  };
});

import { loadKnownOnSaleIds } from "../../src/lib/onsale/on-sale-state.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { renderHealthDigest } from "./render-digest.js";

beforeEach(() => {
  calls.length = 0;
  pageIdx = 0;
  fromThrows = false;
  pages = [{ data: [], count: 0 }];
  resetStructureWarnings();
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.ON_SALE_COLUMN;
});

describe("loadKnownOnSaleIds", () => {
  it("asks Postgres for source_ids that already have a release time", async () => {
    pages = [{ data: [{ source_id: "a" }, { source_id: "b" }], count: 2 }];

    const ids = await loadKnownOnSaleIds("sistic");

    expect(ids).toEqual(new Set(["a", "b"]));
    // The gate is a SQL predicate, not a post-fetch filter.
    expect(calls).toContainEqual({ op: "not", args: ["on_sale_at", "is", null] });
    expect(calls).toContainEqual({ op: "eq", args: ["source", "sistic"] });
  });

  // SISTIC fits one page today, but PostgREST clamps every response at
  // db-max-rows (1000) and a silent truncation here would re-fetch details
  // forever. Two production incidents came from the `batch.length < PAGE`
  // heuristic: 445 of 1,445 category keywords and 491 of 1,491 admin rows.
  it("pages until the exact count is reached, not until a page looks short", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ source_id: `e${i}` }));
    pages = [
      { data: full, count: 1200 },
      { data: Array.from({ length: 200 }, (_, i) => ({ source_id: `f${i}` })), count: 1200 },
    ];

    const ids = await loadKnownOnSaleIds("sistic");

    expect(ids.size).toBe(1200);
    const ranges = calls.filter((c) => c.op === "range").map((c) => c.args);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  // Steps by rows ACTUALLY received. If the server clamps below our stride, a
  // `page * PAGE` offset skips the rows in between.
  it("advances by rows received when the server clamps below the stride", async () => {
    pages = [
      { data: Array.from({ length: 600 }, (_, i) => ({ source_id: `a${i}` })), count: 900 },
      { data: Array.from({ length: 300 }, (_, i) => ({ source_id: `b${i}` })), count: 900 },
    ];

    await loadKnownOnSaleIds("sistic");

    const ranges = calls.filter((c) => c.op === "range").map((c) => c.args);
    expect(ranges).toEqual([
      [0, 999],
      [600, 1599],
    ]);
  });

  // Filtering on a column the deployed schema lacks makes the whole query FAIL
  // rather than degrade — same failure mode as the write side. An empty set is
  // the safe answer: it means "know nothing", so every event gets fetched.
  it("returns an empty set when the column is disabled, issuing no query", async () => {
    process.env.ON_SALE_COLUMN = "0";

    const ids = await loadKnownOnSaleIds("sistic");

    expect(ids.size).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("stops on an empty page", async () => {
    pages = [{ data: [], count: null }];
    const ids = await loadKnownOnSaleIds("sistic");
    expect(ids.size).toBe(0);
    expect(calls.filter((c) => c.op === "range")).toHaveLength(1);
  });
});

describe("loadKnownOnSaleIds — offset must not stall on duplicate ids", () => {
  // 🚨 Stepping by `ids.size` instead of by rows RECEIVED breaks as soon as the
  // same source_id appears on two pages: the Set absorbs the duplicate, so the
  // NEXT offset lands short and re-reads rows already seen. With a genuinely
  // duplicated row the loop can stall, burning up to MAX_PAGES round trips
  // while the log shows nothing unusual. `UNIQUE(source, source_id)` makes
  // duplicates unlikely, not impossible — an unstable sort under concurrent
  // writes can hand back the same row on two pages.
  //
  // Three pages are needed to expose it: the second offset is computed before
  // the duplicate is absorbed, so the damage only shows on the third request.
  it("advances by rows received, not by distinct ids collected", async () => {
    pages = [
      { data: Array.from({ length: 1000 }, (_, i) => ({ source_id: `x${i}` })), count: 2500 },
      // x999 repeats → 1000 rows received but only 999 new ids.
      {
        data: [
          { source_id: "x999" },
          ...Array.from({ length: 999 }, (_, i) => ({ source_id: `y${i}` })),
        ],
        count: 2500,
      },
      { data: Array.from({ length: 500 }, (_, i) => ({ source_id: `z${i}` })), count: 2500 },
    ];

    await loadKnownOnSaleIds("sistic");

    const ranges = calls.filter((c) => c.op === "range").map((c) => c.args);
    // 1000 + 1000 rows received → the third window starts at 2000, NOT at 1999.
    expect(ranges[2]).toEqual([2000, 2999]);
  });
});

describe("loadKnownOnSaleIds — must never fail the scrape", () => {
  // This gate only SAVES requests. A failure means "know nothing", which
  // degrades to the pre-#60 behaviour (fetch everything) — strictly better
  // than losing the whole source's scrape. Same best-effort contract as
  // `price-ask-state.ts`, whose header says a failure "merely re-asks
  // DeepSeek, so it must never fail the scrape".
  it("returns an empty set when the query errors", async () => {
    pages = [{ data: null, count: null, error: { message: "boom" } }];
    await expect(loadKnownOnSaleIds("sistic")).resolves.toEqual(new Set());
  });

  // The shape that broke 14 existing sistic assertions: tests/sources/sistic.test.ts
  // mocks supabase as `{}`, so `.from` is not a function. A scrape must not die
  // because a suppression lookup could not run.
  it("returns an empty set when the client itself throws", async () => {
    fromThrows = true;
    await expect(loadKnownOnSaleIds("sistic")).resolves.toEqual(new Set());
  });
});

// A failed read makes the run fetch every detail page, and nothing else shows
// it: a few hundred requests stay far below the detail budget (#447).
describe("loadKnownOnSaleIds — a failed read reaches the digest", () => {
  const render = () => renderHealthDigest({ structureWarnings: drainStructureWarnings() });

  // supabase-js answers with a plain object, which String() prints as
  // "[object Object]", and an error without a body has message "".
  it.each([
    ["its message", "canceling statement due to statement timeout", "statement timeout"],
    ["the HTTP status when it has no message", "", "HTTP 500"],
  ])("as a failed database step, with %s", async (_, message, reason) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    pages = [{ data: null, count: null, error: { message } }];

    await expect(loadKnownOnSaleIds("sistic")).resolves.toEqual(new Set());

    expect(warn.mock.calls.flat().join(" ")).toContain(reason);
    const { subject, text } = await render();
    expect(text).toContain("⛔ Needs action (1):\n  - sistic: a database step failed");
    expect(text).toContain("Database step failed");
    expect(text).toContain(reason);
    expect(text).not.toContain("Parser structure changed");
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  it("says nothing when the read succeeds", async () => {
    pages = [{ data: [{ source_id: "a" }], count: 1 }];

    await loadKnownOnSaleIds("sistic");

    expect(drainStructureWarnings()).toEqual([]);
  });
});
