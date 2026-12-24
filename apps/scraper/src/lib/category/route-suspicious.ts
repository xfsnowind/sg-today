import { readErrorMessage } from "@sg-today/supabase-client";
import { recordAnswerCacheFailure } from "../deepseek/answer-cache-failure.js";
import {
  type CachedCategoryAnswer,
  getCachedDeepSeekCategory,
} from "../deepseek/deepseek-category-cache.js";
import { recordCategoryCacheHit } from "../deepseek/deepseek-stats.js";
import { recordStructureWarning } from "../health/structure-warnings.js";
import { supabase } from "../store/supabase.js";
import { mergeCachedCategory, takesCachedAnswer, withOwnFree } from "./categorize.js";
import { enqueueSuspicious } from "./category-fix-buffer.js";

/** An `events` row as its upsert returned it. */
export interface WrittenRow {
  id: string;
  source: string;
  source_id: string;
  title: string;
  description: string | null;
  category: string[] | null;
  is_free: boolean | null;
}

/**
 * Give each written row with a suspicious category a better one: the answer
 * DeepSeek gave on an earlier run, when the cross-cron cache has one
 * (`deepseek-category-cache.ts`), else a place in the buffer that asks for it
 * (issue #5). The buffer flushes itself at 20 events, and the orchestrator
 * drains the rest at the end of the scrape.
 *
 * `hintLifted` names the rows that only the source's hint took out of
 * suspicious. Such a row reads its cached answer too, and is never asked about.
 *
 * Ended events are asked about, unlike in the occurrence backstop: the Past
 * archive lists them and filters by category, and the 365-day answer cache
 * means a re-read of an ended row costs nothing. So are confirmed ones (#402):
 * the operator confirms the time of an event on /admin/review, never its category.
 */
export async function routeSuspiciousCategories(
  rows: WrittenRow[],
  hintLifted: ReadonlySet<string>,
): Promise<void> {
  for (const row of rows) {
    const lifted = hintLifted.has(row.source_id);
    if (!takesCachedAnswer(row, lifted)) continue;

    const cached = await readCachedAnswer(row);
    if (cached && cached.categories.length > 0) {
      // Not enqueued after a failed write either (#409): the buffer would pay
      // DeepSeek for an answer the next run still finds in the cache.
      await applyCachedAnswer(row, cached, lifted);
      continue;
    }
    // The hint already gave it a real category: nothing to ask DeepSeek.
    if (lifted) continue;

    enqueueSuspicious({
      id: row.id,
      source_id: row.source_id,
      title: row.title,
      description: row.description,
      source: row.source,
      category: row.category ?? [],
      is_free: row.is_free ?? false,
    });
  }
}

/** Null on a miss, and when the read failed: the event is then asked about like a new one. */
async function readCachedAnswer(row: WrittenRow): Promise<CachedCategoryAnswer | null> {
  try {
    // Title enables the normalised-title fallback when this event's own
    // source_id has never been cached (eventbrite re-publishes daily with a
    // new id; onepa stamps the date into the title).
    return await getCachedDeepSeekCategory(row.source, row.source_id, row.title);
  } catch (err) {
    console.warn(
      `[upsert] deepseek_category_cache read failed:`,
      err instanceof Error ? err.message : String(err),
    );
    recordAnswerCacheFailure(row.source, "category", "read", err);
    return null;
  }
}

async function applyCachedAnswer(
  row: WrittenRow,
  cached: CachedCategoryAnswer,
  lifted: boolean,
): Promise<void> {
  const { error, status } = await supabase
    .from("events")
    .update({
      category: (lifted ? mergeCachedCategory : withOwnFree)(cached.categories, row.category ?? []),
    })
    .eq("id", row.id);
  if (!error) {
    recordCategoryCacheHit(row.source, cached.viaTitleKey);
    return;
  }
  const message = readErrorMessage(error, status);
  console.warn(
    `[upsert] deepseek_category_cache hit applied UPDATE failed for ${row.source}/${row.source_id}: ${message}`,
  );
  recordStructureWarning({
    source: row.source,
    selector: "category cache hit events update",
    detail:
      "cached category answer not written — the event keeps its computed category until a run writes it",
    sample: message,
    kind: "database",
  });
}
