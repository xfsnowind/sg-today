/**
 * Which raw date texts need DeepSeek to deliberate — the policy, with no I/O.
 *
 * Pure and separate from `deepseek.ts` so it can be tested directly against the
 * real production strings, the same reason `deepseek-answer-policy.ts` and
 * `reasoning-usage.ts` live on their own.
 *
 * WHY A SPLIT AT ALL. The category batch disables thinking outright: its answer
 * is a fixed-shape row per event, and switching reasoning off measured -96% with
 * quality held or improved. The date path is not one job. Measured 2026-09-06
 * against the inputs that actually reach DeepSeek — found by running
 * `extractDateTime` over all 11,998 rows with `raw_date_text` and keeping the
 * ones every layer failed — thinking-off split sharply by shape:
 *
 *   single            12/12 correct
 *   range             12/12 correct
 *   multi-list         8/12  — returned a LATER entry from the list
 *   multi-list+range   0/6   — unreliable
 *
 * A single date and a plain range have one defensible answer sitting in the
 * text. Deciding which of "3, 9, 23 May" comes next is relative-date reasoning,
 * and the wrong answers came back at confidence 90-95 — above `auto-fix.ts`'s
 * apply threshold of 80 — so they would be written to the DB and file the event
 * on the wrong day. Cheap mode is therefore opt-in per shape.
 *
 * NOT `reasoning_effort: "low"` as a middle tier: DeepSeek maps `low -> low`,
 * still real reasoning (measured 699 output tokens/event on the category batch
 * against a 700 baseline — no saving), and it cannot be combined with
 * `thinking: {type: "disabled"}`, so the third tier would add a branch that buys
 * nothing.
 *
 * Occurrence calls keep thinking regardless of text shape — see
 * `needsThinkingForCall`.
 */

import type { DeepSeekCallKind } from "./deepseek-stats.js";

/** A comma or ampersand joining date components — "10, 24 May", "30 & 31 May". */
const LIST_SEPARATOR = /[,&]/;

/**
 * Recurring prose, where the answer is not in the text at all and has to be
 * computed from today's date. The most reasoning-dependent shape there is.
 */
const RECURRING =
  /\b(every|weekly|fortnightly|monthly|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?)\b/i;

/**
 * Prose that names no determinate session. Kept on the thinking path
 * deliberately: gbtb's "Various Timings" is what produced 10,750 unbounded
 * tokens on 2026-09-04, and the fix for that was a ceiling
 * (`DATE_MAX_TOKENS`), not less reasoning. Answering "there is no single day"
 * confidently is itself a judgement worth paying for — it is what makes the
 * negative cacheable (see `deepseek-answer-policy.ts`).
 */
const INDETERMINATE = /\b(various|multiple|tbc|tba|onwards|closed|temporarily|see\s+website)\b/i;

/**
 * A full ISO-8601 timestamp — date + `T` + clock. "2026-10-05T01:00:00.000Z",
 * "2026-10-05T09:00:00+08:00".
 *
 * Requires the TIME half. A bare `2026-10-05` is left to `DATE_TOKEN`, which
 * already treats it as a single date, and a list of bare ISO dates must keep
 * reasoning — choosing which entry is next is the shape thinking-off scored
 * 8/12 on. Only a complete timestamp means "the answer is transcription, not
 * inference".
 *
 * Exists because `eventbrite.ts:418` feeds DeepSeek a CONCATENATION — title +
 * the API's own `Start:`/`End:` timestamps + 800 chars of description — and
 * every shape heuristic below misreads it. In the row measured on 2026-09-10,
 * `DATE_TOKEN` matched "6th GPF" (ordinal + any word) and "26 Singapore" (year
 * tail + place name), so the 2-token minimum was met by noise alone; the commas
 * in "Mgt, 5-9 Oct" and "Start: ..., End: ..." then satisfied LIST_SEPARATOR and
 * routed it as a multi-date list. Cost: 7,106 tokens across a base + escalated
 * call, both truncated, answer never emitted, result cached as a confidence-0
 * negative. Thinking off answered it in 60 tokens, 6/6 correct.
 */
const ISO_TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * A date-like token: "2 May", "May 2", "3 May 2026", "2026-05-03".
 * Used to decide whether the text names a date at all.
 */
const DATE_TOKEN =
  /(\d{1,2}\s*(?:st|nd|rd|th)?\s+[A-Za-z]{3,9})|([A-Za-z]{3,9}\s+\d{1,2})|(\d{4}-\d{2}-\d{2})/g;

/**
 * A list of BARE day numbers sharing one trailing month — "10, 24 May",
 * "30 & 31 May 2026", "2, 9, 16, 23 May".
 *
 * This is the shape that made counting whole date tokens useless: only the last
 * entry carries the month, so "2, 9, 16, 23 May" contains exactly ONE full
 * token ("23 May") while naming four sessions. Matching the separator pattern
 * directly is what distinguishes it from "Wed, 04 Feb - Wed, 30 Dec 2026",
 * where the commas follow weekday names and the text is still a plain range.
 */
const BARE_DAY_LIST = /\d{1,2}\s*(?:st|nd|rd|th)?\s*[,&]\s*\d{1,2}\b/;

/**
 * Does this raw date text need thinking mode enabled?
 *
 * Fails SAFE: anything unrecognised — empty, prose, a new source's format, a
 * non-Latin script — returns true. The cheap mode is granted only to shapes
 * measured safe, so an unseen format cannot silently lose accuracy; the cost of
 * being wrong here is a wrong date at high confidence, and the cost of being
 * conservative is a few hundred tokens.
 */
export function dateTextNeedsThinking(rawText: string): boolean {
  const s = (rawText ?? "").replace(/\s+/g, " ").trim();
  if (!s) return true;

  if (RECURRING.test(s)) return true;
  if (INDETERMINATE.test(s)) return true;

  // A LITERAL timestamp is not a date to be inferred — it is the answer,
  // already written out. Checked AFTER the two guards above deliberately: a
  // composite that also says "every Friday" or "various timings" has a
  // determinate-looking timestamp AND a recurring schedule, and the schedule is
  // the harder, more authoritative signal (eventbrite's own parsers run before
  // DeepSeek precisely to catch that case, `sources/eventbrite.ts:387`).
  if (ISO_TIMESTAMP.test(s)) return false;

  // A separator only matters when it joins DATES. Two shapes qualify:
  //   - bare day numbers sharing a month: "10, 24 May", "30 & 31 May 2026"
  //   - two full date tokens joined by one: "20 Jun & 4 Jul 2026"
  // Neither is true of "Wed, 04 Feb - Wed, 30 Dec 2026", whose commas follow
  // weekday names — that is a plain range, and treating it as a list would push
  // every sistic-style range onto the expensive path for nothing.
  if (BARE_DAY_LIST.test(s)) return true;

  const dateTokens = s.match(DATE_TOKEN)?.length ?? 0;
  if (dateTokens >= 2 && LIST_SEPARATOR.test(s)) {
    // Only when the separator sits BETWEEN two date tokens, not after a
    // weekday. Strip weekday-comma pairs first, then re-check.
    const withoutWeekdayCommas = s.replace(
      /\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)[a-z]*\s*,/gi,
      " ",
    );
    if (LIST_SEPARATOR.test(withoutWeekdayCommas)) return true;
  }

  // A single date, or a range between two dates: one start date, in the text.
  if (dateTokens >= 1) return false;

  // Text with no recognisable date token at all — prose, an ID, an empty
  // placeholder. Let the model reason about it.
  return true;
}

/**
 * Does this CALL need thinking mode, accounting for what the caller is asking
 * for as well as the text?
 *
 * `occurrence` always keeps thinking. It shares this endpoint and prompt
 * verbatim (`buildUserPrompt` never receives the kind), but it is only invoked
 * when a source flagged an event as recurring AND its own `parseOccurrenceText`
 * produced no sessions at all (`upsert.ts`) — so by construction these are the
 * hard multi-session cases, the group that needs deliberation most, regardless
 * of how simple the raw text happens to look.
 *
 * `learn` likewise: phase-2 rule generation emits a regex and a JS function
 * body, which is code generation rather than extraction, and its ceiling
 * (`LEARN_MAX_TOKENS`) is already a deliberate one-shot bet.
 */
export function needsThinkingForCall(opts: {
  rawText: string;
  /**
   * Typed off `DeepSeekCallKind` rather than re-listing its members. The
   * literal union was hand-copied here, so #61 adding an `onsale` kind broke
   * this signature at the call site in `deepseek.ts` while every test stayed
   * green — a duplicated union only fails where it is passed, not where it is
   * declared. Importing the type makes a new kind a no-op here, which is the
   * correct behaviour: only `occurrence` and `learnRule` force thinking.
   */
  kind?: DeepSeekCallKind;
  learnRule?: boolean;
}): boolean {
  if (opts.learnRule) return true;
  if (opts.kind === "occurrence") return true;
  return dateTextNeedsThinking(opts.rawText);
}
