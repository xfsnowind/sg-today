/**
 * Scrape orchestrator — `runScrapers`, one pass over every source.
 *
 * Kept out of `src/index.ts` so tests can import it: importing index.ts would
 * fire its top-level `cron.schedule(...)` block. Same pattern as `src/audit.ts`.
 *
 * What a run does from start to end, and when it empties its stores, is in
 * `run-sources.ts`. This file has the list of sources and the digest.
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

import type { ScraperRunSummary } from "../../runner.js";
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
import type { Source } from "./source-run.js";
import { runSources, type RunSignals } from "./run-sources.js";
import { sendScrapeDigest } from "../digest/send.js";
import type { RuleSaveFailure, ScrapeDigest } from "../digest/report.js";
import { fetchUpcomingReleases } from "../digest/upcoming-releases-query.js";
import type { AutoFixSnapshot } from "../autofix/autofix-buffer.js";
import { getActiveRuleCount } from "../rules/active-rules.js";
import { getZeroStreaks, KNOWN_EMPTY_SOURCES } from "../health/zero-streaks.js";
import { trackHealthHistory } from "../health/health-history.js";
import type { StructureWarning } from "../health/structure-warnings.js";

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
 * The sources whose run `scraper_runs` did not record, as one warning: a refused column
 * hits all of them at once. It is under Watch and does not escalate. The sources and the
 * error are the sample and not the detail, which the warning history knows it by.
 */
function unrecordedRuns(summaries: ScraperRunSummary[]): StructureWarning[] {
  const lost = summaries.filter((s) => s.notRecorded !== undefined);
  if (lost.length === 0) return [];
  return [
    {
      source: "scraper_runs",
      selector: "run row",
      detail:
        "the end of this run was not recorded for some sources, so the count of their days with " +
        "0 events leaves it out, and /admin/runs does not show how it went",
      sample: `${lost.map((s) => s.source).join(", ")} (${lost[0].notRecorded?.slice(0, 200)})`,
      kind: "unwritten",
    },
  ];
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
  signals: RunSignals,
): Promise<ScrapeDigest["health"]> {
  const cleanup = signals.eventbriteCleanup;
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
    fetchFailures: signals.fetchFailures,
    structureWarnings: [...signals.structureWarnings, ...unrecordedRuns(summaries)],
    ruleFailures: signals.ruleFailures,
    ruleReadFailures: signals.ruleReadFailures,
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
    occurrenceFallbackHits: signals.occurrenceFallbackHits,
    ruleFailures,
    ruleReadFailures,
    eventbriteCleanup: { ...cleanup, failures: cleanupFailures },
  };
}

/**
 * Build the scrape digest from what the run found and from the database.
 * `sendScrapeDigest` does not mail one that has nothing to say.
 *
 * `getActiveRuleCount()` (issue #8 P2.3+P2.4) surfaces "Active rules in DB: N
 * across M sources" — a monotonically non-decreasing baseline that reveals
 * rule-save regressions over time even when no individual item errors.
 */
async function buildScrapeDigest(
  summaries: ScraperRunSummary[],
  signals: RunSignals,
): Promise<ScrapeDigest> {
  const { autofix } = signals;
  const ruleCount = await getActiveRuleCount();
  return {
    totalProcessed: autofix.totalProcessed,
    date: {
      autoResolved: autofix.date.autoResolved,
      needsReview: autofix.date.needsReview,
      rulesSaved: autofix.date.rulesSaved,
      ...("readError" in ruleCount
        ? { activeRuleReadError: ruleCount.readError }
        : { activeRuleCount: ruleCount.total, activeSourceCount: ruleCount.sources }),
    },
    category: {
      fixed: autofix.category.fixed,
      rulesSaved: autofix.category.rulesSaved,
    },
    price: {
      fixed: autofix.price.fixed,
      rulesSaved: autofix.price.rulesSaved,
    },
    ruleSaveFailures: collectRuleSaveFailures(autofix),
    deepseek: signals.deepseek,
    health: await buildHealth(summaries, signals),
    // #61 — read after the scrape, so it reflects release times this run just
    // wrote. Never throws: it returns [] on any failure, because a digest is
    // a report ABOUT failures and must not fail to send because one section
    // could not be built.
    upcomingReleases: await fetchUpcomingReleases(new Date()),
  };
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
 * once-daily cadence, dedup as a step of its own).
 */
export async function runScrapers(): Promise<{ failedSources: string[] }> {
  console.log("\n[scheduler] Running scrapers...");
  const summaries = await runSources(ALL_SOURCES, {
    report: async (ran, signals) =>
      sendScrapeDigest(await buildScrapeDigest(ran, signals), "Scrape"),
  });
  console.log("[scheduler] Scrapers complete.");
  // Returned so run-daily can fail the job. `Promise.allSettled` + runScraper's
  // own catch mean a source that threw never rejects this function — on
  // 2026-11-05/06 meetup and onepa lost whole batches and the job was GREEN.
  return { failedSources: summaries.filter((s) => s.status === "failed").map((s) => s.source) };
}
