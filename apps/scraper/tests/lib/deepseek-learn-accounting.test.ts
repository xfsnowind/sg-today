/**
 * Phase-2 rule learning must be accounted for SEPARATELY from date extraction.
 *
 * The 2026-08-14 fast digest is the bug report. It listed:
 *
 *   - sistic  "dollar0926"  date → resolved    889 tok
 *   - sistic  "dollar0926"  date → resolved  9,888 tok
 *   - sistic  "love0926"    date → resolved  1,151 tok
 *   - sistic  "love0926"    date → resolved  5,514 tok
 *   Date (7 calls) by source: sistic: 4
 *
 * Every one of those four rows claimed to be a `date` call that `resolved`. In
 * fact only two were: the other two were `learnRuleFromInlineCall` asking for a
 * reusable rule, and they carried 15,402 of sistic's 17,442 tokens — 88% of the
 * source's spend and over half the whole run's. Three distinct defects:
 *
 *   1. `kind` was `"date"`, so "Date (7 calls)" over-reported real date work by
 *      2x and `token_usage_by_source` blamed extraction for the learning bill.
 *      Splitting the two phases apart was the whole point of the two-phase
 *      design; the digest folded them back together.
 *   2. `outcome` came from `outcomeFor(response)`, which reads `confidence` — the
 *      model's confidence in the DATE. For a phase-2 call that number says
 *      nothing about whether a rule was produced, let alone persisted, so a call
 *      that returned no rule at all still printed `resolved`.
 *   3. Consequently a rule rejected by any of the three safety gates was visible
 *      only as a `console.warn` in the Actions log. CLAUDE.md states sistic prose
 *      is "largely one-off" and most candidates SHOULD be rejected — so the
 *      expected steady state was thousands of tokens per run reported as
 *      `resolved` with nothing to show, the same shape as the `catch {}` that hid
 *      244 dead rules while `/admin/rules` reported them active.
 *
 * The fix is additive: a `learn` call kind, and a learn-specific outcome derived
 * from whether a rule actually came back rather than from date confidence.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { deepseekLedger, type DeepSeekLedger } from "../helpers/deepseek-ledger.js";

/** One DeepSeek HTTP response with a usage block: 100 in, 900 out. */
function reply(body: unknown, usage = { prompt_tokens: 100, completion_tokens: 900 }) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: JSON.stringify(body) } }],
      usage: { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens },
    }),
  };
}

const EXTRACTED = {
  extracted: { start_date: "2026-09-26", start_time: "19:00", end_date: null, end_time: null },
  confidence: 95,
  is_reusable: true,
};

/** The call row a single-attempt call with `reply`'s default usage leaves in the digest. */
function row(fields: { kind: string; title: string; outcome: string }) {
  return {
    source: "sistic",
    ...fields,
    usage: { prompt: 100, completion: 900, total: 1000 },
    attempts: 1,
  };
}

describe("phase-2 rule learning is accounted for as its own call kind", () => {
  let deepseek: DeepSeekLedger;

  beforeEach(async () => {
    vi.resetModules();
    deepseek = await deepseekLedger();
    process.env.DEEPSEEK_API_KEY = "test-key";
    // The process-wide throttle spaces request STARTS; a real 1s gap would make
    // this suite crawl and buys nothing here.
    process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
    delete process.env.SKIP_DEEPSEEK;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("logs a learnRule call as kind 'learn', not 'date'", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(reply({ ...EXTRACTED, rule: { pattern_name: "p" } })),
    );
    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");

    await callDeepSeek("sistic", "Every Fri & Sat, 7pm", {
      title: "dollar0926",
      learnRule: true,
    });

    // Misfiled as `date`, this cost inflates the per-source date total and the
    // "Date (N calls)" line — the operator cannot see that extraction was cheap.
    expect(deepseek.calls()).toEqual([
      row({ kind: "learn", title: "dollar0926", outcome: "resolved" }),
    ]);
    expect(deepseek.stats().token_usage_by_source).toEqual({
      sistic: { learn: { calls: 1, prompt: 100, completion: 900, total: 1000 } },
    });
  });

  it("still logs a plain extraction call as kind 'date'", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(EXTRACTED)));
    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");

    await callDeepSeek("sistic", "26 Sep 2026, 7pm", { title: "dollar0926" });

    expect(deepseek.calls()).toEqual([
      row({ kind: "date", title: "dollar0926", outcome: "resolved" }),
    ]);
    expect(deepseek.stats().date_calls_by_source).toEqual({ sistic: 1 });
    expect(deepseek.stats().learn_calls_by_source).toEqual({});
  });

  it("reports a learn call that produced no rule as 'failed', not 'resolved'", async () => {
    // The model answered, and answered confidently — about the DATE. It returned
    // no rule, so this call bought nothing and must not read as a success.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ ...EXTRACTED, rule: null })));
    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");

    await callDeepSeek("sistic", "one-off prose", { title: "love0926", learnRule: true });

    expect(deepseek.calls()).toEqual([
      row({ kind: "learn", title: "love0926", outcome: "failed" }),
    ]);
  });

  it("reports a learn call that produced a rule as 'resolved'", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          reply({ ...EXTRACTED, rule: { pattern_name: "sistic_weekly", regex_pattern: "Every" } }),
        ),
    );
    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");

    await callDeepSeek("sistic", "Every Fri & Sat, 7pm", { title: "ok", learnRule: true });

    expect(deepseek.calls()).toEqual([row({ kind: "learn", title: "ok", outcome: "resolved" })]);
  });

  it("does not let a low date confidence mark a rule-bearing learn call low-confidence", async () => {
    // Phase 2's job is producing a rule. Date confidence is phase 1's business and
    // is already reported on phase 1's own row; reusing it here described the
    // wrong thing entirely.
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(reply({ ...EXTRACTED, confidence: 40, rule: { pattern_name: "p" } })),
    );
    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");

    await callDeepSeek("sistic", "raw", { title: "lowconf", learnRule: true });

    expect(deepseek.calls()).toEqual([
      row({ kind: "learn", title: "lowconf", outcome: "resolved" }),
    ]);
  });

  it("keeps counting a learn call against the quota tally, in the learn bucket", async () => {
    // The per-kind counters feed `total_api_calls`, which the audit report reads as
    // "requests we spent". A learn call IS a billed request, so removing it from
    // that tally would trade one under-reporting bug for another.
    //
    // UPDATED 2026-09-05: the counter now takes the KIND, because filing every
    // kind under `date` is what let the digest credit gbtb with a date call it
    // never made (it was an occurrence call). The claim this case protects —
    // "a learn call still counts as spend" — is unchanged: the call is counted
    // in the total, under the learn bucket and not the date one.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(reply({ ...EXTRACTED, rule: { pattern_name: "p" } })),
    );
    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");

    await callDeepSeek("sistic", "raw", { title: "t", learnRule: true });

    const stats = deepseek.stats();
    expect(stats.learn_calls_by_source).toEqual({ sistic: 1 });
    expect(stats.date_calls_by_source).toEqual({});
    expect(stats.total_api_calls).toBe(1);
  });
});
