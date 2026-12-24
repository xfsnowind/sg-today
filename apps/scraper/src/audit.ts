// Importing lib/run/orchestrator.js (not index.js) is deliberate: index.js would
// fire its top-level `cron.schedule(...)` block on import.
import { ALL_SOURCES } from "./lib/run/orchestrator.js";
import { runSources } from "./lib/run/run-sources.js";
import { dedup } from "./dedup.js";
import { supabase } from "./lib/store/supabase.js";
import { readErrorMessage } from "@sg-today/supabase-client";
import { validateExtraction } from "./lib/audit/validator.js";
import { processAutoFix } from "./lib/autofix/auto-fix.js";
import { clearRuleCache } from "./lib/rules/rule-engine.js";
import {
  initAuditDb,
  clearAuditDb,
  importEvents,
  getAllSources,
  type AuditEvent,
} from "./lib/audit/audit-db.js";
import { runCategoryFix, runPriceFix } from "./lib/audit/audit-sweeps.js";
import { partitionSources } from "./lib/partition.js";
import { JSON_LD_AUTHORITATIVE_SOURCES } from "./lib/jsonld/json-ld-authoritative-sources.js";
import { dumpStats, getStats } from "./lib/deepseek/deepseek-stats.js";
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
// Sources to scrape
// ---------------------------------------------------------------------------
// Reuses `ALL_SOURCES` from lib/run/orchestrator.ts rather than re-listing the
// sources here. The old hand-copied lists ("mirrored from index.ts") had
// already drifted from the orchestrator — meetup sat in this file's FAST group
// while production scraped it in the slow group — so an audit exercised a
// grouping production never used. There is one list now, and the audit's own
// scrape uses it directly.
//
// The audit deliberately does NOT call `runScrapers()`: that sends an email
// digest, drains the autofix buffer, and runs the Eventbrite ToS purge, none of
// which belong in a local measurement run against a shadow Supabase.

/**
 * Scrape the requested sources (all of `ALL_SOURCES` when `filter` is unset).
 *
 * Sequenced as one `Promise.allSettled` batch, matching production — a per-source
 * failure must not drop its siblings.
 */
async function runAuditScrapers(filter?: Set<string>): Promise<void> {
  const targets = ALL_SOURCES.filter((s) => !filter || filter.has(s.source));
  if (targets.length === 0) return;
  console.log(`\n[audit] Running scrapers (${targets.map((s) => s.source).join(", ")})...`);
  await runSources(targets, { report: null });
  console.log("[audit] Scrapers complete.");
}

export async function runValidationAndAutoFix(
  filter?: Set<string>,
): Promise<{ failedWrites: number }> {
  console.log("\n[audit] Running validation and auto-fix...");
  clearRuleCache();

  // JSON-LD / API-driven sources are excluded: their start_time/end_time
  // are structured ISO with year + tz, so a "validation failed" verdict
  // does NOT mean the row's date prose needs DeepSeek to guess a year
  // (an ended exhibition was the case, before #277 dropped "expired"). Sending
  // them through autofix instead caused yearless raw_date_text prose to
  // be re-mapped to a future year — see
  // docs/audits/event/2026-06-21-fix-plan.md P1b.
  const excludedSources = `(${JSON_LD_AUTHORITATIVE_SOURCES.join(",")})`;
  // Paged (#125): PostgREST clamps each response at db-max-rows (1000).
  // Exhaustion follows the exact `count`, and `id` keeps the order stable
  // across OFFSET pages. Every page is read before any row is written: the
  // loop below sets `review_status`, which drops a row out of this filter and
  // would shift later offsets past unread rows.
  const PAGE_SIZE = 1000;
  const events: {
    id: string;
    title: string;
    start_time: string;
    end_time: string | null;
    source: string;
    raw_date_text: string;
    review_status: string | null;
    created_at: string | null;
  }[] = [];
  for (;;) {
    let query = supabase
      .from("events")
      .select("id, title, start_time, end_time, source, raw_date_text, review_status, created_at", {
        count: "exact",
      })
      .eq("status", "active")
      .is("review_status", null)
      .not("raw_date_text", "is", null)
      .not("source", "in", excludedSources);
    if (filter && filter.size > 0) {
      query = query.in("source", Array.from(filter));
    }
    const { data, error, count } = await query
      .order("id", { ascending: true })
      .range(events.length, events.length + PAGE_SIZE - 1);
    if (error || !data) {
      throw new Error(`[audit] could not read events to validate: ${error?.message ?? "no data"}`);
    }
    if (data.length === 0) break;
    // The filter above leaves no null `raw_date_text`.
    events.push(...(data as typeof events));
    if (events.length >= (count ?? 0)) break;
  }

  if (events.length === 0) {
    console.log("[audit] No events to validate");
    return { failedWrites: 0 };
  }

  let failedWrites = 0;
  for (const event of events) {
    const validation = validateExtraction({
      start_time: event.start_time,
      end_time: event.end_time,
      created_at: event.created_at,
      source: event.source,
      raw_date_text: event.raw_date_text,
    });

    if (validation.valid) continue;

    const fix = await processAutoFix(event.source, event.raw_date_text);
    const deepseek_response = fix.answer.kind === "answered" ? fix.answer.response : null;

    const { error, status } = await supabase
      .from("events")
      .update(
        fix.resolved && fix.startTime
          ? {
              start_time: fix.startTime,
              end_time: fix.endTime,
              review_status: "auto_resolved",
              deepseek_response,
            }
          : { review_status: "needs_review", deepseek_response },
      )
      .eq("id", event.id);
    if (error) {
      failedWrites++;
      console.error(
        `[audit] date fix not written for ${event.id}: ${readErrorMessage(error, status)}`,
      );
    }
  }

  console.log("[audit] Validation and auto-fix complete.");
  return { failedWrites };
}

// ---------------------------------------------------------------------------
// Snapshot: export Supabase → SQLite
// ---------------------------------------------------------------------------

export async function snapshotToSQLite(filter?: Set<string>): Promise<{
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
    // `id` keeps the order stable across OFFSET pages, or a row can be read
    // twice and another not at all (#444).
    const { data, error } = await query.order("id").range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      console.error(`[audit] Supabase fetch error: ${error.message}`);
      break;
    }

    if (!data || data.length === 0) break;

    allEvents.push(...data);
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
  const known = new Set(ALL_SOURCES.map((s) => s.source));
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

  await runAuditScrapers(filter);

  // Cross-source dedup makes no sense when only a subset was scraped — DB
  // still has stale data from other sources whose latest scrape did NOT run.
  if (!filter) {
    console.log("\n[audit] Running deduplication...");
    await dedup();
    console.log("[audit] Deduplication complete.");
  } else {
    console.log("\n[audit] Skipping dedup (--source filter is partial).");
  }

  const dateFix = await runValidationAndAutoFix(filter);

  // Like the validation above, the audit's own passes: production has none after
  // its scrape, which asks DeepSeek inline. They take every stored event, so
  // --with-deepseek exercises the FULL learning loop (date, category, price).
  // With SKIP_DEEPSEEK=1 no step asks DeepSeek. The category step still applies
  // the stored answers, as the daily scrape does under that switch.
  await runCategoryFix(filter);

  const priceFix = await runPriceFix(filter);

  // PR 6b of inline-autofix-removal: occurrence generation now happens
  // inline during scrape via applyOccurrenceAutoFix (in lib/store/upsert.ts).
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
  if (dateFix.failedWrites > 0) {
    console.log(`Date fix: ${dateFix.failedWrites} date writes FAILED`);
  }
  if ("readError" in priceFix) {
    console.log(`Price fix FAILED: events could not be read (${priceFix.readError})`);
  } else if (priceFix.failedWrites > 0) {
    console.log(`Price fix: ${priceFix.failedWrites} price writes FAILED, ${priceFix.fixed} fixed`);
  }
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
