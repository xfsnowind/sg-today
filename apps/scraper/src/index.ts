import cron from "node-cron";
import type { ScraperFn } from "./runner.js";
import { runScrapers, ALL_SOURCES } from "./lib/run/orchestrator.js";
import { runSources } from "./lib/run/run-sources.js";
import { SCHEDULE_GROUPS } from "./lib/run/scraper-schedule.js";
import { parseStepMode, VALID_MODES } from "./lib/run/parse-step-mode.js";
import { runScrapeThenDedup, startDailyCron } from "./lib/run/run-daily.js";
import { dedup } from "./dedup.js";

// ---------------------------------------------------------------------------
// Scrape steps
// ---------------------------------------------------------------------------
// runScrapers lives in `./lib/run/orchestrator.js` so audit.ts and tests can
// import it without firing this file's top-level `cron.schedule(...)` block.
// It sends its own email digest (PR 6c step 1), so this file no longer owns
// the post-scrape validation + digest tail.
//
// 2026-08-15: runFastScrapers + runSlowScrapers merged into runScrapers —
// see the orchestrator's module header for why. dedup keeps its own step.

/** Cross-source deduplication — run after scrapers */
async function runDedup(): Promise<void> {
  console.log("\n[scheduler] Running deduplication...");
  await dedup();
  console.log("[scheduler] Deduplication complete.");
}

// PR 6b of inline-autofix-removal: deleted runOccurrenceGeneration. The
// 05:30 SGT cron and lib/occurrence-cron.ts are gone; recurring events
// without parseable text now get a single-occurrence backstop inline
// during scrape via lib/occurrences/occurrence-backstop.ts:applyOccurrenceAutoFix
// (called from lib/store/upsert.ts:upsertEvents).
//
// PR 6c of inline-autofix-removal: deleted runValidationAndDigest and
// the 05:00 SGT cron. Date / category / price autofix now run inline
// during scrape (lib/autofix/date-backstop.ts, lib/category/category-fix-buffer.ts,
// lib/price/price-runner.ts). The orchestrator in lib/run/orchestrator.ts sends the
// ScrapeDigest email and resets DeepSeek stats, so cadence is 1 email/day in
// cron mode and 1 per runOnce in CI mode.

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/** Map of source name → scraper function. Used for `--source <name>` filtering. */
// Derived from ALL_SOURCES rather than re-listed: this was a fourth
// hand-maintained copy of the source list (alongside the orchestrator,
// lib/run/scraper-schedule.ts, and audit.ts), and the other copies HAD drifted —
// the schedule list was missing three sources and audit.ts grouped meetup
// differently from production. Deriving it means `--source <name>` can never
// disagree with what a real scrape runs.
const SCRAPERS: Record<string, ScraperFn> = Object.fromEntries(
  ALL_SOURCES.map((s) => [s.source, s.fn]),
);

const sourceArgIdx = process.argv.indexOf("--source");
const sourceArg = sourceArgIdx >= 0 ? process.argv[sourceArgIdx + 1] : null;

// `--mode <scrape|dedup>` runs a single orchestrator step and exits — used by
// the GitHub Actions workflow to honour the CLAUDE.md cron split (scrape at
// 03:00 SGT, dedup at 04:00 SGT). Falls back to:
//   --cron  → long-running scheduler (start:local --cron)
//   default → "once": scrape → dedup (manual / legacy CI invocation)
//
// `fast` and `slow` are accepted as deprecated aliases for `scrape`: a stale
// `workflow_dispatch` choice or a bookmarked command line would otherwise exit
// 1, which reads as a broken scraper rather than a renamed flag.
const parsedMode = parseStepMode(process.argv);
if (parsedMode.invalid !== undefined) {
  console.error(`Unknown --mode "${parsedMode.invalid}". Valid: ${VALID_MODES.join(", ")}`);
  process.exit(1);
}
if (parsedMode.deprecatedFrom !== undefined) {
  console.warn(
    `[scheduler] --mode ${parsedMode.deprecatedFrom} is deprecated; running --mode ${parsedMode.mode}`,
  );
}
const stepMode = parsedMode.mode;
const mode = stepMode ? "step" : process.argv.includes("--cron") ? "cron" : "once";

if (sourceArg) {
  // Single-source mode: skip cross-source post-steps (dedup etc.).
  // Useful for verification after touching a specific source's logic.
  console.log(`=== SG Today Scraper (--source ${sourceArg}) ===`);
  const names = sourceArg
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  // The names before one that does not exist still run.
  const unknown = names.find((name) => !SCRAPERS[name]);
  const known = unknown === undefined ? names : names.slice(0, names.indexOf(unknown));
  await runSources(
    known.map((name) => ({ source: name, fn: SCRAPERS[name] })),
    { report: null, inTurn: true },
  );
  if (unknown !== undefined) {
    console.error(`Unknown source "${unknown}". Valid: ${Object.keys(SCRAPERS).join(", ")}`);
    process.exit(1);
  }
  console.log(`\nDone at ${new Date().toISOString()}`);
} else if (mode === "step") {
  // Single-step CI run: one orchestrator function per `--mode` value. Each
  // step owns its own digest email + DeepSeek stat reset (see orchestrator.ts);
  // no cross-step coordination needed.
  console.log(`=== SG Today Scraper (--mode ${stepMode}) ===`);
  console.log(`Started at ${new Date().toISOString()}\n`);

  if (stepMode === "all") {
    const result = await runScrapeThenDedup({ scrape: runScrapers, dedup: runDedup });
    console.log(`\nDone at ${new Date().toISOString()}`);
    // Exit non-zero so a dead step never reads as a green run.
    if (result.failed) process.exit(1);
  } else if (stepMode === "scrape") {
    const { failedSources } = await runScrapers();
    console.log(`\nDone at ${new Date().toISOString()}`);
    // Same rule as `all`: a source that threw must not read as a green run.
    if (failedSources.length > 0) {
      console.error(`[scheduler] Failed sources: ${failedSources.join(", ")}`);
      process.exit(1);
    }
  } else {
    await runDedup();
    console.log(`\nDone at ${new Date().toISOString()}`);
  }
} else if (mode === "once") {
  // Manual / CI run: scrape every source (sends one email digest), then dedup.
  // No tail validation step — that logic now runs inline during scrape.
  console.log("=== SG Today Scraper ===");
  console.log(`Started at ${new Date().toISOString()}\n`);

  const result = await runScrapeThenDedup({ scrape: runScrapers, dedup: runDedup });

  console.log(`\nAll scrapers complete at ${new Date().toISOString()}`);
  if (result.failed) process.exit(1);
} else {
  // Production cron mode: keep the process alive and schedule runs
  console.log("=== SG Today Scraper (cron mode) ===");
  console.log(`Started at ${new Date().toISOString()}`);
  console.log("Scheduling jobs (timezone: Asia/Singapore)...\n");

  // Cron strings + labels come from SCHEDULE_GROUPS so /admin/scrapers and
  // this scheduler can never disagree. Update the central module to
  // change cadence; the yaml parity test enforces alignment with
  // .github/workflows/scraper.yml.
  const { daily } = SCHEDULE_GROUPS;
  console.log(`[scheduler] Scrape → dedup: ${daily.label}`);
  console.log("\n[scheduler] Running initial scrape on startup...");

  startDailyCron({
    schedule: (tick) => cron.schedule(daily.cronSgt, tick, { timezone: daily.timezone }),
    run: () => runScrapeThenDedup({ scrape: runScrapers, dedup: runDedup }),
  });
}
