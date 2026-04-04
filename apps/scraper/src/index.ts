import { runScraper } from "./runner.js";
import { scrapeEventbrite } from "./sources/eventbrite.js";
import { scrapeVisitSG } from "./sources/stb.js";
import { scrapeReddit } from "./sources/reddit.js";
import { scrapeMeetup } from "./sources/meetup.js";
import { scrapeGBTB } from "./sources/gardens-by-the-bay.js";
import { scrapeNatGallery } from "./sources/national-gallery.js";
import { scrapeOnePA } from "./sources/onepa.js";
import { scrapeSentosa } from "./sources/sentosa.js";
import { scrapeSportsHub } from "./sources/sports-hub.js";
import { scrapeEsplanade } from "./sources/esplanade.js";
import { scrapeSistic } from "./sources/sistic.js";

async function main() {
  console.log("=== SG Today Scraper ===");
  console.log(`Started at ${new Date().toISOString()}\n`);

  await Promise.allSettled([
    runScraper("eventbrite", scrapeEventbrite),
    runScraper("visitsg", scrapeVisitSG),
    runScraper("reddit", scrapeReddit),
    runScraper("meetup", scrapeMeetup),
    runScraper("gbtb", scrapeGBTB),
    runScraper("natgallery", scrapeNatGallery),
    runScraper("onepa", scrapeOnePA),
    runScraper("sentosa", scrapeSentosa),
    runScraper("sportshub", scrapeSportsHub),
    runScraper("esplanade", scrapeEsplanade),
    runScraper("sistic", scrapeSistic),
  ]);

  console.log(`\nAll scrapers complete at ${new Date().toISOString()}`);
}

main().catch(console.error);
