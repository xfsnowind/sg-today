/**
 * Retry-aware token accounting (2026-08-10 investigation).
 *
 * The scrape digest reported 17 logical calls on 2026-08-10 while the DeepSeek
 * console billed 33 HTTP requests. The gap is retries: `fetchDeepSeekJson-
 * WithUsage` returns only the LAST attempt's `usage`, so tokens burned by an
 * attempt that was retried never reached the digest at all. GitHub Actions logs
 * for 07-31 / 08-01 / 08-09 each show 5-7 groups of
 * `timeout, retry 1/2 → retry 2/2 → timeout (final)` — 15-21 HTTP requests per
 * run that are billed but produce nothing.
 *
 * These tests pin the accounting contract:
 *   - usage accumulates ACROSS attempts, not last-write-wins
 *   - the number of HTTP attempts is reported so the digest can show the
 *     billed-request count next to the logical-call count
 *   - a call whose attempts all timed out is distinguishable from a call that
 *     genuinely returned no usage
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deepseekLedger, type DeepSeekLedger } from "../helpers/deepseek-ledger.js";

const USAGE_A = { prompt_tokens: 1000, completion_tokens: 2000, total_tokens: 3000 };
const USAGE_B = { prompt_tokens: 1100, completion_tokens: 2200, total_tokens: 3300 };

function okBody(usage: unknown) {
  return {
    choices: [{ message: { content: JSON.stringify({ extracted: {}, confidence: 95 }) } }],
    usage,
  };
}

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function abortError(): Error {
  const e = new Error("The operation was aborted");
  e.name = "AbortError";
  return e;
}

describe("retry-aware token accounting", () => {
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

  it("sums usage across a retried attempt instead of keeping only the last", async () => {
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        n += 1;
        // Attempt 1: transient 500 that STILL carried a usage block (the
        // provider generated and billed tokens before failing).
        if (n === 1) return response(500, { usage: USAGE_A });
        return response(200, okBody(USAGE_B));
      }),
    );

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("sistic", "9 May 2026, 7pm", { title: "Retried Event" });

    expect(n).toBe(2);
    // ONE row, and it carries 3000 (attempt 1, billed then discarded) + 3300
    // (attempt 2).
    expect(deepseek.calls()).toEqual([
      {
        source: "sistic",
        kind: "date",
        title: "Retried Event",
        outcome: "resolved",
        usage: { prompt: 2100, completion: 4200, total: 6300 },
        attempts: 2,
      },
    ]);
  });

  it("reports how many HTTP attempts a logical call cost", async () => {
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        n += 1;
        if (n < 3) return response(503, {});
        return response(200, okBody(USAGE_A));
      }),
    );

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("eventbrite", "raw", { title: "Three Attempts" });

    expect(deepseek.calls()).toEqual([
      {
        source: "eventbrite",
        kind: "date",
        title: "Three Attempts",
        outcome: "resolved",
        usage: { prompt: 1000, completion: 2000, total: 3000 },
        attempts: 3,
      },
    ]);
    // What the provider bills, next to the ONE logical call.
    expect(deepseek.stats().total_http_requests).toBe(3);
    expect(deepseek.stats().total_api_calls).toBe(1);
  });

  it("marks an all-attempts-timed-out call as billed-but-unknown", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw abortError();
      }),
    );

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await callDeepSeek("sistic", "raw", { title: "Timed Out" });

    expect(out).toBeNull();
    // 1 attempt (was 2, and 3 before that): TIMEOUT_MAX_RETRIES is now 0, since
    // re-sending an identical request is a deterministic failure and the
    // deadline is 5 minutes — a retry would cost another full window.
    //
    // The contract under test is unchanged and still the point of this case: the
    // attempt IS billed by the provider even though no response body ever
    // arrived, so it must be counted rather than treated as free.
    //
    // No usage block could be read, but the attempts were NOT free. The digest
    // needs to tell this apart from a single-attempt usage-less response.
    expect(deepseek.calls()).toEqual([
      {
        source: "sistic",
        kind: "date",
        title: "Timed Out",
        outcome: "failed",
        attempts: 1,
        timed_out: true,
      },
    ]);
    expect(deepseek.stats().timed_out_calls).toBe(1);
    expect(deepseek.stats().timed_out_http_requests).toBe(1);
  });

  it("does not flag a single-attempt success as timed out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(200, okBody(USAGE_A))),
    );

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("gbtb", "raw", { title: "Clean Call" });

    // No `timed_out` key at all: toEqual fails on `timed_out: false` as well.
    expect(deepseek.calls()).toEqual([
      {
        source: "gbtb",
        kind: "date",
        title: "Clean Call",
        outcome: "resolved",
        usage: { prompt: 1000, completion: 2000, total: 3000 },
        attempts: 1,
      },
    ]);
    expect(deepseek.stats().timed_out_calls).toBe(0);
  });

  it("does not retry a permanent 4xx whose body cannot be parsed for usage", async () => {
    // Regression: reading `usage` off an error response must be fully isolated.
    // A response object with no `json` method (or a non-JSON body, e.g. an HTML
    // 502 page) previously threw INSIDE the ok-check, escaped into the outer
    // network-error catch, and turned a permanent 401 into 3 billed attempts.
    const mockFetch = vi.fn(async () => ({ ok: false, status: 401 }) as unknown as Response);
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await callDeepSeek("sistic", "auth fail", { title: "Bad Key" });

    expect(out).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    // One attempt, and not a timeout — a fast permanent rejection.
    expect(deepseek.calls()).toEqual([
      { source: "sistic", kind: "date", title: "Bad Key", outcome: "failed", attempts: 1 },
    ]);
  });

  it("accumulates usage on the price path too", async () => {
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        n += 1;
        if (n === 1) return response(429, { usage: USAGE_A });
        return response(200, okBody(USAGE_B));
      }),
    );

    const { callDeepSeekPrice } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeekPrice("visitsg", "Tickets from $20", { title: "Priced Event" });

    expect(deepseek.calls()).toEqual([
      {
        source: "visitsg",
        kind: "price",
        title: "Priced Event",
        outcome: "resolved",
        usage: { prompt: 2100, completion: 4200, total: 6300 },
        attempts: 2,
      },
    ]);
  });
});
