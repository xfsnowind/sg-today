/**
 * How /admin/runs reads the scraper runs: the runs of one scrape as a session,
 * the runs of one source in it as a single run, and the labels of both.
 */
import type { ExtractionReport, ScraperRun } from "@sg-today/types";
import type { AuditRow, SessionAuditResponse } from "@/lib/admin/contracts";

export interface Session {
  /** `started_at` of its first run. The page address names a session by it. */
  key: string;
  startTime: string;
  endTime: string;
  runs: ScraperRun[];
  totalEvents: number;
  /** The events that a report covers: what `totalOk`, `totalMidnight` and `totalNeeds` are parts of. */
  totalReported: number;
  totalOk: number;
  totalMidnight: number;
  totalNeeds: number;
  hasFailedSource: boolean;
}

export interface MergedRun extends ScraperRun {
  runCount: number;
  /** The run that `extraction_report` is of: not the latest one when that has no report. */
  reportRunId: string;
}

/**
 * Whether the scraper reported what it extracted. An AI audit used to store a report
 * with only its own counts on a run without one (#608).
 */
export const hasExtractionReport = (report: ExtractionReport | null): report is ExtractionReport =>
  report?.failed_events != null;

const time = (run: ScraperRun) => new Date(run.started_at).getTime();

const sum = (runs: ScraperRun[], count: (run: ScraperRun) => number) =>
  runs.reduce((total, run) => total + count(run), 0);

/** Newest first. A run that starts `gapMs` or more after the one before it opens a new session. */
export function groupSessions(runs: ScraperRun[], gapMs = 30 * 60_000): Session[] {
  const buckets: ScraperRun[][] = [];
  let previous = -Infinity;
  const readable = runs.map((run) =>
    hasExtractionReport(run.extraction_report) ? run : { ...run, extraction_report: null },
  );
  for (const run of readable.sort((a, b) => time(a) - time(b))) {
    if (time(run) - previous < gapMs) buckets.at(-1)!.push(run);
    else buckets.push([run]);
    previous = time(run);
  }

  return buckets
    .map((bucket) => ({
      key: bucket[0].started_at,
      startTime: bucket[0].started_at,
      endTime: bucket
        .map((run) => run.finished_at ?? run.started_at)
        .sort()
        .at(-1)!,
      runs: [...bucket].sort((a, b) => a.source.localeCompare(b.source)),
      totalEvents: sum(bucket, (run) => run.extraction_report?.total ?? run.events_found),
      totalReported: sum(bucket, (run) => run.extraction_report?.total ?? 0),
      totalOk: sum(bucket, (run) => run.extraction_report?.ok ?? 0),
      totalMidnight: sum(bucket, (run) => run.extraction_report?.midnight_utc ?? 0),
      totalNeeds: sum(bucket, (run) => run.extraction_report?.needs_review ?? 0),
      hasFailedSource: bucket.some((run) => run.status === "failed"),
    }))
    .reverse();
}

/** One run per source: the latest, with the event counts of all of them and the newest report. */
export function mergeRunsBySource(runs: ScraperRun[]): MergedRun[] {
  const bySource = new Map<string, ScraperRun[]>();
  for (const run of runs) {
    const group = bySource.get(run.source);
    if (group) group.push(run);
    else bySource.set(run.source, [run]);
  }

  return [...bySource.values()]
    .map((group) => {
      const newestFirst = [...group].sort((a, b) => time(b) - time(a));
      const reported = newestFirst.find((run) => run.extraction_report) ?? newestFirst[0];
      return {
        ...newestFirst[0],
        events_found: sum(group, (run) => run.events_found),
        events_created: sum(group, (run) => run.events_created),
        events_updated: sum(group, (run) => run.events_updated),
        extraction_report: reported.extraction_report,
        reportRunId: reported.id,
        runCount: group.length,
      };
    })
    .sort((a, b) => a.source.localeCompare(b.source));
}

// ── AI audit ─────────────────────────────────────────────────────────────────

/** One AI audit of a session, from the route's answer or from the stored reports. */
export interface AuditSummary {
  total: number;
  byRules: number;
  midnight: number;
  needsReview: number;
  aiResolved: number;
  aiFailed: number;
  aiUnavailable: number;
  aiWriteFailed: number;
  aiGone: number;
  aiSkippedConfirmed: number;
  // The page shows these for the route's answer only. For a stored audit they are null.
  auditedAt: string | null;
  bySource: SessionAuditResponse["by_source"] | null;
  rows: AuditRow[] | null;
  reportWriteErrors: SessionAuditResponse["report_write_errors"] | null;
}

export function toAuditSummary(res: SessionAuditResponse): AuditSummary {
  return {
    total: res.total,
    byRules: res.by_rules,
    midnight: res.midnight_utc,
    needsReview: res.needs_review,
    aiResolved: res.ai_resolved,
    aiFailed: res.ai_failed,
    aiUnavailable: res.ai_unavailable,
    aiWriteFailed: res.ai_write_failed,
    aiGone: res.ai_gone,
    aiSkippedConfirmed: res.ai_skipped_confirmed,
    auditedAt: res.audited_at,
    bySource: res.by_source,
    rows: res.audit_rows,
    reportWriteErrors: res.report_write_errors,
  };
}

/** The audit that the reports of a session keep, or null when no run of it was audited. */
export function storedAuditSummary(session: Session): AuditSummary | null {
  const { runs } = session;
  if (!runs.some((run) => run.extraction_report?.ai_audited_at)) return null;
  return {
    total: session.totalEvents,
    byRules: session.totalOk,
    midnight: session.totalMidnight,
    needsReview: session.totalNeeds,
    aiResolved: sum(runs, (run) => run.extraction_report?.ai_resolved ?? 0),
    aiFailed: sum(runs, (run) => run.extraction_report?.ai_failed ?? 0),
    aiUnavailable: sum(runs, (run) => run.extraction_report?.ai_unavailable ?? 0),
    aiWriteFailed: sum(runs, (run) => run.extraction_report?.ai_write_failed ?? 0),
    aiGone: sum(runs, (run) => run.extraction_report?.ai_gone ?? 0),
    aiSkippedConfirmed: sum(runs, (run) => run.extraction_report?.ai_skipped_confirmed ?? 0),
    auditedAt: null,
    bySource: null,
    rows: null,
    reportWriteErrors: null,
  };
}

// ── Labels ───────────────────────────────────────────────────────────────────

/** null for a run that has not finished. */
export function durationLabel(start: string, end: string | null): string | null {
  if (!end) return null;
  const secs = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000);
  if (secs < 60) return `${secs}s`;
  return `${Math.floor(secs / 60)}m ${secs % 60}s`;
}

export function pct(n: number, total: number): string {
  if (total === 0) return "—";
  return `${Math.round((n / total) * 100)}%`;
}

/** Singapore time: "13 Aug, 03:00 am" */
export function dayTimeLabel(iso: string): string {
  return new Date(iso).toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** The day in Singapore: "Thu, 13 Aug" */
export function dayLabel(iso: string): string {
  return new Date(iso).toLocaleDateString("en-SG", {
    timeZone: "Asia/Singapore",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** Singapore time: "03:00 am" */
export function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-SG", {
    timeZone: "Asia/Singapore",
    hour: "2-digit",
    minute: "2-digit",
  });
}
