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

async function main() {
  console.log("=== SG Today Scraper ===");
  console.log(`Started at ${new Date().toISOString()}\n`);

  // Batch 1: lighter scrapers
  await Promise.allSettled([
    runScraper("visitsg", scrapeVisitSG),
    // runScraper("reddit", scrapeReddit), // Temporarily disabled
    runScraper("gbtb", scrapeGBTB),
    runScraper("natgallery", scrapeNatGallery),
    runScraper("sentosa", scrapeSentosa),
    runScraper("nparks", scrapeNParks),
    runScraper("sportshub", scrapeSportsHub),
    runScraper("esplanade", scrapeEsplanade),
  ]);

  // Batch 2: heavier scrapers (paginated APIs, avoid rate limits)
  await Promise.allSettled([
    runScraper("eventbrite", scrapeEventbrite),
    runScraper("meetup", scrapeMeetup),
    runScraper("onepa", scrapeOnePA),
    runScraper("sistic", scrapeSistic),
    runScraper("nlb", scrapeNLB),
  ]);

  console.log(`\nAll scrapers complete at ${new Date().toISOString()}`);
}

main().catch(console.error);
