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
 *
 * The `events` table lives in the shared PostgREST fake, which applies the
 * query's filters and clamps each response at db-max-rows, so these tests see
 * the warning a stored table produces, not the builder calls behind it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});

vi.mock("../../src/lib/supabase.js", () => ({ supabase: db.client }));

import { reportAbandonedRows } from "../../src/lib/abandoned-rows.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";

// Only rows that start after now count, so the clock is held at 12:00 SGT on
// 3 Sep 2026, the day this check was built.
const NOW = new Date("2026-09-03T04:00:00.000Z");
const future = "2026-12-17T12:00:00.000Z";
const DETAIL_TAIL =
  " future active rows are no longer in the upstream listing — they will never be updated again. Likely an upstream id/slug change.";

/** A stored `events` row: an active sportshub event in December unless overridden. */
function eventRow(source_id: string, overrides: Record<string, unknown> = {}) {
  return {
    source: "sportshub",
    source_id,
    title: source_id.toUpperCase(),
    status: "active",
    start_time: future,
    updated_at: future,
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  resetStructureWarnings();
  db.reset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("reportAbandonedRows", () => {
  it("reports a future active row the listing no longer mentions", async () => {
    db.reset({
      events: [
        eventRow("bts-world-tour-arirang-singapore", {
          title: "BTS WORLD TOUR 'ARIRANG'",
          updated_at: "2026-06-24T00:00:00.000Z",
        }),
        eventRow("bts-world-tour--arirang--in-singapore", { title: "BTS WORLD TOUR 'ARIRANG'" }),
        // Another source's row and a cancelled row are not this listing's to report.
        eventRow("bts-world-tour-arirang-singapore-x", { source: "sistic" }),
        eventRow("cancelled-show", { status: "cancelled" }),
      ],
    });

    await reportAbandonedRows("sportshub", new Set(["bts-world-tour--arirang--in-singapore"]));

    // The operator needs to know WHICH rows, and how long they have been stale.
    expect(drainStructureWarnings()).toEqual([
      {
        source: "sportshub",
        selector: "abandonedRows",
        detail: `1${DETAIL_TAIL}`,
        sample: "bts-world-tour-arirang-singapore (BTS WORLD TOUR 'ARIRANG', 71d stale)",
        count: 1,
      },
    ]);
  });

  it("stays silent when every future row is still listed", async () => {
    db.reset({ events: [eventRow("a"), eventRow("b")] });

    await reportAbandonedRows("sportshub", new Set(["a", "b"]));

    expect(drainStructureWarnings()).toEqual([]);
  });

  // 🚨 The guard that stops this becoming a source-wiping alarm. An upstream
  // 403, a cached empty page, or a parser break makes EVERY row look abandoned.
  // That is a fetch/parse failure — already reported by other telemetry — not
  // 31 cancelled concerts, and reporting it as such would train the operator
  // to ignore this line.
  it("refuses to report anything when the listing came back empty", async () => {
    db.reset({ events: [eventRow("a")] });

    await reportAbandonedRows("sportshub", new Set());

    expect(drainStructureWarnings()).toEqual([]);
  });

  // A past event legitimately disappears from an upcoming-events listing —
  // reporting those would bury the real signal under every show that ever ran.
  it("ignores rows whose event is already over", async () => {
    // A row that started two days ago and is gone from the listing.
    db.reset({
      events: [
        eventRow("last-week", {
          title: "Over",
          start_time: "2026-09-01T12:00:00.000Z",
          updated_at: "2026-08-01T00:00:00.000Z",
        }),
      ],
    });

    await reportAbandonedRows("sportshub", new Set(["something-else"]));

    expect(drainStructureWarnings()).toEqual([]);
  });

  // Best-effort: this is telemetry. A read failure must never fail a scrape
  // that has already succeeded in fetching and upserting its events.
  it("survives a query error", async () => {
    db.reset({ events: [eventRow("a")] });
    db.fault = () => ({ error: { message: "boom" } });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(reportAbandonedRows("sportshub", new Set(["b"]))).resolves.toBeUndefined();

    expect(drainStructureWarnings()).toEqual([]);
  });

  it("survives a throwing client", async () => {
    db.reset({ events: [eventRow("a")] });
    db.fault = () => ({ reject: new TypeError("supabase.from is not a function") });
    vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(reportAbandonedRows("sportshub", new Set(["b"]))).resolves.toBeUndefined();

    expect(drainStructureWarnings()).toEqual([]);
  });

  // #264 review: visitsg stored a card with no readable start at scrape time, so
  // its row starts in the past, and with a future end the site shows it as
  // ongoing. The card is still listed and this run writes nothing for it, so
  // the row is named with its stored start whether that is past or future.
  it("names a listed row this run did not write, past start or future", async () => {
    db.reset({
      events: [
        eventRow("written", { source: "visitsg" }),
        eventRow("scrape-time-start", {
          source: "visitsg",
          start_time: "2026-09-01T19:05:00.000Z",
          end_time: "2026-10-31T15:59:00.000Z",
        }),
        eventRow("tba-show", { source: "visitsg" }),
        // Not this listing's to report.
        eventRow("cancelled-undated", { source: "visitsg", status: "cancelled" }),
        eventRow("scrape-time-start", { source: "sistic", start_time: "2026-09-01T19:05:00.000Z" }),
      ],
    });
    const unwritten = new Set(["scrape-time-start", "tba-show", "cancelled-undated"]);

    await reportAbandonedRows("visitsg", new Set(["written", ...unwritten]), undefined, unwritten);

    expect(drainStructureWarnings()).toEqual([
      {
        source: "visitsg",
        selector: "abandonedRows",
        detail:
          "2 active rows are still listed, but this run read no start date for them, so it " +
          "did not update them and the site keeps their stored start",
        sample: "scrape-time-start (stored 2026-09-02); tba-show (stored 2026-12-17)",
        kind: "unwritten",
        count: 1,
      },
    ]);
  });

  it("lists at most a handful of rows but always reports the true count", async () => {
    db.reset({
      events: Array.from({ length: 12 }, (_, i) =>
        eventRow(`gone-${i}`, { title: `Show ${i}`, updated_at: "2026-06-24T00:00:00.000Z" }),
      ),
    });
    // Each response holds 5 rows, so the true count needs three reads.
    db.maxRows = 5;

    await reportAbandonedRows("sportshub", new Set(["still-here"]));

    // The sample is an excerpt, not the whole list — a digest line must stay
    // readable — but the count must be the real total.
    expect(drainStructureWarnings()).toEqual([
      {
        source: "sportshub",
        selector: "abandonedRows",
        detail: `12${DETAIL_TAIL}`,
        sample:
          "gone-0 (Show 0, 71d stale); gone-1 (Show 1, 71d stale); " +
          "gone-2 (Show 2, 71d stale); gone-3 (Show 3, 71d stale)",
        count: 1,
      },
    ]);
  });
});
