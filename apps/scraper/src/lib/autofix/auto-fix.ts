import { askDate, DATE_POLICY, type DateAnswer, type DateSpan } from "../deepseek/date-answer.js";
import { learnDateRule, type RuleVerdict } from "../rules/date-rule-learning.js";

/** The least confidence a fresh date is applied with. Below it the event goes to review. */
const APPLY_CONFIDENCE = 70;

export interface AutoFixResult {
  /** There is a date to apply: `startTime`, and `endTime` when it has one. */
  resolved: boolean;
  startTime: string | null;
  endTime: string | null;
  /**
   * Why there is one, or none. "The model answered" is `answer.kind`, and never
   * "there is a response": an answer from the cache has none, and reading that as
   * "no answer" would take the event out of the digest's review count.
   */
  answer: DateAnswer<DateSpan>;
  /** What became of the rule this call asked for. Null when it asked for none. */
  learned: RuleVerdict | null;
}

/**
 * Read one raw date text with DeepSeek, and learn a rule for its format.
 *
 * Two calls, not one. The first asks for the date alone and decides whether the
 * event gets one, so it must stay cheap and fast. With the rule in the same
 * request it timed out at 30s and lost the date too; see the header of
 * tests/lib/auto-fix-two-phase.test.ts for the measured before/after.
 */
export async function processAutoFix(
  source: string,
  rawText: string,
  /** Label for the digest's per-event DeepSeek call log. Without it the log
   * shows the start of the raw text. */
  ctx?: { title?: string },
): Promise<AutoFixResult> {
  let learned: RuleVerdict | null = null;
  const answer = await askDate(DATE_POLICY, source, rawText, {
    title: ctx?.title,
    beforeStore: async (response) => {
      learned = await learnDateRule(source, rawText, response, ctx?.title);
    },
  });

  const dates = datesToApply(answer);
  return {
    resolved: dates !== null,
    startTime: dates?.start ?? null,
    endTime: dates?.end ?? null,
    answer,
    learned,
  };
}

/** A stored date is applied as it is: the confidence it needed was checked when it was stored. */
function datesToApply(answer: DateAnswer<DateSpan>): DateSpan | null {
  if (answer.kind !== "answered") return null;
  const isStored = answer.response === null;
  return isStored || answer.confidence >= APPLY_CONFIDENCE ? answer.dates : null;
}
