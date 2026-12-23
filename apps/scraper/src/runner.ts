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
}

export async function runScraper(source: string, fn: ScraperFn): Promise<ScraperRunSummary> {
  console.log(`[${source}] Starting...`);

  const startedAt = new Date().toISOString();
  // `run` is populated inside the try so a network-level failure of the
  // scraper_runs insert itself (DNS/connection/undici throw — supabase-js only
  // returns {error} for query errors, not transport failures) is caught here
  // and still yields a {status:"failed"} summary (M3). Previously this insert
  // ran before the try, so its rejection escaped runScraper, Promise.allSettled
  // marked the source rejected, and summarize() dropped it — the crashing
  // source silently vanished from the digest health section.
  let run: { id: string } | null = null;

  try {
    const inserted = await supabase
      .from("scraper_runs")
      .insert({ source, started_at: startedAt, status: "running" })
      .select("id")
      .single();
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

    if (run) {
      await supabase
        .from("scraper_runs")
        .update({
          finished_at: new Date().toISOString(),
          events_found: result.found,
          events_created: result.created,
          events_updated: result.updated,
          status: "success",
          extraction_report: report,
        })
        .eq("id", run.id);
    }
    return { source, status: "success", found: result.found };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error(`[${source}] Failed: ${msg}`);

    if (run) {
      await supabase
        .from("scraper_runs")
        .update({
          finished_at: new Date().toISOString(),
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
        })
        .eq("id", run.id);
    }
    // `found` stays 0: the digest's zero-found split only reads success rows,
    // and recordTotalProcessed is deliberately skipped for a failed source.
    return { source, status: "failed", found: 0 };
  }
}
