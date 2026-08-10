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
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/deepseek-stats.js", () => ({
  recordCallDetail: vi.fn(),
  recordDateCall: vi.fn(),
  recordPriceCall: vi.fn(),
  recordCategoryCall: vi.fn(),
  CATEGORY_BATCH_SOURCE: "category-batch",
}));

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
    const mod = await import("../../src/lib/deepseek.js");
    mod._resetDeepSeekThrottle();
  });

  it("retries a timeout at most once, not the full retry budget", async () => {
    const mockFetch = vi.fn(async () => {
      throw abortError();
    });
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek.js");
    await callDeepSeek("sistic", "raw");

    // 1 initial attempt + 1 timeout retry. Was 3 with maxRetries=2.
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("still uses the full retry budget for transient HTTP failures", async () => {
    let n = 0;
    const mockFetch = vi.fn(async () => {
      n += 1;
      if (n <= 2) return { ok: false, status: 503, json: async () => ({}) } as unknown as Response;
      return okResponse();
    });
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek.js");
    await callDeepSeek("sistic", "raw");

    // 5xx is genuinely transient — keep retrying up to the budget.
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("still uses the full retry budget for network errors", async () => {
    let n = 0;
    const mockFetch = vi.fn(async () => {
      n += 1;
      if (n <= 2) throw new Error("ECONNRESET");
      return okResponse();
    });
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek.js");
    await callDeepSeek("sistic", "raw");

    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("a timeout followed by a success on the single retry still resolves", async () => {
    let n = 0;
    const mockFetch = vi.fn(async () => {
      n += 1;
      if (n === 1) throw abortError();
      return okResponse();
    });
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek.js");
    const out = await callDeepSeek("sistic", "raw");

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(out).not.toBeNull();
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

    const { callDeepSeek } = await import("../../src/lib/deepseek.js");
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
    const { getLearnTimeoutMs } = await import("../../src/lib/deepseek.js");
    expect(getLearnTimeoutMs()).toBe(300_000);
  });
});
