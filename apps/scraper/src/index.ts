import cron from "node-cron";
import { runScraper, type ScraperFn } from "./runner.js";
import { scrapeEventbrite } from "./sources/eventbrite.js";
import { scrapeVisitSG } from "./sources/stb.js";
// import { scrapeReddit } from "./sources/reddit.js"; // Temporarily disabled — low content quality
import { scrapeMeetup } from "./sources/meetup.js";
import { scrapeGBTB } from "./sources/gardens-by-the-bay.js";
import { scrapeNatGallery } from "./sources/national-gallery.js";
import { scrapeOnePA } from "./sources/onepa.js";
import { scrapeSentosa } from "./sources/sentosa.js";
import { scrapeNParks } from "./sources/nparks.js";
import { scrapeSportsHub } from "./sources/sports-hub.js";
import { scrapeEsplanade } from "./sources/esplanade.js";
import { scrapeSistic } from "./sources/sistic.js";
import { scrapeNLB } from "./sources/nlb.js";
import { scrapeMandai } from "./sources/mandai.js";
import { scrapeActiveSG } from "./sources/activesg.js";
import { dedup } from "./dedup.js";
import { supabase } from "./lib/supabase.js";
import { validateExtraction } from "./lib/validator.js";
import { processAutoFix } from "./lib/auto-fix.js";
import { sendScrapeDigest, type ScrapeDigest } from "./lib/email.js";
import {
  getStats as getDeepSeekStats,
  resetStats as resetDeepSeekStats,
} from "./lib/deepseek-stats.js";
import { clearRuleCache } from "./lib/rule-engine.js";
import { getActiveRuleCount } from "./lib/active-rules.js";
import { runCategoryFix } from "./lib/category-fix.js";
import {
  pruneCancelledEventbriteEvents,
  purgePastEventbriteEvents,
} from "./lib/cleanup-eventbrite.js";

// ---------------------------------------------------------------------------
// Scraper groups
// ---------------------------------------------------------------------------

/** Fast scrapers: lightweight paginated APIs — run twice a day */
async function runFastScrapers(): Promise<void> {
  console.log("\n[scheduler] Running fast scrapers...");
  await Promise.allSettled([
    runScraper("eventbrite", scrapeEventbrite),
    runScraper("sistic", scrapeSistic),
    runScraper("onepa", scrapeOnePA),
  ]);
  // Eventbrite ToS §3.1: must purge past-event data on each refresh.
  await purgePastEventbriteEvents();
  // Soft-cancel rows whose public Eventbrite URL now 404s (organizer deleted
  // or unlisted the event between scrapes — search API silently drops them).
  const audit = await pruneCancelledEventbriteEvents();
  if (audit.cancelled > 0) {
    console.log(`[eventbrite-cleanup] Cancelled ${audit.cancelled}/${audit.checked} stale URLs`);
  }
  console.log("[scheduler] Fast scrapers complete.");
}

/**
 * Slow scrapers: HTML-heavy, paginated, or rate-limited — run daily.
 * Meetup is in this group (not fast) per docs/legal-compliance-audit.md:
 * its ToS §5.4 forbids commercial scraping and robots.txt blocks /gql*.
 * Once-daily reduces volume + visibility while we keep the source enabled.
 */
async function runSlowScrapers(): Promise<void> {
  console.log("\n[scheduler] Running slow scrapers...");
  await Promise.allSettled([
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
    // runScraper("reddit", scrapeReddit), // Temporarily disabled
  ]);
  console.log("[scheduler] Slow scrapers complete.");
}

/** Cross-source deduplication — run after scrapers */
async function runDedup(): Promise<void> {
  console.log("\n[scheduler] Running deduplication...");
  await dedup();
  console.log("[scheduler] Deduplication complete.");
}

/**
 * Post-scrape: validate events, auto-fix failures via DeepSeek.
 * Returns a partial digest: caller (runOnce) merges category/price segments
 * before sending the unified email.
 */
interface ValidationDigest {
  totalProcessed: number;
  date: ScrapeDigest["date"];
  ruleSaveFailures: ScrapeDigest["ruleSaveFailures"];
}

async function runValidationAndAutoFix(): Promise<ValidationDigest> {
  console.log("\n[scheduler] Running validation and auto-fix...");
  clearRuleCache();

  // Issue #8: log the rule baseline so GitHub Actions output captures the
  // metric even when RESEND_API_KEY is missing or email send fails silently.
  const ruleCountBefore = await getActiveRuleCount();
  console.log(
    `[scheduler] date_format_rules: ${ruleCountBefore.total} active rules across ${ruleCountBefore.sources} sources`,
  );

  // Issue #4 — pick up scraper-flagged rows (Strategy 1+2) alongside
  // review_status=null. Scrapers self-report when they took an ad-hoc
  // fallback path or when EB enrichment didn't resolve. The
  // `audit_flagged` value lingers as a no-op match because legacy rows
  // can still carry it until the PR 2 migration script (`scripts/
  // migrate-residual-flags.ts`) drains them to NULL; the audit skill
  // itself no longer writes this status (audit is now pure observer).
  const { data: events } = await supabase
    .from("events")
    .select("id, title, start_time, end_time, source, raw_date_text, review_status")
    .eq("status", "active")
    .or(
      "review_status.is.null,review_status.eq.extraction_fallback,review_status.eq.occurrence_picked,review_status.eq.audit_flagged",
    )
    .not("raw_date_text", "is", null);

  const empty: ValidationDigest = {
    totalProcessed: 0,
    date: {
      autoResolved: [],
      needsReview: [],
      rulesSaved: 0,
      activeRuleCount: ruleCountBefore.total,
      activeSourceCount: ruleCountBefore.sources,
    },
    ruleSaveFailures: [],
  };

  if (!events || events.length === 0) {
    console.log("[scheduler] No events to validate");
    return empty;
  }

  let validCount = 0;
  let failedCount = 0;
  const failedEvents: typeof events = [];
  for (const event of events) {
    const validation = validateExtraction({
      start_time: event.start_time,
      end_time: event.end_time,
      source: event.source,
    });
    if (validation.valid) {
      validCount++;
    } else {
      failedCount++;
      failedEvents.push(event);
    }
  }
  console.log(
    `[scheduler] Validated ${events.length} events: ${validCount} ok, ${failedCount} need fixing`,
  );

  const date: ScrapeDigest["date"] = {
    autoResolved: [],
    needsReview: [],
    rulesSaved: 0,
    activeRuleCount: ruleCountBefore.total,
    activeSourceCount: ruleCountBefore.sources,
  };
  const ruleSaveFailures: ScrapeDigest["ruleSaveFailures"] = [];

  if (failedEvents.length === 0) {
    console.log("[scheduler] All events passed validation");
    return { totalProcessed: events.length, date, ruleSaveFailures };
  }

  // Issue #8 P1: each iteration is wrapped in try/catch so a single throw
  // (e.g., transient supabase update failure, callDeepSeek network error)
  // doesn't terminate the whole loop and skip every subsequent event.
  for (let i = 0; i < failedEvents.length; i++) {
    const event = failedEvents[i];
    console.log(
      `[scheduler] Auto-fixing ${i + 1}/${failedEvents.length}: "${event.title.slice(0, 40)}" (${event.source})`,
    );

    try {
      const fix = await processAutoFix(event.source, event.raw_date_text);

      if (fix.resolved && fix.startTime) {
        await supabase
          .from("events")
          .update({
            start_time: fix.startTime,
            end_time: fix.endTime,
            review_status: "auto_resolved",
            deepseek_response: fix.deepseekResponse,
          })
          .eq("id", event.id);

        const activeMarker = fix.ruleSaved
          ? fix.ruleSavedActive
            ? " (rule saved, active)"
            : " (rule saved, inactive)"
          : "";
        console.log(`[scheduler]   → auto-resolved: ${fix.startTime}${activeMarker}`);
        date.autoResolved.push({
          title: event.title,
          source: event.source,
          time: fix.startTime,
          ruleSaved: fix.ruleSaved,
          ruleSaveError: fix.ruleSaveError ?? undefined,
        });
        if (fix.ruleSaved) date.rulesSaved++;
        if (fix.ruleSaveError) {
          ruleSaveFailures.push({
            source: event.source,
            patternName: fix.deepseekResponse?.rule?.pattern_name ?? "(unknown)",
            field: "date",
            errorMessage: fix.ruleSaveError,
          });
        }
      } else {
        await supabase
          .from("events")
          .update({
            review_status: "needs_review",
            deepseek_response: fix.deepseekResponse,
          })
          .eq("id", event.id);

        console.log(
          `[scheduler]   → needs review (confidence: ${fix.deepseekResponse?.confidence ?? 0})`,
        );
        date.needsReview.push({
          title: event.title,
          source: event.source,
          rawText: event.raw_date_text,
          confidence: fix.deepseekResponse?.confidence ?? 0,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(
        `[scheduler] processAutoFix failed for "${event.title}" (${event.source}):`,
        message,
      );
      ruleSaveFailures.push({
        source: event.source,
        patternName: "(loop-error)",
        field: "date",
        errorMessage: message,
      });
      // Don't break — continue to the next event.
    }
  }

  // Snapshot rule count after the loop so the digest reports the post-run
  // total (active rows only). Inactive bypass writes still raise the visible
  // /admin/rules row count but only the active total moves the metric.
  const ruleCountAfter = await getActiveRuleCount();
  date.activeRuleCount = ruleCountAfter.total;
  date.activeSourceCount = ruleCountAfter.sources;
  const delta = ruleCountAfter.total - ruleCountBefore.total;
  console.log(
    `[scheduler] date_format_rules: ${ruleCountAfter.total} active rules (${delta >= 0 ? "+" : ""}${delta} this run)`,
  );

  console.log(
    `[scheduler] Validation: ${date.autoResolved.length} auto-fixed, ${date.needsReview.length} need review, ${ruleSaveFailures.length} rule save failures`,
  );
  return { totalProcessed: events.length, date, ruleSaveFailures };
}

/**
 * Post-scrape: use DeepSeek to fix suspicious categories (others-only,
 * arts-only from sistic). Returns the partial category digest. Currently
 * `category.fixed` is left empty because runCategoryFix() does not yet emit
 * per-event details (issue #5 follow-up); only the count is logged.
 */
interface CategoryDigest {
  category: ScrapeDigest["category"];
}

function isDeepSeekSkipped(): boolean {
  return process.env.SKIP_DEEPSEEK === "1" || process.env.SKIP_DEEPSEEK === "true";
}

async function runCategoryFixStep(): Promise<CategoryDigest> {
  if (isDeepSeekSkipped()) {
    console.log("\n[scheduler] Skipping category fix (SKIP_DEEPSEEK)");
    return { category: { fixed: [], rulesSaved: 0 } };
  }
  if (!process.env.DEEPSEEK_API_KEY) {
    console.log("\n[scheduler] Skipping category fix (no DEEPSEEK_API_KEY)");
    return { category: { fixed: [], rulesSaved: 0 } };
  }
  console.log("\n[scheduler] Running category fix via DeepSeek...");
  const { fixed, total } = await runCategoryFix();
  console.log(`[scheduler] Category fix: ${fixed} fixed out of ${total} suspicious events`);
  return { category: { fixed: [], rulesSaved: 0 } };
}

/**
 * Issue #6 — DeepSeek-driven price autofix step. Delegates to runPriceFix
 * in lib/price-auto-fix.ts so the same logic is reachable from audit.ts
 * without pulling in this index.ts (whose top-level cron.schedule block
 * would fire on import).
 */
async function runPriceFixStep(): Promise<{ fixed: number }> {
  const { runPriceFix } = await import("./lib/price-auto-fix.js");
  return runPriceFix();
}

/**
 * Combined daily digest step: runs validation + category fix + price fix
 * and dispatches a single unified email covering date / category / price
 * plus any rule-save failures captured along the way.
 */
async function runValidationAndDigest(): Promise<void> {
  const validation = await runValidationAndAutoFix();
  const cat = await runCategoryFixStep();
  await runPriceFixStep();

  // Snapshot the DeepSeek call counters BEFORE reset so the email reflects
  // exactly what this digest cycle (since the previous reset) consumed. The
  // counters keep accumulating across all DeepSeek call sites — inline
  // scraper calls (sistic / eventbrite / onepa), date / category / price
  // post-scrape steps — until we reset them here.
  const deepseek = getDeepSeekStats();
  const digest: ScrapeDigest = {
    totalProcessed: validation.totalProcessed,
    date: validation.date,
    category: cat.category,
    price: { fixed: [], rulesSaved: 0 },
    ruleSaveFailures: validation.ruleSaveFailures,
    deepseek,
  };
  await sendScrapeDigest(digest);
  resetDeepSeekStats();
}

/** Generate occurrences for recurring events that have none. Delegates to
 * lib/occurrence-cron.ts so the same logic is reachable from audit.ts
 * without importing this index.ts (top-level cron.schedule would fire). */
async function runOccurrenceGeneration(): Promise<void> {
  const { runOccurrenceGenerationCron } = await import("./lib/occurrence-cron.js");
  await runOccurrenceGenerationCron();
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/** Map of source name → scraper function. Used for `--source <name>` filtering. */
const SCRAPERS: Record<string, ScraperFn> = {
  eventbrite: scrapeEventbrite,
  sistic: scrapeSistic,
  onepa: scrapeOnePA,
  visitsg: scrapeVisitSG,
  gbtb: scrapeGBTB,
  natgallery: scrapeNatGallery,
  sentosa: scrapeSentosa,
  nparks: scrapeNParks,
  sportshub: scrapeSportsHub,
  esplanade: scrapeEsplanade,
  nlb: scrapeNLB,
  mandai: scrapeMandai,
  activesg: scrapeActiveSG,
  meetup: scrapeMeetup,
};

const sourceArgIdx = process.argv.indexOf("--source");
const sourceArg = sourceArgIdx >= 0 ? process.argv[sourceArgIdx + 1] : null;
const mode = process.argv.includes("--cron") ? "cron" : "once";

if (sourceArg) {
  // Single-source mode: skip cross-source post-steps (dedup, validation, etc.)
  // Useful for verification after touching a specific source's logic.
  console.log(`=== SG Today Scraper (--source ${sourceArg}) ===`);
  const names = sourceArg
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const name of names) {
    const fn = SCRAPERS[name];
    if (!fn) {
      console.error(`Unknown source "${name}". Valid: ${Object.keys(SCRAPERS).join(", ")}`);
      process.exit(1);
    }
    await runScraper(name, fn);
  }
  console.log(`\nDone at ${new Date().toISOString()}`);
} else if (mode === "once") {
  // Manual / CI run: execute everything once, then send a unified digest.
  console.log("=== SG Today Scraper ===");
  console.log(`Started at ${new Date().toISOString()}\n`);

  await runSlowScrapers();
  await runFastScrapers();
  await runDedup();
  await runValidationAndDigest();
  await runOccurrenceGeneration();

  console.log(`\nAll scrapers complete at ${new Date().toISOString()}`);
} else {
  // Production cron mode: keep the process alive and schedule runs
  console.log("=== SG Today Scraper (cron mode) ===");
  console.log(`Started at ${new Date().toISOString()}`);
  console.log("Scheduling jobs (timezone: Asia/Singapore)...\n");

  // Fast scrapers: twice a day at 00:00 and 12:00 SGT
  cron.schedule("0 0,12 * * *", runFastScrapers, { timezone: "Asia/Singapore" });
  console.log("[scheduler] Fast scrapers: twice a day (00:00, 12:00 SGT)");

  // Slow scrapers: daily at 03:00 SGT
  cron.schedule("0 3 * * *", runSlowScrapers, { timezone: "Asia/Singapore" });
  console.log("[scheduler] Slow scrapers: daily at 03:00 SGT");

  // Dedup: daily at 04:00 SGT (after slow scrapers finish)
  cron.schedule("0 4 * * *", runDedup, { timezone: "Asia/Singapore" });
  console.log("[scheduler] Dedup: daily at 04:00 SGT");

  // Validation + category fix + email digest: daily at 05:00 SGT (after dedup)
  cron.schedule("0 5 * * *", runValidationAndDigest, { timezone: "Asia/Singapore" });
  console.log("[scheduler] Validation + digest email: daily at 05:00 SGT");

  // Occurrence generation: daily at 05:30 SGT (after validation)
  cron.schedule("30 5 * * *", runOccurrenceGeneration, { timezone: "Asia/Singapore" });
  console.log("[scheduler] Occurrence generation: daily at 05:30 SGT");

  // Run once immediately on startup
  console.log("\n[scheduler] Running initial scrape on startup...");
  runSlowScrapers()
    .then(runFastScrapers)
    .then(runDedup)
    .then(runValidationAndDigest)
    .then(runOccurrenceGeneration)
    .catch(console.error);
}
