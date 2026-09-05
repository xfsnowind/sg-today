/**
 * A `failed` DeepSeek row must say WHY it failed.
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

const USAGE = { prompt_tokens: 493, completion_tokens: 800, total_tokens: 1293 };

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

describe("DeepSeek failure kinds", () => {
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

  it("labels a max_tokens cut-off `truncated`, not `failed`", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(200, truncatedBody())),
    );

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek.js");
    const out = await callDeepSeekWithFailure("gbtb", "Thu, 22 Oct – Sun, 29 Nov 2026", {
      title: "Race to Sustainability! 2026",
      kind: "occurrence",
    });

    expect(out.response).toBeNull();
    expect(out.failure).toBe("truncated");
    expect(recordCallDetail.mock.calls[0][0].outcome).toBe("truncated");
    // The tokens were still billed and must still be reported. Both
    // generations' worth: a truncation earns one escalated re-ask (see
    // deepseek-truncation-escalation.test.ts), and this prompt truncates at
    // both ceilings, so the row carries 2x the usage of a single attempt.
    expect(recordCallDetail.mock.calls[0][0].usage).toEqual({
      prompt: 986,
      completion: 1600,
      total: 2586,
    });
  });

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

    const { fetchDeepSeekJsonWithUsage } = await import("../../src/lib/deepseek.js");
    const out = await fetchDeepSeekJsonWithUsage({}, "test-key", "test");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(out.attempts).toBe(1);
    expect(out.failure).toBe("truncated");
  });

  it("separates a permanent HTTP error from a truncation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(403, {})),
    );

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek.js");
    const out = await callDeepSeekWithFailure("esplanade", "raw", { title: "Blocked" });

    expect(out.failure).toBe("http");
    expect(recordCallDetail.mock.calls[0][0].outcome).toBe("failed");
  });

  it("separates an all-attempts timeout from a truncation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw abortError();
      }),
    );

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek.js");
    const out = await callDeepSeekWithFailure("nparks", "raw", { title: "Hung" });

    expect(out.failure).toBe("timeout");
    expect(recordCallDetail.mock.calls[0][0].outcome).toBe("failed");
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

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek.js");
    const out = await callDeepSeekWithFailure("luma", "raw", { title: "Chatty" });

    expect(out.failure).toBe("unparseable");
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

    const { callDeepSeekWithFailure } = await import("../../src/lib/deepseek.js");
    const out = await callDeepSeekWithFailure("gbtb", "raw", { title: "Just Fit" });

    expect(out.response).not.toBeNull();
    expect(out.failure).toBeUndefined();
    expect(recordCallDetail.mock.calls[0][0].outcome).toBe("resolved");
  });

  it("callDeepSeek keeps its response-or-null shape for existing callers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(200, truncatedBody())),
    );

    const { callDeepSeek } = await import("../../src/lib/deepseek.js");
    const res = await callDeepSeek("gbtb", "raw", { title: "Back Compat" });

    expect(res).toBeNull();
  });
});
