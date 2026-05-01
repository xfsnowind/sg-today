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
import path from "node:path";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export { partitionSources } from "./lib/partition.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const TMP_DIR = path.resolve(REPO_ROOT, "tmp");
mkdirSync(TMP_DIR, { recursive: true });
const AUDIT_DB_PATH = path.resolve(TMP_DIR, "audit.db");

// ---------------------------------------------------------------------------
// Scraper groups (mirrored from index.ts)
// ---------------------------------------------------------------------------

async function runSlowScrapers(): Promise<void> {
  console.log("\n[audit] Running slow scrapers...");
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
  ]);
  console.log("[audit] Slow scrapers complete.");
}

async function runFastScrapers(): Promise<void> {
  console.log("\n[audit] Running fast scrapers...");
  await Promise.allSettled([
    runScraper("eventbrite", scrapeEventbrite),
    runScraper("meetup", scrapeMeetup),
    runScraper("sistic", scrapeSistic),
    runScraper("onepa", scrapeOnePA),
  ]);
  console.log("[audit] Fast scrapers complete.");
}

async function runValidationAndAutoFix(): Promise<void> {
  console.log("\n[audit] Running validation and auto-fix...");
  clearRuleCache();

  const { data: events } = await supabase
    .from("events")
    .select("id, title, start_time, end_time, source, raw_date_text, review_status")
    .eq("status", "active")
    .is("review_status", null)
    .not("raw_date_text", "is", null);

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

async function snapshotToSQLite(): Promise<{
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
    const { data, error } = await supabase
      .from("events")
      .select(
        "id, title, source, source_id, source_url, ticket_url, start_time, end_time, raw_date_text, review_status, category, is_free, is_sold_out, price_min, price_max, currency, image_url, description",
      )
      .eq("status", "active")
      .range(offset, offset + PAGE_SIZE - 1);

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

async function main(): Promise<void> {
  console.log("=== SG Today Audit ===");
  console.log(`Started at ${new Date().toISOString()}\n`);

  await runSlowScrapers();
  await runFastScrapers();

  console.log("\n[audit] Running deduplication...");
  await dedup();
  console.log("[audit] Deduplication complete.");

  await runValidationAndAutoFix();

  const { total, sources } = await snapshotToSQLite();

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
