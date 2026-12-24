import { describe, it, expect, vi, beforeEach } from "vitest";

const mockInsertChain = {
  select: vi.fn().mockReturnThis(),
  single: vi.fn().mockResolvedValue({ data: { id: "run-1" }, error: null }),
};
const mockUpdateChain = {
  eq: vi.fn().mockResolvedValue({ data: null, error: null }),
};

vi.mock("../src/lib/store/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockImplementation(() => ({
      insert: vi.fn().mockReturnValue(mockInsertChain),
      update: vi.fn().mockReturnValue(mockUpdateChain),
    })),
  },
}));

vi.mock("../src/lib/health/extraction-report.js", () => ({
  buildExtractionReport: vi.fn().mockResolvedValue({
    generated_at: "2026-04-13T00:00:00Z",
    source: "test-source",
    total: 5,
    ok: 4,
    midnight_utc: 1,
    needs_review: 0,
    failed_events: [],
  }),
}));

import { runScraper } from "../src/runner.js";
import { UpsertEventsError } from "../src/lib/store/upsert-error.js";
import { supabase } from "../src/lib/store/supabase.js";
import { buildExtractionReport } from "../src/lib/health/extraction-report.js";

describe("runScraper", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInsertChain.single.mockResolvedValue({ data: { id: "run-1" }, error: null });
    mockUpdateChain.eq.mockResolvedValue({ data: null, error: null });
  });

  it("inserts a scraper_runs record with status running", async () => {
    const fn = vi.fn().mockResolvedValue({ found: 10, created: 5, updated: 5 });

    await runScraper("sistic", fn);

    expect(supabase.from).toHaveBeenCalledWith("scraper_runs");
    // The first call to from("scraper_runs") is for insert
    const firstFromCall = (supabase.from as ReturnType<typeof vi.fn>).mock.results[0].value;
    expect(firstFromCall.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "sistic",
        status: "running",
      }),
    );
  });

  it("runs the scraper function and updates run as success", async () => {
    const fn = vi.fn().mockResolvedValue({ found: 10, created: 3, updated: 7 });

    await runScraper("esplanade", fn);

    expect(fn).toHaveBeenCalledOnce();

    // Should update scraper_runs with success
    const updateCalls = (supabase.from as ReturnType<typeof vi.fn>).mock.results;
    // Second from() call is the update
    const updateFromResult = updateCalls[1].value;
    expect(updateFromResult.update).toHaveBeenCalledWith(
      expect.objectContaining({
        events_found: 10,
        events_created: 3,
        events_updated: 7,
        status: "success",
      }),
    );
    expect(mockUpdateChain.eq).toHaveBeenCalledWith("id", "run-1");
  });

  it("builds extraction report after successful run", async () => {
    const fn = vi.fn().mockResolvedValue({ found: 5, created: 2, updated: 3 });

    await runScraper("onepa", fn);

    expect(buildExtractionReport).toHaveBeenCalledWith("onepa", expect.any(String));
  });

  it("includes extraction report in success update", async () => {
    const mockReport = {
      generated_at: "2026-04-13T00:00:00Z",
      source: "nlb",
      total: 3,
      ok: 2,
      midnight_utc: 1,
      needs_review: 0,
      failed_events: [{ id: "1", title: "Test", issue: "midnight_utc" }],
    };
    (buildExtractionReport as ReturnType<typeof vi.fn>).mockResolvedValue(mockReport);

    const fn = vi.fn().mockResolvedValue({ found: 3, created: 1, updated: 2 });
    await runScraper("nlb", fn);

    const updateCalls = (supabase.from as ReturnType<typeof vi.fn>).mock.results;
    const updateFromResult = updateCalls[1].value;
    expect(updateFromResult.update).toHaveBeenCalledWith(
      expect.objectContaining({
        extraction_report: mockReport,
      }),
    );
  });

  // The scrape itself went well, and the digest has the failed read (#699).
  it("stores a good run without a report when its events could not be read back", async () => {
    vi.mocked(buildExtractionReport).mockResolvedValueOnce(null);

    const outcome = await runScraper("nlb", async () => ({ found: 3, created: 1, updated: 2 }));

    expect(outcome).toMatchObject({ status: "success", found: 3 });
    const update = vi.mocked(supabase.from).mock.results[1].value.update;
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "success", events_found: 3, extraction_report: null }),
    );
  });

  it("handles scraper function failure and records error", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Timeout fetching page"));

    await runScraper("sportshub", fn);

    // Should update with failed status
    const updateCalls = (supabase.from as ReturnType<typeof vi.fn>).mock.results;
    const updateFromResult = updateCalls[1].value;
    expect(updateFromResult.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        error_message: "Timeout fetching page",
      }),
    );
    expect(mockUpdateChain.eq).toHaveBeenCalledWith("id", "run-1");
  });

  // 2026-11-05/06: meetup fetched 93 events, upsertEvents threw ("invalid input
  // syntax for type json"), and the failed row read `events_found: 0` — which
  // looks like an empty listing, not a lost batch of 93. The fetched count
  // must survive the failure.
  it("records the fetched count on a failed run when the upsert threw", async () => {
    const fn = vi
      .fn()
      .mockRejectedValue(
        new UpsertEventsError("upsertEvents failed: invalid input syntax for type json", 93),
      );

    const summary = await runScraper("meetup", fn);

    const updateFromResult = (supabase.from as ReturnType<typeof vi.fn>).mock.results[1].value;
    expect(updateFromResult.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        error_message: "upsertEvents failed: invalid input syntax for type json",
        events_found: 93,
      }),
    );
    expect(summary).toMatchObject({ source: "meetup", status: "failed" });
  });

  // #186 — the upsert goes out one request per key set, so a failed batch can
  // still have written some rows. The failed run says how many.
  it("records the rows a failed upsert still wrote", async () => {
    const fn = vi.fn().mockRejectedValue(
      new UpsertEventsError("upsertEvents failed: x (3 of 5 rows written)", 5, {
        created: 1,
        updated: 2,
      }),
    );

    await runScraper("eventbrite", fn);

    const updateFromResult = (supabase.from as ReturnType<typeof vi.fn>).mock.results[1].value;
    expect(updateFromResult.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        events_found: 5,
        events_created: 1,
        events_updated: 2,
      }),
    );
  });

  it("leaves events_found unset on a failure that carries no fetched count", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Timeout fetching page"));

    await runScraper("sportshub", fn);

    const updateFromResult = (supabase.from as ReturnType<typeof vi.fn>).mock.results[1].value;
    const patch = updateFromResult.update.mock.calls[0][0] as Record<string, unknown>;
    expect(patch).not.toHaveProperty("events_found");
  });

  it("handles non-Error throws gracefully", async () => {
    const fn = vi.fn().mockRejectedValue("string error");

    await runScraper("mandai", fn);

    const updateCalls = (supabase.from as ReturnType<typeof vi.fn>).mock.results;
    const updateFromResult = updateCalls[1].value;
    expect(updateFromResult.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        error_message: "string error",
      }),
    );
  });

  it("does not update run if insert returned no data", async () => {
    mockInsertChain.single.mockResolvedValue({ data: null, error: null });

    const fn = vi.fn().mockResolvedValue({ found: 5, created: 2, updated: 3 });
    await runScraper("visitsg", fn);

    // fn still executes
    expect(fn).toHaveBeenCalledOnce();
    // buildExtractionReport is still called
    expect(buildExtractionReport).toHaveBeenCalled();

    // from() is called only once for the insert, no update call
    expect(supabase.from).toHaveBeenCalledTimes(1);
  });

  it("returns a failed summary (not a rejection) when the scraper_runs insert itself throws (M3)", async () => {
    // A transport-level failure of the insert (DNS/connection) rejects the
    // promise rather than returning {error}. runScraper must catch it and still
    // resolve to {status:"failed"} so the orchestrator's summarize() keeps the
    // source in the digest health section instead of silently dropping it.
    mockInsertChain.single.mockRejectedValueOnce(new Error("DNS resolution failed"));
    const fn = vi.fn().mockResolvedValue({ found: 5, created: 2, updated: 3 });

    const summary = await runScraper("nparks", fn);

    expect(summary).toEqual({ source: "nparks", status: "failed", found: 0 });
    // fn never ran (insert failed first), and the source is reported failed.
    expect(fn).not.toHaveBeenCalled();
  });

  // SRUN-12 (#156). supabase-js resolves a failed request with `{ error }`, and nobody
  // read it: the row was missing, or said "running" for ever, and the digest did not
  // know. `zero-streaks.ts` counts only finished rows, so that day was lost as well.
  describe("a scraper_runs write that fails", () => {
    const refused = { data: null, error: { message: "permission denied" }, status: 403 };
    const found5 = async () => ({ found: 5, created: 2, updated: 3 });
    const siteDown = async () => {
      throw new Error("site down");
    };

    it("is named in the outcome when the insert fails, and the source still runs", async () => {
      mockInsertChain.single.mockResolvedValue(refused);

      expect(await runScraper("nlb", found5)).toEqual({
        source: "nlb",
        status: "success",
        found: 5,
        notRecorded: "insert failed: permission denied",
      });
    });

    it("is named when the update after a good run fails, which stays a success", async () => {
      mockUpdateChain.eq.mockResolvedValue(refused);

      expect(await runScraper("nlb", found5)).toEqual({
        source: "nlb",
        status: "success",
        found: 5,
        notRecorded: "update failed: permission denied",
      });
    });

    it("is named when the update after a failed run fails", async () => {
      mockUpdateChain.eq.mockResolvedValue(refused);

      expect(await runScraper("nlb", siteDown)).toEqual({
        source: "nlb",
        status: "failed",
        found: 0,
        notRecorded: "update failed: permission denied",
      });
    });

    // A gateway's 502 has no body, and postgrest-js then gives an empty message.
    it("is named by its HTTP status when the answer has no message", async () => {
      mockInsertChain.single.mockResolvedValue({ data: null, error: { message: "" }, status: 502 });

      expect(await runScraper("nlb", siteDown)).toMatchObject({
        status: "failed",
        notRecorded: "insert failed: HTTP 502",
      });
    });

    it("is logged as an error, for a run without a digest (--source, the audit)", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      mockUpdateChain.eq.mockResolvedValue(refused);

      await runScraper("nlb", found5);

      expect(logged.mock.calls).toEqual([["[nlb] scraper_runs update failed: permission denied"]]);
      logged.mockRestore();
    });

    it("is not named when both writes land", async () => {
      expect((await runScraper("nlb", found5)).notRecorded).toBeUndefined();
      expect((await runScraper("nlb", siteDown)).notRecorded).toBeUndefined();
    });
  });

  it("does not update run on failure if insert returned no data", async () => {
    mockInsertChain.single.mockResolvedValue({ data: null, error: null });

    const fn = vi.fn().mockRejectedValue(new Error("boom"));
    await runScraper("gbtb", fn);

    // from() called once for the insert, no update
    expect(supabase.from).toHaveBeenCalledTimes(1);
  });

  it("accumulates result.found into the autofix-buffer's totalProcessed counter", async () => {
    const { resetAutoFixBuffer, getAutoFixSnapshot } =
      await import("../src/lib/autofix/autofix-buffer.js");
    resetAutoFixBuffer();

    await runScraper(
      "eventbrite",
      vi.fn().mockResolvedValue({ found: 132, created: 12, updated: 4 }),
    );
    await runScraper("sistic", vi.fn().mockResolvedValue({ found: 323, created: 8, updated: 50 }));

    expect(getAutoFixSnapshot().totalProcessed).toBe(455);
  });

  it("does NOT increment totalProcessed when the scraper throws", async () => {
    const { resetAutoFixBuffer, getAutoFixSnapshot } =
      await import("../src/lib/autofix/autofix-buffer.js");
    resetAutoFixBuffer();

    await runScraper("gbtb", vi.fn().mockRejectedValue(new Error("scraper crash")));

    expect(getAutoFixSnapshot().totalProcessed).toBe(0);
  });
});
