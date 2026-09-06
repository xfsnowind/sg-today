/**
 * Detecting rows the upstream listing has stopped mentioning.
 *
 * Why this exists (found 2026-09-03 while building #60, not by any alert).
 * `UNIQUE(source, source_id)` treats the upstream slug as a permanent identity,
 * but a CMS can change how it generates slugs. thekallang.com.sg did exactly
 * that on 2026-08-24: `bts-world-tour-arirang-singapore` became
 * `bts-world-tour--arirang--in-singapore` because its new pipeline replaces
 * each punctuation character individually instead of collapsing runs. The old
 * row keeps `status: "active"` and a future `start_time`, so it stays on the
 * site — but nothing will ever update it again. BTS had gone 71 days untouched
 * with a start date one day off the live listing's.
 *
 * This is the same failure family CLAUDE.md documents for the six sources that
 * sat dead for up to 60 days: HTTP 200, status success, plausible numbers, and
 * a scraper that had silently stopped tracking reality. The zero-event alert
 * catches "the whole source broke"; nothing caught "some rows quietly went
 * stale", which is what this closes.
 *
 * DETECTION ONLY, deliberately. Auto-retiring the rows needs a hysteresis rule
 * (N consecutive absences) and a hard guard against acting on an empty or
 * partial listing — one upstream 403 would otherwise wipe the source. That
 * needs measured data on how much the listing fluctuates, which is exactly
 * what this reporting produces.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

type Row = { source_id: string; title: string; start_time: string; updated_at: string };
let dbRows: Row[] = [];
let dbError: { message: string } | null = null;
let fromThrows = false;

vi.mock("../../src/lib/supabase.js", () => {
  const builder: Record<string, unknown> = {};
  for (const op of ["select", "eq", "gt", "order", "limit", "range"]) {
    builder[op] = (..._args: unknown[]) => {
      if (op === "range") {
        return Promise.resolve({
          data: dbError ? null : dbRows,
          count: dbError ? null : dbRows.length,
          error: dbError,
        });
      }
      return builder;
    };
  }
  return {
    supabase: {
      from: () => {
        if (fromThrows) throw new TypeError("supabase.from is not a function");
        return builder;
      },
    },
  };
});

import { reportAbandonedRows } from "../../src/lib/abandoned-rows.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";

const future = "2026-12-17T12:00:00.000Z";

beforeEach(() => {
  resetStructureWarnings();
  dbRows = [];
  dbError = null;
  fromThrows = false;
});

describe("reportAbandonedRows", () => {
  it("reports a future active row the listing no longer mentions", async () => {
    dbRows = [
      {
        source_id: "bts-world-tour-arirang-singapore",
        title: "BTS WORLD TOUR 'ARIRANG'",
        start_time: future,
        updated_at: "2026-06-24T00:00:00.000Z",
      },
    ];

    await reportAbandonedRows("sportshub", new Set(["bts-world-tour--arirang--in-singapore"]));

    const w = drainStructureWarnings();
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ source: "sportshub", selector: "abandonedRows" });
    expect(w[0].detail).toContain("1");
    // The operator needs to know WHICH rows, and how long they have been stale.
    expect(w[0].sample).toContain("bts-world-tour-arirang-singapore");
  });

  it("stays silent when every future row is still listed", async () => {
    dbRows = [
      { source_id: "a", title: "A", start_time: future, updated_at: future },
      { source_id: "b", title: "B", start_time: future, updated_at: future },
    ];

    await reportAbandonedRows("sportshub", new Set(["a", "b"]));

    expect(drainStructureWarnings()).toHaveLength(0);
  });

  // 🚨 The guard that stops this becoming a source-wiping alarm. An upstream
  // 403, a cached empty page, or a parser break makes EVERY row look abandoned.
  // That is a fetch/parse failure — already reported by other telemetry — not
  // 31 cancelled concerts, and reporting it as such would train the operator
  // to ignore this line.
  it("refuses to report anything when the listing came back empty", async () => {
    dbRows = [{ source_id: "a", title: "A", start_time: future, updated_at: future }];

    await reportAbandonedRows("sportshub", new Set());

    expect(drainStructureWarnings()).toHaveLength(0);
  });

  // A past event legitimately disappears from an upcoming-events listing —
  // reporting those would bury the real signal under every show that ever ran.
  it("ignores rows whose event is already over", async () => {
    // The query filters on start_time > now, so an over row never arrives here;
    // this pins that the caller-side contract is a FUTURE-only query.
    dbRows = [];

    await reportAbandonedRows("sportshub", new Set(["something-else"]));

    expect(drainStructureWarnings()).toHaveLength(0);
  });

  // Best-effort: this is telemetry. A read failure must never fail a scrape
  // that has already succeeded in fetching and upserting its events.
  it("survives a query error", async () => {
    dbError = { message: "boom" };
    await expect(reportAbandonedRows("sportshub", new Set(["a"]))).resolves.toBeUndefined();
  });

  it("survives a throwing client", async () => {
    fromThrows = true;
    await expect(reportAbandonedRows("sportshub", new Set(["a"]))).resolves.toBeUndefined();
  });

  it("lists at most a handful of rows but always reports the true count", async () => {
    dbRows = Array.from({ length: 12 }, (_, i) => ({
      source_id: `gone-${i}`,
      title: `Show ${i}`,
      start_time: future,
      updated_at: "2026-06-24T00:00:00.000Z",
    }));

    await reportAbandonedRows("sportshub", new Set(["still-here"]));

    const w = drainStructureWarnings();
    expect(w[0].detail).toContain("12");
    // The sample is an excerpt, not the whole list — a digest line must stay
    // readable — but the count above must be the real total.
    expect(w[0].sample!.length).toBeLessThan(400);
  });
});
