/**
 * The local audit's two sweeps over the stored events (`src/audit.ts`): the
 * category and the price that a scrape would ask DeepSeek about. The daily
 * scrape does the same per event, through `category-fix-buffer.ts` and
 * `price-backstop.ts`.
 */
import { fetchAllPages, MAX_ROWS_PER_READ, readErrorMessage } from "@sg-today/supabase-client";
import { isSuspiciousCategory, withOwnFree } from "../category/categorize.js";
import {
  chunkCategoryBatches,
  processBatch,
  type SuspiciousCategoryEvent,
} from "../category/category-batch.js";
import { getCachedCategoriesBySourceId } from "../deepseek/deepseek-category-cache.js";
import { priceAskedColumnEnabled } from "../price/price-ask-state.js";
import { PRICE_ASK_TTL_DAYS, processPriceAutoFix } from "../price/price-auto-fix.js";
import { clearPricePatternCache } from "../price/price-runner.js";
import { supabase } from "../store/supabase.js";

/**
 * Settle the events whose answer is already stored: write it where the category
 * differs, leave the event alone where it confirms it. Returns how many changed
 * and the events that still have to be asked about.
 */
async function applyStoredAnswers(
  events: SuspiciousCategoryEvent[],
): Promise<{ fixed: number; unanswered: SuspiciousCategoryEvent[] }> {
  const unanswered: SuspiciousCategoryEvent[] = [];
  let fixed = 0;
  for (const source of new Set(events.map((ev) => ev.source))) {
    const group = events.filter((ev) => ev.source === source);
    const answers = await getCachedCategoriesBySourceId(
      source,
      group.flatMap((ev) => ev.source_id ?? []),
    );
    for (const ev of group) {
      const answer = ev.source_id ? answers.get(ev.source_id) : undefined;
      if (!answer) {
        unanswered.push(ev);
        continue;
      }
      const current = ev.category ?? [];
      const category = withOwnFree(answer, current);
      if ([...category].sort().join() === [...current].sort().join()) continue;
      const { error, status } = await supabase.from("events").update({ category }).eq("id", ev.id);
      if (error) {
        console.error(
          `[category-fix] stored answer not written for ${ev.id}: ${readErrorMessage(error, status)}`,
        );
      } else {
        fixed++;
      }
    }
  }
  return { fixed, unanswered };
}

/**
 * Detect events with suspicious categories (see `isSuspiciousCategory`) and fix
 * them via DeepSeek. `sources` limits the scan, as `audit --source` does.
 */
export async function runCategoryFix(
  sources?: Set<string>,
): Promise<{ fixed: number; total: number }> {
  // PostgREST answers at most 1000 rows per request, so read page by page
  // (#283). Ordered by id, or pages could repeat rows and miss others.
  const PAGE_SIZE = 1000;
  const events: Array<SuspiciousCategoryEvent & { review_status?: string | null }> = [];
  for (;;) {
    let query = supabase
      .from("events")
      .select("id, source_id, title, description, source, category, is_free, review_status", {
        count: "exact",
      })
      .eq("status", "active");
    if (sources?.size) query = query.in("source", [...sources]);
    const { data, error, count, status } = await query
      .order("id", { ascending: true })
      .range(events.length, events.length + PAGE_SIZE - 1);
    if (error || !data) {
      console.error("[category-fix] Failed to query events:", error?.message || `HTTP ${status}`);
      return { fixed: 0, total: 0 };
    }
    events.push(...(data as typeof events));
    if (data.length === 0 || events.length >= (count ?? 0)) break;
  }

  // A category an admin confirmed is final, as in the scrape (upsert.ts).
  const suspicious = events.filter(
    (ev) => ev.review_status !== "confirmed" && isSuspiciousCategory(ev.category ?? [], ev.source),
  );

  if (suspicious.length === 0) {
    return { fixed: 0, total: 0 };
  }

  let stored: Awaited<ReturnType<typeof applyStoredAnswers>>;
  try {
    stored = await applyStoredAnswers(suspicious);
  } catch (err) {
    // Without the stored answers the scan would pay for each of them again.
    console.error("[category-fix] Failed to read stored answers, nothing sent:", err);
    return { fixed: 0, total: suspicious.length };
  }

  console.log(
    `[category-fix] Found ${suspicious.length} suspicious events, ` +
      `${suspicious.length - stored.unanswered.length} answered before, ` +
      `sending ${stored.unanswered.length} to DeepSeek...`,
  );

  // Batch to stay under token limits.
  const BATCH_SIZE = 20;
  let totalFixed = stored.fixed;
  let totalKeywords = 0;

  for (const { batch, learnAnchor } of chunkCategoryBatches(stored.unanswered, BATCH_SIZE)) {
    const { fixed, keywordsLearned } = await processBatch(batch, { learnAnchor });
    totalFixed += fixed;
    totalKeywords += keywordsLearned;
  }

  console.log(
    `[category-fix] Done: ${totalFixed} categories updated, ${totalKeywords} keyword rules persisted`,
  );
  return { fixed: totalFixed, total: suspicious.length };
}

function isDeepSeekSkipped(): boolean {
  return process.env.SKIP_DEEPSEEK === "1" || process.env.SKIP_DEEPSEEK === "true";
}

/** What the audit's price sweep did, or why it could not read its candidates. */
export type PriceFixResult = { fixed: number; failedWrites: number } | { readError: string };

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
  const askCutoff = new Date(Date.now() - PRICE_ASK_TTL_DAYS * 86_400_000).toISOString();

  // Every page (#284) is read before any row is written: a written price drops
  // the row out of this filter and would shift later offsets past unread rows.
  // A failed page stops the sweep: supabase-js answers it with
  // `{ data: null, error }`, which used to read as "No events need price fix".
  let events: { id: string; title: string; source: string; raw_price_text: string | null }[];
  try {
    ({ rows: events } = await fetchAllPages(
      async (offset, pageSize) => {
        let query = supabase
          .from("events")
          .select("id, title, source, raw_price_text", { count: "exact" })
          .eq("status", "active")
          .eq("is_free", false)
          .is("price_min", null)
          .not("raw_price_text", "is", null);
        if (sources?.size) query = query.in("source", [...sources]);
        if (priceAskedColumnEnabled()) {
          query = query.or(`price_asked_at.is.null,price_asked_at.lt.${askCutoff}`);
        }
        const { data, error, status, count } = await query
          .order("id")
          .range(offset, offset + pageSize - 1);
        if (error) throw new Error(readErrorMessage(error, status));
        return { rows: data ?? [], total: count };
      },
      MAX_ROWS_PER_READ,
      Infinity,
    ));
  } catch (err) {
    const readError = err instanceof Error ? err.message : String(err);
    console.error(`\n[price-fix] events could not be read, price fix not run: ${readError}`);
    return { readError };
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
