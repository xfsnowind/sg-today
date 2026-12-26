/** An event of one scraper run whose date or time could not be settled. */
export interface FailedEvent {
  id: string;
  title: string;
  source_url: string | null;
  raw_date_text: string | null;
  start_time: string | null;
  review_status: string | null;
  issue: "midnight_utc" | "needs_review" | "no_time_in_source";
}

/**
 * `scraper_runs.extraction_report`: how well one run read its dates. The scraper
 * writes it; the admin session audit adds the `ai_*` counts to the same JSON.
 */
export interface ExtractionReport {
  generated_at: string;
  source: string;
  total: number;
  ok: number;
  midnight_utc: number;
  needs_review: number;
  failed_events: FailedEvent[];
  ai_resolved?: number;
  ai_failed?: number;
  ai_unavailable?: number;
  ai_write_failed?: number;
  ai_gone?: number;
  ai_skipped_confirmed?: number;
  ai_audited_at?: string;
}

export interface ScraperRun {
  id: string;
  source: string;
  started_at: string;
  finished_at: string | null;
  events_found: number;
  events_created: number;
  events_updated: number;
  status: "running" | "success" | "failed";
  error_message: string | null;
  extraction_report: ExtractionReport | null;
}
