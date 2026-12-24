/**
 * What each /admin/api/* route takes, and what it answers when it succeeds. The
 * route and the page that calls it both use these types.
 *
 * A request type is what the pages send. A route reads the body as a `Partial`
 * of it and checks only what it names in a 400: any other field can still be of
 * another type.
 */
import type { FailedEvent, ScraperRun } from "@sg-today/types";
import type { UnavailableReason } from "@/lib/admin/admin-deepseek";
import type { ApiError } from "@/lib/api-answers";

export interface ConfirmRequest {
  eventId: string;
  /** ISO time. null keeps the event's start. */
  startTime: string | null;
  /** ISO time. null clears the event's end, or keeps it when `startTime` is null too. */
  endTime: string | null;
  saveRule: boolean;
  /** Read only when `saveRule` is true. */
  rule: {
    source: string;
    pattern_name: string;
    regex_pattern: string;
    extract_function: string;
    example_input: string | null;
  } | null;
  /** How many sessions the operator agreed to lose, as `ConfirmAsk` asked. */
  removeSessions?: number;
}

/**
 * The 409 of `confirm`: the time given removes sessions for good, and `removeSessions` did
 * not agree to exactly that many. Nothing was saved.
 */
export interface ConfirmAsk extends ApiError {
  sessionsToRemove: number;
  /** How many the event has. */
  sessions: number;
}

/** The tables that `rule-mutation` may write. */
export const RULE_TABLES = ["date_format_rules", "category_keywords", "price_patterns"] as const;
export type RuleTable = (typeof RULE_TABLES)[number];

export type RuleMutationRequest = { table: RuleTable; id: string } & (
  | { action: "setActive"; active: boolean }
  | { action: "delete"; active?: undefined }
);

export interface AiFixRequest {
  run_id: string;
}

export type AiFixResponse =
  /** No failed event of the run can be asked about. */
  | { processed: 0; resolved: 0; message: string }
  | {
      processed: number;
      resolved: number;
      unavailable: number;
      write_failed: number;
      gone: number;
      skipped_confirmed: number;
      results: AiFixRow[];
    };

export type AiFixRow =
  | { id: string; status: "resolved" | "failed"; confidence: number }
  | { id: string; status: "skipped" | "gone" | "skipped_confirmed" }
  | { id: string; status: "unavailable"; reason: UnavailableReason }
  | { id: string; status: "write_failed"; error: string };

export interface SessionAuditRequest {
  run_ids: string[];
}

export interface SessionAuditResponse {
  audited_at: string;
  total: number;
  by_rules: number;
  midnight_utc: number;
  needs_review: number;
  ai_resolved: number;
  ai_failed: number;
  still_failed: number;
  ai_unavailable: number;
  ai_write_failed: number;
  ai_gone: number;
  ai_skipped_confirmed: number;
  /** Failed events left out because the call reached its cap. */
  skipped: number;
  by_source: {
    source: string;
    total: number;
    by_rules: number;
    midnight_utc: number;
    needs_review: number;
    ai_resolved: number;
    ai_failed: number;
  }[];
  audit_rows: AuditRow[];
  /** The runs whose report could not be stored. */
  report_write_errors: { source: string; error: string }[];
}

export type AuditRow = {
  source: string;
  title: string;
  source_url: string | null;
  raw_date_text: string | null;
  issue: FailedEvent["issue"];
  extracted_start: string | null;
  confidence: number | null;
} & (
  | { ai_result: "resolved" }
  | { ai_result: "failed" }
  | { ai_result: "gone" }
  | { ai_result: "skipped_confirmed" }
  | { ai_result: "unavailable"; unavailable_reason: UnavailableReason }
  | { ai_result: "write_failed"; write_error: string }
);

/** The query of `runs`. The page unit is a day, not a row. */
export type RunsQuery = {
  page: string;
  pageSize: string;
  /** SGT days, as YYYY-MM-DD. */
  from?: string;
  to?: string;
};

export interface RunsResponse {
  /** Every run of the days on this page, newest first. */
  runs: ScraperRun[];
  totalDays: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** The bounds the route applied. One it cannot use is null. */
  from: string | null;
  to: string | null;
  /** The day scan stopped at its row cap, so older days exist that no page shows. */
  scanTruncated: boolean;
}

export interface TriggerResponse {
  success: true;
}
