/**
 * Reasoning tokens must SURVIVE into the digest aggregates, not merely be
 * attached to a call row.
 *
 * The first cut of this change populated `usage.reasoning` in `readUsage` and
 * summed it across attempts, and three separate places then told a future
 * reader to check it when a bill moves:
 *
 *   - `category-batch.ts`: "the fix is NOT to raise these first — check
 *     `reasoning` in the digest's usage row"
 *   - `CLAUDE.md`: "`usage.reasoning` is the first thing to read when a bill
 *     moves"
 *   - the sibling test file's own header
 *
 * But `recordCallDetail`'s aggregation dropped the field on the floor, so every
 * one of those instructions pointed at nothing. The call-row tests stayed green
 * throughout, because they assert on the ARGUMENT handed to `recordCallDetail`
 * rather than on what `getStats()` keeps — green tests, unmet purpose, which is
 * the silent-failure shape CLAUDE.md warns about ("a 200 is not a working
 * scraper", one module over).
 *
 * So this file does NOT mock `deepseek-stats.js`. It exercises the real
 * aggregation, which is the only thing a digest reader ever sees.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getStats, recordCallDetail, resetStats } from "../../src/lib/deepseek/deepseek-stats.js";

beforeEach(() => {
  resetStats();
});

describe("reasoning tokens in the digest aggregates", () => {
  it("sums reasoning into total_tokens and the per-source bucket", () => {
    // The two real 2026-09-06 category batches: one thinking-heavy, one not.
    recordCallDetail({
      source: "category-batch",
      kind: "category",
      title: "10 events",
      outcome: "resolved",
      usage: { prompt: 500, completion: 8_887, total: 9_387, reasoning: 8_587 },
      attempts: 1,
    });
    recordCallDetail({
      source: "category-batch",
      kind: "category",
      title: "6 events",
      outcome: "resolved",
      usage: { prompt: 300, completion: 116, total: 416, reasoning: 0 },
      attempts: 1,
    });

    const stats = getStats();
    expect(stats.total_tokens?.completion).toBe(8_887 + 116);
    // The number that says WHY the completion total is what it is. Without it,
    // 9,003 completion tokens looks like output volume rather than 95%
    // deliberation, and the wrong lever gets pulled.
    expect(stats.total_tokens?.reasoning).toBe(8_587);
    expect(stats.token_usage_by_source?.["category-batch"]?.category?.reasoning).toBe(8_587);
  });

  it("keeps the aggregate absent when no call reported reasoning", () => {
    recordCallDetail({
      source: "sistic",
      kind: "date",
      title: "some-event",
      outcome: "resolved",
      usage: { prompt: 100, completion: 50, total: 150 },
      attempts: 1,
    });

    const stats = getStats();
    // Absent must not collapse to 0: one says "the provider told us nothing",
    // the other claims we measured a generation that did not think. Only the
    // second is evidence that disabling thinking worked.
    expect(stats.total_tokens?.reasoning).toBeUndefined();
    expect(stats.token_usage_by_source?.["sistic"]?.date?.reasoning).toBeUndefined();
  });

  it("carries a partial measurement rather than dropping or zero-filling it", () => {
    // One call reported reasoning, one did not. Dropping the field would
    // understate what we did measure; treating the silent call as 0 would claim
    // a measurement we never got. The sum of what exists is a lower bound.
    recordCallDetail({
      source: "category-batch",
      kind: "category",
      title: "measured",
      outcome: "resolved",
      usage: { prompt: 100, completion: 900, total: 1_000, reasoning: 800 },
      attempts: 1,
    });
    recordCallDetail({
      source: "category-batch",
      kind: "category",
      title: "unmeasured",
      outcome: "resolved",
      usage: { prompt: 100, completion: 200, total: 300 },
      attempts: 1,
    });

    expect(getStats().total_tokens?.reasoning).toBe(800);
  });
});

/**
 * ...and it has to be VISIBLE, because a reader is the only consumer.
 *
 * `category-batch.ts` tells the next person to "check `reasoning` in the digest's
 * usage row" before touching a ceiling, and CLAUDE.md calls it "the first thing
 * to read when a bill moves". Both are lies unless the digest prints it, so this
 * goes through the real `sendScrapeDigest` render rather than a helper.
 */
describe("the digest prints reasoning alongside the token total", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetModules();
    process.env.RESEND_API_KEY = "test-key";
    process.env.ADMIN_EMAIL = "admin@example.com";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.RESEND_API_KEY;
    delete process.env.ADMIN_EMAIL;
  });

  async function digestText(totalTokens: Record<string, number>): Promise<string> {
    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: "sent" }),
      text: async () => "",
    }));
    vi.stubGlobal("fetch", mockFetch as never);

    const { sendScrapeDigest } = await import("../../src/lib/digest/send.js");
    await sendScrapeDigest({
      totalProcessed: 10,
      date: { autoResolved: [], needsReview: [], rulesSaved: 0 },
      category: { fixed: [], rulesSaved: 0 },
      price: { fixed: [], rulesSaved: 0 },
      ruleSaveFailures: [],
      deepseek: {
        total_tokens: totalTokens,
        total_api_calls: 2,
        calls: [],
        date_calls_by_source: {},
        price_calls_by_source: {},
        category_batches: 0,
        category_events: 0,
        token_usage_by_source: {},
      },
    } as never);

    const body = JSON.parse(
      (mockFetch.mock.calls[0] as never as [string, { body: string }])[1].body,
    );
    return body.text as string;
  }

  it("names reasoning in the Total tokens line when it was measured", async () => {
    const text = await digestText({
      prompt: 800,
      completion: 9_003,
      total: 9_803,
      reasoning: 8_587,
    });

    expect(text).toMatch(/Total tokens: 9,803/);
    // 95% of the completion half was deliberation — the fact that decides
    // whether to disable thinking or to raise a ceiling.
    expect(text).toMatch(/8,587 reasoning/);
  });

  it("says nothing about reasoning when the provider reported none", async () => {
    const text = await digestText({ prompt: 100, completion: 50, total: 150 });

    expect(text).toMatch(/Total tokens: 150/);
    expect(text).not.toMatch(/reasoning/i);
  });
});
