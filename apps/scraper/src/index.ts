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
import { upsertOccurrences } from "./lib/upsert.js";
import { validateExtraction } from "./lib/validator.js";
import { processAutoFix } from "./lib/auto-fix.js";
import { sendScrapeDigest, type ScrapeDigest } from "./lib/email.js";
import { clearRuleCache } from "./lib/rule-engine.js";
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

/** Post-scrape: validate events, auto-fix failures via DeepSeek, send email digest */
async function runValidationAndAutoFix(): Promise<void> {
  console.log("\n[scheduler] Running validation and auto-fix...");
  clearRuleCache();

  const { data: events } = await supabase
    .from("events")
    .select("id, title, start_time, end_time, source, raw_date_text, review_status")
    .eq("status", "active")
    .is("review_status", null)
    .not("raw_date_text", "is", null);

  if (!events || events.length === 0) {
    console.log("[scheduler] No events to validate");
    return;
  }

  // Count validation failures first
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

  if (failedEvents.length === 0) {
    console.log("[scheduler] All events passed validation");
    await sendScrapeDigest({
      totalProcessed: events.length,
      autoResolved: [],
      needsReview: [],
      newRules: 0,
    });
    return;
  }

  const digest: ScrapeDigest = {
    totalProcessed: events.length,
    autoResolved: [],
    needsReview: [],
    newRules: 0,
  };

  for (let i = 0; i < failedEvents.length; i++) {
    const event = failedEvents[i];
    console.log(
      `[scheduler] Auto-fixing ${i + 1}/${failedEvents.length}: "${event.title.slice(0, 40)}" (${event.source})`,
    );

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

      console.log(
        `[scheduler]   → auto-resolved: ${fix.startTime}${fix.ruleSaved ? " (rule saved)" : ""}`,
      );
      digest.autoResolved.push({
        title: event.title,
        source: event.source,
        time: fix.startTime,
        ruleSaved: fix.ruleSaved,
      });
      if (fix.ruleSaved) digest.newRules++;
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
      digest.needsReview.push({
        title: event.title,
        source: event.source,
        rawText: event.raw_date_text,
        confidence: fix.deepseekResponse?.confidence ?? 0,
      });
    }
  }

  await sendScrapeDigest(digest);
  console.log(
    `[scheduler] Validation: ${digest.autoResolved.length} auto-fixed, ${digest.needsReview.length} need review`,
  );
}

/** Post-scrape: use DeepSeek to fix suspicious categories (others-only, arts-only from sistic) */
async function runCategoryFixStep(): Promise<void> {
  if (!process.env.DEEPSEEK_API_KEY) {
    console.log("\n[scheduler] Skipping category fix (no DEEPSEEK_API_KEY)");
    return;
  }
  console.log("\n[scheduler] Running category fix via DeepSeek...");
  const { fixed, total } = await runCategoryFix();
  console.log(`[scheduler] Category fix: ${fixed} fixed out of ${total} suspicious events`);
}

/** Generate occurrences for recurring events that have none, using DeepSeek fallback */
async function runOccurrenceGeneration(): Promise<void> {
  console.log("\n[scheduler] Running occurrence generation for unfilled recurring events...");

  const { data: events } = await supabase
    .from("events")
    .select("id, title, raw_date_text, start_time, end_time, recurrence_pattern, source")
    .eq("is_recurring", true)
    .eq("status", "active");

  if (!events || events.length === 0) {
    console.log("[scheduler] No recurring events to process");
    return;
  }

  let filled = 0;
  let skipped = 0;
  for (const event of events) {
    const { count } = await supabase
      .from("event_occurrences")
      .select("id", { count: "exact", head: true })
      .eq("event_id", event.id);

    if (count && count > 0) {
      skipped++;
      continue;
    }

    // DeepSeek fallback for events with no occurrences
    if (process.env.DEEPSEEK_API_KEY && event.raw_date_text) {
      try {
        const { callDeepSeek } = await import("./lib/deepseek.js");
        const result = await callDeepSeek(event.source, event.raw_date_text);
        if (result && result.confidence >= 80 && result.extracted.start_date) {
          await upsertOccurrences(event.id, [
            {
              date: result.extracted.start_date,
              start_time: result.extracted.start_time ?? null,
              end_time: result.extracted.end_time ?? null,
            },
          ]);
          filled++;
        }
      } catch {
        // swallow DeepSeek errors
      }
    }
  }

  console.log(
    `[scheduler] Occurrence generation: ${filled} filled via DeepSeek, ${skipped} already had occurrences`,
  );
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
  // Manual / CI run: execute everything once and exit
  console.log("=== SG Today Scraper ===");
  console.log(`Started at ${new Date().toISOString()}\n`);

  await runSlowScrapers();
  await runFastScrapers();
  await runDedup();
  await runValidationAndAutoFix();
  await runCategoryFixStep();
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

  // Validation + auto-fix: daily at 05:00 SGT (after dedup)
  cron.schedule("0 5 * * *", runValidationAndAutoFix, { timezone: "Asia/Singapore" });
  console.log("[scheduler] Validation: daily at 05:00 SGT");

  // Occurrence generation: daily at 05:30 SGT (after validation)
  cron.schedule("30 5 * * *", runOccurrenceGeneration, { timezone: "Asia/Singapore" });
  console.log("[scheduler] Occurrence generation: daily at 05:30 SGT");

  // Run once immediately on startup
  console.log("\n[scheduler] Running initial scrape on startup...");
  runSlowScrapers()
    .then(runFastScrapers)
    .then(runDedup)
    .then(runValidationAndAutoFix)
    .then(runOccurrenceGeneration)
    .catch(console.error);
}
