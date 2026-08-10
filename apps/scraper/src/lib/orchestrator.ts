/**
 * Scrape-group orchestrators — `runFastScrapers` and `runSlowScrapers`.
 *
 * Kept out of `src/index.ts` so tests can import them: importing index.ts would
 * fire its top-level `cron.schedule(...)` block. Same pattern as `src/audit.ts`.
 *
 * Each orchestrator starts with `clearScrapeSessionDedup()` (closes R7 — failed
 * DeepSeek promises must not cache across cron ticks) and ends with `flushAll()`
 * to drain the residual category-fix buffer.
 */

import { runScraper, type ScraperRunSummary } from "../runner.js";
import { scrapeEventbrite } from "../sources/eventbrite.js";
import { scrapeVisitSG } from "../sources/stb.js";
import { scrapeMeetup } from "../sources/meetup.js";
import { scrapeGBTB } from "../sources/gardens-by-the-bay.js";
import { scrapeNatGallery } from "../sources/national-gallery.js";
import { scrapeOnePA } from "../sources/onepa.js";
import { scrapeSentosa } from "../sources/sentosa.js";
import { scrapeNParks } from "../sources/nparks.js";
import { scrapeSportsHub } from "../sources/sports-hub.js";
import { scrapeEsplanade } from "../sources/esplanade.js";
import { scrapeSistic } from "../sources/sistic.js";
import { scrapeNLB } from "../sources/nlb.js";
import { scrapeMandai } from "../sources/mandai.js";
import { scrapeActiveSG } from "../sources/activesg.js";
import { scrapeLuma } from "../sources/luma.js";
import { scrapeHeritageMuseum, scrapeHeritageFest } from "../sources/heritage.js";
import { clearScrapeSessionDedup } from "./scrape-session-dedup.js";
import { flushAll as flushCategoryBuffer } from "./category-fix-buffer.js";
import { pruneCancelledEventbriteEvents, purgePastEventbriteEvents } from "./cleanup-eventbrite.js";
import { sendScrapeDigest, type RuleSaveFailure, type ScrapeDigest } from "./email.js";
import { getStats, resetStats } from "./deepseek-stats.js";
import { drainAutoFix, type AutoFixSnapshot } from "./autofix-buffer.js";
import { getActiveRuleCount } from "./active-rules.js";
import {
  getOccurrenceFallbackHits,
  resetOccurrenceFallbackHits,
} from "./occurrence-fallback-stats.js";

/**
 * Surface every per-item `ruleSaveError` into the digest's flat
 * `RuleSaveFailures[]` so the `⚠️ Rule Save Failures` section fires when a
 * date_format_rules / category_keywords / price_patterns upsert silently fails.
 * Without it the operator gets no signal and the next scrape pays a fresh
 * DeepSeek call to learn the same rule again.
 *
 * `patternName` falls back to the event title: the buffer never carries the
 * rule's canonical name (the auto-fix / category-fix / price-auto-fix call sites
 * thread only the error string), and the title tells the operator which event
 * tripped the failure.
 */
function collectRuleSaveFailures(snap: AutoFixSnapshot): RuleSaveFailure[] {
  const failures: RuleSaveFailure[] = [];
  for (const item of snap.date.autoResolved) {
    if (item.ruleSaveError) {
      failures.push({
        source: item.source,
        patternName: item.title,
        field: "date",
        errorMessage: item.ruleSaveError,
      });
    }
  }
  for (const item of snap.category.fixed) {
    if (item.ruleSaveError) {
      failures.push({
        source: item.source,
        patternName: item.title,
        field: "category",
        errorMessage: item.ruleSaveError,
      });
    }
  }
  for (const item of snap.price.fixed) {
    if (item.ruleSaveError) {
      failures.push({
        source: item.source,
        patternName: item.title,
        field: "price",
        errorMessage: item.ruleSaveError,
      });
    }
  }
  return failures;
}

function buildHealth(summaries: ScraperRunSummary[]): ScrapeDigest["health"] {
  return {
    failedSources: summaries.filter((s) => s.status === "failed").map((s) => s.source),
    zeroFoundSources: summaries
      .filter((s) => s.status === "success" && s.found === 0)
      .map((s) => s.source),
    occurrenceFallbackHits: getOccurrenceFallbackHits(),
  };
}

/**
 * Build a per-group digest by draining the in-process `autofix-buffer` and
 * snapshotting DeepSeek stats. `drainAutoFix` clears the buffer atomically so the
 * next group starts from zero, mirroring `resetStats()`; `sendScrapeDigest`'s
 * `hasContent` gate still skips silent runs.
 *
 * `getActiveRuleCount()` (issue #8 P2.3+P2.4) surfaces "Active rules in DB: N
 * across M sources" — a monotonically non-decreasing baseline that reveals
 * rule-save regressions over time even when no individual item errors.
 */
/**
 * Build a per-group digest by draining the in-process `autofix-buffer` and
 * snapshotting DeepSeek stats. `drainAutoFix` clears the buffer atomically so
 * the next group starts from zero, mirroring `resetStats()`;
 * `sendScrapeDigest`'s `hasContent` gate still skips silent runs.
 *
 * `getActiveRuleCount()` (issue #8 P2.3+P2.4) surfaces "Active rules in DB: N
 * across M sources" — a monotonically non-decreasing baseline that reveals
 * rule-save regressions over time even when no individual item errors.
 */
async function buildPerGroupDigest(summaries: ScraperRunSummary[]): Promise<ScrapeDigest> {
  const drained = drainAutoFix();
  const ruleCount = await getActiveRuleCount();
  return {
    totalProcessed: drained.totalProcessed,
    date: {
      autoResolved: drained.date.autoResolved,
      needsReview: drained.date.needsReview,
      rulesSaved: drained.date.rulesSaved,
      activeRuleCount: ruleCount.total,
      activeSourceCount: ruleCount.sources,
    },
    category: {
      fixed: drained.category.fixed,
      rulesSaved: drained.category.rulesSaved,
    },
    price: {
      fixed: drained.price.fixed,
      rulesSaved: drained.price.rulesSaved,
    },
    ruleSaveFailures: collectRuleSaveFailures(drained),
    deepseek: getStats(),
    health: buildHealth(summaries),
  };
}

/** Collect the fulfilled per-source summaries from a settled scraper batch. */
function summarize(settled: PromiseSettledResult<ScraperRunSummary>[]): ScraperRunSummary[] {
  return settled.flatMap((s) =>
    s.status === "fulfilled" && s.value != null && typeof s.value.status === "string"
      ? [s.value]
      : [],
  );
}

/** Fast scrapers: lightweight paginated APIs — run twice a day */
export async function runFastScrapers(): Promise<void> {
  console.log("\n[scheduler] Running fast scrapers...");
  // R7 closure: reset the inline-autofix dedup map per scrape group so failed
  // DeepSeek promises from prior cron ticks don't poison the cache.
  clearScrapeSessionDedup();
  resetOccurrenceFallbackHits();
  const fastSettled = await Promise.allSettled([
    runScraper("eventbrite", scrapeEventbrite),
    runScraper("sistic", scrapeSistic),
    runScraper("onepa", scrapeOnePA),
    runScraper("luma", scrapeLuma),
  ]);
  // Eventbrite ToS §3.1: must purge past-event data on each refresh.
  await purgePastEventbriteEvents();
  // Soft-cancel rows whose public Eventbrite URL now 404s (organizer deleted
  // or unlisted the event between scrapes — search API silently drops them).
  const audit = await pruneCancelledEventbriteEvents();
  if (audit.cancelled > 0) {
    console.log(`[eventbrite-cleanup] Cancelled ${audit.cancelled}/${audit.checked} stale URLs`);
  }
  await flushCategoryBuffer();
  // Per-group email digest, then reset the DeepSeek counter so the next group's
  // email starts from zero. Cadence is 2 emails/day (fast + slow).
  await sendScrapeDigest(await buildPerGroupDigest(summarize(fastSettled)), "Fast scrape");
  resetStats();
  console.log("[scheduler] Fast scrapers complete.");
}

/**
 * Slow scrapers: HTML-heavy, paginated, or rate-limited — run daily.
 * Meetup is in this group (not fast) per docs/legal-compliance-audit.md:
 * its ToS §5.4 forbids commercial scraping and robots.txt blocks /gql*.
 * Once-daily reduces volume + visibility while we keep the source enabled.
 */
export async function runSlowScrapers(): Promise<void> {
  console.log("\n[scheduler] Running slow scrapers...");
  // R7 closure: see runFastScrapers for the rationale.
  clearScrapeSessionDedup();
  resetOccurrenceFallbackHits();
  const slowSettled = await Promise.allSettled([
    runScraper("visitsg", scrapeVisitSG),
    runScraper("gbtb", scrapeGBTB),
    runScraper("natgallery", scrapeNatGallery),
    runScraper("sentosa", scrapeSentosa),
    runScraper("nparks", scrapeNParks),
    runScraper("sportshub", scrapeSportsHub),
    runScraper("esplanade", scrapeEsplanade),
    runScraper("nlb", scrapeNLB),
    runScraper("mandai", scrapeMandai),
    runScraper("activesg", scrapeActiveSG),
    runScraper("meetup", scrapeMeetup),
    runScraper("heritage-museum", scrapeHeritageMuseum),
    runScraper("heritage-fest", scrapeHeritageFest),
    // runScraper("reddit", scrapeReddit), // Temporarily disabled
  ]);
  await flushCategoryBuffer();
  await sendScrapeDigest(await buildPerGroupDigest(summarize(slowSettled)), "Slow scrape");
  resetStats();
  console.log("[scheduler] Slow scrapers complete.");
}
