/**
 * The two silent ceilings in the SISTIC scrape (#60 Task 3 Step C).
 *
 * Measured on production 2026-09-03: upstream reported `total_records: 346`
 * while `MAX_PAGES = 11 × PAGE_SIZE = 30` stops the walk at 330 — 16 events
 * dropped every run, with nothing in the log saying so. `MAX_DETAIL_FETCHES`
 * has the same shape: hitting it looks like a normal count.
 *
 * CLAUDE.md: "A zero from a substantial page body is a defect, not a quiet
 * day" and every failure signal goes in the digest. A truncation is the same
 * class of problem — the run reports success and the numbers look plausible.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/persist-occurrences.js", () => ({
  persistPendingOccurrences: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
  applyPriceAutoFix: vi.fn().mockResolvedValue(undefined),
  applyOccurrenceAutoFix: vi.fn().mockResolvedValue(undefined),
}));

import { scrapeSistic } from "../../src/sources/sistic.js";
import { upsertEvents } from "../../src/lib/upsert.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";
import { renderHealthDigest } from "../lib/render-digest.js";

/** One listing row shaped like the real API: a date RANGE, never a time. */
function row(i: number) {
  return {
    alias: `e${i}`,
    title: `Event ${i}`,
    event_date: "Mon, 01 Sep - Mon, 28 Sep 2026",
    start_date: "Mon, 01 Sep 2026",
    end_date: "Mon, 28 Sep 2026",
    primary_genre: "Concerts",
  };
}

// The fixture rows end "Mon, 28 Sep 2026", and the scraper drops every row
// whose end_time has passed. From that date on, all 346 rows were filtered as
// expired and "walks past the old 330-event ceiling" read found=0 — a red test
// that said nothing about pagination. Freeze Date inside the fixtures' window,
// on the day the ceiling was measured (same pattern as sistic.test.ts). Only
// Date is faked, so the scraper's async timers still run.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-03T12:00:00+08:00") });
});

afterAll(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  resetStructureWarnings();
  vi.mocked(upsertEvents).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("scrapeSistic — listing pagination cap", () => {
  // 🚨 Production 2026-09-03: total_records 346, we walked 330. The `page <
  // MAX_PAGES` guard exits the loop with no warning, so the run reports
  // found=322 and reads like a complete scrape.
  it("reports the events it could not reach when MAX_PAGES stops the walk", async () => {
    // Past the cap by design — the point is that the ceiling ANNOUNCES itself
    // whatever its value, so this test keeps working when the cap moves again.
    const TOTAL = 2000;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url.includes("event-detail")) {
          return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
        }
        const first = Number(new URL(url).searchParams.get("first") ?? 0);
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            total_records: TOTAL,
            data: Array.from({ length: 30 }, (_, k) => row(first + k)),
          }),
        });
      }),
    );

    await scrapeSistic();

    // What the walk did reach is written.
    const written = vi.mocked(upsertEvents).mock.calls.flatMap(([rows]) => rows);
    expect(written.map((e) => e.source_id)).toEqual(
      Array.from({ length: 1200 }, (_, i) => `e${i}`),
    );
    // The operator needs the size of the gap, and that our own cap made it:
    // filed as a parser break, the advice was to fix the selectors (#340).
    const { subject, text } = await renderHealthDigest({
      expectedEmptySources: ["activesg"],
      structureWarnings: drainStructureWarnings(),
    });
    expect(text).toContain("Health:   ⛔ listing truncated by our fetch budget: sistic");
    expect(text).toContain(
      "⛔ Needs action (1):\n" +
        "  - sistic: our own fetch cap stopped the read early (MAX_PAGES stops the listing walk " +
        `at 1200 of ${TOTAL} events — 800 never reached. Raise MAX_PAGES.).\n` +
        "    → Raise the cap or narrow the candidates.\n",
    );
    expect(text).toContain("Listing truncated");
    expect(text).not.toContain("Parser structure changed");
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  // The cap must sit above what upstream actually publishes, or the alert above
  // fires every run and the fix is never applied. Measured 2026-09-03:
  // total_records 346, and `first=330&limit=30` really does return the missing
  // 16 rows — the first of which is "Moulin Rouge! The Musical", exactly the
  // kind of large-venue show #60 exists to surface. PAGE_SIZE cannot absorb
  // this: limit=50 and limit=100 both come back empty, so 30 is the API's own
  // ceiling and only MAX_PAGES can move.
  it("walks past the old 330-event ceiling", async () => {
    const seenOffsets: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url.includes("event-detail")) {
          return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
        }
        const first = Number(new URL(url).searchParams.get("first") ?? 0);
        seenOffsets.push(first);
        const remaining = Math.max(0, 346 - first);
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            total_records: 346,
            data: Array.from({ length: Math.min(30, remaining) }, (_, k) => row(first + k)),
          }),
        });
      }),
    );

    const result = await scrapeSistic();

    expect(seenOffsets).toContain(330);
    expect(result.found).toBe(346);
    // And having reached everything, it must NOT warn.
    expect(drainStructureWarnings().filter((w) => w.selector === "listingPagination")).toHaveLength(
      0,
    );
  });

  // A scrape that legitimately fits inside the cap must stay quiet, or the
  // digest cries wolf every single run and the signal is worthless.
  it("stays silent when the whole listing fits inside the cap", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url.includes("event-detail")) {
          return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
        }
        const first = Number(new URL(url).searchParams.get("first") ?? 0);
        const remaining = Math.max(0, 40 - first);
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            total_records: 40,
            data: Array.from({ length: Math.min(30, remaining) }, (_, k) => row(first + k)),
          }),
        });
      }),
    );

    await scrapeSistic();

    expect(drainStructureWarnings().filter((w) => w.selector === "listingPagination")).toHaveLength(
      0,
    );
  });

  // Exactly at the cap nothing is left unread, so a warning would be a false alarm.
  it("stays silent when the listing is exactly as long as the cap", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url.includes("event-detail")) {
          return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
        }
        const first = Number(new URL(url).searchParams.get("first") ?? 0);
        const remaining = Math.max(0, 1200 - first);
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            total_records: 1200,
            data: Array.from({ length: Math.min(30, remaining) }, (_, k) => row(first + k)),
          }),
        });
      }),
    );

    const result = await scrapeSistic();

    expect(result.found).toBe(1200);
    expect(drainStructureWarnings().filter((w) => w.truncation === "budget")).toEqual([]);
  });
});
