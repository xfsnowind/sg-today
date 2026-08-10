/**
 * Inline DeepSeek autofix helpers — there is no post-scrape cron; DeepSeek runs
 * during the scrape so `applyDateAutoFix` / `applyPriceAutoFix` fix the event
 * in-memory before `upsertEvents`.
 *
 * `applyOccurrenceAutoFix` has a different call site: it runs from INSIDE
 * `upsertEvents`, because the recurring-event post-loop reads
 * `_pendingOccurrences` *after* `upsertEvents` returns.
 *
 * All three go through the scrape-session dedup map so parallel events with
 * identical raw text share one DeepSeek HTTP call.
 */

import type { ScraperEvent } from "@sg-today/types";
import { processAutoFix } from "./auto-fix.js";
import { processPriceAutoFix } from "./price-auto-fix.js";
import { callDeepSeek } from "./deepseek.js";
import { dedupedDeepSeekCall } from "./scrape-session-dedup.js";
import { supabase } from "./supabase.js";
import { recordDateAutoResolved, recordDateNeedsReview, recordPriceFix } from "./autofix-buffer.js";

/**
 * Apply DeepSeek autofix to an event whose date pipeline returned null /
 * incomplete results. Mutates the event in place:
 *
 *   - confident answer (`resolved=true`, `startTime` set):
 *       writes start_time / end_time + sets review_status = "auto_resolved"
 *   - DeepSeek replied but with low confidence (`deepseekResponse !== null`,
 *     `resolved=false`): sets review_status = "needs_review"
 *   - DeepSeek short-circuited (SKIP_DEEPSEEK or no API key →
 *     `deepseekResponse === null`): no-op
 *   - no `raw_date_text` to send: no-op
 *
 * Dedup key `(source, raw_date_text)`: two such events share one call AND the
 * same result, so both get identical start_time / end_time. Intentional — the
 * answer describes the *date format*, not the specific event.
 */
export async function applyDateAutoFix(event: ScraperEvent, source: string): Promise<void> {
  if (!event.raw_date_text) return;

  // Only the originator actually ran processAutoFix (siblings got the cached
  // promise), so `ruleSaved` must be true only there — otherwise `rulesSaved`
  // counts events instead of unique DB writes. Its title also labels the call in
  // the digest's per-event log.
  let isOriginator = false;
  const result = await dedupedDeepSeekCall(source, event.raw_date_text, () => {
    isOriginator = true;
    return processAutoFix(source, event.raw_date_text!, { title: event.title });
  });

  if (result.resolved && result.startTime) {
    event.start_time = result.startTime;
    if (result.endTime) {
      event.end_time = result.endTime;
    }
    event.review_status = "auto_resolved";
    recordDateAutoResolved({
      title: event.title,
      source,
      time: result.startTime,
      ruleSaved: isOriginator && result.ruleSaved,
      ruleSaveError: isOriginator ? (result.ruleSaveError ?? undefined) : undefined,
    });
    return;
  }

  // resolved=false → confidence below threshold or no start_date extracted.
  if (result.deepseekResponse !== null) {
    event.review_status = "needs_review";
    recordDateNeedsReview({
      title: event.title,
      source,
      rawText: event.raw_date_text,
      confidence: result.deepseekResponse.confidence,
    });
  }
  // deepseekResponse === null → SKIP_DEEPSEEK or no API key: no work happened,
  // so leave the event untouched and record nothing.
}

/**
 * Apply DeepSeek price autofix to an event whose hardcoded price extractor and
 * `tryPricePatterns` both missed. The caller passes the price-relevant prose
 * snippet. Mutates the event in place:
 *
 *   - confident answer (`resolved=true`, `price !== null`):
 *       writes price_min / price_max / currency / is_free
 *   - DeepSeek replied but with low confidence (`deepseekResponse !== null`,
 *     `resolved=false`): no-op (event keeps its null prices; future scrape
 *     re-attempts)
 *   - DeepSeek short-circuited (SKIP_DEEPSEEK or no API key →
 *     `deepseekResponse === null`): no-op
 *   - empty / undefined snippet: no-op
 *
 * Dedup key `(\`price:${source}\`, snippet)`. The `price:` prefix keeps this
 * namespace separate from `applyDateAutoFix`'s inside the shared
 * `scrape-session-dedup` map, so a byte-identical date string and price snippet
 * can never collide and return the wrong-typed cached promise.
 */
export async function applyPriceAutoFix(
  event: ScraperEvent,
  source: string,
  snippet: string,
): Promise<void> {
  if (!snippet) return;

  // Snapshot pre-patch values so the digest can render an "old -> new" delta.
  const oldPrice = {
    min: event.price_min ?? null,
    max: event.price_max ?? null,
    isFree: event.is_free ?? false,
  };

  let isOriginator = false;
  const result = await dedupedDeepSeekCall(`price:${source}`, snippet, () => {
    isOriginator = true;
    return processPriceAutoFix(source, snippet, { title: event.title });
  });

  if (result.resolved && result.price) {
    event.price_min = result.price.min;
    event.price_max = result.price.max;
    event.currency = result.price.currency;
    event.is_free = result.price.isFree;
    recordPriceFix({
      title: event.title,
      source,
      oldPrice,
      newPrice: {
        min: result.price.min,
        max: result.price.max,
        currency: result.price.currency,
      },
      ruleSaved: isOriginator && result.ruleSaved,
      ruleSaveError: isOriginator ? (result.ruleSaveError ?? undefined) : undefined,
    });
  }
  // Low-confidence or short-circuit: leave the event untouched. With no
  // post-scrape cron there is nothing to "save the snippet for", so we don't
  // write raw_price_text.
}

/**
 * Single-occurrence backstop for `is_recurring=true` events whose
 * `parseOccurrenceText` materialised no occurrence rows.
 *
 * On a confident answer (`confidence >= 80` with `extracted.start_date`) sets
 * `event._pendingOccurrences` to a single-row array; the scraper's
 * post-`upsertEvents` loop then inserts it into `event_occurrences`.
 *
 *   - no `raw_date_text`: no-op
 *   - already has `_pendingOccurrences`: no-op
 *   - DeepSeek returns null (SKIP_DEEPSEEK / no API key): no-op
 *   - DeepSeek confidence < 80: no-op (occurrence backstop is stricter
 *     than date autofix's RESOLVE=70 — a wrong single occurrence is
 *     more visible to users than a wrong start_time on the parent row)
 *   - DeepSeek answer has no `start_date`: no-op
 *
 * Dedup key namespaced as `occurrence:${source}` because both helpers can run
 * for the same `(source, raw_date_text)` pair yet need separate calls:
 * `applyDateAutoFix` goes through `processAutoFix` (saves date_format_rules)
 * while this calls `callDeepSeek` directly (no rule save).
 */
export async function applyOccurrenceAutoFix(event: ScraperEvent, source: string): Promise<void> {
  if (!event.raw_date_text) return;
  if (event._pendingOccurrences?.length) return;

  // Don't clobber occurrences from a prior scrape's successful
  // parseOccurrenceText: upsertOccurrences runs DELETE+INSERT in the scraper's
  // post-loop, so a DeepSeek call here would shrink an 8-row schedule to a 1-row
  // backstop. Look up by (source, source_id) — the event isn't upserted yet at
  // this call site, so `event.id` isn't available.
  const { data: parent } = await supabase
    .from("events")
    .select("id")
    .eq("source", source)
    .eq("source_id", event.source_id)
    .maybeSingle();
  if (parent) {
    const { count } = await supabase
      .from("event_occurrences")
      .select("id", { count: "exact", head: true })
      .eq("event_id", parent.id);
    if (count && count > 0) return;
  }

  const result = await dedupedDeepSeekCall(`occurrence:${source}`, event.raw_date_text, () =>
    // kind: "occurrence" — this reuses the date endpoint, but the digest must
    // attribute the cost to the occurrence backstop, not to date extraction.
    callDeepSeek(source, event.raw_date_text!, { title: event.title, kind: "occurrence" }),
  );

  if (!result || result.confidence < 80 || !result.extracted.start_date) return;

  event._pendingOccurrences = [
    {
      date: result.extracted.start_date,
      start_time: result.extracted.start_time ?? null,
      end_time: result.extracted.end_time ?? null,
    },
  ];
}
