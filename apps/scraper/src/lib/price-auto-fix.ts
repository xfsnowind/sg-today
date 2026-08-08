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
import { supabase } from "./supabase.js";
import {
  callDeepSeekPrice,
  type DeepSeekCallContext,
  type DeepSeekPriceResponse,
} from "./deepseek.js";
import { savePricePattern, clearPricePatternCache } from "./price-runner.js";
import { isRuleBodySafe } from "./rule-safety.js";
import { isRegexPatternSafe } from "@sg-today/rule-safety";

function isDeepSeekSkipped(): boolean {
  return process.env.SKIP_DEEPSEEK === "1" || process.env.SKIP_DEEPSEEK === "true";
}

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
  /** Event context for the digest's per-event DeepSeek call log. */
  ctx?: DeepSeekCallContext,
): Promise<PriceAutoFixResult> {
  const response = await callDeepSeekPrice(source, rawText, ctx);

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
      // SECURITY: reject host-escape bodies before they reach price_patterns;
      // price-runner.runExtract executes them (sandboxed) on every scrape.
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

/**
 * Issue #6 — cron-time + audit-time price-fix step.
 *
 * Reads events whose scraper saved a `raw_price_text` snippet but never
 * landed a numeric price, sends each through DeepSeek via
 * processPriceAutoFix, persists learned patterns + applies prices.
 *
 * Extracted from index.ts so audit.ts can call it without importing
 * index.ts (which would trigger the cron.schedule top-level block).
 */
export async function runPriceFix(): Promise<{ fixed: number }> {
  if (isDeepSeekSkipped()) {
    console.log("\n[price-fix] Skipping price fix (SKIP_DEEPSEEK)");
    return { fixed: 0 };
  }
  if (!process.env.DEEPSEEK_API_KEY) {
    console.log("\n[price-fix] Skipping price fix (no DEEPSEEK_API_KEY)");
    return { fixed: 0 };
  }

  const { data: events } = await supabase
    .from("events")
    .select("id, title, source, raw_price_text")
    .eq("status", "active")
    .eq("is_free", false)
    .is("price_min", null)
    .not("raw_price_text", "is", null);

  if (!events || events.length === 0) {
    console.log("\n[price-fix] No events need price fix");
    return { fixed: 0 };
  }

  console.log(`\n[price-fix] Running on ${events.length} events via DeepSeek...`);

  let fixed = 0;
  for (const ev of events) {
    if (!ev.raw_price_text) continue;
    try {
      const result = await processPriceAutoFix(ev.source, ev.raw_price_text);
      if (result.resolved && result.price) {
        await supabase
          .from("events")
          .update({
            price_min: result.price.min,
            price_max: result.price.max,
            currency: result.price.currency,
            is_free: result.price.isFree,
          })
          .eq("id", ev.id);
        fixed++;
        const marker = result.ruleSaved
          ? result.ruleSavedActive
            ? " (rule saved, active)"
            : " (rule saved, inactive)"
          : "";
        console.log(
          `[price-fix]   → ${ev.title.slice(0, 40)} (${ev.source}): ${result.price.min}-${result.price.max} ${result.price.currency}${marker}`,
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[price-fix] processPriceAutoFix failed for "${ev.title}" (${ev.source}):`,
        message,
      );
    }
  }

  if (fixed > 0) clearPricePatternCache();
  console.log(`[price-fix] Done: ${fixed} events updated`);
  return { fixed };
}
