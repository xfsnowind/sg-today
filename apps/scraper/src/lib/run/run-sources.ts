/**
 * A scrape run from start to end, and when each store that it writes to is emptied. Every
 * entry point that runs sources goes through `runSources`. What they do differently is in
 * `RunOptions`.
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
 *
 * A new store gets its line in this file. `tests/lib/run-lifecycle.test.ts` fails on a file
 * with module state that this one does not import.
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
  /**
   * Sends the digest. The DeepSeek calls stay for the next one when it throws.
   *
   * `null` runs the sources and nothing else, for `--source` and the audit: no store is
   * emptied, no Eventbrite row is purged, and suspicious categories that do not fill a
   * batch are not sent to DeepSeek.
   */
  report: ((summaries: ScraperRunSummary[], signals: RunSignals) => Promise<void>) | null;
  /** One source after the other, for `--source`. Without it they all run at once. */
  inTurn?: boolean;
}

type Sources = readonly { source: string; fn: ScraperFn }[];

export async function runSources(
  sources: Sources,
  { report, inTurn = false }: RunOptions,
): Promise<ScraperRunSummary[]> {
  if (report) emptyWhatServedTheLastRun();
  const summaries = inTurn ? await runInTurn(sources) : await runAtOnce(sources);
  if (report) {
    const eventbriteCleanup = await runPostScrape();
    // Its DeepSeek batches write to the stores too, so it comes before they are read.
    await flushCategoryBuffer();
    await report(summaries, takeSignals(eventbriteCleanup));
    resetStats();
  }
  return summaries;
}

/** Would stop at a `runScraper` that rejects, which it does not do. */
async function runInTurn(sources: Sources): Promise<ScraperRunSummary[]> {
  const summaries: ScraperRunSummary[] = [];
  for (const { source, fn } of sources) summaries.push(await runScraper(source, fn));
  return summaries;
}

/** Would leave out a `runScraper` that rejects, which it does not do, and go on with the others. */
async function runAtOnce(sources: Sources): Promise<ScraperRunSummary[]> {
  const settled = await Promise.allSettled(sources.map((s) => runScraper(s.source, s.fn)));
  return settled.flatMap((s) =>
    s.status === "fulfilled" && s.value != null && typeof s.value.status === "string"
      ? [s.value]
      : [],
  );
}
