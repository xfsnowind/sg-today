import { readErrorMessage } from "@sg-today/supabase-client";
import type { ScraperRun } from "@sg-today/types";
import { supabase } from "./lib/store/supabase.js";
import { buildExtractionReport } from "./lib/health/extraction-report.js";
import { recordTotalProcessed } from "./lib/autofix/autofix-buffer.js";
import { UpsertEventsError } from "./lib/store/upsert-error.js";

export type ScraperFn = () => Promise<{ found: number; created: number; updated: number }>;

/** Per-source outcome the orchestrator uses to build the digest health section. */
export interface ScraperRunSummary {
  source: string;
  status: "success" | "failed";
  found: number;
  /** Set when `scraper_runs` does not say how this run ended: a write to it failed. */
  notRecorded?: string;
}

/**
 * Run one source and keep its row in `scraper_runs`. It does not reject: a source that
 * throws is a "failed" summary, and supabase-js answers every failed request, a dead
 * connection too, with `{ error }`. A row that cannot be written does not change how the
 * run went, so it is `notRecorded` beside the status.
 */
export async function runScraper(source: string, fn: ScraperFn): Promise<ScraperRunSummary> {
  console.log(`[${source}] Starting...`);

  const startedAt = new Date().toISOString();
  let run: { id: string } | null = null;
  let notRecorded: string | undefined;
  const checkWrite = (
    write: "insert" | "update",
    { error, status }: { error: { message: string } | null; status: number },
  ) => {
    if (!error) return;
    notRecorded = `${write} failed: ${readErrorMessage(error, status)}`;
    console.error(`[${source}] scraper_runs ${notRecorded}`);
  };
  const finish = async (outcome: Partial<ScraperRun>) => {
    if (!run) return;
    checkWrite(
      "update",
      await supabase
        .from("scraper_runs")
        .update({ finished_at: new Date().toISOString(), ...outcome })
        .eq("id", run.id),
    );
  };

  try {
    // Inside the try, so that a throw here too would end in a failed summary (M3).
    const inserted = await supabase
      .from("scraper_runs")
      .insert({ source, started_at: startedAt, status: "running" })
      .select("id")
      .single();
    checkWrite("insert", inserted);
    run = inserted.data ?? null;

    const result = await fn();
    // Per-group digest counter — accumulates across every successful
    // scraper invocation in the group, drained by `buildPerGroupDigest`.
    recordTotalProcessed(result.found);
    console.log(
      `[${source}] Done: ${result.found} found, ${result.created} created, ${result.updated} updated`,
    );

    // Build extraction quality report for this run
    const report = await buildExtractionReport(source, startedAt);
    if (report.failed_events.length > 0) {
      console.log(
        `[${source}] Extraction report: ${report.ok}/${report.total} ok, ${report.midnight_utc} date-only, ${report.needs_review} needs-review`,
      );
    }

    await finish({
      events_found: result.found,
      events_created: result.created,
      events_updated: result.updated,
      status: "success",
      extraction_report: report,
    });
    return { source, status: "success", found: result.found, notRecorded };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error(`[${source}] Failed: ${msg}`);

    await finish({
      status: "failed",
      error_message: msg,
      // A fetch that succeeded and an upsert that then threw is a LOST
      // batch, not an empty listing — keep the fetched count on the row
      // (meetup 2026-11-05/06: 93 fetched, row read 0). Other failures
      // carry no count and leave the column at its default.
      ...(error instanceof UpsertEventsError && {
        events_found: error.eventsFound,
        events_created: error.written.created,
        events_updated: error.written.updated,
      }),
    });
    // `found` stays 0: the digest's zero-found split only reads success rows,
    // and recordTotalProcessed is deliberately skipped for a failed source.
    return { source, status: "failed", found: 0, notRecorded };
  }
}
