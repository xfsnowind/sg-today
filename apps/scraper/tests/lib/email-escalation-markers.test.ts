/**
 * A ceiling ESCALATION and a transport RETRY must not look the same, and the
 * digest must say which lane a category batch used.
 *
 * `escalated`, `anchor_lane` and `retried_without_anchor` are all written onto
 * the call record and none of them were ever rendered. So the digest fell back
 * to `attempts > 1` and printed `×2` for both a successful re-ask at a raised
 * ceiling and a failed HTTP retry — and the summary line called the difference
 * "from retries", which is the one thing it is not.
 *
 * The cost of that conflation is a wrong diagnosis. On 2026-09-06 two rows read
 *
 *   gbtb    Race to Sustainability! 2026   occurrence   resolved   3,958 ×2
 *   sistic  axs-mone-2026                  date        resolved   3,637 ×2
 *   HTTP requests billed: 6 (2 from retries)
 *
 * Neither was a retry. Both were `DATE_MAX_TOKENS = 800` binding, then being
 * answered at the escalated ceiling — the signal that the base ceiling was set
 * too low, which is the opposite remediation from chasing network flakiness.
 * The `escalated` field knew; the email did not read it.
 *
 * `anchor_lane` and `retried_without_anchor` were added for exactly this reason
 * one layer down — their own doc comment says the digest "printed two category
 * rows a reader could not tell apart, one costing 5x the other for 1.7x the
 * events" — and then were never rendered either. The absence of
 * `retried_without_anchor` from a plain-lane row was in fact misread as
 * evidence that the anchor re-ask had failed to fire, when the marker is simply
 * never printed for any row.
 *
 * No spend is misreported by any of this: the token totals and billed-request
 * counts are arithmetically correct. What was broken is a reader's ability to
 * act on them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ScrapeDigest } from "../../src/lib/digest/report.js";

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

async function render(deepseek: Record<string, unknown>): Promise<{ text: string; html: string }> {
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
      date_calls_by_source: {},
      price_calls_by_source: {},
      category_batches: 0,
      category_events: 0,
      token_usage_by_source: {},
      ...deepseek,
    },
  } as unknown as ScrapeDigest);

  const body = JSON.parse((mockFetch.mock.calls[0] as never as [string, { body: string }])[1].body);
  return { text: body.text as string, html: body.html as string };
}

/** The real 2026-09-06 sistic row: one logical call, two billed generations. */
const ESCALATED_CALL = {
  source: "sistic",
  kind: "date",
  title: "axs-mone-2026",
  outcome: "resolved",
  usage: { prompt: 1_038, completion: 2_599, total: 3_637 },
  attempts: 2,
  escalated: true,
};

/** A genuine transport retry: same attempts count, entirely different cause. */
const RETRIED_CALL = {
  source: "esplanade",
  kind: "date",
  title: "Flaky Event",
  outcome: "resolved",
  usage: { prompt: 400, completion: 300, total: 700 },
  attempts: 2,
};

describe("escalation is distinguishable from a retry", () => {
  it("marks an escalated row differently from a retried row", async () => {
    const { text } = await render({
      total_api_calls: 2,
      total_http_requests: 4,
      calls: [ESCALATED_CALL, RETRIED_CALL],
    });

    const escLine = text.split("\n").find((l) => l.includes("axs-mone-2026")) ?? "";
    const retryLine = text.split("\n").find((l) => l.includes("Flaky Event")) ?? "";

    // The escalated row must NOT claim a retry...
    expect(escLine).toMatch(/escalated/i);
    expect(escLine).not.toMatch(/×2/);
    // ...and the transport retry keeps the ×N it always had.
    expect(retryLine).toMatch(/×2/);
    expect(retryLine).not.toMatch(/escalated/i);
  });

  it("does not blame escalations on retries in the billed-requests line", async () => {
    const { text } = await render({
      total_api_calls: 2,
      total_http_requests: 4,
      calls: [ESCALATED_CALL, RETRIED_CALL],
    });

    // 4 billed for 2 logical calls: ONE extra from an escalation, ONE from a
    // retry. Saying "2 from retries" sends the reader after network flakiness
    // when half the answer is "the ceiling is too low".
    expect(text).toMatch(/HTTP requests billed: 4/);
    expect(text).not.toMatch(/2 from retries/);
    expect(text).toMatch(/1 from retry/i);
    expect(text).toMatch(/1 from ceiling escalation/i);
  });

  it("says escalation only, when nothing was retried", async () => {
    const { text } = await render({
      total_api_calls: 1,
      total_http_requests: 2,
      calls: [ESCALATED_CALL],
    });

    expect(text).toMatch(/HTTP requests billed: 2/);
    expect(text).toMatch(/escalation/i);
    expect(text).not.toMatch(/from retries/);
  });

  it("keeps the plain retry wording when nothing escalated", async () => {
    const { text } = await render({
      total_api_calls: 1,
      total_http_requests: 2,
      calls: [RETRIED_CALL],
    });

    expect(text).toMatch(/HTTP requests billed: 2/);
    expect(text).toMatch(/retr/i);
    expect(text).not.toMatch(/escalation/i);
  });

  it("marks the escalation in the HTML table too", async () => {
    const { html } = await render({
      total_api_calls: 1,
      total_http_requests: 2,
      calls: [ESCALATED_CALL],
    });

    // The HTML table had its own `×N` marker with the local variable literally
    // named `retries`; both renderers have to agree.
    expect(html).toMatch(/↑|escalated/i);
  });
});

describe("category rows name their lane", () => {
  it("distinguishes the expensive anchor lane from the plain lane", async () => {
    const { text } = await render({
      total_api_calls: 2,
      total_http_requests: 2,
      calls: [
        {
          source: "category-batch",
          kind: "category",
          title: "19 events",
          outcome: "resolved",
          usage: { prompt: 2_676, completion: 25_059, total: 27_735 },
          attempts: 1,
          anchor_lane: true,
        },
        {
          source: "category-batch",
          kind: "category",
          title: "8 events",
          outcome: "truncated",
          usage: { prompt: 1_217, completion: 5_300, total: 6_517 },
          attempts: 1,
          anchor_lane: false,
        },
      ],
    });

    const anchorLine = text.split("\n").find((l) => l.includes("19 events")) ?? "";
    const plainLine = text.split("\n").find((l) => l.includes("8 events")) ?? "";

    expect(anchorLine).toMatch(/anchor/i);
    expect(plainLine).not.toMatch(/anchor/i);
  });

  it("says when a truncated anchor batch was re-asked without anchors", async () => {
    const { text } = await render({
      total_api_calls: 1,
      total_http_requests: 2,
      calls: [
        {
          source: "category-batch",
          kind: "category",
          title: "20 events",
          outcome: "resolved",
          usage: { prompt: 3_000, completion: 34_400, total: 37_400 },
          attempts: 2,
          anchor_lane: true,
          retried_without_anchor: true,
        },
      ],
    });

    // The classifications survived; the reusable anchors were given up. That is
    // what explains a doubled token count on a row that reads `resolved`.
    expect(text).toMatch(/re-asked without anchors|without anchors/i);
  });
});

/**
 * Reasoning tokens reach the aggregates (deepseek-stats.test.ts), and they have to
 * be VISIBLE, because a reader is the only consumer.
 *
 * `category-batch.ts` tells the next person to "check `reasoning` in the digest's
 * usage row" before touching a ceiling, and CLAUDE.md calls it "the first thing
 * to read when a bill moves". Both are lies unless the digest prints it, so this
 * goes through the real `sendScrapeDigest` render rather than a helper.
 */
describe("the digest prints reasoning alongside the token total", () => {
  it("names reasoning in the Total tokens line when it was measured", async () => {
    const { text } = await render({
      total_api_calls: 2,
      calls: [],
      total_tokens: { prompt: 800, completion: 9_003, total: 9_803, reasoning: 8_587 },
    });

    expect(text).toMatch(/Total tokens: 9,803/);
    // 95% of the completion half was deliberation — the fact that decides
    // whether to disable thinking or to raise a ceiling.
    expect(text).toMatch(/8,587 reasoning/);
  });

  it("says nothing about reasoning when the provider reported none", async () => {
    const { text } = await render({
      total_api_calls: 2,
      calls: [],
      total_tokens: { prompt: 100, completion: 50, total: 150 },
    });

    expect(text).toMatch(/Total tokens: 150/);
    expect(text).not.toMatch(/reasoning/i);
  });
});
