/**
 * In-memory counter for DeepSeek API calls during a single scraper run.
 *
 * Audit pipeline reads this at end-of-run and persists to
 * `tmp/deepseek-stats.json`, which the report generator picks up to render
 * a "DeepSeek Calls" section.
 *
 * Counters are no-ops when SKIP_DEEPSEEK is set — the call sites in
 * `lib/deepseek.ts` and `lib/category-fix.ts` short-circuit before
 * invoking these functions.
 */
import { writeFileSync } from "node:fs";

export interface DeepSeekStats {
  date_calls_by_source: Record<string, number>;
  /** Cache hits saved an HTTP call (deepseek_date_cache). Same shape as
   * date_calls_by_source — one row per source with the count of inline
   * lookups that returned a cached answer. NOT included in
   * total_api_calls (no HTTP traffic). */
  date_cache_hits_by_source: Record<string, number>;
  category_batches: number;
  category_events: number;
  /** Cache hits saved a DeepSeek category call (deepseek_category_cache).
   * One entry per source so the digest can show which sources benefit
   * most. NOT included in total_api_calls (no HTTP traffic). */
  category_cache_hits_by_source: Record<string, number>;
  /** Issue #6 — price calls per source (one call per event) */
  price_calls_by_source: Record<string, number>;
  total_api_calls: number;
}

let dateCallsBySource: Record<string, number> = {};
let dateCacheHitsBySource: Record<string, number> = {};
let categoryBatches = 0;
let categoryEvents = 0;
let categoryCacheHitsBySource: Record<string, number> = {};
let priceCallsBySource: Record<string, number> = {};

export function recordDateCall(source: string): void {
  dateCallsBySource[source] = (dateCallsBySource[source] ?? 0) + 1;
}

export function recordDateCacheHit(source: string): void {
  dateCacheHitsBySource[source] = (dateCacheHitsBySource[source] ?? 0) + 1;
}

export function recordCategoryCall(batchSize: number): void {
  categoryBatches += 1;
  categoryEvents += batchSize;
}

export function recordCategoryCacheHit(source: string): void {
  categoryCacheHitsBySource[source] = (categoryCacheHitsBySource[source] ?? 0) + 1;
}

export function recordPriceCall(source: string): void {
  priceCallsBySource[source] = (priceCallsBySource[source] ?? 0) + 1;
}

export function getStats(): DeepSeekStats {
  const dateTotal = Object.values(dateCallsBySource).reduce((a, b) => a + b, 0);
  const priceTotal = Object.values(priceCallsBySource).reduce((a, b) => a + b, 0);
  return {
    date_calls_by_source: { ...dateCallsBySource },
    date_cache_hits_by_source: { ...dateCacheHitsBySource },
    category_batches: categoryBatches,
    category_events: categoryEvents,
    category_cache_hits_by_source: { ...categoryCacheHitsBySource },
    price_calls_by_source: { ...priceCallsBySource },
    total_api_calls: dateTotal + categoryBatches + priceTotal,
  };
}

export function resetStats(): void {
  dateCallsBySource = {};
  dateCacheHitsBySource = {};
  categoryBatches = 0;
  categoryEvents = 0;
  categoryCacheHitsBySource = {};
  priceCallsBySource = {};
}

export function dumpStats(path: string): void {
  writeFileSync(path, JSON.stringify(getStats(), null, 2));
}
