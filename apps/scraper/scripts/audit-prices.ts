/**
 * Audit price accuracy for the SG Today event scrapers.
 *
 * For each active source (skipping `activesg` stub and `reddit` discussions),
 * sample 20 random upcoming events from the events table, fetch the source
 * URL, and compare DB price fields (price_min/price_max/currency/is_free)
 * against what the live page reports.
 *
 * What a page says and what the verdict is: `src/lib/audit/price-verify.ts`.
 *
 * Output: docs/audits/prices-<YYYY-MM-DD>.md
 *
 * Usage:
 *   pnpm tsx --env-file=../../.env apps/scraper/scripts/audit-prices.ts
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFile, mkdir } from "node:fs/promises";
import { buildPriceReport, SAMPLE_SIZE, type PriceResult } from "../src/lib/audit/price-report.js";
import { observeEvent } from "../src/lib/audit/price-verify-io.js";
import {
  classifyPrice,
  PRICE_SOURCES,
  type EventRow,
  type PriceSource,
} from "../src/lib/audit/price-verify.js";
import { supabase } from "../src/lib/store/supabase.js";

const TODAY = new Date().toISOString().slice(0, 10);
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..", "..", "..");
const OUT_DIR = resolve(REPO_ROOT, "docs/audits");
const OUT_PATH = resolve(OUT_DIR, `prices-${TODAY}.md`);

const CONCURRENCY = 3;

async function sampleEvents(source: PriceSource): Promise<EventRow[]> {
  // Use the postgres random() ordering via RPC-free call: Supabase JS doesn't
  // support raw ORDER BY random(); we approximate by fetching the upcoming
  // event window and shuffling client-side. Ample window size (200) gives a
  // fair random sample.
  const { data, error } = await supabase
    .from("events")
    .select(
      "id, source, source_id, title, source_url, ticket_url, price_min, price_max, currency, is_free, description",
    )
    .eq("source", source)
    .eq("status", "active")
    .not("source_url", "is", null)
    .gte("start_time", new Date().toISOString())
    .order("start_time", { ascending: true })
    .limit(200);

  if (error) {
    console.error(`[sample] ${source} error:`, error.message);
    return [];
  }
  if (!data || data.length === 0) return [];

  const rows = data as unknown as EventRow[];
  // Fisher-Yates shuffle
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows.slice(0, SAMPLE_SIZE);
}

async function verify(event: EventRow): Promise<PriceResult> {
  const url = event.source_url ?? event.ticket_url;
  if (!url) {
    return {
      event,
      observed: null,
      verdict: "UNKNOWN",
      fetchedUrl: null,
      error: "no source_url",
    };
  }
  try {
    const observed = await observeEvent(event);
    return { event, observed, verdict: classifyPrice(event, observed), fetchedUrl: url };
  } catch (err) {
    return {
      event,
      observed: null,
      verdict: "UNKNOWN",
      fetchedUrl: url,
      error: (err as Error).message,
    };
  }
}

async function runSource(source: PriceSource): Promise<PriceResult[]> {
  const sample = await sampleEvents(source);
  if (sample.length === 0) {
    console.log(`[${source}] no upcoming events to sample`);
    return [];
  }
  console.log(`[${source}] sampled ${sample.length} events`);

  const results: PriceResult[] = [];
  let consecutiveFailures = 0;

  for (let i = 0; i < sample.length; i += CONCURRENCY) {
    const batch = sample.slice(i, i + CONCURRENCY);
    const settled = await Promise.all(batch.map(verify));
    results.push(...settled);

    const batchFailures = settled.filter((r) => r.verdict === "UNKNOWN" && r.error).length;
    if (batchFailures === batch.length) {
      consecutiveFailures += 1;
    } else {
      consecutiveFailures = 0;
    }

    if (consecutiveFailures >= 2) {
      console.warn(`[${source}] consecutive batch failures, sleeping 1s before continuing`);
      await new Promise((r) => setTimeout(r, 1_000));
    }
  }

  return results;
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });

  const perSource = new Map<PriceSource, PriceResult[]>();

  // Run sources sequentially so we don't blast 13 × 3 = 39 concurrent fetches.
  for (const source of PRICE_SOURCES) {
    const t0 = Date.now();
    try {
      const results = await runSource(source);
      perSource.set(source, results);
      const ms = Date.now() - t0;
      console.log(`[${source}] done in ${ms}ms`);
    } catch (err) {
      console.error(`[${source}] failed:`, (err as Error).message);
      perSource.set(source, []);
    }
  }

  const { md, text } = buildPriceReport(perSource, TODAY);
  await writeFile(OUT_PATH, md, "utf8");
  console.log(`\n[audit] wrote ${OUT_PATH}\n`);
  console.log(text);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
