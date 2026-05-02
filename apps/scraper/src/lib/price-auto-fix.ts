/**
 * Issue #6 — DeepSeek-driven price autofix.
 *
 * Mirrors lib/auto-fix.ts (date) using the same #8 tiered confidence
 * thresholds:
 *   - RESOLVE (70) — minimum to apply the extracted price to the event
 *   - ACTIVATE (80) — minimum (combined with is_reusable=true) for the
 *     learned pattern to be saved with is_active=true; otherwise the
 *     pattern is still persisted but inactive (admin promotes via
 *     /admin/price-patterns).
 */
import { callDeepSeekPrice, type DeepSeekPriceResponse } from "./deepseek.js";
import { savePricePattern } from "./price-runner.js";

const CONFIDENCE_THRESHOLD_RESOLVE = 70;
const CONFIDENCE_THRESHOLD_ACTIVATE = 80;

export interface PriceAutoFixResult {
  resolved: boolean;
  price: { min: number; max: number; currency: string; isFree: boolean } | null;
  ruleSaved: boolean;
  ruleSavedActive: boolean;
  ruleSaveError: string | null;
  deepseekResponse: DeepSeekPriceResponse | null;
}

export async function processPriceAutoFix(
  source: string,
  rawText: string,
): Promise<PriceAutoFixResult> {
  const response = await callDeepSeekPrice(source, rawText);

  if (!response) {
    return {
      resolved: false,
      price: null,
      ruleSaved: false,
      ruleSavedActive: false,
      ruleSaveError: null,
      deepseekResponse: null,
    };
  }

  const { extracted, is_reusable, confidence, rule } = response;
  const usable = extracted.min != null && extracted.max != null;

  if (confidence >= CONFIDENCE_THRESHOLD_RESOLVE && (usable || extracted.isFree)) {
    const price = {
      min: extracted.min ?? 0,
      max: extracted.max ?? 0,
      currency: extracted.currency ?? "SGD",
      isFree: extracted.isFree,
    };

    let ruleSaved = false;
    let ruleSavedActive = false;
    let ruleSaveError: string | null = null;
    if (rule) {
      const shouldBeActive = is_reusable && confidence >= CONFIDENCE_THRESHOLD_ACTIVATE;
      try {
        await savePricePattern(source, rule, { is_active: shouldBeActive });
        ruleSaved = true;
        ruleSavedActive = shouldBeActive;
      } catch (err) {
        ruleSaveError = err instanceof Error ? err.message : String(err);
        console.error(`[price-autofix] savePricePattern failed for ${source}:`, ruleSaveError);
      }
    }

    return {
      resolved: true,
      price,
      ruleSaved,
      ruleSavedActive,
      ruleSaveError,
      deepseekResponse: response,
    };
  }

  return {
    resolved: false,
    price: null,
    ruleSaved: false,
    ruleSavedActive: false,
    ruleSaveError: null,
    deepseekResponse: response,
  };
}
