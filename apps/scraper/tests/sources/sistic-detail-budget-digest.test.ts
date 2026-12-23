/**
 * The SISTIC detail-fetch budget is a ceiling that reports success: past it,
 * events keep their listing time and the run still says "ok". So hitting it
 * must reach the digest email, not just stdout (CLAUDE.md: scraper failures
 * must never be silent).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

// sistic.ts pulls in the persistence layer at import time; enrichWithDetailTimes needs none of it.
vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));

import { enrichWithDetailTimes, MAX_DETAIL_FETCHES } from "../../src/sources/sistic.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/structure-warnings.js";
import { renderHealthDigest } from "../lib/render-digest.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetStructureWarnings();
});

/** Midnight on 6 Apr SGT: the listing gave no time, so the row wants a detail fetch. */
const NO_TIME = "2026-04-05T16:00:00.000Z";
/** The listing gave the time, so the row needs no detail fetch for it. */
const TIMED = "2026-04-06T19:30:00+08:00";

/** One listing row per start time, in listing order, with ids `e0`, `e1`, ... */
function listingRows(starts: string[]) {
  const inserts = starts.map((start_time, i) => ({
    title: `Event ${i}`,
    start_time,
    category: ["music"],
    is_free: false,
    source: "sistic",
    source_id: `e${i}`,
  }));
  return { inserts, aliasMap: new Map(inserts.map((e, i) => [e.source_id, i])) };
}

const midnightRows = (n: number) => listingRows(Array<string>(n).fill(NO_TIME));

/** Every detail request answers with an 8pm show on the listing's day. */
function stubDetail() {
  const detail = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ event_date: "Mon, 6 Apr 2026, 8pm" }),
  });
  vi.stubGlobal("fetch", detail);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  return detail;
}
const FROM_DETAIL = "2026-04-06T20:00:00+08:00";

const renderRecorded = () =>
  renderHealthDigest({
    expectedEmptySources: ["activesg"],
    structureWarnings: drainStructureWarnings(),
  });

describe("SISTIC detail budget", () => {
  it("puts the skipped count in the digest and escalates its subject", async () => {
    const detail = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    vi.stubGlobal("fetch", detail);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    drainStructureWarnings();

    const { inserts, aliasMap } = midnightRows(MAX_DETAIL_FETCHES + 7);
    await enrichWithDetailTimes(inserts as never, aliasMap);

    expect(detail).toHaveBeenCalledTimes(MAX_DETAIL_FETCHES);
    const { subject, text } = await renderHealthDigest({
      structureWarnings: drainStructureWarnings(),
    });
    expect(text).toContain(
      `  - sistic: detail budget exhausted at ${MAX_DETAIL_FETCHES} — 7 events skipped this run\n` +
        "      expected: detailFetchBudget\n" +
        "      at: https://cms.sistic.com.sg/sistic/docroot/api/event-detail",
    );
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  // Our own cap stopped the read; the detail pages parsed fine. Filed as a
  // parser break, the digest sent the operator to the selectors (#340).
  it("tells the operator to raise the cap, not to fix the parser", async () => {
    stubDetail();
    const { inserts, aliasMap } = midnightRows(MAX_DETAIL_FETCHES + 7);
    await enrichWithDetailTimes(inserts as never, aliasMap);

    const { subject, text } = await renderRecorded();
    expect(text).toContain("Health:   ⛔ listing truncated by our fetch budget: sistic");
    expect(text).toContain(
      "⛔ Needs action (1):\n" +
        "  - sistic: our own fetch cap stopped the read early " +
        `(detail budget exhausted at ${MAX_DETAIL_FETCHES} — 7 events skipped this run).\n` +
        "    → Raise the cap or narrow the candidates.\n",
    );
    expect(text).toContain("Listing truncated");
    expect(text).not.toContain("Parser structure changed");
    expect(text).not.toContain("UPDATE the selectors");
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  // A row past the cap that wants no fetch lost nothing (#341).
  it("raises no alarm when every row that wanted a detail got one", async () => {
    const detail = stubDetail();
    const { inserts, aliasMap } = listingRows([
      ...Array<string>(MAX_DETAIL_FETCHES).fill(NO_TIME),
      ...Array<string>(5).fill(TIMED),
    ]);
    await enrichWithDetailTimes(inserts as never, aliasMap);

    expect(detail).toHaveBeenCalledTimes(MAX_DETAIL_FETCHES);
    expect(new Set(inserts.slice(0, MAX_DETAIL_FETCHES).map((e) => e.start_time))).toEqual(
      new Set([FROM_DETAIL]),
    );
    expect(inserts.slice(MAX_DETAIL_FETCHES).map((e) => e.start_time)).toEqual(
      Array(5).fill(TIMED),
    );
    const { subject, text } = await renderRecorded();
    expect(text).not.toContain("sistic");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it("counts only the rows past the cap that wanted a detail, for a start or a release time", async () => {
    const detail = stubDetail();
    const { inserts, aliasMap } = listingRows([
      ...Array<string>(MAX_DETAIL_FETCHES).fill(NO_TIME),
      ...Array<string>(5).fill(TIMED), // release time stored: nothing to fetch
      ...Array<string>(3).fill(NO_TIME),
      ...Array<string>(2).fill(TIMED), // release time never captured
    ]);
    const releaseKnown = new Set(inserts.slice(0, MAX_DETAIL_FETCHES + 8).map((e) => e.source_id));
    await enrichWithDetailTimes(inserts as never, aliasMap, undefined, undefined, releaseKnown);

    expect(detail).toHaveBeenCalledTimes(MAX_DETAIL_FETCHES);
    // The skipped rows are written with the listing's own time.
    expect(inserts.slice(MAX_DETAIL_FETCHES).map((e) => e.start_time)).toEqual([
      ...Array<string>(5).fill(TIMED),
      ...Array<string>(3).fill(NO_TIME),
      ...Array<string>(2).fill(TIMED),
    ]);
    const { subject, text } = await renderRecorded();
    expect(text).toContain(
      `detail budget exhausted at ${MAX_DETAIL_FETCHES} — 5 events skipped this run`,
    );
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  it("says nothing when every event fits the budget", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) }),
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
    drainStructureWarnings();

    const { inserts, aliasMap } = midnightRows(3);
    await enrichWithDetailTimes(inserts as never, aliasMap);

    expect(drainStructureWarnings()).toEqual([]);
  });
});
