import { runScraper } from "./runner.js";
import { scrapeEventbrite } from "./sources/eventbrite.js";
import { scrapeVisitSG } from "./sources/stb.js";
import { scrapeReddit } from "./sources/reddit.js";
import { scrapeMeetup } from "./sources/meetup.js";

async function main() {
  console.log("=== SG Today Scraper ===");
  console.log(`Started at ${new Date().toISOString()}\n`);

  await Promise.allSettled([
    runScraper("eventbrite", scrapeEventbrite),
    runScraper("visitsg", scrapeVisitSG),
    runScraper("reddit", scrapeReddit),
    runScraper("meetup", scrapeMeetup),
  ]);

  console.log(`\nAll scrapers complete at ${new Date().toISOString()}`);
}

main().catch(console.error);
