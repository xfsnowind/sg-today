/**
 * Builds a per-source extraction quality report after each scraper run.
 * Queries events updated since the run started and classifies them.
 */

import { isSGTMidnight, type ExtractionReport, type FailedEvent } from "@sg-today/types";
import { supabase } from "../store/supabase.js";

/**
 * Query events updated during this run and classify extraction quality.
 * "midnight_utc" = start_time is SGT midnight (date only, no time extracted).
 *   The key name predates the SGT-midnight convention; the admin page labels it "date only".
 * "needs_review" = review_status = 'needs_review' (DeepSeek also failed).
 * failed_events lists only needs_review rows.
 */
export async function buildExtractionReport(
  source: string,
  startedAt: string,
): Promise<ExtractionReport> {
  const { data: events, error } = await supabase
    .from("events")
    .select("id, title, source_url, raw_date_text, start_time, review_status")
    .eq("source", source)
    .gte("updated_at", startedAt);

  if (error) {
    console.error(`[extraction-report] Supabase error for ${source}: ${error.message}`);
    return emptyReport(source);
  }

  if (!events || events.length === 0) {
    return emptyReport(source);
  }

  const failed: FailedEvent[] = [];
  let ok = 0;
  let midnight_utc = 0;
  let needs_review = 0;

  for (const ev of events) {
    if (ev.review_status === "needs_review") {
      needs_review++;
      failed.push({ ...ev, issue: "needs_review" });
      continue;
    }

    // SGT midnight means the date was extracted but no time. Counted, never
    // listed: the admin AI fix routes rewrite every row in failed_events.
    if (isSGTMidnight(ev.start_time)) {
      midnight_utc++;
      // No raw text — expected for some sources (date-only events)
      if (!ev.raw_date_text) ok++;
      continue;
    }

    ok++;
  }

  return {
    generated_at: new Date().toISOString(),
    source,
    total: events.length,
    ok,
    midnight_utc,
    needs_review,
    failed_events: failed,
  };
}

function emptyReport(source: string): ExtractionReport {
  return {
    generated_at: new Date().toISOString(),
    source,
    total: 0,
    ok: 0,
    midnight_utc: 0,
    needs_review: 0,
    failed_events: [],
  };
}
