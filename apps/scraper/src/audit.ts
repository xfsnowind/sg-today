import { runScraper } from "./runner.js";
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
import { supabase } from "./lib/supabase.js";
import { validateExtraction } from "./lib/validator.js";
import { processAutoFix } from "./lib/auto-fix.js";
import { clearRuleCache } from "./lib/rule-engine.js";
import {
  initAuditDb,
  clearAuditDb,
  importEvents,
  getAllSources,
  type AuditEvent,
} from "./lib/audit-db.js";
import { partitionSources } from "./lib/partition.js";
import { JSON_LD_AUTHORITATIVE_SOURCES } from "./lib/json-ld-authoritative-sources.js";
import { dumpStats, getStats } from "./lib/deepseek-stats.js";
import path from "node:path";
import { mkdirSync, rmSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export { partitionSources } from "./lib/partition.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const TMP_DIR = path.resolve(REPO_ROOT, "tmp");
mkdirSync(TMP_DIR, { recursive: true });
const AUDIT_DB_PATH = path.resolve(TMP_DIR, "audit.db");
const DEEPSEEK_STATS_PATH = path.resolve(TMP_DIR, "deepseek-stats.json");

// ---------------------------------------------------------------------------
// Scraper groups (mirrored from index.ts)
// ---------------------------------------------------------------------------

const SLOW_SCRAPERS: Record<string, () => Promise<unknown>> = {
  visitsg: () => runScraper("visitsg", scrapeVisitSG),
  gbtb: () => runScraper("gbtb", scrapeGBTB),
  natgallery: () => runScraper("natgallery", scrapeNatGallery),
  sentosa: () => runScraper("sentosa", scrapeSentosa),
  nparks: () => runScraper("nparks", scrapeNParks),
  sportshub: () => runScraper("sportshub", scrapeSportsHub),
  esplanade: () => runScraper("esplanade", scrapeEsplanade),
  nlb: () => runScraper("nlb", scrapeNLB),
  mandai: () => runScraper("mandai", scrapeMandai),
  activesg: () => runScraper("activesg", scrapeActiveSG),
  "heritage-museum": () => runScraper("heritage-museum", scrapeHeritageMuseum),
  "heritage-fest": () => runScraper("heritage-fest", scrapeHeritageFest),
};

const FAST_SCRAPERS: Record<string, () => Promise<unknown>> = {
  eventbrite: () => runScraper("eventbrite", scrapeEventbrite),
  meetup: () => runScraper("meetup", scrapeMeetup),
  sistic: () => runScraper("sistic", scrapeSistic),
  onepa: () => runScraper("onepa", scrapeOnePA),
  luma: () => runScraper("luma", scrapeLuma),
};

async function runSlowScrapers(filter?: Set<string>): Promise<void> {
  const entries = Object.entries(SLOW_SCRAPERS).filter(([n]) => !filter || filter.has(n));
  if (entries.length === 0) return;
  console.log(`\n[audit] Running slow scrapers (${entries.map(([n]) => n).join(", ")})...`);
  await Promise.allSettled(entries.map(([, fn]) => fn()));
  console.log("[audit] Slow scrapers complete.");
}

async function runFastScrapers(filter?: Set<string>): Promise<void> {
  const entries = Object.entries(FAST_SCRAPERS).filter(([n]) => !filter || filter.has(n));
  if (entries.length === 0) return;
  console.log(`\n[audit] Running fast scrapers (${entries.map(([n]) => n).join(", ")})...`);
  await Promise.allSettled(entries.map(([, fn]) => fn()));
  console.log("[audit] Fast scrapers complete.");
}

async function runValidationAndAutoFix(filter?: Set<string>): Promise<void> {
  console.log("\n[audit] Running validation and auto-fix...");
  clearRuleCache();

  // JSON-LD / API-driven sources are excluded: their start_time/end_time
  // are structured ISO with year + tz, so a "validation failed" verdict
  // (e.g. end_time < now for an exhibition that already ended) does NOT
  // mean the row's date prose needs DeepSeek to guess a year. Sending
  // them through autofix instead caused yearless raw_date_text prose to
  // be re-mapped to a future year — see
  // docs/audits/event/2026-06-21-fix-plan.md P1b.
  const excludedSources = `(${JSON_LD_AUTHORITATIVE_SOURCES.join(",")})`;
  let query = supabase
    .from("events")
    .select("id, title, start_time, end_time, source, raw_date_text, review_status")
    .eq("status", "active")
    .is("review_status", null)
    .not("raw_date_text", "is", null)
    .not("source", "in", excludedSources);
  if (filter && filter.size > 0) {
    query = query.in("source", Array.from(filter));
  }
  const { data: events } = await query;

  if (!events || events.length === 0) {
    console.log("[audit] No events to validate");
    return;
  }

  for (const event of events) {
    const validation = validateExtraction({
      start_time: event.start_time,
      end_time: event.end_time,
      source: event.source,
    });

    if (validation.valid) continue;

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
    } else {
      await supabase
        .from("events")
        .update({
          review_status: "needs_review",
          deepseek_response: fix.deepseekResponse,
        })
        .eq("id", event.id);
    }
  }

  console.log("[audit] Validation and auto-fix complete.");
}

// ---------------------------------------------------------------------------
// Snapshot: export Supabase → SQLite
// ---------------------------------------------------------------------------

async function snapshotToSQLite(filter?: Set<string>): Promise<{
  total: number;
  sources: { source: string; count: number }[];
}> {
  console.log("\n[audit] Exporting active events to SQLite...");

  const db = initAuditDb(AUDIT_DB_PATH);
  clearAuditDb(db);

  const allEvents: AuditEvent[] = [];
  const PAGE_SIZE = 1000;
  let offset = 0;

  while (true) {
    let query = supabase
      .from("events")
      .select(
        "id, title, source, source_id, source_url, ticket_url, start_time, end_time, raw_date_text, review_status, category, is_free, is_sold_out, price_min, price_max, currency, image_url, description",
      )
      .eq("status", "active");
    if (filter && filter.size > 0) {
      query = query.in("source", Array.from(filter));
    }
    const { data, error } = await query.range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      console.error(`[audit] Supabase fetch error: ${error.message}`);
      break;
    }

    if (!data || data.length === 0) break;

    allEvents.push(...(data as AuditEvent[]));
    if (data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  const count = importEvents(db, allEvents);
  const sources = getAllSources(db);

  db.close();

  console.log(`[audit] Exported ${count} events to ${AUDIT_DB_PATH}`);
  for (const s of sources) {
    console.log(`  ${s.source}: ${s.count}`);
  }

  return { total: count, sources };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Parse `--source name1,name2,...` from argv. Empty/missing → audit all.
 * Validates against known sources to catch typos early.
 */
function parseSourceFilter(): Set<string> | undefined {
  const idx = process.argv.indexOf("--source");
  if (idx < 0 || !process.argv[idx + 1]) return undefined;
  const known = new Set([...Object.keys(SLOW_SCRAPERS), ...Object.keys(FAST_SCRAPERS)]);
  const requested = process.argv[idx + 1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const unknown = requested.filter((s) => !known.has(s));
  if (unknown.length > 0) {
    console.error(`[audit] Unknown source(s): ${unknown.join(", ")}`);
    console.error(`[audit] Valid sources: ${Array.from(known).sort().join(", ")}`);
    process.exit(1);
  }
  return new Set(requested);
}

async function main(): Promise<void> {
  console.log("=== SG Today Audit ===");
  console.log(`Started at ${new Date().toISOString()}\n`);

  const filter = parseSourceFilter();
  if (filter) {
    console.log(`[audit] --source filter active: ${Array.from(filter).join(", ")}`);
  }

  // Persist DeepSeek stats on every termination path (success, fatal error,
  // SIGTERM/SIGINT) so a partial --with-deepseek run still surfaces what was
  // already spent. Without this, a hang interrupted by the wrapper's timeout
  // leaves the report's "DeepSeek Calls" section empty even when 100s of
  // calls already burned tokens.
  const skipped = process.env.SKIP_DEEPSEEK === "1" || process.env.SKIP_DEEPSEEK === "true";
  if (!skipped) {
    const flush = () => {
      try {
        dumpStats(DEEPSEEK_STATS_PATH);
      } catch {
        /* best effort */
      }
    };
    process.on("exit", flush);
    process.on("SIGINT", () => {
      flush();
      process.exit(130);
    });
    process.on("SIGTERM", () => {
      flush();
      process.exit(143);
    });
  } else if (existsSync(DEEPSEEK_STATS_PATH)) {
    rmSync(DEEPSEEK_STATS_PATH);
  }

  await runSlowScrapers(filter);
  await runFastScrapers(filter);

  // Cross-source dedup makes no sense when only a subset was scraped — DB
  // still has stale data from other sources whose latest scrape did NOT run.
  if (!filter) {
    console.log("\n[audit] Running deduplication...");
    await dedup();
    console.log("[audit] Deduplication complete.");
  } else {
    console.log("\n[audit] Skipping dedup (--source filter is partial).");
  }

  await runValidationAndAutoFix(filter);

  // Mirror the production cron's post-scrape fixes so --with-deepseek
  // exercises the FULL learning loop (date, category, price, occurrence).
  // When SKIP_DEEPSEEK=1 each step short-circuits early — same behaviour as
  // the index.ts cron path — but we still call them so the audit pipeline
  // structure matches production verbatim.
  const { runCategoryFix } = await import("./lib/category-fix.js");
  await runCategoryFix();

  const { runPriceFix } = await import("./lib/price-auto-fix.js");
  await runPriceFix();

  // PR 6b of inline-autofix-removal: occurrence generation now happens
  // inline during scrape via applyOccurrenceAutoFix (in lib/upsert.ts).
  // The 05:30 SGT cron and lib/occurrence-cron.ts have been deleted.

  const { total, sources } = await snapshotToSQLite(filter);

  // Final stats flush + summary log. Stats already get persisted on every
  // exit path via the handlers registered at the top of main(); this is
  // just the success-path version that also prints a one-line summary.
  if (!skipped) {
    dumpStats(DEEPSEEK_STATS_PATH);
    const s = getStats();
    const dateTotal = Object.values(s.date_calls_by_source).reduce((a, b) => a + b, 0);
    const priceTotal = Object.values(s.price_calls_by_source).reduce((a, b) => a + b, 0);
    console.log(
      `[audit] DeepSeek calls: ${s.total_api_calls} total ` +
        `(date: ${dateTotal} across ${Object.keys(s.date_calls_by_source).length} sources, ` +
        `category: ${s.category_batches} batches / ${s.category_events} events, ` +
        `price: ${priceTotal} across ${Object.keys(s.price_calls_by_source).length} sources)`,
    );
  }

  console.log(`\n=== Audit Phase 1 Complete ===`);
  console.log(`Total events exported: ${total}`);
  console.log(`Sources: ${sources.length}`);
  console.log(`SQLite path: ${AUDIT_DB_PATH}`);
  console.log(`\nReady for Phase 2: subagent verification`);
}

const isDirectRun =
  process.argv[1] && fileURLToPath(import.meta.url).includes(process.argv[1].replace(/\.ts$/, ""));
if (isDirectRun) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("[audit] Fatal error:", err);
      process.exit(1);
    });
}
