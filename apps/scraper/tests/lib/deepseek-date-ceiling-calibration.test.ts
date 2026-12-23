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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  recordCallDetail: vi.fn(),
  recordDateCall: vi.fn(),
  recordPriceCall: vi.fn(),
  recordCategoryCall: vi.fn(),
  CATEGORY_BATCH_SOURCE: "category-batch",
}));

/** Completion tokens the two 2026-09-06 answers needed, net of the truncated 800. */
const MEASURED_ANSWER_TOKENS = { gbtbOccurrence: 2_172, sisticDate: 1_799 };

function okResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

const ANSWER = {
  choices: [
    {
      finish_reason: "stop",
      message: {
        content: JSON.stringify({
          extracted: { start_date: "2026-10-22", start_time: "10:00" },
          confidence: 90,
        }),
      },
    },
  ],
  usage: { prompt_tokens: 493, completion_tokens: 1_200, total_tokens: 1_693 },
};

async function maxTokensForFirstAsk(kind?: "date" | "occurrence"): Promise<number> {
  const fetchMock = vi.fn(async () => okResponse(ANSWER));
  vi.stubGlobal("fetch", fetchMock);
  const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
  await callDeepSeek("gbtb", "Thu, 22 Oct - Sun, 29 Nov 2026 / Various Timings", {
    ...(kind ? { kind } : {}),
  });
  return JSON.parse(fetchMock.mock.calls[0]![1]!.body as string).max_tokens as number;
}

describe("DATE_MAX_TOKENS calibration", () => {
  beforeEach(() => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    delete process.env.SKIP_DEEPSEEK;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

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
