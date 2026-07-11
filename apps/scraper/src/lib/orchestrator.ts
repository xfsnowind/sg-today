/**
 * Scrape-group orchestrators — `runFastScrapers` and `runSlowScrapers`.
 *
 * Extracted from `src/index.ts` so they can be imported in tests
 * (importing index.ts would fire its top-level `cron.schedule(...)`
 * block). Same pattern as `src/audit.ts`, which calls library modules
 * directly instead of importing index.ts.
 *
 * Wiring added in PR 5 of inline-autofix-removal:
 *   - Top of each orchestrator: `clearScrapeSessionDedup()` resets the
 *     per-scrape-group dedup map (closes R7; failed DeepSeek promises
 *     no longer cache across cron ticks).
 *   - End of each orchestrator: `flushAll()` drains the residual
 *     category-fix buffer (any sub-batch < 20 still pending).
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
 * Walk the drained autofix-buffer and surface every `ruleSaveError`
 * captured per-item into the digest's flat `RuleSaveFailures[]` so the
 * email's `⚠️ Rule Save Failures` section fires when any DB upsert
 * (date_format_rules / category_keywords / price_patterns) silently
 * fails. Without this, the operator gets no signal and the next scrape
 * pays a fresh DeepSeek call to learn the same rule again.
 *
 * `patternName` falls back to the event title because the buffer doesn't
 * carry the rule's canonical name through (the `auto-fix.ts` /
 * `category-fix.ts` / `price-auto-fix.ts` call sites only thread the
 * error string, not the rule object). Title is the operator-friendly hint
 * — it tells them which event tripped the failure.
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

/**
 * Build a per-group digest envelope by draining the in-process
 * `autofix-buffer` (totalProcessed counter + per-event auto-resolved /
 * category-fixed / price-fixed items) and snapshotting DeepSeek stats.
 *
 * Drain semantics: this clears the buffer atomically so the next group's
 * digest starts from zero, mirroring what `resetStats()` does for the
 * DeepSeek counter below. `sendScrapeDigest`'s `hasContent` gate still
 * skips silent runs so empty inboxes don't spam.
 *
 * Also queries `getActiveRuleCount()` (issue #8 P2.3+P2.4) so the email
 * surfaces "Active rules in DB: N across M sources" — a monotonically
 * non-decreasing baseline that lets the operator spot rule-save
 * regressions over time even when individual items don't error.
 */
function buildHealth(summaries: ScraperRunSummary[]): ScrapeDigest["health"] {
  return {
    failedSources: summaries.filter((s) => s.status === "failed").map((s) => s.source),
    zeroFoundSources: summaries
      .filter((s) => s.status === "success" && s.found === 0)
      .map((s) => s.source),
    occurrenceFallbackHits: getOccurrenceFallbackHits(),
  };
}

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
  // R7 closure: reset the inline-autofix dedup map at the top of each
  // scrape group so failed DeepSeek promises from prior cron ticks
  // don't poison the cache.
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
  // Drain any residual category-fix buffer entries (sub-batch < 20).
  await flushCategoryBuffer();
  // PR 6c step 1: send a per-group email digest and reset the DeepSeek
  // stats counter so the next group's email starts from zero. Cadence is
  // 2 emails/day (fast 00:00 + slow 03:00) instead of the legacy daily
  // 5:00 SGT roll-up. (Fast was originally twice-daily at 00:00 + 12:00
  // SGT before the 12:00 slot was dropped.)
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
  // Drain any residual category-fix buffer entries (sub-batch < 20).
  await flushCategoryBuffer();
  // PR 6c step 1: per-group email digest + DeepSeek stats reset; see
  // runFastScrapers for rationale.
  await sendScrapeDigest(await buildPerGroupDigest(summarize(slowSettled)), "Slow scrape");
  resetStats();
  console.log("[scheduler] Slow scrapers complete.");
}
