/**
 * Phase 2 of the date backstop: ask DeepSeek for a rule that reads a date
 * format, and save it in `date_format_rules`, so the format stops costing a call.
 */
import type { DeepSeekResponse } from "@sg-today/types";
import { callDeepSeek } from "../deepseek/deepseek.js";
import { recordLearnOutcome, type LearnRejectReason } from "../deepseek/deepseek-stats.js";
import { checkRuleCandidate } from "./learned-rules.js";
import { isCoveredByActiveRule, saveRule } from "./rule-engine.js";
import { validateRuleBeforePersist } from "./rule-validator.js";

/** The least date confidence worth a rule. A saved rule is active at once, so nothing below it is asked for. */
const LEARN_CONFIDENCE = 80;

/** What became of the rule a learning call was asked for. */
export type RuleVerdict =
  | { saved: true; patternName: string }
  | {
      saved: false;
      reason: LearnRejectReason;
      /** What the digest prints. Absent for `no-rule`, which it does not print as a failed save. */
      error?: string;
    };

/**
 * Learn a rule from a text whose date was just read as `response`. Null when no
 * call was spent.
 *
 * Best-effort: the date is already known, so a call that fails or a rule that is
 * rejected only means the next scrape gets another chance.
 */
export async function learnDateRule(
  source: string,
  rawText: string,
  response: DeepSeekResponse,
  title?: string,
): Promise<RuleVerdict | null> {
  if (!(await isWorthLearning(source, rawText, response))) return null;

  // Null when no request was made (SKIP_DEEPSEEK, no API key) or none was
  // answered. Neither is reported: a verdict is about a rule, and the call log
  // has the failed call.
  const reply = await callDeepSeek(source, rawText, { title, learnRule: true });
  if (!reply) return null;

  const verdict = await saveCandidate(source, reply.rule);
  // The digest's "Rule learning" section. `inline-rule-learning.ts` reports with
  // the same reasons, so that one rejection has one spelling there.
  try {
    recordLearnOutcome({
      source,
      title: title ?? rawText.slice(0, 60),
      saved: verdict.saved,
      ...(verdict.saved ? { pattern_name: verdict.patternName } : { reason: verdict.reason }),
    });
  } catch (err) {
    // Telemetry must not cost the date. Logged, because a silent catch here
    // would end the reporting of rule learning with no sign anywhere.
    console.warn(
      `[autofix] recordLearnOutcome failed for ${source}:`,
      err instanceof Error ? err.message : String(err),
    );
  }
  return verdict;
}

/**
 * Is a second call worth its tokens? The only gate that can decline before the
 * money is gone: `saveCandidate`'s checks run on a response that is paid for.
 */
async function isWorthLearning(
  source: string,
  rawText: string,
  response: DeepSeekResponse,
): Promise<boolean> {
  if (!response.extracted.start_date || !(response.confidence >= LEARN_CONFIDENCE)) return false;

  // `rule_feasible` ("could a regex + short function express this format"), not
  // `is_reusable` ("is this format consistent"). A format can be consistent and
  // still inexpressible (date in an adjacent field, year implied by context, a
  // weekday named with no date), which answers is_reusable=true and then returns
  // no rule, or one that cannot survive validateRuleBeforePersist.
  //
  // Absent (not false) falls back to `is_reusable`: a response from an older
  // deployed prompt carries no such field, and treating absent as false would
  // silently stop ALL rule learning for as long as a stale prompt were live.
  if (!(response.rule_feasible ?? response.is_reusable)) return false;

  // A rule learned for a text that an active rule already reads is a clone (see
  // `isCoveredByActiveRule`). Callers reach here for reasons a date rule cannot
  // fix: sportshub applies a rule's result only when it carries a clock time, so
  // "13 Oct 2026" arrives covered or not.
  try {
    if (!(await isCoveredByActiveRule(source, rawText))) return true;
  } catch (err) {
    console.warn(
      `[autofix] rule coverage check failed for ${source}, learning anyway:`,
      err instanceof Error ? err.message : String(err),
    );
    return true;
  }
  console.log(
    `[autofix] ${source}: an active rule already parses this text — not learning a clone`,
  );
  return false;
}

/** Save a proposed rule once it passes every gate: `tryRules` runs it on each later scrape. */
async function saveCandidate(source: string, rule: DeepSeekResponse["rule"]): Promise<RuleVerdict> {
  if (!rule) return { saved: false, reason: "no-rule" };

  // The checks are in the `try` with the save. One that throws costs the rule, not the
  // date the rule was learned from, which is applied and stored after this (#713).
  try {
    const unsafe = checkRuleCandidate(rule);
    if (unsafe) return { saved: false, reason: unsafe.reason, error: unsafe.message };

    // I8: replay the candidate against its own examples and recent rows of the
    // source BEFORE persisting. Catches the P0c failure mode where DeepSeek
    // confidently learns a rule that mis-derives time (returns "00:00") even though
    // it extracts the date correctly.
    if (!(await validateRuleBeforePersist(source, rule))) {
      return {
        saved: false,
        reason: "failed-validation",
        error: "rule rejected by validateRuleBeforePersist (I8)",
      };
    }

    await saveRule(source, rule, { is_active: true });
    return { saved: true, patternName: rule.pattern_name };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.error(`[autofix] saveRule failed for ${source}:`, error);
    return { saved: false, reason: "error", error };
  }
}
