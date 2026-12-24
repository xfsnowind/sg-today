/** What `session-audit` stores and answers once every failed event has had its turn. */
import type { ExtractionReport } from "@sg-today/types";
import type { AuditRow, SessionAuditResponse } from "@/lib/admin/contracts";
import type { EventFix, ReportedRun, WorkItem } from "@/lib/admin/failed-events";
import { hasExtractionReport } from "@/lib/admin/run-sessions";

export interface AuditedRun extends ReportedRun {
  events_found: number;
}

export interface AuditedEvent extends WorkItem {
  fix: EventFix;
}

function tally(events: readonly AuditedEvent[]) {
  const count = (status: EventFix["status"]) =>
    events.filter(({ fix }) => fix.status === status).length;
  return {
    ai_resolved: count("resolved"),
    ai_failed: count("failed"),
    ai_unavailable: count("unavailable"),
    ai_write_failed: count("write_failed"),
    ai_gone: count("gone"),
    ai_skipped_confirmed: count("skipped_confirmed"),
  };
}

const tallyOf = (run: AuditedRun, events: readonly AuditedEvent[]) =>
  tally(events.filter(({ runId }) => runId === run.id));

/** The report of a run with the counts of this audit, or null when it keeps the one it has. */
export function auditedReport(
  run: AuditedRun,
  events: readonly AuditedEvent[],
  auditedAt: string,
): ExtractionReport | null {
  const report = run.extraction_report;
  // Nothing of this run was audited, and the page cannot read a report without its events.
  if (!hasExtractionReport(report)) return null;
  const counts = tallyOf(run, events);
  // No answer came back for any of this run's rows, so it was not audited.
  // Keep the report of its last real audit. A row whose write failed did get
  // an answer, so its run was audited, and so did a row whose event was gone.
  const answered = counts.ai_resolved + counts.ai_failed + counts.ai_write_failed + counts.ai_gone;
  if (counts.ai_unavailable > 0 && answered === 0) return null;
  return { ...report, ...counts, ai_audited_at: auditedAt };
}

export function summarise(
  runs: readonly AuditedRun[],
  events: readonly AuditedEvent[],
  rest: Pick<SessionAuditResponse, "audited_at" | "skipped" | "report_write_errors">,
): SessionAuditResponse {
  const by_source = runs.map((run) => {
    const { ai_resolved, ai_failed } = tallyOf(run, events);
    const report = run.extraction_report;
    return {
      source: run.source,
      // A run without a report counts what it found, as on the page (`groupSessions`).
      total: report?.total ?? run.events_found,
      by_rules: report?.ok ?? 0,
      midnight_utc: report?.midnight_utc ?? 0,
      needs_review: report?.needs_review ?? 0,
      ai_resolved,
      ai_failed,
    };
  });
  const sum = (key: "total" | "by_rules" | "midnight_utc" | "needs_review") =>
    by_source.reduce((total, source) => total + source[key], 0);
  const { ai_resolved, ai_failed, ...others } = tally(events);
  return {
    audited_at: rest.audited_at,
    total: sum("total"),
    by_rules: sum("by_rules"),
    midnight_utc: sum("midnight_utc"),
    needs_review: sum("needs_review"),
    ai_resolved,
    ai_failed,
    still_failed: ai_failed,
    ...others,
    skipped: rest.skipped,
    by_source,
    audit_rows: events.map(toAuditRow),
    report_write_errors: rest.report_write_errors,
  };
}

function toAuditRow({ source, event, fix }: AuditedEvent): AuditRow {
  const row = {
    source,
    title: event.title,
    source_url: event.source_url,
    raw_date_text: event.raw_date_text,
    issue: event.issue,
  };
  if (fix.status === "unavailable") {
    const { status, reason } = fix;
    return {
      ...row,
      ai_result: status,
      unavailable_reason: reason,
      extracted_start: null,
      confidence: null,
    };
  }
  const confidence = fix.answer?.confidence ?? null;
  if (fix.status === "write_failed") {
    const { status, error } = fix;
    return { ...row, ai_result: status, write_error: error, extracted_start: null, confidence };
  }
  return {
    ...row,
    ai_result: fix.status,
    extracted_start: fix.status === "resolved" ? fix.answer.start_date : null,
    confidence,
  };
}
