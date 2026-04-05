import cron from "node-cron";
import { runScraper } from "./runner.js";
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
import { scrapeZouk } from "./sources/zouk.js";
import { scrapeMandai } from "./sources/mandai.js";
import { scrapeActiveSG } from "./sources/activesg.js";
import { dedup } from "./dedup.js";

// ---------------------------------------------------------------------------
// Scraper groups
// ---------------------------------------------------------------------------

/** Fast scrapers: lightweight paginated APIs — run every 6 hours */
async function runFastScrapers(): Promise<void> {
  console.log("\n[scheduler] Running fast scrapers...");
  await Promise.allSettled([
    runScraper("eventbrite", scrapeEventbrite),
    runScraper("meetup", scrapeMeetup),
    runScraper("sistic", scrapeSistic),
    runScraper("onepa", scrapeOnePA),
  ]);
  console.log("[scheduler] Fast scrapers complete.");
}

/** Slow scrapers: HTML-heavy, paginated, or rate-limited — run daily */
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
    runScraper("zouk", scrapeZouk),
    runScraper("mandai", scrapeMandai),
    runScraper("activesg", scrapeActiveSG),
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

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const mode = process.argv.includes("--cron") ? "cron" : "once";

if (mode === "once") {
  // Manual / CI run: execute everything once and exit
  console.log("=== SG Today Scraper ===");
  console.log(`Started at ${new Date().toISOString()}\n`);

  await runSlowScrapers();
  await runFastScrapers();
  await runDedup();

  console.log(`\nAll scrapers complete at ${new Date().toISOString()}`);
} else {
  // Production cron mode: keep the process alive and schedule runs
  console.log("=== SG Today Scraper (cron mode) ===");
  console.log(`Started at ${new Date().toISOString()}`);
  console.log("Scheduling jobs (timezone: Asia/Singapore)...\n");

  // Fast scrapers: every 6 hours at :00 — 00:00, 06:00, 12:00, 18:00 SGT
  cron.schedule("0 */6 * * *", runFastScrapers, { timezone: "Asia/Singapore" });
  console.log("[scheduler] Fast scrapers: every 6 hours (0:00, 6:00, 12:00, 18:00 SGT)");

  // Slow scrapers: daily at 03:00 SGT
  cron.schedule("0 3 * * *", runSlowScrapers, { timezone: "Asia/Singapore" });
  console.log("[scheduler] Slow scrapers: daily at 03:00 SGT");

  // Dedup: daily at 04:00 SGT (after slow scrapers finish)
  cron.schedule("0 4 * * *", runDedup, { timezone: "Asia/Singapore" });
  console.log("[scheduler] Dedup: daily at 04:00 SGT");

  // Run once immediately on startup
  console.log("\n[scheduler] Running initial scrape on startup...");
  runSlowScrapers().then(runFastScrapers).then(runDedup).catch(console.error);
}
