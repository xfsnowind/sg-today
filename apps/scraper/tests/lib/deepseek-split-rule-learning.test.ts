/**
 * Split date extraction from rule learning (2026-08-10).
 *
 * The date prompt asked for THREE things in one call: extract the date (TASK 1),
 * judge reusability (TASK 2), and generate a JS `extract_function` + regex
 * (TASK 3). TASK 3 turns every call into a code-generation task, which is what
 * actually drives the cost:
 *
 *   - A live A/B on 5 real hard formats measured 1,941 output tokens for
 *     `"Sat, 05 Sep 2026 10:00AM - 12:00PM"` — the SIMPLEST input in the set —
 *     because the model spent them writing a rule nobody asked for.
 *   - 3 of those 5 formats did not finish inside a 60s budget at all. In prod
 *     the deadline is 30s, so they time out, retry 3x, and the event ends up
 *     with NO date even though TASK 1 alone would have answered in a second.
 *
 * So rule learning must be opt-in per call site. Only `auto-fix.ts` persists
 * rules; sistic / eventbrite / the occurrence backstop read `extracted` +
 * `confidence` and discard `rule` entirely — they were paying for (and timing
 * out on) generation they never used.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const recordCallDetail = vi.fn();

vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  recordCallDetail,
  recordDateCall: vi.fn(),
  recordPriceCall: vi.fn(),
  recordCategoryCall: vi.fn(),
  CATEGORY_BATCH_SOURCE: "category-batch",
}));

function okResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

const ANSWER = {
  choices: [
    {
      message: {
        content: JSON.stringify({
          extracted: {
            start_date: "2026-09-05",
            start_time: "10:00",
            end_date: null,
            end_time: "12:00",
          },
          is_reusable: true,
          confidence: 95,
          rule: {
            pattern_name: "nparks_day_range",
            regex_pattern: "\\d{2} \\w{3} \\d{4}",
            extract_function: "return null;",
            examples: ["Sat, 05 Sep 2026 10:00AM - 12:00PM"],
          },
        }),
      },
    },
  ],
  usage: { prompt_tokens: 500, completion_tokens: 300, total_tokens: 800 },
};

function promptOf(mockFetch: ReturnType<typeof vi.fn>, callIndex = 0): string {
  const body = JSON.parse(mockFetch.mock.calls[callIndex][1].body as string);
  return body.messages.map((m: { content: string }) => m.content).join("\n");
}

describe("date prompt: rule learning is opt-in", () => {
  beforeEach(async () => {
    vi.resetModules();
    recordCallDetail.mockClear();
    process.env.DEEPSEEK_API_KEY = "test-key";
    process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
    delete process.env.SKIP_DEEPSEEK;
    const mod = await import("../../src/lib/deepseek/deepseek.js");
    mod._resetDeepSeekThrottle();
  });

  it("omits the rule-generation task by default", async () => {
    const mockFetch = vi.fn(async () => okResponse(ANSWER));
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("sistic", "Sat, 05 Sep 2026 10:00AM - 12:00PM", { title: "Walk" });

    const prompt = promptOf(mockFetch);
    // The expensive part: generating a JS function body + regex.
    expect(prompt).not.toMatch(/extract_function/);
    expect(prompt).not.toMatch(/JavaScript function/i);
    // TASK 1 must be untouched — this is the answer every call site needs.
    expect(prompt).toMatch(/start_date/);
    expect(prompt).toMatch(/YYYY-MM-DD/);
  });

  it("still returns a usable date when rule learning is off", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse(ANSWER)),
    );

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    const out = await callDeepSeek("sistic", "Sat, 05 Sep 2026 10:00AM - 12:00PM");

    expect(out?.extracted.start_date).toBe("2026-09-05");
    expect(out?.extracted.start_time).toBe("10:00");
    expect(out?.confidence).toBe(95);
  });

  it("asks for the rule only when learnRule is set", async () => {
    const mockFetch = vi.fn(async () => okResponse(ANSWER));
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("nparks", "Sat, 05 Sep 2026 10:00AM - 12:00PM", { learnRule: true });

    const prompt = promptOf(mockFetch);
    expect(prompt).toMatch(/extract_function/);
    expect(prompt).toMatch(/regex_pattern/);
  });

  it("the three read-only call sites do not request rule generation", async () => {
    // sistic / eventbrite / occurrence read `extracted` + `confidence` and throw
    // `rule` away, so they must never pay for generating it.
    const mockFetch = vi.fn(async () => okResponse(ANSWER));
    vi.stubGlobal("fetch", mockFetch);

    const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
    await callDeepSeek("sistic", "raw", { title: "A" });
    await callDeepSeek("eventbrite", "raw", { title: "B" });
    await callDeepSeek("gbtb", "raw", { title: "C", kind: "occurrence" });

    for (let i = 0; i < 3; i++) {
      expect(promptOf(mockFetch, i)).not.toMatch(/extract_function/);
    }
  });

  // Phase 1 of `processAutoFix` is a call without `learnRule`; its answer's
  // `rule_feasible` decides whether phase 2 is bought (auto-fix.test.ts).
  describe("phase-1 prompt asks the feasibility question", () => {
    async function phase1Prompt(): Promise<string> {
      const mockFetch = vi.fn(async () => okResponse(ANSWER));
      vi.stubGlobal("fetch", mockFetch);
      const { callDeepSeek } = await import("../../src/lib/deepseek/deepseek.js");
      await callDeepSeek("nparks", "Sat, 05 Sep 2026 10:00AM - 12:00PM", { title: "Walk" });
      return promptOf(mockFetch);
    }

    /** The top-level keys of the JSON the prompt asks for, in order. */
    function schemaKeys(prompt: string): string[] {
      const schema = prompt.slice(prompt.indexOf("Return JSON:\n{"));
      return [...schema.slice(0, schema.indexOf("\n}")).matchAll(/^ {2}"(\w+)":/gm)].map(
        (m) => m[1],
      );
    }

    it("names rule_feasible in the non-learning prompt and its JSON schema", async () => {
      // The gate is worthless if the model is never asked. Phase 1 is the CHEAP
      // prompt, so the field must be in the prompt phase 1 actually sends.
      expect(await phase1Prompt()).toContain('\n  "rule_feasible": true/false,\n');
    });

    it("does not ask phase 1 to write any code — that is what made calls time out", async () => {
      // Merely MENTIONING rule generation triggers the model's reasoning mode and
      // costs ~40% more tokens (CLAUDE.md, category two-lane batching). The
      // feasibility question must stay a yes/no judgement, so the phase-1 prompt
      // must not name any code artifact — hence "mechanical text parser" rather
      // than "regex plus a JavaScript function", which reads as a generation cue.
      const prompt = await phase1Prompt();
      expect(prompt).not.toMatch(/extract_function/);
      expect(prompt).not.toMatch(/JavaScript function/i);
      expect(prompt).not.toMatch(/\bregex\b/i);
    });

    it("asks for no field the code does not read", async () => {
      // An earlier draft of this prompt also requested `rule_blocker` (why the
      // format was infeasible). Nothing consumed it, so it was output tokens bought
      // and thrown away on every phase-1 call — the same defect as an unreachable
      // learned rule, just cheaper. Dropped rather than wired into the digest,
      // because the existing LearnOutcome channel deliberately reports only
      // attempts that SPENT a phase-2 call, and a feasibility skip spends none.
      expect(schemaKeys(await phase1Prompt())).toEqual([
        "extracted",
        "is_reusable",
        "rule_feasible",
        "confidence",
        "rule",
      ]);
    });
  });
});
