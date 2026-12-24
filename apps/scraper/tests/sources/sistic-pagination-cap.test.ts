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

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/occurrences/persist-occurrences.js", () => ({
  persistPendingOccurrences: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/autofix/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
  applyPriceAutoFix: vi.fn().mockResolvedValue(undefined),
  applyOccurrenceAutoFix: vi.fn().mockResolvedValue(undefined),
}));

import { scrapeSistic } from "../../src/sources/sistic.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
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
  db.reset();
  resetFetchFailures();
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
          return Promise.resolve(Response.json({ event_date: "" }));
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
          return Promise.resolve(Response.json({ event_date: "" }));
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
          return Promise.resolve(Response.json({ event_date: "" }));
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
          return Promise.resolve(Response.json({ event_date: "" }));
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

  // The cap did not stop this walk, so raising it would bring back none of the
  // 1,880 events the run did not read (#447). A 404 is no exception: on a detail
  // page it means a withdrawn event, on the listing it loses the rest of it.
  it.each([
    [503, "the site failed with a server error"],
    [404, "a page of the listing is missing \\(listing page 5 answered HTTP 404"],
  ])(
    "blames the page that failed, not the cap, when page 5 of 67 answers %i",
    async (status, why) => {
      stubListing(2000, { total_records: 2000 }, { failFrom: 120, status });

      expect((await scrapeSistic()).found).toBe(120);

      const { subject, text } = await renderRecorded();
      expect(text).toMatch(new RegExp(`⛔ Needs action \\(1\\):\n  - sistic: .*${why}`));
      expect(text).toContain("read 120 of 2000 records");
      expect(text).not.toContain("not live");
      expect(text).not.toContain("MAX_PAGES");
      expect(text).not.toContain("Listing truncated");
      // Nothing was parsed, so the page did not load and the parser is not at fault.
      expect(text).not.toContain("page loaded");
      expect(text).not.toMatch(/parser|selectors/i);
      expect(subject).toContain("⛔ ACTION REQUIRED");
    },
  );

  it("escalates a 404 on page 1, which reads nothing at all", async () => {
    stubListing(346, { total_records: 346 }, { failFrom: 0, status: 404 });

    expect((await scrapeSistic()).found).toBe(0);

    const { subject, text } = await renderRecorded();
    expect(text).toMatch(
      /⛔ Needs action \(1\):\n  - sistic: .*HTTP 404.*read 0 of an unknown number of records/,
    );
    expect(text).toContain("Health:   ⛔ listing page missing: sistic");
    expect(text).toContain("Listing page missing (HTTP 404");
    expect(text).toContain("      at: https://cms.sistic.com.sg/");
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  // This was pinned with all 40 pages gone, which is a moved API (#601,
  // sistic-detail-sweep.test.ts). Two withdrawn events are not.
  it("leaves a 404 on a detail page a withdrawn event that needs no action", async () => {
    stubListing(2, { total_records: 2 }, { detailStatus: 404 });

    expect((await scrapeSistic()).found).toBe(2);

    const { subject, text } = await renderRecorded();
    expect(text).toContain("sistic: the listing names 2 pages that are not live");
    expect(text).not.toContain("Needs action");
    expect(subject).not.toContain("ACTION REQUIRED");
  });
});

/**
 * Serve a listing of `rows` entries, 30 a page, with `count` as the fields that
 * say how many there are. Listing pages from `failFrom` on answer `status`,
 * every detail page `detailStatus`, and `serve` replaces the rows of a page.
 * Returns the offsets the walk asks for.
 */
function stubListing(
  rows: number,
  count: Record<string, unknown>,
  {
    failFrom = Infinity,
    status = 503,
    detailStatus = 200,
    serve = (first: number) =>
      Array.from({ length: Math.min(30, Math.max(0, rows - first)) }, (_, k) => row(first + k)),
  } = {},
): number[] {
  const offsets: number[] = [];
  const answer = (code: number, body: unknown = {}) => ({
    ok: code === 200,
    status: code,
    json: async () => body,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("event-detail")) return answer(detailStatus, { event_date: "" });
      const first = Number(new URL(url).searchParams.get("first") ?? 0);
      offsets.push(first);
      return first >= failFrom ? answer(status) : answer(200, { ...count, data: serve(first) });
    }),
  );
  return offsets;
}

const writtenIds = () =>
  vi
    .mocked(upsertEvents)
    .mock.calls.flatMap(([rows]) => rows)
    .map((e) => e.source_id);

const renderRecorded = () =>
  renderHealthDigest({
    expectedEmptySources: ["activesg"],
    fetchFailures: drainFetchFailures(),
    structureWarnings: drainStructureWarnings(),
  });

// #446: a missing count was read as 0, so the walk stopped after page 1 and
// wrote 30 of 346 events, and the email's subject did not escalate.
describe("scrapeSistic — a listing without a usable total_records", () => {
  it.each([
    ["is missing", { totalRecords: 346 }],
    ["is not a number", { total_records: null }],
    // 30 rows on the page say the count is wrong, not that the listing is empty.
    ["says 0 over a full page", { total_records: 0 }],
    ["is below the rows page 1 holds", { total_records: 29 }],
  ])("reads every page and names the field when it %s", async (_, count) => {
    const offsets = stubListing(346, count);

    expect((await scrapeSistic()).found).toBe(346);

    expect(writtenIds()).toEqual(Array.from({ length: 346 }, (_, i) => `e${i}`));
    expect(offsets.at(-1)).toBe(360); // page 12 is short; the empty page 13 is the end
    const { subject, text } = await renderRecorded();
    expect(text).toContain("⛔ Needs action (1):\n  - sistic: the page loaded, but the parser");
    expect(text).toMatch(/no usable total_records/);
    expect(text).toContain(Object.keys(count)[0]); // the name upstream uses now
    expect(text).toContain("Parser structure changed");
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  it("takes an empty page after a full one as the end of the listing", async () => {
    const offsets = stubListing(60, {});

    expect((await scrapeSistic()).found).toBe(60);

    expect(offsets).toEqual([0, 30, 60]);
    const { text } = await renderRecorded();
    expect(text).toContain("⛔ Needs action (1):");
    expect(text).not.toContain("came back empty");
  });

  it("reports the truncation when MAX_PAGES stops the walk", async () => {
    stubListing(2000, {});

    expect((await scrapeSistic()).found).toBe(1200);

    const { subject, text } = await renderRecorded();
    expect(text).toContain("⛔ Needs action (2):");
    expect(text).toMatch(
      /our own fetch cap stopped the read early \(MAX_PAGES stops the listing walk at 1200 events/,
    );
    expect(text).toContain("Listing truncated");
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  it("reports no truncation when an empty page ends the listing inside the cap", async () => {
    stubListing(1170, {});

    expect((await scrapeSistic()).found).toBe(1170);

    const { text } = await renderRecorded();
    expect(text).toContain("⛔ Needs action (1):");
    expect(text).not.toContain("MAX_PAGES");
  });

  // A page can be short with more behind it: page 3 lost one row here.
  it("reads past a short page in the middle of the listing", async () => {
    const all = Array.from({ length: 346 }, (_, i) => row(i));
    stubListing(346, {}, { serve: (first) => all.slice(first, first + (first === 60 ? 29 : 30)) });

    expect((await scrapeSistic()).found).toBe(345);
  });

  it("stops when a page brings no new event, as from an API that ignores the page", async () => {
    const offsets = stubListing(
      346,
      {},
      { serve: () => Array.from({ length: 30 }, (_, k) => row(k)) },
    );

    expect((await scrapeSistic()).found).toBe(30);

    expect(offsets).toEqual([0, 30]);
    const { text } = await renderRecorded();
    expect(text).toContain("⛔ Needs action (1):");
    expect(text).not.toContain("MAX_PAGES");
  });

  // An error body with status 200 ends the walk at page 1.
  it("does not say that it read on when page 1 has no rows either", async () => {
    const offsets = stubListing(0, { error: "maintenance" });

    expect((await scrapeSistic()).found).toBe(0);

    expect(offsets).toEqual([0]);
    const { subject, text } = await renderRecorded();
    expect(text).toMatch(/⛔ Needs action \(1\):\n  - sistic: .*no usable total_records/);
    expect(text).toContain("over 0 rows; fields: error, data");
    expect(text).not.toContain("reads on");
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  it("trusts a total of 0 when the page is empty too", async () => {
    const offsets = stubListing(0, { total_records: 0 });

    expect((await scrapeSistic()).found).toBe(0);

    expect(offsets).toEqual([0]);
    expect(drainStructureWarnings()).toEqual([]);
  });
});

/**
 * 2026-12-24: SISTIC sorts by start date and breaks ties differently from one
 * request to the next. At `first=210` the last row of the page before came
 * again and pushed `life0227` (This Life of Mine, on sale) out of the walk.
 * 290 rows, 289 events: its stored row stopped updating and the digest said the
 * listing had dropped it. `first=195` returned it.
 */
describe("scrapeSistic — an event hidden by a repeated row", () => {
  function listing(total: number, hiddenAt: number, offsets: number[]) {
    return vi.fn().mockImplementation((url: string) => {
      if (url.includes("event-detail")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
      }
      const first = Number(new URL(url).searchParams.get("first") ?? 0);
      offsets.push(first);
      const data = Array.from({ length: Math.min(30, Math.max(0, total - first)) }, (_, k) =>
        // A page that STARTS at the tie repeats the row before it.
        row(k === 0 && first === hiddenAt ? first - 1 : first + k),
      );
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ total_records: total, data }),
      });
    });
  }

  it("is read again across the page boundary", async () => {
    const offsets: number[] = [];
    vi.stubGlobal("fetch", listing(80, 30, offsets));
    expect((await scrapeSistic()).found).toBe(80);
    expect(offsets).toEqual([0, 30, 60, 15]);
  });

  it("costs no request when nothing is missing", async () => {
    const offsets: number[] = [];
    vi.stubGlobal("fetch", listing(80, -1, offsets));
    expect((await scrapeSistic()).found).toBe(80);
    expect(offsets).toEqual([0, 30, 60]);
  });
});
