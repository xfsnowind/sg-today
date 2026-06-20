import cron from "node-cron";
import { runScraper, type ScraperFn } from "./runner.js";
import { runFastScrapers, runSlowScrapers } from "./lib/orchestrator.js";
import { SCHEDULE_GROUPS } from "./lib/scraper-schedule.js";
import { scrapeEventbrite } from "./sources/eventbrite.js";
import { scrapeVisitSG } from "./sources/stb.js";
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
import { scrapeLuma } from "./sources/luma.js";
import { scrapeHeritageMuseum, scrapeHeritageFest } from "./sources/heritage.js";
import { dedup } from "./dedup.js";

// ---------------------------------------------------------------------------
// Scraper groups
// ---------------------------------------------------------------------------
// runFastScrapers / runSlowScrapers live in `./lib/orchestrator.js` so
// audit.ts and tests can import them without firing this file's
// top-level `cron.schedule(...)` block. Each orchestrator now sends its
// own per-group email digest (PR 6c step 1), so this file no longer owns
// the post-scrape validation + digest tail.

/** Cross-source deduplication — run after scrapers */
async function runDedup(): Promise<void> {
  console.log("\n[scheduler] Running deduplication...");
  await dedup();
  console.log("[scheduler] Deduplication complete.");
}

// PR 6b of inline-autofix-removal: deleted runOccurrenceGeneration. The
// 05:30 SGT cron and lib/occurrence-cron.ts are gone; recurring events
// without parseable text now get a single-occurrence backstop inline
// during scrape via lib/inline-autofix.ts:applyOccurrenceAutoFix
// (called from lib/upsert.ts:upsertEvents).
//
// PR 6c of inline-autofix-removal: deleted runValidationAndDigest and
// the 05:00 SGT cron. Date / category / price autofix now run inline
// during scrape (lib/inline-autofix.ts, lib/category-fix-buffer.ts,
// lib/price-runner.ts). The per-group orchestrators in lib/orchestrator.ts
// each send their own ScrapeDigest email and reset DeepSeek stats, so
// cadence is 2 emails/day in cron mode (fast 00:00 + slow 03:00) and 2
// per runOnce in CI mode (slow + fast).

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
  luma: scrapeLuma,
  "heritage-museum": scrapeHeritageMuseum,
  "heritage-fest": scrapeHeritageFest,
};

const sourceArgIdx = process.argv.indexOf("--source");
const sourceArg = sourceArgIdx >= 0 ? process.argv[sourceArgIdx + 1] : null;

// `--mode <fast|slow|dedup>` runs a single orchestrator step and exits — used
// by the GitHub Actions workflow to honour the CLAUDE.md cron split (fast at
// 00:00 SGT, slow at 03:00 SGT, dedup at 04:00 SGT). Falls back to:
//   --cron  → long-running scheduler (start:local --cron)
//   default → "once": slow → fast → dedup (manual / legacy CI invocation)
const modeArgIdx = process.argv.indexOf("--mode");
const modeArg = modeArgIdx >= 0 ? process.argv[modeArgIdx + 1] : null;
const VALID_MODES = ["fast", "slow", "dedup"] as const;
type StepMode = (typeof VALID_MODES)[number];
if (modeArg !== null && !VALID_MODES.includes(modeArg as StepMode)) {
  console.error(`Unknown --mode "${modeArg}". Valid: ${VALID_MODES.join(", ")}`);
  process.exit(1);
}
const stepMode = modeArg as StepMode | null;
const mode = stepMode ? "step" : process.argv.includes("--cron") ? "cron" : "once";

if (sourceArg) {
  // Single-source mode: skip cross-source post-steps (dedup etc.).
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
} else if (mode === "step") {
  // Single-step CI run: one orchestrator function per `--mode` value. Each
  // step owns its own digest email + DeepSeek stat reset (see orchestrator.ts);
  // no cross-step coordination needed.
  console.log(`=== SG Today Scraper (--mode ${stepMode}) ===`);
  console.log(`Started at ${new Date().toISOString()}\n`);

  if (stepMode === "fast") {
    await runFastScrapers();
  } else if (stepMode === "slow") {
    await runSlowScrapers();
  } else {
    await runDedup();
  }

  console.log(`\nDone at ${new Date().toISOString()}`);
} else if (mode === "once") {
  // Manual / CI run: execute slow + fast scrapers (each sends its own
  // per-group email digest), then dedup. No tail validation step — that
  // logic now runs inline during scrape.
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

  // Cron strings + labels come from SCHEDULE_GROUPS so /admin/scrapers and
  // this scheduler can never disagree. Update the central module to
  // change cadence; the yaml parity test enforces alignment with
  // .github/workflows/scraper.yml.
  const { fast, slow, dedup } = SCHEDULE_GROUPS;

  cron.schedule(fast.cronSgt, runFastScrapers, { timezone: fast.timezone });
  console.log(`[scheduler] Fast scrapers: ${fast.label}`);

  cron.schedule(slow.cronSgt, runSlowScrapers, { timezone: slow.timezone });
  console.log(`[scheduler] Slow scrapers: ${slow.label}`);

  cron.schedule(dedup.cronSgt, runDedup, { timezone: dedup.timezone });
  console.log(`[scheduler] Dedup: ${dedup.label}`);

  // Run once immediately on startup
  console.log("\n[scheduler] Running initial scrape on startup...");
  runSlowScrapers().then(runFastScrapers).then(runDedup).catch(console.error);
}
