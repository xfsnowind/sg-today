import { supabase } from "./lib/supabase.js";
import { buildExtractionReport } from "./lib/extraction-report.js";
import { recordTotalProcessed } from "./lib/autofix-buffer.js";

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
  const { data: run } = await supabase
    .from("scraper_runs")
    .insert({ source, started_at: startedAt, status: "running" })
    .select("id")
    .single();

  try {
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
        })
        .eq("id", run.id);
    }
    return { source, status: "failed", found: 0 };
  }
}
