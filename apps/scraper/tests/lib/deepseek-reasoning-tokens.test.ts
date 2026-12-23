/**
 * Reasoning tokens must be recorded, because they are the whole bill and were
 * invisible.
 *
 * DeepSeek returns `usage.completion_tokens_details.reasoning_tokens` on every
 * thinking-mode response, and nothing read it. That is why a doubling of the
 * category bill between 2026-08-31 (~610 tok/event) and 2026-09-06 (~1,269)
 * could not be diagnosed from the digest: the token totals were right, but the
 * one number that says WHY they moved was dropped on the floor. Reconstructing
 * it afterwards took arithmetic over batch sizes and two wrong hypotheses.
 *
 * Measured on 2026-09-06, a 10-event anchor batch reported 8,887 completion
 * tokens of which 8,587 were reasoning — 96.6%. The answer itself was ~300
 * tokens. So `completion` alone cannot distinguish "the model wrote more" from
 * "the model thought more", and only the latter responds to
 * `thinking: {type: "disabled"}`.
 *
 * Each case reads the real stats module, and pins the value in BOTH places the
 * digest reads it: on the CALL ROW and in the run's `total_tokens`. Both halves
 * are needed: the first cut of this change populated the call row, and three
 * comments then told a future reader to "check `reasoning` in the digest",
 * while the aggregation silently dropped it. This suite used to mock
 * `deepseek-stats.js` wholesale, which is how it could not see that. The
 * per-(source, kind) buckets are pinned in `deepseek-reasoning-aggregates.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deepseekLedger, type DeepSeekLedger } from "../helpers/deepseek-ledger.js";

function okResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

const ANSWER = {
  extracted: { start_date: "2026-10-22", start_time: "10:00" },
  confidence: 90,
};

function reply(usage: Record<string, unknown>) {
  return {
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify(ANSWER) } }],
    usage,
  };
}

describe("reasoning-token accounting", () => {
  let deepseek: DeepSeekLedger;

  beforeEach(async () => {
    deepseek = await deepseekLedger();
    process.env.DEEPSEEK_API_KEY = "test-key";
    delete process.env.SKIP_DEEPSEEK;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("records reasoning tokens split out of the completion total", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        okResponse(
          reply({
            prompt_tokens: 490,
            completion_tokens: 2_647,
            total_tokens: 3_137,
            completion_tokens_details: { reasoning_tokens: 2_602 },
          }),
        ),
      ),
    );

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("gbtb", "Thu, 22 Oct 2026");

    // The number that explains the bill: 98% of this generation was deliberation.
    const usage = { prompt: 490, completion: 2_647, total: 3_137, reasoning: 2_602 };
    expect(deepseek.calls().map((c) => c.usage)).toEqual([usage]);
    expect(deepseek.stats().total_tokens).toEqual(usage);
  });

  it("records zero reasoning when thinking was disabled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        okResponse(
          reply({
            prompt_tokens: 411,
            completion_tokens: 25,
            total_tokens: 436,
            completion_tokens_details: { reasoning_tokens: 0 },
          }),
        ),
      ),
    );

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("gbtb", "Thu, 22 Oct 2026");

    const usage = { prompt: 411, completion: 25, total: 436, reasoning: 0 };
    expect(deepseek.calls().map((c) => c.usage)).toEqual([usage]);
    expect(deepseek.stats().total_tokens).toEqual(usage);
  });

  it("omits the field entirely when the provider reports no details block", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        okResponse(reply({ prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 })),
      ),
    );

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("gbtb", "Thu, 22 Oct 2026");

    // Absent must stay distinguishable from a measured zero: one says "we did
    // not learn anything", the other says "it really did not think". Strict, so
    // a `reasoning` key of any value fails.
    const usage = { prompt: 100, completion: 50, total: 150 };
    expect(deepseek.calls().map((c) => c.usage)).toStrictEqual([usage]);
    expect(deepseek.stats().total_tokens).toStrictEqual(usage);
  });

  it("sums reasoning across attempts, like the other usage fields", async () => {
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        n += 1;
        return n === 1
          ? ({
              ok: true,
              status: 200,
              json: async () => ({
                choices: [{ finish_reason: "length", message: { content: '{"extr' } }],
                usage: {
                  prompt_tokens: 493,
                  completion_tokens: 2_400,
                  total_tokens: 2_893,
                  completion_tokens_details: { reasoning_tokens: 2_380 },
                },
              }),
            } as unknown as Response)
          : okResponse(
              reply({
                prompt_tokens: 493,
                completion_tokens: 1_800,
                total_tokens: 2_293,
                completion_tokens_details: { reasoning_tokens: 1_700 },
              }),
            );
      }),
    );

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("sistic", "raw prose");

    const usage = {
      prompt: 493 + 493,
      completion: 2_400 + 1_800,
      total: 2_893 + 2_293,
      reasoning: 2_380 + 1_700,
    };
    expect(deepseek.calls().map((c) => c.usage)).toEqual([usage]);
    expect(deepseek.stats().total_tokens).toEqual(usage);
  });
});
