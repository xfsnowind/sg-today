/**
 * Phase 2 is gated on `rule_feasible`, not `is_reusable`.
 *
 * The two questions are not the same, and only one of them predicts whether the
 * expensive call can end in a saved rule:
 *
 *   is_reusable    "is this format a consistent pattern other events would use?"
 *   rule_feasible  "could a single regex + short JS function reliably parse this
 *                   format's date AND time from the text alone?"
 *
 * A format can be perfectly consistent and still be impossible to express as a
 * rule — the date lives in an adjacent field, the year is implied by context, the
 * text names a weekday but no date. Those answer `is_reusable: true` and then
 * either return no rule or return one that cannot survive
 * `validateRuleBeforePersist`. Every such call is spent before we learn anything.
 *
 * This matters because every OTHER gate in the phase-2 path — isRuleBodySafe,
 * isRegexPatternSafe, validateRuleBeforePersist — runs AFTER the money is gone.
 * `rule_feasible` is the only one that can decline before spending, which is what
 * CLAUDE.md's "every DeepSeek call must be able to pay for itself" requires.
 *
 * `rule_feasible` is the model's own optimistic self-assessment, so it reduces
 * waste rather than eliminating it. The three post-call safety gates are
 * unchanged and stay mandatory: a learned `extract_function` is executed by
 * `tryRules` on every subsequent scrape.
 *
 * Backward compatibility is load-bearing. A response from the older prompt has no
 * `rule_feasible` field, and treating absent as false would silently stop ALL
 * rule learning for as long as a stale prompt were deployed — the exact class of
 * invisible regression this suite exists to catch. Absent falls back to
 * `is_reusable`; only an explicit `false` blocks.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// vi.hoisted: the deepseek-cache mock below is now async (it spreads the real
// module to keep the cache-write policy unstubbed), which moves factory
// evaluation ahead of plain top-level consts.
const { callDeepSeek } = vi.hoisted(() => ({ callDeepSeek: vi.fn() }));
const saveRule = vi.fn();
const validateRuleBeforePersist = vi.fn();

vi.mock("../../src/lib/deepseek.js", () => ({
  callDeepSeek,
  // Phase 1 goes through the failure-aware entry point; delegate to the same
  // spy so call indices (phase 1 = call 0, phase 2 = call 1) still hold.
  callDeepSeekWithFailure: async (...a: unknown[]) => ({ response: await callDeepSeek(...a) }),
}));
vi.mock("../../src/lib/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn(async () => null),
  putCachedDeepSeekDate: vi.fn(async () => {}),
}));
vi.mock("../../src/lib/deepseek-stats.js", () => ({
  recordDateCacheHit: vi.fn(),
  recordLearnOutcome: vi.fn(),
}));
vi.mock("../../src/lib/rule-engine.js", () => ({
  saveRule,
  // Not covered: these cases exercise the learning path itself.
  isCoveredByActiveRule: async () => false,
}));
vi.mock("../../src/lib/rule-validator.js", () => ({ validateRuleBeforePersist }));

const EXTRACTED = {
  start_date: "2026-09-05",
  start_time: "10:00",
  end_date: null,
  end_time: "12:00",
};

const RULE = {
  pattern_name: "nparks_day",
  regex_pattern: "\\d{2} \\w{3} \\d{4}",
  extract_function: "return null;",
  examples: ["Sat, 05 Sep 2026 10:00AM - 12:00PM"],
};

/** A phase-1 response. `rule_feasible` is omitted unless a test sets it. */
function phase1(over: Record<string, unknown> = {}) {
  return { extracted: EXTRACTED, is_reusable: true, confidence: 95, rule: null, ...over };
}

async function run(over: Record<string, unknown> = {}) {
  callDeepSeek
    .mockResolvedValueOnce(phase1(over))
    .mockResolvedValueOnce(phase1({ ...over, rule: RULE }));
  const { processAutoFix } = await import("../../src/lib/auto-fix.js");
  return processAutoFix("nparks", "Sat, 05 Sep 2026 10:00AM - 12:00PM");
}

describe("processAutoFix: rule_feasible gates phase 2", () => {
  beforeEach(() => {
    // `mockReset` (not `clearAllMocks`) because every test queues TWO
    // `mockResolvedValueOnce` responses but the skip cases consume only one.
    // clearAllMocks wipes the call log and leaves the queue, so the leftover
    // response became the *first* answer in the next test and shifted every
    // assertion by one call.
    callDeepSeek.mockReset();
    saveRule.mockReset();
    validateRuleBeforePersist.mockReset();
    validateRuleBeforePersist.mockResolvedValue({ ok: true });
    saveRule.mockResolvedValue(undefined);
  });

  it("skips phase 2 when rule_feasible is false, even though is_reusable is true", async () => {
    // The case that motivated this: a consistent format the model itself says it
    // cannot turn into a regex + function. Under the old gate this spent a full
    // code-generation call to be told the same thing.
    const r = await run({ rule_feasible: false, is_reusable: true });

    expect(callDeepSeek).toHaveBeenCalledTimes(1);
    expect(saveRule).not.toHaveBeenCalled();
    // The date still commits — phase 1 already answered it.
    expect(r.resolved).toBe(true);
    expect(r.startTime).toBe("2026-09-05T10:00:00+08:00");
  });

  it("runs phase 2 when rule_feasible is true", async () => {
    const r = await run({ rule_feasible: true });

    expect(callDeepSeek).toHaveBeenCalledTimes(2);
    expect(callDeepSeek.mock.calls[1][2].learnRule).toBe(true);
    expect(r.ruleSaved).toBe(true);
  });

  it("falls back to is_reusable when rule_feasible is absent", async () => {
    // Prompt-rollout safety: an older deployed prompt returns no such field, and
    // treating that as false would stop all rule learning with nothing failing.
    const r = await run();

    expect(callDeepSeek).toHaveBeenCalledTimes(2);
    expect(r.ruleSaved).toBe(true);
  });

  it("still declines when rule_feasible is absent and is_reusable is false", async () => {
    await run({ is_reusable: false });

    expect(callDeepSeek).toHaveBeenCalledTimes(1);
    expect(saveRule).not.toHaveBeenCalled();
  });

  it("declines on rule_feasible=false regardless of a true is_reusable and high confidence", async () => {
    // rule_feasible must be authoritative when present, not merely one of two
    // votes — otherwise the cheaper signal never actually saves a call.
    await run({ rule_feasible: false, is_reusable: true, confidence: 100 });

    expect(callDeepSeek).toHaveBeenCalledTimes(1);
  });

  it("still enforces the confidence floor when rule_feasible is true", async () => {
    // Feasibility is orthogonal to correctness: a rule learned from an extraction
    // we do not trust would encode that mistake for every future scrape.
    await run({ rule_feasible: true, confidence: 75 });

    expect(callDeepSeek).toHaveBeenCalledTimes(1);
    expect(saveRule).not.toHaveBeenCalled();
  });
});

/**
 * Reads the phase-1 half of `buildUserPrompt` — the shared `head` plus the
 * `!learnRule` branch, stopping where the learnRule branch begins.
 *
 * Bounded rather than reading the whole file for two reasons: `extract_function`
 * appears in the phase-2 branch (legitimately) and in the price interfaces
 * further down (not a date prompt at all), so an unbounded search would make the
 * "no code generation in phase 1" assertion pass or fail for unrelated reasons.
 */
async function phase1PromptSource(): Promise<string> {
  const { readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");
  const src = readFileSync(resolve(process.cwd(), "src/lib/deepseek.ts"), "utf8");
  const start = src.indexOf("function buildUserPrompt");
  // The phase-1 branch ends at its closing `}`; the phase-2 branch follows with
  // the code-generation TASK 3. Anchor on that task's distinctive wording rather
  // than "TASK 3", which now appears in BOTH branches by design.
  const end = src.indexOf("TASK 3: If reusable, generate", start);
  expect(start, "buildUserPrompt not found").toBeGreaterThan(-1);
  expect(end, "phase-2 code-generation task not found after buildUserPrompt").toBeGreaterThan(
    start,
  );

  // Strip `//` comments: only the template-literal text reaches the model, and the
  // comments around this code necessarily DISCUSS regexes and function bodies to
  // explain why the prompt must not mention them.
  return src
    .slice(start, end)
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
}

describe("phase-1 prompt asks the feasibility question", () => {
  it("names rule_feasible in the non-learning prompt and its JSON schema", async () => {
    // The gate is worthless if the model is never asked. Phase 1 is the CHEAP
    // prompt, so the field must appear in the shared head or the !learnRule
    // branch — not only in the learnRule branch, which phase 1 never uses.
    expect(await phase1PromptSource()).toMatch(/rule_feasible/);
  });

  it("does not ask phase 1 to write any code — that is what made calls time out", async () => {
    // Merely MENTIONING rule generation triggers the model's reasoning mode and
    // costs ~40% more tokens (CLAUDE.md, category two-lane batching). The
    // feasibility question must stay a yes/no judgement, so the phase-1 prompt
    // must not name any code artifact — hence "mechanical text parser" rather
    // than "regex plus a JavaScript function", which reads as a generation cue.
    // `deepseek-split-rule-learning.test.ts` pins the same invariant against the
    // rendered prompt; this checks the source so the intent is visible here too.
    const head = await phase1PromptSource();
    expect(head).not.toMatch(/extract_function/);
    expect(head).not.toMatch(/JavaScript function/i);
    expect(head).not.toMatch(/\bregex\b/i);
  });

  it("asks for no field the code does not read", async () => {
    // An earlier draft of this prompt also requested `rule_blocker` (why the
    // format was infeasible). Nothing consumed it, so it was output tokens bought
    // and thrown away on every phase-1 call — the same defect as an unreachable
    // learned rule, just cheaper. Dropped rather than wired into the digest,
    // because the existing LearnOutcome channel deliberately reports only
    // attempts that SPENT a phase-2 call, and a feasibility skip spends none.
    const head = await phase1PromptSource();
    expect(head).not.toMatch(/rule_blocker/);
  });
});
