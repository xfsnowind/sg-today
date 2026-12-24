/**
 * A `failed` DeepSeek row must say WHY it failed, and a truncation must be
 * ESCALATED once before it is believed.
 *
 * On 2026-09-05 the digest carried two `failed` date rows — gbtb
 * "Race to Sustainability! 2026" (493 in / 800 out) and sistic axs-mone-2026
 * (519 in / 800 out). Both output counts are EXACTLY `DATE_MAX_TOKENS`, and
 * both inputs are single-attempt sized (a retry would have doubled the prompt
 * tokens), so both answers were cut off by the ceiling 506e323b had added the
 * day before. The digest called that `failed` — the same word it prints for a
 * CloudFront 403 and for a 5-minute timeout, which need opposite fixes:
 *
 *   - truncated  → deterministic for this (prompt, ceiling). Retrying costs
 *                  the same tokens and fails identically, so the answer is
 *                  cacheable and the ceiling is the thing to look at.
 *   - http / timeout / network → transient. Must NOT be cached, and says
 *                  nothing about the prompt.
 *
 * Collapsing those into one word is the state-collapse that let the same
 * 800-token burn repeat daily while reading as "no usable answer".
 *
 * Escalation:
 *
 * 2026-09-05 produced two `failed` date rows at exactly the `DATE_MAX_TOKENS`
 * ceiling (800 at the time; raised to 2400 on 2026-09-06 once the escalated
 * re-asks showed those answers needed 2,172 and 1,799). The digest cannot say
 * whether a cut-off answer wanted slightly more or 8,500 — we cut it off, so
 * the question is unanswered, not answered "no". That distinction decides the
 * right fix, and getting it wrong is expensive in both directions:
 *
 *   - raise the flat ceiling → the genuinely-unanswerable gbfb "Various
 *     Timings" prompt (measured 2026-09-04: 10,750 tokens, answer discarded)
 *     burns the HIGHER ceiling every run, forever;
 *   - cache the truncation as "no date" → a prompt that needed 850 tokens is
 *     frozen as unanswerable for CACHE_TTL_DAYS (60), and the event keeps its
 *     missing date for two months.
 *
 * Escalating ONCE settles it empirically and bounds the spend: a prompt that
 * answers within the raised ceiling yields a real answer (a data-quality win,
 * not just a cost one), and one that truncates again has been shown
 * unanswerable within reason — which is what makes caching it safe.
 *
 * The multiplier is 1.5x, down from 3x when the base was 800. It deliberately
 * did not scale with the base: 3x of 2400 would hand an unanswerable prompt a
 * 7,200-token second generation, re-importing the unbounded bill the ceiling
 * exists to prevent. The escalation only has to separate "wanted a little more"
 * from "unanswerable".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deepseekLedger, type DeepSeekLedger } from "../helpers/deepseek-ledger.js";

/** The 2026-09-05 gbtb row's usage: 493 in, cut off at the 800-token ceiling of the day. */
const USAGE = { prompt_tokens: 493, completion_tokens: 800, total_tokens: 1293 };

function abortError(): Error {
  const e = new Error("The operation was aborted");
  e.name = "AbortError";
  return e;
}

/** A reply cut off by max_tokens: finish_reason "length", body mid-JSON. */
function truncatedBody() {
  return {
    choices: [
      {
        finish_reason: "length",
        message: { content: '{"extracted": {"start_date": "2026-10-2' },
      },
    ],
    usage: USAGE,
  };
}

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function truncated(completion: number) {
  return {
    choices: [{ finish_reason: "length", message: { content: '{"extracted": {"start_' } }],
    usage: { prompt_tokens: 493, completion_tokens: completion, total_tokens: 493 + completion },
  };
}

function answered(completion: number) {
  return {
    choices: [
      {
        finish_reason: "stop",
        message: {
          content: JSON.stringify({
            extracted: { start_date: "2026-10-22", start_time: "19:30" },
            confidence: 92,
          }),
        },
      },
    ],
    usage: { prompt_tokens: 519, completion_tokens: completion, total_tokens: 519 + completion },
  };
}

let deepseek: DeepSeekLedger;

beforeEach(async () => {
  vi.resetModules();
  deepseek = await deepseekLedger();
  process.env.DEEPSEEK_API_KEY = "test-key";
  process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
  process.env.DEEPSEEK_RETRY_BASE_MS = "1";
  delete process.env.SKIP_DEEPSEEK;
  const mod = await import("../../src/lib/deepseek/deepseek.js");
  mod._resetDeepSeekThrottle();
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.DEEPSEEK_MIN_INTERVAL_MS;
  delete process.env.DEEPSEEK_RETRY_BASE_MS;
});

describe("DeepSeek failure kinds", () => {
  // SPEC NOTE (same-day change): this case originally asserted that a
  // truncation is never re-asked at all. That was written before the escalation
  // policy existed and is no longer the spec — `callDeepSeekWithFailure` now
  // re-asks ONCE at a raised ceiling, which is the whole point of separating
  // `truncated` from `failed`. What survives, and is pinned here, is the
  // narrower claim it was really protecting: the fetch wrapper must not burn
  // its TRANSIENT-failure retry budget on a truncation, because re-issuing the
  // identical request at the identical ceiling can only truncate again.
  it("the fetch wrapper does not spend retries on a truncation", async () => {
    const fetchMock = vi.fn(async () => response(200, truncatedBody()));
    vi.stubGlobal("fetch", fetchMock);

    const { fetchDeepSeekJsonWithUsage } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await fetchDeepSeekJsonWithUsage({}, "test-key", "test");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(out).toEqual({
      parsed: null,
      usage: { prompt: 493, completion: 800, total: 1293 },
      attempts: 1,
      timedOut: false,
      failure: "truncated",
    });
  });

  it("separates an all-attempts timeout from a truncation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw abortError();
      }),
    );

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await callDeepSeekWithFailure("nparks", "raw", { title: "Hung" });

    expect(out).toEqual({ response: null, failure: "timeout" });
    expect(deepseek.calls()).toEqual([
      {
        source: "nparks",
        kind: "date",
        title: "Hung",
        outcome: "failed",
        attempts: 1,
        timed_out: true,
      },
    ]);
  });

  it("labels a complete-but-unparseable body `unparseable`", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        response(200, {
          choices: [{ finish_reason: "stop", message: { content: "Sure! Here you go:" } }],
          usage: USAGE,
        }),
      ),
    );

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await callDeepSeekWithFailure("luma", "raw", { title: "Chatty" });

    expect(out).toEqual({ response: null, failure: "unparseable" });
    expect(deepseek.calls()).toEqual([
      {
        source: "luma",
        kind: "date",
        title: "Chatty",
        outcome: "failed",
        usage: { prompt: 493, completion: 800, total: 1293 },
        attempts: 1,
      },
    ]);
  });

  it("keeps an answer that parsed despite finish_reason=length", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        response(200, {
          choices: [
            {
              finish_reason: "length",
              message: { content: '{"extracted":{"start_date":"2026-10-22"},"confidence":90}' },
            },
          ],
          usage: USAGE,
        }),
      ),
    );

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await callDeepSeekWithFailure("gbtb", "raw", { title: "Just Fit" });

    expect(out).toEqual({
      response: {
        extracted: {
          start_date: "2026-10-22",
          start_time: null,
          end_date: null,
          end_time: null,
        },
        confidence: 90,
      },
    });
    expect(deepseek.calls()).toEqual([
      {
        source: "gbtb",
        kind: "date",
        title: "Just Fit",
        outcome: "resolved",
        usage: { prompt: 493, completion: 800, total: 1293 },
        attempts: 1,
      },
    ]);
  });

  it("callDeepSeek keeps its response-or-null shape for existing callers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(200, truncatedBody())),
    );

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    const res = await callDeepSeek("gbtb", "raw", { title: "Back Compat" });

    expect(res).toBeNull();
  });
});

describe("truncation escalation", () => {
  it("re-asks at a raised ceiling and returns the answer that fits", async () => {
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return bodies.length === 1 ? response(200, truncated(2400)) : response(200, answered(1400));
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await callDeepSeekWithFailure("sistic", "raw prose", { title: "axs-mone-2026" });

    // First ask at the normal ceiling, the escalation at 1.5x of it.
    expect(bodies.map((b) => (b as { max_tokens: number }).max_tokens)).toEqual([2400, 3600]);
    expect(out).toEqual({
      response: {
        extracted: {
          start_date: "2026-10-22",
          start_time: "19:30",
          end_date: null,
          end_time: null,
        },
        confidence: 92,
      },
    });

    // ONE logical call in the digest, billed for BOTH generations — hiding the
    // escalation's tokens would understate the run exactly like the pre-08-10
    // retry accounting did.
    expect(deepseek.calls()).toEqual([
      {
        source: "sistic",
        kind: "date",
        title: "axs-mone-2026",
        outcome: "resolved",
        usage: { prompt: 493 + 519, completion: 2400 + 1400, total: 2893 + 1919 },
        attempts: 2,
        escalated: true,
      },
    ]);
    expect(deepseek.stats().total_http_requests).toBe(2);
  });

  it("gives up after ONE escalation and labels it `truncated`, not `failed`", async () => {
    const fetchMock = vi.fn(async () => response(200, truncatedBody()));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await callDeepSeekWithFailure("gbtb", "Thu, 22 Oct – Sun, 29 Nov 2026", {
      title: "Race to Sustainability! 2026",
      kind: "occurrence",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(out).toEqual({ response: null, failure: "truncated" });
    // The tokens were still billed and must still be reported. Both
    // generations' worth: this prompt truncates at both ceilings, so the row
    // carries 2x the usage of a single attempt.
    expect(deepseek.calls()).toEqual([
      {
        source: "gbtb",
        kind: "occurrence",
        title: "Race to Sustainability! 2026",
        outcome: "truncated",
        usage: { prompt: 986, completion: 1600, total: 2586 },
        attempts: 2,
        escalated: true,
      },
    ]);
  });

  it("does not escalate a permanent HTTP error, and labels it `failed`", async () => {
    const fetchMock = vi.fn(async () => response(403, {}));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await callDeepSeekWithFailure("esplanade", "raw", { title: "Blocked" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(out).toEqual({ response: null, failure: "http" });
    expect(deepseek.calls()).toEqual([
      { source: "esplanade", kind: "date", title: "Blocked", outcome: "failed", attempts: 1 },
    ]);
  });

  it("does not escalate a rule-learning call — its ceiling is already a bet", async () => {
    const fetchMock = vi.fn(async () => response(200, truncated(3000)));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeekWithFailure("sistic", "raw", { title: "Learn", learnRule: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(deepseek.calls()).toEqual([
      {
        source: "sistic",
        kind: "learn",
        title: "Learn",
        outcome: "truncated",
        usage: { prompt: 493, completion: 3000, total: 3493 },
        attempts: 1,
      },
    ]);
  });
});
