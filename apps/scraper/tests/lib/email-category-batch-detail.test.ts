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
import type { ScrapeDigest } from "../../src/lib/digest/report.js";
import type { DeepSeekStats } from "../../src/lib/deepseek/deepseek-stats.js";
import { deepseekStats } from "../helpers/deepseek-stats.js";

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
    return deepseekStats({
      date_calls_by_source: {},
      date_cache_hits_by_source: {},
      category_batches: 1,
      category_events: 1,
      category_cache_hits_by_source: {},
      price_calls_by_source: {},
      total_api_calls: calls?.length ?? 0,
      calls,
    });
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
          {
            title: "Jazz Night",
            source: "sistic",
            time: "2026-05-01T20:00:00+08:00",
            ruleSaved: false,
          },
        ],
        needsReview: [],
        rulesSaved: 0,
      },
      category: { fixed: [], rulesSaved: 0 },
      price: { fixed: [], rulesSaved: 0 },
      ruleSaveFailures: [],
      deepseek,
    };

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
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

  // A title alone cannot identify an event. Eventbrite organizers republish the
  // same listing under a FRESH source_id every day, so three rows can share a
  // title while being three distinct events — and since deepseek_category_cache
  // is keyed on (source, source_id), each one legitimately misses the cache and
  // gets billed. Verified on prod 2026-08-15: "Waterfront Living Singapore
  // Sentosa Cove Showflat Appointment" existed as eventbrite source_ids
  // 1987523401998 / 1995953633046 / 1995953634049, each with its own cache row
  // written correctly. Reading only titles, that is indistinguishable from the
  // repeat-billing bug this whole section exists to expose — the operator cannot
  // tell "cache is broken" from "genuinely new listing, cache working".
  it("prints each event's source_id, since a title alone cannot identify an event", async () => {
    const body = await bodyFor(
      statsWith([
        {
          source: "category-batch",
          kind: "category",
          title: "2 events",
          outcome: "resolved",
          batch_titles: [
            "Waterfront Living Singapore Sentosa Cove Showflat Appointment",
            "Waterfront Living Singapore Sentosa Cove Showflat Appointment",
          ],
          batch_sources: ["eventbrite", "eventbrite"],
          batch_source_ids: ["1995953633046", "1995953634049"],
        },
      ]),
    );
    expect(body).toContain("1995953633046");
    expect(body).toContain("1995953634049");
  });

  it("still renders when source_ids are absent (legacy snapshots)", async () => {
    // batch_source_ids is optional: older tmp/deepseek-stats.json snapshots and
    // any call site that doesn't thread it must not break the section.
    const body = await bodyFor(
      statsWith([
        {
          source: "category-batch",
          kind: "category",
          title: "1 event",
          outcome: "resolved",
          batch_titles: ["Night Walk"],
          batch_sources: ["visitsg"],
        },
      ]),
    );
    expect(body).toContain("Night Walk");
    expect(body).toContain("visitsg");
  });

  it("leaves a per-event gap when only some source_ids are known", async () => {
    // Index alignment is the contract. A missing id must not shift the
    // remaining ids onto the wrong titles — that would misattribute a cost.
    const body = await bodyFor(
      statsWith([
        {
          source: "category-batch",
          kind: "category",
          title: "2 events",
          outcome: "resolved",
          batch_titles: ["Alpha Event", "Beta Event"],
          batch_sources: ["luma", "onepa"],
          batch_source_ids: [undefined as unknown as string, "evt-beta"],
        },
      ]),
    );
    const betaLine = body.split("\n").find((l) => l.includes("Beta Event")) ?? "";
    expect(betaLine).toContain("evt-beta");
    const alphaLine = body.split("\n").find((l) => l.includes("Alpha Event")) ?? "";
    expect(alphaLine).not.toContain("evt-beta");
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
