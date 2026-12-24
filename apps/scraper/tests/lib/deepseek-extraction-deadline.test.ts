/**
 * Extraction deadline raised 30s -> 5min (2026-08-10).
 *
 * Motivation: heritage-fest prose ("9, 16, 23 May • 03:30pm") timed out even
 * with rule generation OFF, so the event got no date at all. Extraction is the
 * call that DECIDES whether an event is dated, so a deadline that cuts it off
 * is strictly worse than waiting.
 *
 * The catch, and why this file exists: every DeepSeek call is serialized through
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
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

function abortError(): Error {
  const e = new Error("The operation was aborted");
  e.name = "AbortError";
  return e;
}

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

  it("makes only ONE attempt when an extraction call times out", async () => {
    // This is the load-bearing assertion. A second attempt would double the
    // worst case to 10 minutes of a serialized 90-minute job budget.
    const mockFetch = vi.fn(
      (_url: string, o: { signal: AbortSignal }) =>
        new Promise<Response>((_res, rej) => {
          o.signal.addEventListener("abort", () => rej(abortError()));
        }),
    );
    vi.stubGlobal("fetch", mockFetch);
    process.env.DEEPSEEK_TIMEOUT_MS = "20";

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    const result = await callDeepSeek("heritage-fest", "9, 16, 23 May • 03:30pm");

    expect(result).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("still retries a transient 5xx — those really are transient", async () => {
    // Only the TIMEOUT retry is being given up. Dropping 5xx retries too would
    // regress a genuinely recoverable failure.
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  extracted: {
                    start_date: "2026-05-09",
                    start_time: "15:30",
                    end_date: null,
                    end_time: null,
                  },
                  confidence: 90,
                  is_reusable: false,
                  rule: null,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
      });
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    const result = await callDeepSeek("heritage-fest", "9, 16, 23 May • 03:30pm");

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result?.extracted.start_date).toBe("2026-05-09");
  });
});
