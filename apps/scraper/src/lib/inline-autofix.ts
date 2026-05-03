/**
 * Inline DeepSeek autofix helpers.
 *
 * The plan in docs/superpowers/plans/2026-05-03-inline-autofix-removal.md
 * deletes the post-scrape 5:00 SGT cron and pushes DeepSeek calls into the
 * scrape itself. Sources that previously wrote
 * `review_status = "extraction_fallback"` and waited for the cron now call
 * `applyDateAutoFix` directly, fixing the event in-memory before
 * `upsertEvents`. Wired through the scrape-session dedup map so parallel
 * events with identical raw text share one DeepSeek HTTP call.
 *
 * Companion price helper (`applyPriceAutoFix`) lands in PR 6a.
 */

import type { ScraperEvent } from "@sg-today/types";
import { processAutoFix } from "./auto-fix.js";
import { dedupedDeepSeekCall } from "./scrape-session-dedup.js";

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

  const result = await dedupedDeepSeekCall(source, event.raw_date_text, () =>
    processAutoFix(source, event.raw_date_text!),
  );

  if (result.resolved && result.startTime) {
    event.start_time = result.startTime;
    if (result.endTime) {
      event.end_time = result.endTime;
    }
    event.review_status = "auto_resolved";
    return;
  }

  // DeepSeek answered but resolved=false → confidence below threshold or no
  // start_date in extracted. Flag for admin review.
  if (result.deepseekResponse !== null) {
    event.review_status = "needs_review";
  }
  // result.deepseekResponse === null means SKIP_DEEPSEEK or DEEPSEEK_API_KEY
  // missing. Leave the event untouched.
}
