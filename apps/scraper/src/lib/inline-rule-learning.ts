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
import { callDeepSeek } from "./deepseek/deepseek.js";
import { saveRule } from "./rules/rule-engine.js";
import { validateRuleBeforePersist } from "./rules/rule-validator.js";
import { isRuleBodySafe } from "./rules/rule-safety.js";
import { isRegexPatternSafe } from "@sg-today/rule-safety";
import { recordLearnOutcome, type LearnRejectReason } from "./deepseek/deepseek-stats.js";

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
  // Pre-gate: no call spent, so nothing to report. Logging a verdict for these
  // would bury the rows that actually cost money among hundreds of free skips —
  // the same signal-burying as counting rule non-matches as failures.
  if (!input.is_reusable || input.confidence < CONFIDENCE_THRESHOLD_ACTIVATE) return false;

  /**
   * Report the verdict, then hand back what the caller should return.
   *
   * Every post-call exit goes through here so a new early return cannot silently
   * skip reporting — a rejected rule that shows up nowhere but `console.warn` is
   * exactly how ~15k tokens a run stayed invisible while the digest said
   * `resolved`. Telemetry is wrapped because the caller has already committed a
   * date and a broken recorder must not be able to fail the scrape it describes.
   */
  const verdict = (
    saved: boolean,
    extra: { pattern_name?: string; reason?: LearnRejectReason },
  ) => {
    try {
      recordLearnOutcome({ source, title: input.title, saved, ...extra });
    } catch (err) {
      // Swallowed so telemetry cannot fail the scrape — but NOT silently. A bare
      // `catch {}` here would mean learning stops being reported with no signal
      // anywhere, which is the same blindness this whole change set exists to
      // remove.
      console.warn(
        `[inline-learn] ${source}: recordLearnOutcome failed —`,
        err instanceof Error ? err.message : String(err),
      );
    }
    return saved;
  };

  try {
    const learned = await callDeepSeek(source, rawText, {
      title: input.title,
      learnRule: true,
    });
    // A null RESPONSE means no request was issued: `callDeepSeek` short-circuits
    // before fetching under SKIP_DEEPSEEK=1 (the audit default) or a missing API
    // key. Nothing was spent, so there is nothing to report — a `no-rule` row here
    // would be a phantom rejection in a deterministic audit run that made zero
    // calls. A spent call that produced nothing returns a response OBJECT whose
    // `rule` is null, which is the case below.
    if (!learned) return false;

    const rule = learned.rule;
    if (!rule) return verdict(false, { reason: "no-rule" });

    // SECURITY — all three gates are mandatory: `tryRules` executes a learned
    // body on every later scrape, so a shortcut here admits unvetted generated
    // JS. Same gates, same order, as auto-fix.ts.
    if (!isRuleBodySafe(rule.extract_function)) {
      console.warn(`[inline-learn] ${source}: rule rejected by isRuleBodySafe`);
      return verdict(false, { reason: "unsafe-body" });
    }
    if (!isRegexPatternSafe(rule.regex_pattern)) {
      console.warn(`[inline-learn] ${source}: rule rejected by isRegexPatternSafe`);
      return verdict(false, { reason: "unsafe-regex" });
    }
    if (!(await validateRuleBeforePersist(source, rule))) {
      console.warn(`[inline-learn] ${source}: rule rejected by validateRuleBeforePersist`);
      return verdict(false, { reason: "failed-validation" });
    }

    await saveRule(source, rule, { is_active: true });
    console.log(`[inline-learn] ${source}: learned rule "${rule.pattern_name}"`);
    return verdict(true, { pattern_name: rule.pattern_name });
  } catch (err) {
    // A phase-2 timeout is the expected failure. The caller's date is already
    // committed; next scrape retries.
    console.warn(
      `[inline-learn] ${source}: phase 2 failed —`,
      err instanceof Error ? err.message : String(err),
    );
    return verdict(false, { reason: "error" });
  }
}
