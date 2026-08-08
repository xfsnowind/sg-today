/**
 * Inline DeepSeek autofix helpers.
 *
 * The plan in docs/superpowers/plans/2026-05-03-inline-autofix-removal.md
 * deletes the post-scrape 5:00 SGT cron and pushes DeepSeek calls into the
 * scrape itself. Sources that previously wrote
 * `review_status = "extraction_fallback"` (date) or
 * `event.raw_price_text = snippet` (price) and waited for the cron now
 * call `applyDateAutoFix` / `applyPriceAutoFix` directly, fixing the
 * event in-memory before `upsertEvents`.
 *
 * `applyOccurrenceAutoFix` is the third helper, with a different call
 * site: it runs from INSIDE `upsertEvents` (not by the scraper before),
 * because the recurring-event post-loop reads `_pendingOccurrences`
 * *after* `upsertEvents` returns to insert into `event_occurrences`.
 *
 * All three helpers are wired through the scrape-session dedup map so
 * parallel events with identical raw text share one DeepSeek HTTP call.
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
 * The dedup key is `(source, raw_date_text)`. Two events with the same
 * (source, raw_date_text) in the same scrape session share one DeepSeek
 * call AND the same result — both get patched with identical
 * start_time / end_time. That's intentional: the result describes the
 * *date format*, not the specific event, so it applies equally to all
 * events with that text.
 */
export async function applyDateAutoFix(event: ScraperEvent, source: string): Promise<void> {
  if (!event.raw_date_text) return;

  // The originator flag distinguishes the first caller (which actually
  // ran processAutoFix and may have saved a rule) from dedup siblings
  // that received the cached promise. The buffer's `ruleSaved` per-item
  // flag should be true only on the originator so `rulesSaved` reflects
  // unique DB writes, not events.
  let isOriginator = false;
  const result = await dedupedDeepSeekCall(source, event.raw_date_text, () => {
    isOriginator = true;
    // The originator's title labels the call in the digest's per-event log.
    // Dedup siblings share that one call (and its label) by design — the
    // answer describes the date FORMAT, not this specific event.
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

  // DeepSeek answered but resolved=false → confidence below threshold or no
  // start_date in extracted. Flag for admin review.
  if (result.deepseekResponse !== null) {
    event.review_status = "needs_review";
    recordDateNeedsReview({
      title: event.title,
      source,
      rawText: event.raw_date_text,
      confidence: result.deepseekResponse.confidence,
    });
  }
  // result.deepseekResponse === null means SKIP_DEEPSEEK or DEEPSEEK_API_KEY
  // missing. Leave the event untouched and do not record (no work happened).
}

/**
 * PR 6a — Apply DeepSeek price autofix to an event whose hardcoded price
 * extractor and `tryPricePatterns` both missed. The caller passes the
 * price-relevant prose snippet it would otherwise have written to
 * `event.raw_price_text`. Mutates the event in place:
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
 * The dedup key is `(\`price:${source}\`, snippet)`. The `price:` prefix
 * keeps the price dedup namespace separate from `applyDateAutoFix`'s
 * date namespace inside the same shared `scrape-session-dedup` map —
 * so a date string and a price snippet that happen to be byte-identical
 * (theoretical, never seen in practice) can never collide and return
 * the wrong-typed cached promise.
 */
export async function applyPriceAutoFix(
  event: ScraperEvent,
  source: string,
  snippet: string,
): Promise<void> {
  if (!snippet) return;

  // Snapshot the pre-patch values so the buffer can render an
  // "old -> new" delta in the email digest.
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
  // Low-confidence or short-circuit: leave the event untouched. The PR 6c
  // cron deletion makes raw_price_text writes unnecessary, so we don't
  // fall back to the old "save snippet for the cron to retry" path.
}

/**
 * PR 6b — single-occurrence backstop for `is_recurring=true` events
 * whose scraper's `parseOccurrenceText` failed to materialise any
 * occurrence rows. Replaces the deleted 05:30 SGT
 * `runOccurrenceGenerationCron`.
 *
 * Mutates the event in place: on confident DeepSeek answer
 * (`confidence >= 80`, with `extracted.start_date`), sets
 * `event._pendingOccurrences` to a single-row array. The scraper's
 * existing post-`upsertEvents` loop (which iterates `_pendingOccurrences`
 * and calls `upsertOccurrences(event_id, pending)`) then inserts that
 * single row to `event_occurrences`.
 *
 *   - no `raw_date_text`: no-op
 *   - already has `_pendingOccurrences`: no-op
 *   - DeepSeek returns null (SKIP_DEEPSEEK / no API key): no-op
 *   - DeepSeek confidence < 80: no-op (occurrence backstop is stricter
 *     than date autofix's RESOLVE=70 — a wrong single occurrence is
 *     more visible to users than a wrong start_time on the parent row)
 *   - DeepSeek answer has no `start_date`: no-op
 *
 * Dedup key namespaced as `occurrence:${source}`. Date and occurrence
 * helpers can both run for the same `(source, raw_date_text)` pair —
 * date applies to the parent event, occurrence inserts a single
 * `event_occurrences` row — and they need separate DeepSeek calls
 * because `applyDateAutoFix` calls `processAutoFix` (which saves
 * date_format_rules) while `applyOccurrenceAutoFix` calls
 * `callDeepSeek` directly (no rule save).
 */
export async function applyOccurrenceAutoFix(event: ScraperEvent, source: string): Promise<void> {
  if (!event.raw_date_text) return;
  if (event._pendingOccurrences?.length) return;

  // Don't clobber occurrences inserted by a prior scrape's successful
  // parseOccurrenceText: upsertOccurrences runs DELETE+INSERT on the
  // scraper's post-loop, so calling DeepSeek here would shrink an 8-row
  // schedule down to a 1-row backstop. Look up the parent event by
  // (source, source_id) — at this call site the event hasn't been
  // upserted yet, so `event.id` isn't available.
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
