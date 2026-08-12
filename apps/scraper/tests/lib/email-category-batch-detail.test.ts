/**
 * The digest must name the events inside a category batch.
 *
 * The DeepSeek charge for a category correction is per BATCH (up to 20 events in
 * one call spanning several sources), so `recordCallDetail` logs ONE row under
 * the synthetic `category-batch` source with an "N events" label. That keeps the
 * cost accounting honest, but it means the digest never said WHICH events were
 * sent:
 *
 *     - category-batch  "1 event"  category  → resolved  897 tok
 *
 * An operator reading that cannot tell whether the batch was a genuine
 * mis-categorisation worth paying for, or the same event being re-sent every run
 * because its answer never got cached — which is exactly the repeat-billing class
 * of bug that hid 247 of 278 uncached suspicious events. The titles are the only
 * thing that distinguishes those two, and they are already in hand at the call
 * site.
 *
 * Rendered as a separate section at the BOTTOM rather than inline in "Calls by
 * event": that table is one line per call by design, and 20 titles would break
 * its column alignment.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScrapeDigest } from "../../src/lib/email.js";
import type { DeepSeekStats } from "../../src/lib/deepseek-stats.js";

describe("digest category-batch event detail", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.ADMIN_EMAIL = "admin@example.com";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.RESEND_API_KEY;
    delete process.env.ADMIN_EMAIL;
  });

  function statsWith(calls: DeepSeekStats["calls"]): DeepSeekStats {
    return {
      date_calls_by_source: {},
      date_cache_hits_by_source: {},
      category_batches: 1,
      category_events: 1,
      category_cache_hits_by_source: {},
      price_calls_by_source: {},
      total_api_calls: calls?.length ?? 0,
      calls,
    };
  }

  /** Sends the digest through a stubbed Resend fetch and returns the body text. */
  async function bodyFor(deepseek: DeepSeekStats): Promise<string> {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, text: async () => "{}" });
    vi.stubGlobal("fetch", mockFetch);

    const digest: ScrapeDigest = {
      totalProcessed: 50,
      // Non-empty so the digest actually sends (it skips when nothing happened).
      date: {
        autoResolved: [
          { title: "Jazz Night", source: "sistic", time: "2026-05-01T20:00:00+08:00" },
        ],
        needsReview: [],
        rulesSaved: 0,
      },
      category: { fixed: [], rulesSaved: 0 },
      price: { fixed: [], rulesSaved: 0 },
      ruleSaveFailures: [],
      deepseek,
    };

    const { sendScrapeDigest } = await import("../../src/lib/email.js");
    await sendScrapeDigest(digest);

    expect(mockFetch).toHaveBeenCalled();
    const init = mockFetch.mock.calls[0][1] as RequestInit;
    return JSON.parse(init.body as string).text as string;
  }

  it("lists the titles of the events in a category batch", async () => {
    const body = await bodyFor(
      statsWith([
        {
          source: "category-batch",
          kind: "category",
          title: "3 events",
          outcome: "resolved",
          usage: { prompt: 575, completion: 322, total: 897 },
          batch_titles: [
            "Chinatown Heritage Night Walk",
            "Toastmasters Public Speaking",
            "Sunset Yoga at the Bay",
          ],
        },
      ]),
    );

    expect(body).toContain("Chinatown Heritage Night Walk");
    expect(body).toContain("Toastmasters Public Speaking");
    expect(body).toContain("Sunset Yoga at the Bay");
  });

  it("renders the detail BELOW the calls table", async () => {
    const body = await bodyFor(
      statsWith([
        {
          source: "category-batch",
          kind: "category",
          title: "1 event",
          outcome: "resolved",
          usage: { prompt: 575, completion: 322, total: 897 },
          batch_titles: ["Chinatown Heritage Night Walk"],
        },
      ]),
    );
    // The per-call table stays the compact one-row-per-call summary; the
    // expansion goes after it so column alignment is untouched.
    expect(body.indexOf("Calls by event")).toBeLessThan(
      body.indexOf("Chinatown Heritage Night Walk"),
    );
  });

  it("attributes each event to its source, since a batch mixes them", async () => {
    // The whole reason the call row uses a synthetic source is that one batch
    // spans sources. Without a per-event source the list cannot tell an operator
    // which scraper to go fix.
    const body = await bodyFor(
      statsWith([
        {
          source: "category-batch",
          kind: "category",
          title: "2 events",
          outcome: "resolved",
          batch_titles: ["Night Walk", "Public Speaking"],
          batch_sources: ["visitsg", "meetup"],
        },
      ]),
    );
    expect(body).toMatch(/visitsg/);
    expect(body).toMatch(/meetup/);
  });

  it("says nothing at all when no batch titles were recorded", async () => {
    // Legacy stats snapshots and date/price calls carry no batch_titles; the
    // section must not render an empty header.
    const body = await bodyFor(
      statsWith([
        {
          source: "sistic",
          kind: "date",
          title: "Some Concert",
          outcome: "resolved",
          usage: { prompt: 100, completion: 50, total: 150 },
        },
      ]),
    );
    expect(body).not.toMatch(/category batch/i);
  });

  it("groups by batch when several batches ran", async () => {
    // Two batches of the same size are otherwise indistinguishable in the call
    // table, and knowing which events shared a call is what shows whether the
    // two-lane split (short vs long anchors) is partitioning as intended.
    const body = await bodyFor(
      statsWith([
        {
          source: "category-batch",
          kind: "category",
          title: "2 events",
          outcome: "resolved",
          batch_titles: ["Alpha Event", "Beta Event"],
        },
        {
          source: "category-batch",
          kind: "category",
          title: "1 event",
          outcome: "failed",
          batch_titles: ["Gamma Event"],
        },
      ]),
    );
    expect(body).toContain("Alpha Event");
    expect(body).toContain("Gamma Event");
    // Two distinct batch groups must be visible as such.
    expect(body).toMatch(/batch 1/i);
    expect(body).toMatch(/batch 2/i);
  });

  it("keeps a failed batch's outcome visible in the detail", async () => {
    // A failed batch still cost tokens and its events got no correction — the
    // most important case to be able to spot.
    const body = await bodyFor(
      statsWith([
        {
          source: "category-batch",
          kind: "category",
          title: "1 event",
          outcome: "failed",
          batch_titles: ["Gamma Event"],
        },
      ]),
    );
    expect(body).toMatch(/failed/);
  });
});
