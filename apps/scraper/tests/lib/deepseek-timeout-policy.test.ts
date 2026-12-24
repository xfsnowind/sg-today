/**
 * Timeout policy (2026-08-10).
 *
 * Retrying a timeout re-sends a byte-identical request: same input, same prompt,
 * same model. It is a DETERMINISTIC failure, not a transient one, so the retry
 * is very unlikely to behave differently — while costing another full timeout
 * window of server-side generation (which is billed even though the response
 * never arrives). Actions logs bear this out; across three runs:
 *
 *   run         retry1  retry2  final
 *   2026-08-01     7       6       5
 *   2026-08-09     9       7       7
 *   2026-07-31     8       7       5
 *
 * i.e. `retry1 ≈ final + 2` every time — of 9 timed-out calls on 08-09, retries
 * rescued 2 and burned 14 extra billed requests doing it.
 *
 * Policy:
 *   - timeouts retry AT MOST once (not `DEEPSEEK_MAX_RETRIES` times)
 *   - non-timeout failures (5xx, network errors) keep the full retry budget —
 *     those really are transient
 *   - phase 2 (rule learning) gets a long deadline but NO timeout retry: it is
 *     best-effort, and one 5-minute window is already an expensive bet
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function abortError(): Error {
  const e = new Error("aborted");
  e.name = "AbortError";
  return e;
}

function okResponse(): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: JSON.stringify({ extracted: {}, confidence: 90 }) } }],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
    }),
  } as unknown as Response;
}

describe("timeout retry policy", () => {
  beforeEach(async () => {
    vi.resetModules();
    process.env.DEEPSEEK_API_KEY = "test-key";
    process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
    process.env.DEEPSEEK_RETRY_BASE_MS = "1";
    // Full budget available — the point is that TIMEOUTS ignore it.
    process.env.DEEPSEEK_MAX_RETRIES = "2";
    delete process.env.SKIP_DEEPSEEK;
    const mod = await import("../../src/lib/deepseek/deepseek.js");
    mod._resetDeepSeekThrottle();
  });

  it("does NOT retry a timeout, no matter the retry budget", async () => {
    const mockFetch = vi.fn(async () => {
      throw abortError();
    });
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("sistic", "raw");

    // BEHAVIOUR CHANGE (2026-08-10): was 2 (one initial + one timeout retry),
    // and 3 before that under the full maxRetries=2 budget. Now 1.
    //
    // The extraction deadline moved 30s -> 5min so heritage-fest prose stops
    // losing its date. Keeping the retry would have made a hung call cost 600s
    // of a serialized 90-minute Actions budget; dropping it holds the worst case
    // at 300s. That trade is what pays for the longer deadline. The retry was
    // already weak — Actions logs showed it rescuing 2 of 9 timed-out calls
    // while burning 14 extra billed requests — and at 300s a rescue also costs
    // 5 more minutes that every queued call waits behind.
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("still uses the full retry budget for transient HTTP failures", async () => {
    let n = 0;
    const mockFetch = vi.fn(async () => {
      n += 1;
      if (n <= 2) return { ok: false, status: 503, json: async () => ({}) } as unknown as Response;
      return okResponse();
    });
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await callDeepSeek("sistic", "raw");

    // 5xx is genuinely transient — keep retrying up to the budget.
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(out?.confidence).toBe(90);
  });

  it("still uses the full retry budget for network errors", async () => {
    let n = 0;
    const mockFetch = vi.fn(async () => {
      n += 1;
      if (n <= 2) throw new Error("ECONNRESET");
      return okResponse();
    });
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("sistic", "raw");

    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("treats a timeout as terminal — a would-be successful retry never happens", async () => {
    // BEHAVIOUR CHANGE (2026-08-10): this case previously asserted that a
    // timeout followed by a success on the single retry resolved. That path no
    // longer exists (TIMEOUT_MAX_RETRIES = 0), so the case is inverted to pin
    // the new contract: even though attempt 2 WOULD have succeeded, it is never
    // made, and the caller gets null. Kept rather than deleted so the give-up is
    // visibly deliberate — this is the cost side of the 5-minute deadline.
    let n = 0;
    const mockFetch = vi.fn(async () => {
      n += 1;
      if (n === 1) throw abortError();
      return okResponse();
    });
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await callDeepSeek("sistic", "raw");

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(out).toBeNull();
  });

  it("gives rule learning a longer deadline and no timeout retry", async () => {
    const seen: number[] = [];
    // Capture the per-attempt deadline by timing how long the abort takes.
    const mockFetch = vi.fn(
      (_u: string, o: { signal: AbortSignal }) =>
        new Promise<Response>((_res, rej) => {
          const t0 = Date.now();
          o.signal.addEventListener("abort", () => {
            seen.push(Date.now() - t0);
            rej(abortError());
          });
        }),
    );
    vi.stubGlobal("fetch", mockFetch);

    // Keep the test fast: shrink both deadlines, preserving the ratio.
    process.env.DEEPSEEK_TIMEOUT_MS = "40";
    process.env.DEEPSEEK_LEARN_TIMEOUT_MS = "160";

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("nparks", "raw", { learnRule: true });

    // Rule learning: ONE attempt, no timeout retry — a 5-minute window is
    // already an expensive bet and the date is safe either way.
    expect(mockFetch).toHaveBeenCalledTimes(1);
    // And it waited on the longer deadline, not the extraction one.
    expect(seen[0]).toBeGreaterThan(80);

    delete process.env.DEEPSEEK_TIMEOUT_MS;
    delete process.env.DEEPSEEK_LEARN_TIMEOUT_MS;
  });

  it("defaults the rule-learning deadline to 5 minutes", async () => {
    const { getLearnTimeoutMs } = await import("../../src/lib/deepseek/deepseek.js");
    expect(getLearnTimeoutMs()).toBe(300_000);
  });
});

/**
 * Extraction deadline raised 30s -> 5min (2026-08-10).
 *
 * Motivation: heritage-fest prose ("9, 16, 23 May • 03:30pm") timed out even
 * with rule generation OFF, so the event got no date at all. Extraction is the
 * call that DECIDES whether an event is dated, so a deadline that cuts it off
 * is strictly worse than waiting.
 *
 * The catch: every DeepSeek call is serialized through
 * acquireThrottleSlot, and the GitHub Actions job is capped at
 * `timeout-minutes: 90`. Under the previous policy (30s deadline x 2 attempts) a
 * fully-hung call cost 60s. Naively raising the deadline to 300s while KEEPING
 * the timeout retry would cost 600s per hung call — and the 2026-08-09 run had 9
 * fully-timed-out groups, which at 10 min each would blow the entire job budget
 * and kill the run mid-scrape, losing every source that had not run yet.
 *
 * So the extra time is bought by dropping the timeout RETRY rather than by
 * adding to the total: ONE 300s attempt, worst case 300s instead of 60s (not
 * 600s). The retry was already known to be a bad bet — a timeout retry re-sends
 * a byte-identical request, and Actions logs showed it rescuing 2 of 9 calls
 * while burning 14 extra billed requests.
 */
describe("DeepSeek extraction deadline", () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.DEEPSEEK_API_KEY = "test-key";
    // Disable the inter-request throttle so these tests don't wait on it.
    process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.DEEPSEEK_TIMEOUT_MS;
    delete process.env.DEEPSEEK_MIN_INTERVAL_MS;
  });

  it("defaults the extraction deadline to 5 minutes", async () => {
    const { getExtractTimeoutMs } = await import("../../src/lib/deepseek/deepseek.js");
    expect(getExtractTimeoutMs()).toBe(300_000);
  });

  it("still honours DEEPSEEK_TIMEOUT_MS as an override", async () => {
    process.env.DEEPSEEK_TIMEOUT_MS = "1234";
    const { getExtractTimeoutMs } = await import("../../src/lib/deepseek/deepseek.js");
    expect(getExtractTimeoutMs()).toBe(1234);
  });
});
