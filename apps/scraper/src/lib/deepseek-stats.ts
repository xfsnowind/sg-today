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
  category_batches: number;
  category_events: number;
  /** Issue #6 — price calls per source (one call per event) */
  price_calls_by_source: Record<string, number>;
  total_api_calls: number;
}

let dateCallsBySource: Record<string, number> = {};
let categoryBatches = 0;
let categoryEvents = 0;
let priceCallsBySource: Record<string, number> = {};

export function recordDateCall(source: string): void {
  dateCallsBySource[source] = (dateCallsBySource[source] ?? 0) + 1;
}

export function recordCategoryCall(batchSize: number): void {
  categoryBatches += 1;
  categoryEvents += batchSize;
}

export function recordPriceCall(source: string): void {
  priceCallsBySource[source] = (priceCallsBySource[source] ?? 0) + 1;
}

export function getStats(): DeepSeekStats {
  const dateTotal = Object.values(dateCallsBySource).reduce((a, b) => a + b, 0);
  const priceTotal = Object.values(priceCallsBySource).reduce((a, b) => a + b, 0);
  return {
    date_calls_by_source: { ...dateCallsBySource },
    category_batches: categoryBatches,
    category_events: categoryEvents,
    price_calls_by_source: { ...priceCallsBySource },
    total_api_calls: dateTotal + categoryBatches + priceTotal,
  };
}

export function resetStats(): void {
  dateCallsBySource = {};
  categoryBatches = 0;
  categoryEvents = 0;
  priceCallsBySource = {};
}

export function dumpStats(path: string): void {
  writeFileSync(path, JSON.stringify(getStats(), null, 2));
}
