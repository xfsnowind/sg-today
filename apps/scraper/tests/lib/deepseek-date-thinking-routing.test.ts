/**
 * Only the date shapes that were MEASURED safe get thinking disabled.
 *
 * The category batch disables thinking outright (measured -96%, quality held),
 * but the date path is not one job — it is several, and they answered very
 * differently when thinking was switched off. Measured 2026-09-06 against the
 * real inputs that actually reach DeepSeek (found by running `extractDateTime`
 * over all 11,998 rows carrying `raw_date_text`, then keeping the ones every
 * layer failed to parse):
 *
 *   shape              n    thinking off
 *   single            12    12/12  ✓
 *   range             12    12/12  ✓
 *   multi-list        12     8/12  — picks a LATER date from the list
 *   multi-list+range   6     0/6   — unreliable
 *   indeterminate      5     4/5   (the 4 "Multiple dates" correctly answer null)
 *
 * So the split is empirical, not a guess: a single date and a plain range have
 * one defensible answer and the model finds it without deliberating, while
 * choosing WHICH of "3, 9, 23 May" is next is exactly the relative-date
 * reasoning that thinking provides. Getting that wrong is not a cheap error —
 * the wrong answers carried confidence 90-95, above `auto-fix.ts`'s apply
 * threshold of 80, so they would be written to the DB and file the event on the
 * wrong day.
 *
 * `reasoning_effort: "low"` is deliberately NOT used as a middle tier. DeepSeek
 * maps `low -> low`, which is still real reasoning: measured on the category
 * batch at 699 output tokens/event against a 700 baseline — no saving. It also
 * cannot be combined with `thinking: {type: "disabled"}`, so a third tier would
 * add a branch that buys nothing.
 *
 * Occurrence keeps thinking too. It shares this endpoint and prompt verbatim
 * (`buildUserPrompt` never sees `ctx.kind`), but it is only invoked when a
 * source flagged an event recurring AND its own `parseOccurrenceText` produced
 * no sessions at all (`upsert.ts`) — by construction the hard, multi-session
 * cases, which is the group that needs deliberation most.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dateTextNeedsThinking } from "../../src/lib/deepseek/date-thinking-policy.js";

describe("dateTextNeedsThinking", () => {
  it("does not need thinking for a single date", () => {
    // heritage-fest / mandai, 31 of the 95 real fallthrough inputs.
    for (const t of [
      "2 May • 10:00am •",
      "3 May 2026",
      "17 May • 02:00pm •",
      "23 May • 04:00pm •",
      "1 May • 11:15am •",
    ]) {
      expect(dateTextNeedsThinking(t)).toBe(false);
    }
  });

  it("does not need thinking for a plain range", () => {
    // 22 of the 95. One start date, unambiguous.
    for (const t of [
      "11 May – 7 Jun 2026",
      "18 Apr – 22 May 2026",
      "1 - 24 May • 09:00am •",
      "2 – 31 May 2026",
      "5 Sept – 1 Nov 2026",
    ]) {
      expect(dateTextNeedsThinking(t)).toBe(false);
    }
  });

  it("needs thinking for a comma or ampersand list", () => {
    // 31 of the 95. Choosing which entry is "next" is the reasoning step.
    for (const t of [
      "30 & 31 May 2026",
      "10, 24 May • 02:30pm •",
      "4, 11, 18 May • 06:30pm •",
      "2, 9, 16, 23 May • 09:30am •",
      "20 Jun & 4 Jul 2026",
    ]) {
      expect(dateTextNeedsThinking(t)).toBe(true);
    }
  });

  it("needs thinking for a list mixed with ranges", () => {
    // 6 of the 95, and the shape thinking-off got 0/6 on.
    for (const t of [
      "1 - 2, 10 May • 05:00pm •",
      "2 – 3 & 9 – 10 May 2026",
      "2 - 3, 9 - 10, 16 - 17, 23 - 24 May • 02:00pm •",
      "15 - 16, 23, 30 May • 06:15pm •",
    ]) {
      expect(dateTextNeedsThinking(t)).toBe(true);
    }
  });

  it("needs thinking for recurring prose", () => {
    // Rare among current rows but the most reasoning-dependent of all: the
    // answer is not in the text, it has to be computed from today.
    for (const t of [
      "Every Friday : 7PM to 9PM",
      "Every Thursdays : 8PM to 10.30PM",
      "Every Sat & Sun only Various timings",
      "Weekly on Mondays",
    ]) {
      expect(dateTextNeedsThinking(t)).toBe(true);
    }
  });

  it("needs thinking for indeterminate prose", () => {
    // "Multiple dates" answers null under both modes, but prose with no
    // determinate answer is where an unbounded chain-of-thought showed up
    // (gbtb's "Various Timings", 10,750 tokens) — that is a ceiling problem,
    // not a reason to stop reasoning about it.
    for (const t of [
      "Multiple dates",
      "Thu, 22 Oct – Sun, 29 Nov 2026 / Various Timings",
      "The Keppel Centre for Art Education will be temporarily closed",
    ]) {
      expect(dateTextNeedsThinking(t)).toBe(true);
    }
  });

  it("treats an unrecognised shape as needing thinking", () => {
    // Fail SAFE. A new source's format defaults to the mode that measured
    // better on hard input; the cheap mode is opt-in per shape, never the
    // fallback, so an unseen format cannot silently lose accuracy.
    for (const t of ["", "   ", "TBC", "see website for details", "第二场 9 月"]) {
      expect(dateTextNeedsThinking(t)).toBe(true);
    }
  });

  /**
   * A LITERAL ISO timestamp needs no deliberation — the answer is not inferred
   * from the text, it IS the text.
   *
   * eventbrite builds its DeepSeek input by concatenating title + the API's own
   * `Start:`/`End:` ISO timestamps + 800 chars of description
   * (`sources/eventbrite.ts:418`). That composite reaches here as one string, and
   * every shape heuristic above misreads it:
   *
   *   - `DATE_TOKEN` matches "6th GPF" (ordinal + any word) and "26 Singapore"
   *     (year tail + place), so a 2-token minimum is met by pure noise
   *   - the commas in "Mgt, 5-9 Oct" and "Start: ..., End: ..." then satisfy
   *     LIST_SEPARATOR, so it routes as a multi-date LIST
   *
   * Measured 2026-09-10 on the real row that burned 7,106 tokens for nothing
   * ("6th GPF Exe. Program on Global Ports Mgt, 5-9 Oct 2026 Singapore"),
   * replaying the verbatim production payload:
   *
   *   thinking ON   8 runs: answer 61-87 tokens, reasoning 357-2,400 (6.7x spread)
   *                         1/8 hit the 2,400 ceiling with reasoning=2,400 and
   *                         answer=0 — `finish_reason: length`, content "",
   *                         cached as a confidence-0 negative
   *   thinking OFF  6 runs: 60 output tokens, zero variance, correct 6/6
   *
   * Both modes returned the same date (2026-10-05 09:00 -> 2026-10-09). The
   * reasoning bought nothing except the tail risk that truncated the answer.
   *
   * This is an ADD, not a loosening: it fires only when a full ISO-8601
   * timestamp is literally present, a shape none of the cases above can produce.
   */
  it("does not need thinking when the text carries a literal ISO timestamp", () => {
    for (const t of [
      // The verbatim eventbrite row, from deepseek_date_cache.
      "6th GPF Exe. Program on  Global Ports Mgt, 5-9 Oct 2026 Singapore. Start: 2026-10-05T01:00:00.000Z, End: 2026-10-09T09:00:00.000Z. 6th GPF Global Ports Management Executive Program,   5-9 Oct 2026 Singapore",
      // Same builder, a title with no month — still an ISO answer in the text.
      "Tech 2.0 Conference Singapore. Start: 2026-12-02T00:00:00.000Z, End: 2026-12-04T10:00:00.000Z. Tech 2.0 Conference focuses on artificial intelligence.",
      // Offset form, not just Z.
      "Workshop. Start: 2026-10-05T09:00:00+08:00, End: unknown. Join us.",
    ]) {
      expect(dateTextNeedsThinking(t)).toBe(false);
    }
  });

  it("still needs thinking for a bare ISO DATE with no time", () => {
    // The guard is deliberately narrow: `2026-10-05` alone is already handled
    // by DATE_TOKEN as a single date, and a LIST of them
    // ("2026-10-05, 2026-10-12") must keep reasoning — picking which is next is
    // the very thing thinking-off measured 8/12 on. Only a full timestamp
    // (date + T + clock) short-circuits.
    expect(dateTextNeedsThinking("2026-10-05, 2026-10-12, 2026-10-19")).toBe(true);
  });
});

/**
 * ...and the decision has to reach the WIRE.
 *
 * A pure policy that nothing sends is the same defect as the `usage.reasoning`
 * field that was recorded but never aggregated: the tests pass, the behaviour
 * never changes. These assert the request body `fetch` actually receives.
 */
describe("the request body carries the routing decision", () => {
  beforeEach(() => {
    process.env.DEEPSEEK_API_KEY = "test-key";
    process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
    delete process.env.SKIP_DEEPSEEK;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    delete process.env.DEEPSEEK_MIN_INTERVAL_MS;
  });

  async function bodyFor(rawText: string, ctx?: Record<string, unknown>) {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                extracted: { start_date: "2026-05-02", start_time: "10:00" },
                confidence: 95,
              }),
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
      }),
    }));
    vi.stubGlobal("fetch", fetchMock as never);
    const mod = await import("../../src/lib/deepseek/deepseek.js");
    mod._resetDeepSeekThrottle();
    await mod.callDeepSeek("heritage-fest", rawText, ctx as never);
    return JSON.parse((fetchMock.mock.calls[0] as never as [string, { body: string }])[1].body);
  }

  it("omits thinking for a single date, so the model does not deliberate", async () => {
    expect((await bodyFor("2 May • 10:00am •")).thinking).toEqual({ type: "disabled" });
  });

  it("omits thinking for a plain range", async () => {
    expect((await bodyFor("11 May – 7 Jun 2026")).thinking).toEqual({ type: "disabled" });
  });

  it("leaves thinking ON for a multi-date list", async () => {
    // Absent, not `{type:"enabled"}` — enabled is DeepSeek's default and
    // sending it would be a second way to say the same thing.
    expect((await bodyFor("3, 9, 23 May • 04:00pm •")).thinking).toBeUndefined();
  });

  it("leaves thinking ON for an occurrence call regardless of how simple the text looks", async () => {
    // The text alone would route to the cheap path; the KIND overrides it,
    // because the backstop only runs when a source's own occurrence parser
    // produced nothing.
    const body = await bodyFor("2 May • 10:00am •", { kind: "occurrence", title: "x" });
    expect(body.thinking).toBeUndefined();
  });

  it("leaves thinking ON for rule learning", async () => {
    const body = await bodyFor("2 May • 10:00am •", { learnRule: true, title: "x" });
    expect(body.thinking).toBeUndefined();
  });

  it("keeps temperature on both branches", async () => {
    // Inert while thinking is on, live when it is off — and 0.1 is what we want
    // either way. Dropping it would default the cheap branch to 1.0.
    expect((await bodyFor("2 May • 10:00am •")).temperature).toBe(0.1);
    expect((await bodyFor("3, 9, 23 May • 04:00pm •")).temperature).toBe(0.1);
  });
});
