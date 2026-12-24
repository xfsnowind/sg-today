/**
 * Builds a per-source extraction quality report after each scraper run.
 * Queries events updated since the run started and classifies them.
 */

import { fetchAllPages, readErrorMessage } from "@sg-today/supabase-client";
import { isSGTMidnight, type ExtractionReport, type FailedEvent } from "@sg-today/types";
import { supabase } from "../store/supabase.js";
import { recordStructureWarning } from "./structure-warnings.js";

/** The events of `source` that this run wrote. Throws when a page cannot be read. */
async function readWrittenEvents(source: string, startedAt: string) {
  const { rows } = await fetchAllPages(async (offset, pageSize) => {
    const { data, count, error, status } = await supabase
      .from("events")
      .select("id, title, source_url, raw_date_text, start_time, review_status", {
        count: "exact",
      })
      .eq("source", source)
      .gte("updated_at", startedAt)
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(readErrorMessage(error, status));
    return { rows: data ?? [], total: count };
  });
  return rows;
}

/**
 * Query events updated during this run and classify extraction quality.
 * Null when they cannot be read: zeros would say that the run wrote nothing (#699).
 * The digest reports it, and the run itself goes on as it went.
 * "midnight_utc" = start_time is SGT midnight (date only, no time extracted).
 *   The key name predates the SGT-midnight convention; the admin page labels it "date only".
 * "needs_review" = review_status = 'needs_review' (DeepSeek also failed).
 * failed_events lists only needs_review rows.
 */
export async function buildExtractionReport(
  source: string,
  startedAt: string,
): Promise<ExtractionReport | null> {
  let events: Awaited<ReturnType<typeof readWrittenEvents>>;
  try {
    events = await readWrittenEvents(source, startedAt);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[extraction-report] Supabase error for ${source}: ${message}`);
    recordStructureWarning({
      source,
      selector: "extraction report events read",
      detail:
        "the events of this run could not be read back — it is stored without a quality report",
      sample: message,
      kind: "database",
    });
    return null;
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
