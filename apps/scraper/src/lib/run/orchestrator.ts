/**
 * Scrape orchestrator — `runScrapers`, one pass over every source.
 *
 * Kept out of `src/index.ts` so tests can import it: importing index.ts would
 * fire its top-level `cron.schedule(...)` block. Same pattern as `src/audit.ts`.
 *
 * It starts with `clearScrapeSessionDedup()` (closes R7 — failed DeepSeek
 * promises must not cache across cron ticks) and ends with `flushAll()` to
 * drain the residual category-fix buffer.
 *
 * 2026-08-15 — merged `runFastScrapers` + `runSlowScrapers` into this one
 * function. The split's ONLY live justification had been a cadence difference:
 * "fast" ran twice daily (00:00 + 12:00 SGT) while "slow" ran once. The 12:00
 * slot was dropped, both groups became once-daily, and the two functions were
 * left as the same lifecycle over two disjoint source lists — so a change to
 * one had to be hand-copied to the other (the R7 dedup reset and the
 * occurrence-fallback reset both landed that way).
 *
 * The names had also inverted against reality: measured on production, the
 * 4-source "fast" group took 5-7 min (eventbrite's per-event detail fetches +
 * sistic/onepa inline DeepSeek) while the 13-source "slow" group took 2-3.5
 * min. Keeping the labels would have kept mis-teaching every future reader.
 *
 * What the merge buys: one Actions job instead of two (each carried ~1.5-2 min
 * of checkout + pnpm install), ONE digest email whose DeepSeek stats cover the
 * whole run instead of two half-views split by `resetStats()`, and one
 * Cloudflare Pages redeploy instead of two.
 *
 * Two things the merge deliberately does NOT change:
 *
 *  - **meetup's compliance posture.** `docs/legal-compliance-audit.md` notes
 *    meetup ToS §5.4 forbids commercial scraping and robots.txt blocks
 *    `/gql*`; it was placed in the once-daily group to keep volume and
 *    visibility low. Merging preserves that because the merged group is ALSO
 *    once-daily. If this group's cadence is ever raised, meetup must be split
 *    back out rather than carried along — see its row in
 *    `lib/run/scraper-schedule.ts`.
 *  - **dedup does not belong inside `runScrapers`.** It must follow every
 *    source and must survive a scrape failure — it is the one step that can
 *    still repair data when the scrape dies. Until 2026-08-28 a separate cron
 *    slot bought that; Actions then dropped the dedup trigger, so both
 *    properties moved into `lib/run/run-daily.ts:runScrapeThenDedup`. Do not inline
 *    dedup here.
 */

import { runScraper, type ScraperRunSummary } from "../../runner.js";
import { scrapeEventbrite } from "../../sources/eventbrite.js";
import { scrapeVisitSG } from "../../sources/stb.js";
import { scrapeMeetup } from "../../sources/meetup.js";
import { scrapeGBTB } from "../../sources/gardens-by-the-bay.js";
import { scrapeNatGallery } from "../../sources/national-gallery.js";
import { scrapeOnePA } from "../../sources/onepa.js";
import { scrapeSentosa } from "../../sources/sentosa.js";
import { scrapeNParks } from "../../sources/nparks.js";
import { scrapeSportsHub } from "../../sources/sports-hub.js";
import { scrapeEsplanade } from "../../sources/esplanade.js";
import { scrapeSistic } from "../../sources/sistic.js";
import { scrapeNLB } from "../../sources/nlb.js";
import { scrapeMandai } from "../../sources/mandai.js";
import { scrapeActiveSG } from "../../sources/activesg.js";
import { scrapeLuma } from "../../sources/luma.js";
import { clearScrapeSessionDedup } from "./scrape-session-dedup.js";
import type { Source } from "./source-run.js";
import { flushAll as flushCategoryBuffer } from "../category/category-fix-buffer.js";
import {
  type EventbriteCleanup,
  pruneCancelledEventbriteEvents,
  purgePastEventbriteEvents,
} from "../store/cleanup-eventbrite.js";
import { sendScrapeDigest } from "../digest/send.js";
import type { RuleSaveFailure, ScrapeDigest } from "../digest/report.js";
import { fetchUpcomingReleases } from "../digest/upcoming-releases-query.js";
import { getStats, resetStats } from "../deepseek/deepseek-stats.js";
import { drainAutoFix, type AutoFixSnapshot } from "../autofix/autofix-buffer.js";
import { getActiveRuleCount } from "../rules/active-rules.js";
import { getZeroStreaks, KNOWN_EMPTY_SOURCES } from "../health/zero-streaks.js";
import { drainFetchFailures } from "../health/fetch-failure-stats.js";
import { drainStructureWarnings } from "../health/structure-warnings.js";
import { drainRuleFailures, drainRuleReadFailures } from "../rules/learned-rules.js";
import { clearRuleCache } from "../rules/rule-engine.js";
import { clearPricePatternCache } from "../price/price-runner.js";
import { clearCategoryKeywordCache } from "../category/category-keyword-cache.js";
import { trackHealthHistory } from "../health/health-history.js";
import {
  getOccurrenceFallbackHits,
  resetOccurrenceFallbackHits,
} from "../health/occurrence-fallback-stats.js";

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

/**
 * Build the health block.
 *
 * Zero-found sources are split into real candidates and `KNOWN_EMPTY_SOURCES`
 * (reported separately, never dropped), and each real candidate is annotated
 * with its consecutive dry-day streak — without which a 60-day outage renders
 * exactly like a first-day blip. See `zero-streaks.ts` for the full rationale.
 *
 * Fetch failures, structure warnings and learned rules that threw get the same treatment from
 * `health-history.ts`: days running, new since the last run, url changes, and
 * what cleared. It reads the stored runs and saves this one before the email
 * goes out, so a broken history is reported in the same digest.
 */
async function buildHealth(
  summaries: ScraperRunSummary[],
  cleanup: EventbriteCleanup,
): Promise<ScrapeDigest["health"]> {
  const zeroAll = summaries
    .filter((s) => s.status === "success" && s.found === 0)
    .map((s) => s.source);
  const zeroFoundSources = zeroAll.filter((s) => !KNOWN_EMPTY_SOURCES.has(s));
  const expectedEmptySources = zeroAll.filter((s) => KNOWN_EMPTY_SOURCES.has(s));
  const { streaks: allStreaks, readError: zeroStreaksReadError } = await getZeroStreaks();
  // Only carry streaks for sources actually reported this run, so the section
  // never names a source the operator did not just scrape.
  const zeroStreaks: Record<string, number> = {};
  for (const s of zeroFoundSources) {
    if (allStreaks[s] != null) zeroStreaks[s] = allStreaks[s];
  }
  const failedSources = summaries.filter((s) => s.status === "failed").map((s) => s.source);
  const {
    fetchFailures,
    structureWarnings,
    ruleFailures,
    ruleReadFailures,
    cleanupFailures,
    zeroStreaksReadFailure,
    warningHistory,
  } = await trackHealthHistory({
    fetchFailures: drainFetchFailures(),
    structureWarnings: drainStructureWarnings(),
    ruleFailures: drainRuleFailures(),
    ruleReadFailures: drainRuleReadFailures(),
    cleanupFailures: cleanup.failures,
    // A sweep that saw no 404 wrote no cancel, so yesterday's cancel failure carries.
    skippedCleanupSteps:
      cleanup.cancelled > 0 || cleanup.failures.some((f) => f.step === "cancel") ? [] : ["cancel"],
    zeroStreaksReadError,
    failedSources,
  });
  return {
    failedSources,
    zeroFoundSources,
    expectedEmptySources,
    zeroStreaks,
    zeroStreaksReadFailure,
    fetchFailures,
    structureWarnings,
    warningHistory,
    occurrenceFallbackHits: getOccurrenceFallbackHits(),
    ruleFailures,
    ruleReadFailures,
    eventbriteCleanup: { ...cleanup, failures: cleanupFailures },
  };
}

/**
 * Build the scrape digest by draining the in-process `autofix-buffer` and
 * snapshotting DeepSeek stats. `drainAutoFix` clears the buffer atomically so a
 * subsequent scrape in the same process starts from zero, mirroring
 * `resetStats()`; `sendScrapeDigest`'s `hasContent` gate still skips silent runs.
 *
 * `getActiveRuleCount()` (issue #8 P2.3+P2.4) surfaces "Active rules in DB: N
 * across M sources" — a monotonically non-decreasing baseline that reveals
 * rule-save regressions over time even when no individual item errors.
 */
async function buildScrapeDigest(
  summaries: ScraperRunSummary[],
  cleanup: EventbriteCleanup,
): Promise<ScrapeDigest> {
  const drained = drainAutoFix();
  const ruleCount = await getActiveRuleCount();
  return {
    totalProcessed: drained.totalProcessed,
    date: {
      autoResolved: drained.date.autoResolved,
      needsReview: drained.date.needsReview,
      rulesSaved: drained.date.rulesSaved,
      ...("readError" in ruleCount
        ? { activeRuleReadError: ruleCount.readError }
        : { activeRuleCount: ruleCount.total, activeSourceCount: ruleCount.sources }),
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
    health: await buildHealth(summaries, cleanup),
    // #61 — read after the scrape, so it reflects release times this run just
    // wrote. Never throws: it returns [] on any failure, because a digest is
    // a report ABOUT failures and must not fail to send because one section
    // could not be built.
    upcomingReleases: await fetchUpcomingReleases(new Date()),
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

/**
 * Every source this orchestrator scrapes, as `(source, fn)` pairs.
 *
 * Exported so `lib/run/scraper-schedule.ts` — the operator-facing inventory behind
 * /admin/scrapers — can be pinned against it in a test. The two lists had
 * silently drifted: luma / heritage-museum / heritage-fest were being scraped
 * but never listed, so the admin page showed 14 sources where 17 were running.
 *
 * Order is the array order below, but execution is `Promise.allSettled` so it
 * carries no scheduling meaning — it is grouped API-first then HTML-heavy
 * purely for readability.
 *
 * `fn` is a `Source`, not just any function, so what is listed here ends its run the
 * way `defineSource` does.
 */
export const ALL_SOURCES: readonly { source: string; fn: Source }[] = [
  // Paginated APIs / hydration blobs
  { source: "eventbrite", fn: scrapeEventbrite },
  { source: "sistic", fn: scrapeSistic },
  { source: "onepa", fn: scrapeOnePA },
  { source: "luma", fn: scrapeLuma },
  // HTML-heavy or rate-limited
  { source: "visitsg", fn: scrapeVisitSG },
  { source: "gbtb", fn: scrapeGBTB },
  { source: "natgallery", fn: scrapeNatGallery },
  { source: "sentosa", fn: scrapeSentosa },
  { source: "nparks", fn: scrapeNParks },
  { source: "sportshub", fn: scrapeSportsHub },
  { source: "esplanade", fn: scrapeEsplanade },
  { source: "nlb", fn: scrapeNLB },
  { source: "mandai", fn: scrapeMandai },
  { source: "activesg", fn: scrapeActiveSG },
  { source: "meetup", fn: scrapeMeetup },
  // heritage-museum / heritage-fest: disabled 2026-08-26. heritage.sg's
  // CloudFront 403s datacenter ASNs, so CI could never reach it — 43 dry days
  // holding the digest's ACTION REQUIRED line. The parsers are fine (13 and 127
  // events from an SG IP) and stay in `sources/heritage.ts`; re-add both rows
  // here alongside their SCHEDULES entries once an SG egress path exists.
  // { source: "heritage-museum", fn: scrapeHeritageMuseum },
  // { source: "heritage-fest", fn: scrapeHeritageFest },
  // { source: "reddit", fn: scrapeReddit }, // Temporarily disabled
] as const;

/**
 * Scrape every source in one pass, then emit a single digest.
 *
 * See the module header for why this is one function rather than the former
 * fast/slow pair, and for the two constraints the merge preserves (meetup's
 * once-daily cadence, dedup's separate slot).
 */
export async function runScrapers(): Promise<{ failedSources: string[] }> {
  console.log("\n[scheduler] Running scrapers...");
  // R7 closure: reset the inline-autofix dedup map per scrape session so failed
  // DeepSeek promises from prior cron ticks don't poison the cache.
  clearScrapeSessionDedup();
  resetOccurrenceFallbackHits();
  // #239: read the learned rules afresh each run. In `--cron` mode one process
  // runs every day, and a cache kept from yesterday missed every rule learned
  // or switched on since, and stopped reporting a source whose read failed.
  // category_keywords too (#253): a keyword switched off in the admin page
  // went on firing.
  clearRuleCache();
  clearPricePatternCache();
  clearCategoryKeywordCache();
  const settled = await Promise.allSettled(ALL_SOURCES.map((s) => runScraper(s.source, s.fn)));
  // Eventbrite ToS §3.1: must purge past-event data on each refresh. This ran
  // in the fast group before the merge; it must still run exactly once per
  // scrape, and before the digest so its counts and database errors reach the
  // email (#116).
  const purge = await purgePastEventbriteEvents();
  // Soft-cancel rows whose public Eventbrite URL now 404s (organizer deleted
  // or unlisted the event between scrapes — search API silently drops them).
  const sweep = await pruneCancelledEventbriteEvents();
  if (sweep.cancelled > 0) {
    console.log(`[eventbrite-cleanup] Cancelled ${sweep.cancelled}/${sweep.checked} stale URLs`);
  }
  const cleanup: EventbriteCleanup = {
    deleted: purge.deleted,
    checked: sweep.checked,
    cancelled: sweep.cancelled,
    failures: [...purge.failures, ...sweep.failures],
  };
  await flushCategoryBuffer();
  // One email digest per scrape, then reset the DeepSeek counter so a second
  // invocation in the same process starts from zero. Cadence is 1 email/day.
  const summaries = summarize(settled);
  await sendScrapeDigest(await buildScrapeDigest(summaries, cleanup), "Scrape");
  resetStats();
  console.log("[scheduler] Scrapers complete.");
  // Returned so run-daily can fail the job. `Promise.allSettled` + runScraper's
  // own catch mean a source that threw never rejects this function — on
  // 2026-11-05/06 meetup and onepa lost whole batches and the job was GREEN.
  return { failedSources: summaries.filter((s) => s.status === "failed").map((s) => s.source) };
}
