import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { buildExtractionReport } from "../../src/lib/health/extraction-report.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { renderHealthDigest } from "./render-digest.js";

const NOW = "2026-04-13T10:30:00.000Z";
const RUN_STARTED = "2026-04-13T00:00:00Z";

/** The rows this run wrote for `source`: stamped after the run started. */
function seed(source: string, rows: Record<string, unknown>[]): void {
  db.reset({
    events: rows.map((r) => ({ source, updated_at: "2026-04-13T00:05:00Z", ...r })),
  });
}

/** `n` well-read rows, with ids that sort in the order of their number. */
function rowsNumbered(n: number): Record<string, unknown>[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `row-${String(i).padStart(4, "0")}`,
    title: `Event ${i}`,
    source_url: null,
    raw_date_text: "13 Apr 2026, 8pm",
    start_time: "2026-04-13T12:00:00.000Z",
    review_status: null,
  }));
}

function emptyReport(source: string) {
  return {
    generated_at: NOW,
    source,
    total: 0,
    ok: 0,
    midnight_utc: 0,
    needs_review: 0,
    failed_events: [],
  };
}

/**
 * A query builder that takes any chain of calls and answers `response` when
 * awaited. For the one answer the fake never gives: `data: null` with no
 * error, which PostgREST does not send for a select.
 */
function answering(response: { data: null; error: null }): unknown {
  const chain: unknown = new Proxy(() => chain, {
    get: (_target, prop) =>
      prop === "then" ? (resolve: (v: unknown) => void) => resolve(response) : () => chain,
  });
  return chain;
}

describe("buildExtractionReport", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
    db.reset();
    resetStructureWarnings();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns empty report when no events found", async () => {
    const report = await buildExtractionReport("sistic", RUN_STARTED);

    expect(report).toEqual(emptyReport("sistic"));
  });

  it("returns empty report when data is null", async () => {
    vi.spyOn(db.client, "from").mockReturnValue(
      answering({ data: null, error: null }) as ReturnType<typeof db.client.from>,
    );

    const report = await buildExtractionReport("sistic", RUN_STARTED);

    expect(report).toEqual(emptyReport("sistic"));
  });

  // #699: it answered with a report of zeros, which reads like a run that wrote
  // nothing, and only the run log knew better.
  it.each([
    ["the first page", 1, { error: { message: "connection failed" } }, "connection failed"],
    ["the second page", 2, { error: { message: "" }, status: 502 }, "HTTP 502"],
  ])(
    "has no report when %s of the read fails, and the digest says so",
    async (_, n, fault, why) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      seed("sistic", rowsNumbered(1005));
      let reads = 0;
      db.fault = () => (++reads === n ? fault : undefined);

      expect(await buildExtractionReport("sistic", RUN_STARTED)).toBeNull();

      const warnings = drainStructureWarnings();
      expect(warnings).toEqual([
        {
          source: "sistic",
          selector: "extraction report events read",
          detail:
            "the events of this run could not be read back — it is stored without a quality report",
          sample: why,
          kind: "database",
          count: 1,
        },
      ]);
      const { text } = await renderHealthDigest({ structureWarnings: warnings });
      expect(text).toContain("database step failed: sistic");
    },
  );

  // PostgREST answers with 1,000 rows at most, whatever is asked for (#699).
  it("counts every row of a run that wrote more than 1,000", async () => {
    const rows = rowsNumbered(1005);
    rows[1004].review_status = "needs_review";
    seed("esplanade", rows);

    const report = await buildExtractionReport("esplanade", RUN_STARTED);

    expect(report).toMatchObject({ total: 1005, ok: 1004, needs_review: 1 });
    expect(report?.failed_events.map((e) => e.id)).toEqual(["row-1004"]);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("classifies needs_review events correctly", async () => {
    seed("sistic", [
      {
        id: "1",
        title: "Jazz Night",
        source_url: "https://example.com/jazz",
        raw_date_text: "Every Friday",
        start_time: "2026-04-13T20:00:00.000Z",
        review_status: "needs_review",
      },
    ]);

    const report = await buildExtractionReport("sistic", RUN_STARTED);

    expect(report).toEqual({
      generated_at: NOW,
      source: "sistic",
      total: 1,
      ok: 0,
      midnight_utc: 0,
      needs_review: 1,
      failed_events: [
        {
          id: "1",
          title: "Jazz Night",
          source_url: "https://example.com/jazz",
          raw_date_text: "Every Friday",
          start_time: "2026-04-13T20:00:00.000Z",
          review_status: "needs_review",
          issue: "needs_review",
        },
      ],
    });
  });

  // A date-only row is stored at SGT midnight, and PostgREST returns a
  // timestamptz as `+00:00`: SGT 2026-04-10 00:00 reads back as
  // `2026-04-09T16:00:00+00:00`.
  // The row is counted but not listed: the admin "Run AI Fix" and "Run AI
  // Audit" routes send every listed row to DeepSeek and rewrite its dates.
  it("counts a date-only (SGT midnight) row with raw_date_text without listing it", async () => {
    seed("natgallery", [
      {
        id: "2",
        title: "Art Exhibition",
        source_url: "https://example.com/art",
        raw_date_text: "10 Apr - 20 Apr 2026",
        start_time: "2026-04-09T16:00:00+00:00",
        review_status: null,
      },
    ]);

    const report = await buildExtractionReport("natgallery", RUN_STARTED);

    expect(report).toEqual({
      ...emptyReport("natgallery"),
      total: 1,
      midnight_utc: 1,
    });
  });

  // The admin AI fix writes a date-only answer back at SGT midnight with
  // review_status "auto_resolved". Listing it again would re-bill DeepSeek
  // for the same answer on every click.
  it("does not list an auto_resolved date-only row", async () => {
    seed("natgallery", [
      {
        id: "7",
        title: "Resolved Exhibition",
        source_url: null,
        raw_date_text: "10 Apr - 20 Apr 2026",
        start_time: "2026-04-09T16:00:00+00:00",
        review_status: "auto_resolved",
      },
    ]);

    const report = await buildExtractionReport("natgallery", RUN_STARTED);

    expect(report).toEqual({
      ...emptyReport("natgallery"),
      total: 1,
      midnight_utc: 1,
    });
  });

  it("classifies a date-only (SGT midnight) row without raw_date_text as ok", async () => {
    seed("visitsg", [
      {
        id: "3",
        title: "All Day Event",
        source_url: "https://example.com/allday",
        raw_date_text: null,
        start_time: "2026-04-09T16:00:00+00:00",
        review_status: null,
      },
    ]);

    const report = await buildExtractionReport("visitsg", RUN_STARTED);

    expect(report).toEqual({
      ...emptyReport("visitsg"),
      total: 1,
      ok: 1,
      midnight_utc: 1,
    });
  });

  // UTC midnight is 08:00 SGT, a real start time. The old check counted
  // exactly this instant as date only.
  it("classifies a UTC-midnight start (08:00 SGT) as ok", async () => {
    seed("nparks", [
      {
        id: "6",
        title: "Morning Walk",
        source_url: null,
        raw_date_text: "10 Apr 2026, 8am",
        start_time: "2026-04-10T00:00:00.000Z",
        review_status: null,
      },
    ]);

    const report = await buildExtractionReport("nparks", RUN_STARTED);

    expect(report).toEqual({ ...emptyReport("nparks"), total: 1, ok: 1 });
  });

  it("classifies events with proper times as ok", async () => {
    seed("sistic", [
      {
        id: "4",
        title: "Concert",
        source_url: "https://example.com/concert",
        raw_date_text: "13 Apr 2026, 8pm",
        start_time: "2026-04-13T12:00:00.000Z",
        review_status: null,
      },
    ]);

    const report = await buildExtractionReport("sistic", RUN_STARTED);

    expect(report).toEqual({ ...emptyReport("sistic"), total: 1, ok: 1 });
  });

  it("handles a mixed set of events", async () => {
    seed("esplanade", [
      {
        id: "1",
        title: "Needs Review Event",
        source_url: null,
        raw_date_text: "TBD",
        start_time: "2026-04-13T00:00:00.000Z",
        review_status: "needs_review",
      },
      {
        id: "2",
        title: "Date only with text",
        source_url: null,
        raw_date_text: "April 2026",
        start_time: "2026-03-31T16:00:00+00:00",
        review_status: null,
      },
      {
        id: "3",
        title: "Date only no text",
        source_url: null,
        raw_date_text: null,
        start_time: "2026-03-31T16:00:00+00:00",
        review_status: null,
      },
      {
        id: "4",
        title: "Good Event",
        source_url: null,
        raw_date_text: "13 Apr 8pm",
        start_time: "2026-04-13T12:00:00.000Z",
        review_status: null,
      },
      {
        id: "5",
        title: "Auto Resolved",
        source_url: null,
        raw_date_text: "14 Apr 9pm",
        start_time: "2026-04-14T13:00:00.000Z",
        review_status: "auto_resolved",
      },
    ]);

    const report = await buildExtractionReport("esplanade", RUN_STARTED);

    // ok = good event + date-only-no-text + auto_resolved = 3.
    // Only the needs_review row is listed; date-only rows are counted above.
    expect(report).toEqual({
      generated_at: NOW,
      source: "esplanade",
      total: 5,
      ok: 3,
      midnight_utc: 2,
      needs_review: 1,
      failed_events: [
        {
          id: "1",
          title: "Needs Review Event",
          source_url: null,
          raw_date_text: "TBD",
          start_time: "2026-04-13T00:00:00.000Z",
          review_status: "needs_review",
          issue: "needs_review",
        },
      ],
    });
  });

  it("reads only this source's rows updated since the run started", async () => {
    const flagged = { source_url: null, raw_date_text: "TBD", review_status: "needs_review" };
    db.reset({
      events: [
        // This run: updated at the start instant (inclusive) and after it.
        { id: "at-start", source: "onepa", updated_at: "2026-04-13T10:00:00Z", ...flagged },
        { id: "during", source: "onepa", updated_at: "2026-04-13T10:20:00Z", ...flagged },
        // An earlier run's row, and another source's row from this run.
        { id: "earlier", source: "onepa", updated_at: "2026-04-13T09:59:59Z", ...flagged },
        { id: "other", source: "sistic", updated_at: "2026-04-13T10:20:00Z", ...flagged },
      ].map((r) => ({ title: r.id, start_time: "2026-04-13T12:00:00.000Z", ...r })),
    });

    const report = await buildExtractionReport("onepa", "2026-04-13T10:00:00Z");

    expect(report?.total).toBe(2);
    expect(report?.failed_events.map((e) => e.id)).toEqual(["at-start", "during"]);
  });
});
