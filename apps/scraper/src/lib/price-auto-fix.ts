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
import { readErrorMessage } from "@sg-today/supabase-client";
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

/**
 * How long a recorded ask (`events.price_asked_at`) suppresses a re-ask, on BOTH
 * the scrape path (`applyPriceAutoFix`) and the audit path (`runPriceFix`). A
 * price is far more stable than a date but not immutable — a venue can reprice —
 * so suppression is deliberately finite. Lives here rather than in
 * inline-autofix.ts because that module already imports this one, so this
 * direction keeps the dependency acyclic.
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

/** What the audit's price sweep did, or why it could not read its candidates. */
export type PriceFixResult = { fixed: number; failedWrites: number } | { readError: string };

// 1000 matches the default `db-max-rows`.
const PAGE_SIZE = 1000;

/**
 * Issue #6 — cron-time + audit-time price-fix step.
 *
 * Reads events whose scraper saved a `raw_price_text` snippet but never
 * landed a numeric price, sends each through DeepSeek via
 * processPriceAutoFix, persists learned patterns + applies prices.
 *
 * Extracted from index.ts so audit.ts can call it without importing
 * index.ts (which would trigger the cron.schedule top-level block).
 * `sources` limits the scan, as `audit --source` does.
 */
export async function runPriceFix(sources?: Set<string>): Promise<PriceFixResult> {
  if (isDeepSeekSkipped()) {
    console.log("\n[price-fix] Skipping price fix (SKIP_DEEPSEEK)");
    return { fixed: 0, failedWrites: 0 };
  }
  if (!process.env.DEEPSEEK_API_KEY) {
    console.log("\n[price-fix] Skipping price fix (no DEEPSEEK_API_KEY)");
    return { fixed: 0, failedWrites: 0 };
  }

  // `price_asked_at` must be filtered HERE, in the query, not after fetching:
  // this select's shape (is_free=false AND price_min IS NULL AND raw_price_text
  // IS NOT NULL) is now PRECISELY the set of events `applyPriceAutoFix` records
  // as unanswerable, because it writes the snippet back. Without this filter the
  // repeat billing just moves out of the scrape and into every audit run.
  //
  // A stamp older than PRICE_ASK_TTL_DAYS is stale and eligible again, matching
  // the scrape-side suppression window.
  // Guarded for the same reason as the write side: filtering on a column the
  // deployed schema lacks makes the whole query fail, not degrade. Set
  // PRICE_ASKED_COLUMN=0 until the migration is applied.
  const askCutoff = new Date(Date.now() - PRICE_ASK_TTL_DAYS * 86_400_000).toISOString();
  const askedFlag = process.env.PRICE_ASKED_COLUMN;
  const askedColumnEnabled = askedFlag !== "0" && askedFlag !== "false";

  // Paged (#284): PostgREST clamps each response at db-max-rows (1000) without
  // an error. The read pages until the exact `count`, advancing by rows
  // received, and orders on the unique `id` so OFFSET pages neither repeat nor
  // skip rows. Every page is read before any row is written: a written price
  // drops the row out of this filter and would shift later offsets past unread
  // rows. A failed page stops the sweep: supabase-js answers it with
  // `{ data: null, error }`, which used to read as "No events need price fix".
  const events: { id: string; title: string; source: string; raw_price_text: string | null }[] = [];
  for (;;) {
    let query = supabase
      .from("events")
      .select("id, title, source, raw_price_text", { count: "exact" })
      .eq("status", "active")
      .eq("is_free", false)
      .is("price_min", null)
      .not("raw_price_text", "is", null);
    if (sources?.size) query = query.in("source", [...sources]);
    if (askedColumnEnabled) {
      query = query.or(`price_asked_at.is.null,price_asked_at.lt.${askCutoff}`);
    }
    const { data, error, status, count } = await query
      .order("id")
      .range(events.length, events.length + PAGE_SIZE - 1);
    if (error) {
      const readError = readErrorMessage(error, status);
      console.error(`\n[price-fix] events could not be read, price fix not run: ${readError}`);
      return { readError };
    }
    const page = data ?? [];
    events.push(...page);
    if (page.length === 0) break;
    if (count != null && events.length >= count) break;
    if (count == null && page.length < PAGE_SIZE) break;
  }

  if (events.length === 0) {
    console.log("\n[price-fix] No events need price fix");
    return { fixed: 0, failedWrites: 0 };
  }

  console.log(`\n[price-fix] Running on ${events.length} events via DeepSeek...`);

  let fixed = 0;
  let failedWrites = 0;
  for (const ev of events) {
    if (!ev.raw_price_text) continue;
    try {
      const result = await processPriceAutoFix(ev.source, ev.raw_price_text);
      if (result.resolved && result.price) {
        const { error, status } = await supabase
          .from("events")
          .update({
            price_min: result.price.min,
            price_max: result.price.max,
            currency: result.price.currency,
            is_free: result.price.isFree,
          })
          .eq("id", ev.id);
        if (error) {
          failedWrites++;
          console.error(
            `[price-fix] price write failed for ${ev.id} "${ev.title}" (${ev.source}):`,
            readErrorMessage(error, status),
          );
          continue;
        }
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
  console.log(`[price-fix] Done: ${fixed} events updated, ${failedWrites} price writes failed`);
  return { fixed, failedWrites };
}
