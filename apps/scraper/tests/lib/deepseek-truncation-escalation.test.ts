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

/**
 * The BASE date ceiling must fit the answers we actually measured — the
 * escalation is for the tail, not for every ordinary reasoning answer.
 *
 * `DATE_MAX_TOKENS` shipped at 800 on 2026-09-04, sized for the SHAPE of the
 * answer (four date fields and a confidence, tens of tokens). But the model
 * reasons its way there, and 800 does not fit the reasoning. Both date-family
 * calls in the 2026-09-06 digest truncated at 800 and were then answered by the
 * escalated re-ask:
 *
 *   gbtb  "Race to Sustainability! 2026"  occurrence  986 in / 2,972 out  x2
 *   sistic axs-mone-2026                  date      1,038 in / 2,599 out  x2
 *
 * Subtracting the 800 the first (truncated) generation burned, the answers
 * themselves needed 2,172 and 1,799 completion tokens. The prompt was sent
 * TWICE in both cases (986 = 493 x 2, 1,038 = 519 x 2), so 800 bought nothing
 * but a second round trip.
 *
 * That is the ceiling behaving as a daily tripwire rather than an explosion
 * guard — the same defect `CATEGORY_MAX_TOKENS_PER_EVENT` had in the plain
 * lane. A ceiling exists to bound a runaway (gbtb's uncapped 10,750-token
 * "Various Timings" generation on 2026-09-04); it must not bind on answers we
 * have already watched succeed.
 *
 * So the base ceiling clears the measured worst legitimate answer (2,172) and
 * the escalation stays a real step above it. The escalation multiplier drops
 * from 3x to 1.5x deliberately: at a 2,400 base, 3x would hand a genuinely
 * unanswerable prompt a 7,200-token second generation, re-importing most of the
 * unbounded bill this ceiling was added to prevent. 1.5x is enough to tell
 * "wanted slightly more" from "unanswerable" — which is all the escalation is
 * for.
 */
describe("DATE_MAX_TOKENS calibration", () => {
  /** Completion tokens the two 2026-09-06 answers needed, net of the truncated 800. */
  const MEASURED_ANSWER_TOKENS = { gbtbOccurrence: 2_172, sisticDate: 1_799 };

  async function maxTokensForFirstAsk(kind?: "date" | "occurrence"): Promise<number> {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      response(200, answered(1_200)),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("gbtb", "Thu, 22 Oct - Sun, 29 Nov 2026 / Various Timings", {
      ...(kind ? { kind } : {}),
    });
    return JSON.parse(fetchMock.mock.calls[0]![1].body as string).max_tokens as number;
  }

  it("fits the measured 2026-09-06 answers on the FIRST ask", async () => {
    const base = await maxTokensForFirstAsk();

    // Both answers must fit without an escalation. At 800 they did not, and
    // each cost a doubled prompt plus a wasted 800-token generation.
    expect(base).toBeGreaterThan(MEASURED_ANSWER_TOKENS.gbtbOccurrence);
    expect(base).toBeGreaterThan(MEASURED_ANSWER_TOKENS.sisticDate);
  });

  it("gives the occurrence backstop the same room as a date call", async () => {
    // occurrence shares buildUserPrompt and the schema verbatim — only the
    // digest attribution differs (deepseek.ts `kind`). A per-kind ceiling would
    // be fiction: the answer shape is identical, so the room must be too.
    expect(await maxTokensForFirstAsk("occurrence")).toBe(await maxTokensForFirstAsk("date"));
  });

  it("still bounds the runaway that has no answer at any budget", async () => {
    const base = await maxTokensForFirstAsk();

    // gbtb's uncapped generation on 2026-09-04. The ceiling's whole purpose is
    // that this cannot happen; a base at/above it would be no ceiling at all.
    expect(base).toBeLessThan(10_750);
  });
});
