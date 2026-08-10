/**
 * Phase-2 rule learning for the per-source INLINE DeepSeek date call sites
 * (sources/sistic.ts, sources/eventbrite.ts).
 *
 * Why this exists: phase-2 learning lives inside `processAutoFix`, but these two
 * sources call `callDeepSeek` directly and read only `extracted` + `confidence`,
 * so they could never learn a rule at ANY confidence — a structural gap, not a
 * bad threshold. It meant a recurring format re-paid for DeepSeek on every scrape
 * instead of landing in `date_format_rules` where `tryRules` serves it free.
 *
 * A separate opt-in helper rather than rerouting those sites through
 * `processAutoFix`: they return a {start,end,date,endDate} shape and own their
 * own answer-cache handling, so rerouting would be a far larger behavioural
 * change than the fix needs (CLAUDE.md: prefer ADD over MODIFY).
 *
 * Best-effort by construction — every failure path returns false and never
 * throws, because the caller has already committed a date.
 */
import { callDeepSeek } from "./deepseek.js";
import { saveRule } from "./rule-engine.js";
import { validateRuleBeforePersist } from "./rule-validator.js";
import { isRuleBodySafe } from "./rule-safety.js";
import { isRegexPatternSafe } from "@sg-today/rule-safety";

/** Mirrors CONFIDENCE_THRESHOLD_ACTIVATE in auto-fix.ts. */
const CONFIDENCE_THRESHOLD_ACTIVATE = 80;

export interface InlineLearnInput {
  /** From the phase-1 response — whether the model judged the format reusable. */
  is_reusable: boolean | undefined;
  /** From the phase-1 response. */
  confidence: number;
  /** Event label for the digest call log. */
  title: string;
}

/**
 * Ask DeepSeek for a reusable rule for `rawText` and persist it. Returns true
 * only when a rule was actually saved.
 *
 * Gated identically to `processAutoFix`: reusable + confidence >= 80, then the
 * body / regex / semantic validators.
 */
export async function learnRuleFromInlineCall(
  source: string,
  rawText: string,
  input: InlineLearnInput,
): Promise<boolean> {
  if (!input.is_reusable || input.confidence < CONFIDENCE_THRESHOLD_ACTIVATE) return false;

  try {
    const learned = await callDeepSeek(source, rawText, {
      title: input.title,
      learnRule: true,
    });
    const rule = learned?.rule;
    if (!rule) return false;

    // SECURITY — all three gates are mandatory: `tryRules` executes a learned
    // body on every later scrape, so a shortcut here admits unvetted generated
    // JS. Same gates, same order, as auto-fix.ts.
    if (!isRuleBodySafe(rule.extract_function)) {
      console.warn(`[inline-learn] ${source}: rule rejected by isRuleBodySafe`);
      return false;
    }
    if (!isRegexPatternSafe(rule.regex_pattern)) {
      console.warn(`[inline-learn] ${source}: rule rejected by isRegexPatternSafe`);
      return false;
    }
    if (!(await validateRuleBeforePersist(source, rule))) {
      console.warn(`[inline-learn] ${source}: rule rejected by validateRuleBeforePersist`);
      return false;
    }

    await saveRule(source, rule, { is_active: true });
    console.log(`[inline-learn] ${source}: learned rule "${rule.pattern_name}"`);
    return true;
  } catch (err) {
    // A phase-2 timeout is the expected failure. The caller's date is already
    // committed; next scrape retries.
    console.warn(
      `[inline-learn] ${source}: phase 2 failed —`,
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}
