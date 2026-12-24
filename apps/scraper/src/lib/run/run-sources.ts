/**
 * A scrape run from start to end, and when each store that it writes to is emptied.
 *
 * What the sources find out on their way (a refused fetch, a parser break, an autofix, a
 * DeepSeek call) goes into stores that are module state of the code that records it:
 *
 *   - what serves only its own run is emptied as the next run starts;
 *   - the failures and the autofixes are emptied as the digest takes them;
 *   - the DeepSeek calls are emptied once the digest is sent.
 *
 * The stores belong to the process and not to a run, and two things rely on that. A script
 * records without a run (`scripts/backfill-category.ts`). And a run that throws empties
 * nothing more, so what it found is in the next digest of a `--cron` process.
 */
import { runScraper, type ScraperFn, type ScraperRunSummary } from "../../runner.js";
import { drainAutoFix } from "../autofix/autofix-buffer.js";
import { flushAll as flushCategoryBuffer } from "../category/category-fix-buffer.js";
import { clearCategoryKeywordCache } from "../category/category-keyword-cache.js";
import { getStats, resetStats } from "../deepseek/deepseek-stats.js";
import { drainFetchFailures } from "../health/fetch-failure-stats.js";
import {
  getOccurrenceFallbackHits,
  resetOccurrenceFallbackHits,
} from "../health/occurrence-fallback-stats.js";
import { drainStructureWarnings } from "../health/structure-warnings.js";
import { clearPricePatternCache } from "../price/price-runner.js";
import { drainRuleFailures, drainRuleReadFailures } from "../rules/learned-rules.js";
import { clearRuleCache } from "../rules/rule-engine.js";
import type { EventbriteCleanup } from "../store/cleanup-eventbrite.js";
import { runPostScrape } from "./post-scrape.js";
import { clearScrapeSessionDedup } from "./scrape-session-dedup.js";

function emptyWhatServedTheLastRun(): void {
  // A DeepSeek call that failed in the last run is asked again (R7).
  clearScrapeSessionDedup();
  resetOccurrenceFallbackHits();
  // #239: a cache kept from yesterday missed every rule learned or switched on since, and
  // stopped reporting a source whose read failed. category_keywords too (#253): a keyword
  // switched off in the admin page went on firing.
  clearRuleCache();
  clearPricePatternCache();
  clearCategoryKeywordCache();
}

function takeSignals(eventbriteCleanup: EventbriteCleanup) {
  return {
    eventbriteCleanup,
    autofix: drainAutoFix(),
    fetchFailures: drainFetchFailures(),
    structureWarnings: drainStructureWarnings(),
    ruleFailures: drainRuleFailures(),
    ruleReadFailures: drainRuleReadFailures(),
    // These two are read, not emptied: see above.
    deepseek: getStats(),
    occurrenceFallbackHits: getOccurrenceFallbackHits(),
  };
}

/** What a run found out on its way, for the digest. */
export type RunSignals = ReturnType<typeof takeSignals>;

export interface RunOptions {
  /** Sends the digest. The DeepSeek calls stay for the next one when it throws. */
  report: (summaries: ScraperRunSummary[], signals: RunSignals) => Promise<void>;
}

export async function runSources(
  sources: readonly { source: string; fn: ScraperFn }[],
  { report }: RunOptions,
): Promise<ScraperRunSummary[]> {
  emptyWhatServedTheLastRun();
  const summaries = summarize(
    await Promise.allSettled(sources.map((s) => runScraper(s.source, s.fn))),
  );
  const eventbriteCleanup = await runPostScrape();
  // Its DeepSeek batches write to the stores too, so it comes before they are read.
  await flushCategoryBuffer();
  await report(summaries, takeSignals(eventbriteCleanup));
  resetStats();
  return summaries;
}

/** Collect the fulfilled per-source summaries from a settled scraper batch. */
function summarize(settled: PromiseSettledResult<ScraperRunSummary>[]): ScraperRunSummary[] {
  return settled.flatMap((s) =>
    s.status === "fulfilled" && s.value != null && typeof s.value.status === "string"
      ? [s.value]
      : [],
  );
}
