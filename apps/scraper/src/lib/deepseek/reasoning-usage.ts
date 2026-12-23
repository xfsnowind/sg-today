/**
 * How token usage adds up — the rule, with no state.
 *
 * Separate from `deepseek-stats.ts` for the same reason
 * `deepseek-answer-policy.ts` is separate from `deepseek-cache.ts`: that module
 * holds process-wide mutable counters, and 18 test suites `vi.mock` it
 * wholesale. A shared pure helper living there would be stubbed out by every
 * one of them — so the rule below would be untested exactly where it is used,
 * and each of those suites would need a mock entry for a 3-line function.
 *
 * Every place that sums usage calls `addUsage`: per attempt inside
 * `fetchDeepSeekJsonWithUsage`, the date escalation in `deepseek.ts`, the
 * category batch's anchor re-ask in `category-fix.ts`, and per run inside
 * `recordCallDetail`'s aggregation. Each used to write the sum by hand. The
 * first cut of the reasoning field implemented the per-attempt half and
 * forgot the aggregate, which is how `category-fix.ts` and CLAUDE.md came to
 * tell readers to "check `reasoning` in the digest" against a field the digest
 * never carried. The anchor re-ask dropped it the same way until #77.
 */
import type { DeepSeekTokenUsage } from "./deepseek-stats.js";

/**
 * Add two optional reasoning counts, keeping the field ABSENT only when neither
 * side reported one.
 *
 * A generation that reported reasoning and one that did not must not cancel
 * out. Dropping the field understates spend we genuinely measured; treating the
 * silent side as 0 claims a measurement we never got — and a measured 0 is the
 * evidence that `thinking: {type: "disabled"}` took effect, so the two must stay
 * distinguishable. Summing what exists makes the value an honest lower bound.
 *
 * Returned as a spreadable object so callers build `{...usage, ...sumReasoning()}`
 * without an `if`, keeping "absent" genuinely absent rather than `undefined`-valued.
 */
export function sumReasoning(a: number | undefined, b: number | undefined): { reasoning?: number } {
  if (a === undefined && b === undefined) return {};
  return { reasoning: (a ?? 0) + (b ?? 0) };
}

/** Add up what two generations cost. A side without a usage block adds nothing. */
export function addUsage<B extends DeepSeekTokenUsage | undefined>(
  a: DeepSeekTokenUsage | undefined,
  b: B,
): DeepSeekTokenUsage | B {
  if (!a) return b;
  if (!b) return a;
  return {
    prompt: a.prompt + b.prompt,
    completion: a.completion + b.completion,
    total: a.total + b.total,
    ...sumReasoning(a.reasoning, b.reasoning),
  };
}
