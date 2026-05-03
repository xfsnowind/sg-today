/**
 * Scrape-group orchestrators — `runFastScrapers` and `runSlowScrapers`.
 *
 * Extracted from `src/index.ts` so they can be imported in tests
 * (importing index.ts would fire its top-level `cron.schedule(...)`
 * block). Same pattern as `src/audit.ts`, which calls library modules
 * directly instead of importing index.ts.
 */

import { runScraper } from "../runner.js";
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
import { pruneCancelledEventbriteEvents, purgePastEventbriteEvents } from "./cleanup-eventbrite.js";

/** Fast scrapers: lightweight paginated APIs — run twice a day */
export async function runFastScrapers(): Promise<void> {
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
export async function runSlowScrapers(): Promise<void> {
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
