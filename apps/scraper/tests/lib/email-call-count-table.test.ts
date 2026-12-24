/**
 * The "calls by source" table must reconcile with "Total API calls".
 *
 * On 2026-09-05 it listed 5 calls under a printed total of 7 — the two category
 * batches were missing, because the table read only the date and price buckets.
 * A per-source table that silently omits a whole kind of spend is worse than no
 * table: 80% of that day's tokens were in the rows it did not print.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { DeepSeekStats } from "../../src/lib/deepseek/deepseek-stats.js";
import { deepseekStats } from "../helpers/deepseek-stats.js";

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }));
vi.stubGlobal("fetch", mockFetch);

beforeEach(() => {
  vi.resetModules();
  mockFetch.mockReset();
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({ id: "1" }) });
  process.env.RESEND_API_KEY = "test";
  process.env.ADMIN_EMAIL = "admin@example.com";
});

/** The live 2026-09-05 shape. */
function stats(): DeepSeekStats {
  return deepseekStats({
    date_calls_by_source: { eventbrite: 2, sportshub: 1, sistic: 1 },
    occurrence_calls_by_source: { gbtb: 1 },
    learn_calls_by_source: {},
    price_calls_by_source: {},
    date_cache_hits_by_source: {},
    category_batches: 2,
    category_events: 24,
    category_cache_hits_by_source: {},
    category_cache_title_hits_by_source: {},
    total_api_calls: 7,
  });
}

describe("calls-by-source table", () => {
  it("prints every kind, including the category batches", async () => {
    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest({
      totalProcessed: 1752,
      date: {
        autoResolved: [],
        needsReview: [],
        rulesSaved: 0,
        activeRuleCount: 47,
        activeSourceCount: 7,
      },
      category: { fixed: [], rulesSaved: 0 },
      price: { fixed: [], rulesSaved: 0 },
      ruleSaveFailures: [],
      deepseek: stats(),
    } as never);

    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    const text = body.text as string;

    // gbtb is an occurrence call, not a date one.
    expect(text).toMatch(/Occurrence \(1 calls\) by source:\n- gbtb: 1/);
    // The date block must NOT claim it.
    const dateBlock = /Date \(4 calls\) by source:\n((?:- .*\n)+)/.exec(text)?.[1] ?? "";
    expect(dateBlock).not.toContain("gbtb");
    // ...and the category batches are no longer invisible here.
    expect(text).toContain("Category (2 batches, 24 events)");

    // The HTML table must reconcile with the printed total: 4 date + 1
    // occurrence + 2 category = 7.
    const html = body.html as string;
    const rows = [...html.matchAll(/>(date|occurrence|learn|price|category)<\/td>/g)];
    expect(rows.length).toBe(5);
    expect(html).toContain("Total API calls: <b>7</b>");
  });
});
