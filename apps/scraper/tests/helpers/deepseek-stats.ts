import type { DeepSeekStats } from "../../src/lib/deepseek/deepseek-stats.js";

/**
 * The stats of a run that asked DeepSeek nothing, with `over` on top.
 *
 * It holds only the required counters. `getStats()` fills the optional ones too
 * (`calls`, the token totals, the HTTP counts), so give those that a case is about.
 */
export function deepseekStats(over: Partial<DeepSeekStats> = {}): DeepSeekStats {
  return {
    date_calls_by_source: {},
    occurrence_calls_by_source: {},
    learn_calls_by_source: {},
    price_calls_by_source: {},
    onsale_calls_by_source: {},
    date_cache_hits_by_source: {},
    category_cache_hits_by_source: {},
    category_cache_title_hits_by_source: {},
    onsale_cache_hits_by_source: {},
    category_batches: 0,
    category_events: 0,
    total_api_calls: 0,
    ...over,
  };
}
