/**
 * A truncation must be ESCALATED once before it is believed.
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

const recordCallDetail = vi.fn();

vi.mock("../../src/lib/deepseek-stats.js", () => ({
  recordCallDetail,
  recordDateCall: vi.fn(),
  recordPriceCall: vi.fn(),
  recordCategoryCall: vi.fn(),
  CATEGORY_BATCH_SOURCE: "category-batch",
}));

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

describe("truncation escalation", () => {
  beforeEach(async () => {
    vi.resetModules();
    recordCallDetail.mockClear();
    process.env.DEEPSEEK_API_KEY = "test-key";
    process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
    process.env.DEEPSEEK_RETRY_BASE_MS = "1";
    delete process.env.SKIP_DEEPSEEK;
    const mod = await import("../../src/lib/deepseek.js");
    mod._resetDeepSeekThrottle();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.DEEPSEEK_MIN_INTERVAL_MS;
    delete process.env.DEEPSEEK_RETRY_BASE_MS;
  });

  it("re-asks at a raised ceiling and returns the answer that fits", async () => {
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return bodies.length === 1 ? response(200, truncated(2400)) : response(200, answered(1400));
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek.js");
    const out = await callDeepSeekWithFailure("sistic", "raw prose", { title: "axs-mone-2026" });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    // First ask at the normal ceiling, escalation strictly above it.
    expect((bodies[0] as { max_tokens: number }).max_tokens).toBe(2400);
    expect((bodies[1] as { max_tokens: number }).max_tokens).toBeGreaterThan(2400);
    expect(out.response?.extracted.start_date).toBe("2026-10-22");
    expect(out.failure).toBeUndefined();

    // ONE logical call in the digest, billed for BOTH generations — hiding the
    // escalation's tokens would understate the run exactly like the pre-08-10
    // retry accounting did.
    expect(recordCallDetail).toHaveBeenCalledTimes(1);
    const rec = recordCallDetail.mock.calls[0][0];
    expect(rec.outcome).toBe("resolved");
    expect(rec.usage.completion).toBe(2400 + 1400);
    expect(rec.attempts).toBe(2);
    expect(rec.escalated).toBe(true);
  });

  it("gives up after ONE escalation and reports it as truncated", async () => {
    const fetchMock = vi.fn(async () => response(200, truncated(2400)));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek.js");
    const out = await callDeepSeekWithFailure("gbtb", "Thu, 22 Oct – Sun, 29 Nov 2026", {
      title: "Race to Sustainability! 2026",
      kind: "occurrence",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(out.failure).toBe("truncated");
    expect(recordCallDetail.mock.calls[0][0].outcome).toBe("truncated");
    expect(recordCallDetail.mock.calls[0][0].escalated).toBe(true);
  });

  it("does not escalate a transport failure", async () => {
    const fetchMock = vi.fn(async () => response(403, {}));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek.js");
    const out = await callDeepSeekWithFailure("esplanade", "raw", { title: "Blocked" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(out.failure).toBe("http");
  });

  it("does not escalate a rule-learning call — its ceiling is already a bet", async () => {
    const fetchMock = vi.fn(async () => response(200, truncated(3000)));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek.js");
    await callDeepSeekWithFailure("sistic", "raw", { title: "Learn", learnRule: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
