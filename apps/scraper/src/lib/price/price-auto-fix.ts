/**
 * Issue #6 — DeepSeek-driven price autofix.
 *
 * Mirrors lib/autofix/auto-fix.ts (date) using the same #8 tiered confidence
 * thresholds:
 *   - RESOLVE (70) — minimum to apply the extracted price to the event
 *   - ACTIVATE (80) — minimum (combined with is_reusable=true) for the
 *     learned pattern to be saved with is_active=true; otherwise the
 *     pattern is still persisted but inactive (admin promotes via
 *     /admin/price-patterns).
 */
import {
  callDeepSeekPrice,
  type DeepSeekCallContext,
  type DeepSeekPriceResponse,
} from "../deepseek/deepseek.js";
import { savePricePattern } from "./price-runner.js";
import { isRuleBodySafe } from "../rules/rule-safety.js";
import { isRegexPatternSafe } from "@sg-today/rule-safety";

const CONFIDENCE_THRESHOLD_RESOLVE = 70;
const CONFIDENCE_THRESHOLD_ACTIVATE = 80;

/**
 * How long a recorded ask (`events.price_asked_at`) suppresses a re-ask, on BOTH
 * the scrape path (`applyPriceAutoFix`) and the audit path (`runPriceFix`). A
 * price is far more stable than a date but not immutable — a venue can reprice —
 * so suppression is deliberately finite.
 */
export const PRICE_ASK_TTL_DAYS = 30;

export interface PriceAutoFixResult {
  resolved: boolean;
  price: { min: number; max: number; currency: string; isFree: boolean } | null;
  ruleSaved: boolean;
  ruleSavedActive: boolean;
  ruleSaveError: string | null;
  deepseekResponse: DeepSeekPriceResponse | null;
  /** The call was made and its answer overran PRICE_MAX_TOKENS. */
  truncated: boolean;
}

export async function processPriceAutoFix(
  source: string,
  rawText: string,
  /** Event context for the digest's per-event DeepSeek call log. */
  ctx?: DeepSeekCallContext,
): Promise<PriceAutoFixResult> {
  const { response, failure } = await callDeepSeekPrice(source, rawText, ctx);

  if (!response) {
    return {
      resolved: false,
      price: null,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      deepseekResponse: null,
      truncated: failure === "truncated",
    };
  }

  const { extracted, is_reusable, confidence, rule } = response;
  const confident = confidence >= CONFIDENCE_THRESHOLD_RESOLVE;

  // Rule save is INDEPENDENT of whether this answer's price is usable. A
  // one-sided answer ("priced below S$15,000" -> min null, max 15000) used to
  // discard the rule along with the price, which is why `price_patterns` held 0
  // rows after months of scrapes. The regex's reusability does not depend on this
  // event's price being complete — and once the rule lands, `tryPricePatterns`
  // intercepts the prose BEFORE DeepSeek, which is what stops the repeat billing.
  let ruleSaved = false;
  let ruleSavedActive = false;
  let ruleSaveError: string | null = null;
  if (rule && confident) {
    const shouldBeActive = is_reusable && confidence >= CONFIDENCE_THRESHOLD_ACTIVATE;
    // SECURITY: reject host-escape bodies before they reach price_patterns;
    // price-runner.runExtract executes them (sandboxed) on every scrape. Widening
    // WHEN a rule is saved must not widen WHAT is accepted.
    if (!isRuleBodySafe(rule.extract_function)) {
      ruleSaveError = "rule rejected by isRuleBodySafe (unsafe extract_logic body)";
    } else if (!isRegexPatternSafe(rule.regex_pattern)) {
      ruleSaveError = "rule rejected by isRegexPatternSafe (ReDoS-prone regex_pattern)";
    } else {
      try {
        await savePricePattern(source, rule, { is_active: shouldBeActive });
        ruleSaved = true;
        ruleSavedActive = shouldBeActive;
      } catch (err) {
        ruleSaveError = err instanceof Error ? err.message : String(err);
        console.error(`[price-autofix] savePricePattern failed for ${source}:`, ruleSaveError);
      }
    }
  }

  // Applying a price still requires BOTH bounds (or an explicit free flag).
  // Deliberately unchanged: for the two real production snippets a one-sided
  // write would record a wrong ticket price — "priced below S$15,000" is the
  // artwork price and "$10 minimum spend" is an F&B condition, neither is
  // admission. Distinguishing a ticket price from an incidental amount is a
  // separate problem from extracting a number.
  const usable = extracted.min != null && extracted.max != null;
  const applied = confident && (usable || extracted.isFree);

  if (applied) {
    return {
      resolved: true,
      price: {
        min: extracted.min ?? 0,
        max: extracted.max ?? 0,
        currency: extracted.currency ?? "SGD",
        isFree: extracted.isFree,
      },
      ruleSaved,
      ruleSavedActive,
      ruleSaveError,
      deepseekResponse: response,
      truncated: false,
    };
  }

  return {
    resolved: false,
    price: null,
    ruleSaved,
    ruleSavedActive,
    ruleSaveError,
    deepseekResponse: response,
    truncated: false,
  };
}
