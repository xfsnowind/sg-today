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
import { drainStructureWarnings } from "../../src/lib/structure-warnings.js";
import { renderHealthDigest } from "../lib/render-digest.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** `n` listing rows that all start at SGT midnight, so each one wants a detail fetch. */
function midnightRows(n: number) {
  const inserts = Array.from({ length: n }, (_, i) => ({
    title: `Event ${i}`,
    start_time: "2026-04-05T16:00:00.000Z",
    category: ["music"],
    is_free: false,
    source: "sistic",
    source_id: `e${i}`,
  }));
  return { inserts, aliasMap: new Map(inserts.map((e, i) => [e.source_id, i])) };
}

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
