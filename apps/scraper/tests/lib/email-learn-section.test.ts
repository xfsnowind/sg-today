/**
 * The digest's rule-learning section.
 *
 * Phase-2 learning is the most expensive thing per call in the pipeline and was
 * the least visible: the 2026-08-14 fast digest spent 15,402 tokens on two learn
 * calls and reported both as `date → resolved`, naming no rule and no rejection.
 *
 * Two things have to show up, and they answer different questions:
 *   - the `learn` rows in "Tokens by source", which say what it COST;
 *   - this section, which says what was BOUGHT (a persisted rule) or why not.
 *
 * Cost without outcome is the original bug wearing a new label.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScrapeDigest } from "../../src/lib/digest/report.js";
import type { DeepSeekStats, LearnOutcome } from "../../src/lib/deepseek/deepseek-stats.js";
import { deepseekStats } from "../helpers/deepseek-stats.js";

describe("digest rule-learning section", () => {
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

  function statsWith(learnOutcomes?: LearnOutcome[]): DeepSeekStats {
    const learnCount = learnOutcomes?.length ?? 0;
    // A learn attempt implies a spent call: `callDeepSeek` runs `recordDateCall`
    // before the `learnRule` branch, so `date_calls_by_source` and
    // `total_api_calls` always move with it. Zeroing them would describe a state
    // the pipeline cannot produce, and the section guard reads `total_api_calls`.
    return deepseekStats({
      date_calls_by_source: learnCount > 0 ? { sistic: learnCount } : {},
      date_cache_hits_by_source: {},
      category_batches: 0,
      category_events: 0,
      category_cache_hits_by_source: {},
      price_calls_by_source: {},
      total_api_calls: learnCount,
      ...(learnOutcomes ? { learn_outcomes: learnOutcomes } : {}),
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

  it("names a rule that was actually persisted", async () => {
    const body = await bodyFor(
      statsWith([
        { source: "sistic", title: "dollar0926", saved: true, pattern_name: "sistic_weekly" },
      ]),
    );

    expect(body).toContain("sistic_weekly");
    expect(body).toContain("dollar0926");
  });

  it("names the rejection reason so an expected skip is distinguishable from a security signal", async () => {
    const body = await bodyFor(
      statsWith([
        { source: "sistic", title: "love0926", saved: false, reason: "failed-validation" },
        { source: "sistic", title: "hack0926", saved: false, reason: "unsafe-body" },
      ]),
    );

    // "failed-validation" on one-off prose is routine; "unsafe-body" means the
    // model emitted JS that tried to escape the sandbox. Collapsing them into a
    // single "rejected" count would hide the second among the first.
    expect(body).toContain("failed-validation");
    expect(body).toContain("unsafe-body");
  });

  it("reports how many of the attempts actually landed a rule", async () => {
    const body = await bodyFor(
      statsWith([
        { source: "sistic", title: "a", saved: true, pattern_name: "p1" },
        { source: "sistic", title: "b", saved: false, reason: "no-rule" },
        { source: "sistic", title: "c", saved: false, reason: "failed-validation" },
      ]),
    );

    // The headline number. 1-of-3 is the difference between "learning works" and
    // "we pay 5-10k tokens a run for nothing" — which is what the old digest,
    // printing three `resolved` rows, could not express.
    expect(body).toMatch(/1\s*(of|\/)\s*3/i);
  });

  it("omits the section entirely when no learning was attempted", async () => {
    const body = await bodyFor(statsWith([]));

    expect(body).not.toMatch(/rule learning/i);
  });

  it("stays quiet for legacy stats snapshots with no learn_outcomes at all", async () => {
    // `tmp/deepseek-stats.json` files written before this field existed must keep
    // rendering rather than throwing on an undefined array.
    const body = await bodyFor(statsWith());

    expect(body).not.toMatch(/rule learning/i);
  });
});
