/**
 * Builds a per-source extraction quality report after each scraper run.
 * Queries events updated since the run started and classifies them.
 */

import { isSGTMidnight } from "@sg-today/types";
import { supabase } from "./supabase.js";

export interface FailedEvent {
  id: string;
  title: string;
  source_url: string | null;
  raw_date_text: string | null;
  start_time: string | null;
  review_status: string | null;
  issue: "midnight_utc" | "needs_review" | "no_time_in_source";
}

export interface ExtractionReport {
  generated_at: string;
  source: string;
  total: number;
  ok: number;
  midnight_utc: number;
  needs_review: number;
  failed_events: FailedEvent[];
}

/**
 * Query events updated during this run and classify extraction quality.
 * "midnight_utc" = start_time is SGT midnight (date only, no time extracted).
 *   The key name predates the SGT-midnight convention; the admin page labels it "date only".
 * "needs_review" = review_status = 'needs_review' (DeepSeek also failed).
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

    // SGT midnight means the date was extracted but no time
    if (isSGTMidnight(ev.start_time)) {
      midnight_utc++;
      // Only flag if the source has raw_date_text we could potentially parse
      if (ev.raw_date_text) {
        failed.push({ ...ev, issue: "midnight_utc" });
      } else {
        // No raw text — expected for some sources (date-only events)
        ok++;
      }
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
