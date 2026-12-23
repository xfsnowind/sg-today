"use client";

export const runtime = "edge";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { adminFetch } from "@/lib/admin-fetch";
import { DAY_PAGE_SIZE_OPTIONS, DEFAULT_DAY_PAGE_SIZE } from "@/lib/admin-day-pages";
import { Pager, PageSizeSelect } from "@/app/admin/pager";
import {
  AdminDateRangeFilter,
  ALL_DATES,
  isInvertedRange,
  type AdminDateRange,
} from "@/app/admin/date-range-filter";

interface FailedEvent {
  id: string;
  title: string;
  source_url: string | null;
  raw_date_text: string | null;
  start_time: string | null;
  review_status: string | null;
  issue: "midnight_utc" | "needs_review" | "no_time_in_source";
}

interface ExtractionReport {
  generated_at: string;
  source: string;
  total: number;
  ok: number;
  midnight_utc: number;
  needs_review: number;
  failed_events: FailedEvent[];
  // set after session-level AI audit
  ai_resolved?: number;
  ai_failed?: number;
  ai_unavailable?: number;
  ai_write_failed?: number;
  ai_gone?: number;
  ai_audited_at?: string;
}

interface AuditRow {
  source: string;
  title: string;
  source_url: string | null;
  raw_date_text: string | null;
  issue: string;
  ai_result: "resolved" | "failed" | "unavailable" | "write_failed" | "gone";
  unavailable_reason?: string;
  write_error?: string;
  extracted_start: string | null;
  confidence: number | null;
}

interface SessionAuditResult {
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
  ai_gone?: number;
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
  report_write_errors?: { source: string; error: string }[];
}

interface ScraperRun {
  id: string;
  source: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  events_found: number;
  events_created: number;
  events_updated: number;
  error_message: string | null;
  extraction_report: ExtractionReport | null;
}

interface Session {
  key: string; // first run's started_at
  startTime: string;
  endTime: string;
  runs: ScraperRun[];
  totalEvents: number;
  totalOk: number;
  totalMidnight: number;
  totalNeeds: number;
  hasFailedSource: boolean;
}

// Group runs into sessions: runs within 30 min of each other = same batch
function groupSessions(runs: ScraperRun[]): Session[] {
  if (runs.length === 0) return [];
  const sorted = [...runs].sort(
    (a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime(),
  );
  const GAP = 30 * 60 * 1000;
  const buckets: ScraperRun[][] = [];
  let current: ScraperRun[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = new Date(sorted[i - 1].started_at).getTime();
    const curr = new Date(sorted[i].started_at).getTime();
    if (curr - prev < GAP) {
      current.push(sorted[i]);
    } else {
      buckets.push(current);
      current = [sorted[i]];
    }
  }
  buckets.push(current);

  return buckets
    .map((bucket) => {
      const totalEvents = bucket.reduce(
        (s, r) => s + (r.extraction_report?.total ?? r.events_found),
        0,
      );
      const totalOk = bucket.reduce((s, r) => s + (r.extraction_report?.ok ?? 0), 0);
      const totalMidnight = bucket.reduce(
        (s, r) => s + (r.extraction_report?.midnight_utc ?? 0),
        0,
      );
      const totalNeeds = bucket.reduce((s, r) => s + (r.extraction_report?.needs_review ?? 0), 0);
      const times = bucket.map((r) => r.finished_at ?? r.started_at);
      return {
        key: bucket[0].started_at,
        startTime: bucket[0].started_at,
        endTime: times.sort().at(-1)!,
        runs: bucket.sort((a, b) => a.source.localeCompare(b.source)),
        totalEvents,
        totalOk,
        totalMidnight,
        totalNeeds,
        hasFailedSource: bucket.some((r) => r.status === "failed"),
      };
    })
    .reverse(); // newest first
}

function fmt(iso: string) {
  return new Date(iso).toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-SG", {
    timeZone: "Asia/Singapore",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-SG", {
    timeZone: "Asia/Singapore",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function duration(start: string, end: string | null) {
  if (!end) return null;
  const secs = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000);
  if (secs < 60) return `${secs}s`;
  return `${Math.floor(secs / 60)}m ${secs % 60}s`;
}

function issueLabel(issue: FailedEvent["issue"]) {
  if (issue === "midnight_utc") return "date only";
  if (issue === "needs_review") return "AI failed";
  return "no time";
}

function issueBadgeClass(issue: FailedEvent["issue"]) {
  if (issue === "needs_review") return "bg-red-100 text-red-700";
  return "bg-yellow-100 text-yellow-700";
}

// ── Session list row ─────────────────────────────────────────────────────────

function SessionRow({ session, onClick }: { session: Session; onClick: () => void }) {
  const failCount = session.totalMidnight + session.totalNeeds;
  const hasReport = session.runs.some((r) => r.extraction_report);
  const successRate =
    hasReport && session.totalEvents > 0
      ? Math.round((session.totalOk / session.totalEvents) * 100)
      : null;
  const dur = duration(session.startTime, session.endTime);

  return (
    <button
      onClick={onClick}
      className="w-full text-left border border-[var(--color-border)] rounded-lg bg-white px-4 py-3 hover:border-[var(--color-orange)] hover:shadow-sm transition-all cursor-pointer"
    >
      <div className="flex items-center gap-4 flex-wrap">
        {/* Time */}
        <div className="shrink-0 w-36">
          <div className="text-sm font-semibold">{fmtTime(session.startTime)}</div>
          <div className="text-xs text-[var(--color-text-muted)]">{dur ?? "—"}</div>
        </div>

        {/* Source count + status */}
        <div className="shrink-0">
          <span className="text-xs text-[var(--color-text-secondary)]">
            {session.runs.length} sources
          </span>
          {session.hasFailedSource && (
            <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-medium">
              error
            </span>
          )}
        </div>

        {/* Events */}
        <div className="text-xs text-[var(--color-text-secondary)] shrink-0">
          {session.totalEvents} events
        </div>

        {/* Extraction bar */}
        {successRate !== null && (
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex h-1.5 w-28 rounded-full overflow-hidden bg-gray-100">
              <div
                className="bg-green-500 h-full"
                style={{
                  width: `${(session.totalOk / session.totalEvents) * 100}%`,
                }}
              />
              <div
                className="bg-yellow-400 h-full"
                style={{
                  width: `${(session.totalMidnight / session.totalEvents) * 100}%`,
                }}
              />
              <div
                className="bg-red-400 h-full"
                style={{
                  width: `${(session.totalNeeds / session.totalEvents) * 100}%`,
                }}
              />
            </div>
            <span
              className={`text-xs font-medium ${failCount > 0 ? "text-orange-600" : "text-green-600"}`}
            >
              {successRate}%
            </span>
            {session.totalMidnight > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-yellow-100 text-yellow-700 font-medium">
                {session.totalMidnight} date-only
              </span>
            )}
            {session.totalNeeds > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-medium">
                {session.totalNeeds} AI failed
              </span>
            )}
          </div>
        )}

        <span className="ml-auto text-xs text-[var(--color-text-muted)]">→</span>
      </div>
    </button>
  );
}

// ── Merge multiple runs of the same source into one ──────────────────────────

interface MergedRun extends ScraperRun {
  runCount: number;
}

function mergeRunsBySource(runs: ScraperRun[]): MergedRun[] {
  const bySource = new Map<string, ScraperRun[]>();
  for (const run of runs) {
    const group = bySource.get(run.source) ?? [];
    group.push(run);
    bySource.set(run.source, group);
  }

  return Array.from(bySource.entries())
    .map(([, group]) => {
      // Use the latest run as the base
      const sorted = [...group].sort(
        (a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime(),
      );
      const latest = sorted[0];

      // Sum events across all runs in the group
      const totalFound = group.reduce((s, r) => s + r.events_found, 0);
      const totalCreated = group.reduce((s, r) => s + r.events_created, 0);
      const totalUpdated = group.reduce((s, r) => s + r.events_updated, 0);

      // Use extraction report from the latest run that has one
      const report = sorted.find((r) => r.extraction_report)?.extraction_report ?? null;

      // Overall status: success only if latest is success; otherwise latest status
      const status = latest.status;

      return {
        ...latest,
        events_found: totalFound,
        events_created: totalCreated,
        events_updated: totalUpdated,
        extraction_report: report,
        status,
        runCount: group.length,
      };
    })
    .sort((a, b) => a.source.localeCompare(b.source));
}

// ── Run detail card ──────────────────────────────────────────────────────────

function RunCard({ run }: { run: MergedRun }) {
  const [expanded, setExpanded] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [fixResult, setFixResult] = useState<string | null>(null);
  const report = run.extraction_report;
  const failCount = report ? report.midnight_utc + report.needs_review : 0;
  const dur = duration(run.started_at, run.finished_at);

  async function triggerAiFix() {
    setFixing(true);
    setFixResult(null);
    try {
      const res = await adminFetch("/admin/api/ai-fix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ run_id: run.id }),
      });
      const data = (await res.json()) as {
        processed: number;
        resolved: number;
        unavailable?: number;
        write_failed?: number;
        gone?: number;
        results?: { status: string; reason?: string; error?: string }[];
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setFixResult(data.error ?? `HTTP ${res.status}`);
        return;
      }
      // A row that got no answer was left alone, so it is neither resolved nor failed.
      const reasons = [
        ...new Set((data.results ?? []).flatMap((r) => (r.reason ? [r.reason] : []))),
      ];
      const unanswered = data.unavailable
        ? `, ${data.unavailable} unavailable (${reasons.join(", ")})`
        : "";
      // A row whose event write failed was not changed, so it is not resolved either (#287).
      const writeErrors = [
        ...new Set((data.results ?? []).flatMap((r) => (r.error ? [r.error] : []))),
      ];
      const unwritten = data.write_failed
        ? `, ${data.write_failed} write failed (${writeErrors.join(", ")})`
        : "";
      // A row whose event was deleted since the run was not changed either (#362).
      const vanished = data.gone ? `, ${data.gone} skipped (event no longer exists)` : "";
      setFixResult(
        data.message ??
          `Processed ${data.processed} — ${data.resolved} resolved${unanswered}${unwritten}${vanished}`,
      );
    } catch {
      setFixResult("Request failed");
    } finally {
      setFixing(false);
    }
  }

  return (
    <div className="border border-[var(--color-border)] rounded-lg bg-white overflow-hidden">
      <div className="flex items-center gap-4 px-4 py-3 flex-wrap">
        <span className="font-mono text-sm font-semibold w-28 shrink-0 flex items-center gap-1.5">
          {run.source}
          {run.runCount > 1 && (
            <span className="text-[10px] font-normal px-1.5 py-0.5 rounded-full bg-gray-100 text-[var(--color-text-muted)]">
              ×{run.runCount}
            </span>
          )}
        </span>
        <span className="text-xs text-[var(--color-text-muted)] shrink-0">
          {fmt(run.started_at)}
        </span>
        <span
          className={`text-xs font-medium px-2 py-0.5 rounded shrink-0 ${
            run.status === "success"
              ? "bg-green-100 text-green-700"
              : run.status === "failed"
                ? "bg-red-100 text-red-700"
                : "bg-yellow-100 text-yellow-700"
          }`}
        >
          {run.status}
        </span>

        {report ? (
          <div className="flex items-center gap-2 text-xs min-w-0">
            <span className="text-[var(--color-text-muted)] shrink-0">{report.total} events</span>
            {report.total > 0 && (
              <>
                <div className="flex h-1.5 w-20 rounded-full overflow-hidden bg-gray-100 shrink-0">
                  <div
                    className="bg-green-500 h-full"
                    style={{ width: `${(report.ok / report.total) * 100}%` }}
                  />
                  <div
                    className="bg-yellow-400 h-full"
                    style={{ width: `${(report.midnight_utc / report.total) * 100}%` }}
                  />
                  <div
                    className="bg-red-400 h-full"
                    style={{ width: `${(report.needs_review / report.total) * 100}%` }}
                  />
                </div>
                <span
                  className={`font-medium shrink-0 ${failCount === 0 ? "text-green-600" : "text-[var(--color-text-secondary)]"}`}
                >
                  {Math.round((report.ok / report.total) * 100)}%
                </span>
              </>
            )}
            {report.midnight_utc > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-yellow-100 text-yellow-700 text-[10px] font-medium shrink-0">
                {report.midnight_utc} date-only
              </span>
            )}
            {report.needs_review > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-medium shrink-0">
                {report.needs_review} AI failed
              </span>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-3 text-xs text-[var(--color-text-secondary)]">
            <span>{run.events_found} found</span>
            {run.events_created > 0 && (
              <span className="text-green-600">+{run.events_created} new</span>
            )}
            {run.events_updated > 0 && (
              <span className="text-blue-600">~{run.events_updated} updated</span>
            )}
          </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          {report && failCount > 0 && (
            <button
              onClick={triggerAiFix}
              disabled={fixing}
              className="text-xs px-3 py-1 rounded bg-[var(--color-orange)] text-white hover:opacity-90 disabled:opacity-50 cursor-pointer transition-opacity"
            >
              {fixing ? "Running AI…" : "Run AI Fix"}
            </button>
          )}
          <button
            onClick={() => setExpanded((e) => !e)}
            className="text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] cursor-pointer w-16 text-right"
          >
            {expanded ? "▲ hide" : "▼ details"}
          </button>
        </div>
      </div>

      {fixResult && (
        <div className="px-4 pb-2 text-xs text-[var(--color-text-secondary)]">
          AI fix: {fixResult}
        </div>
      )}

      {expanded && (
        <div className="border-t border-[var(--color-border)] px-4 py-3 space-y-3">
          <div className="flex gap-6 text-xs text-[var(--color-text-secondary)]">
            <span>Found: {run.events_found}</span>
            <span className="text-green-600">Created: {run.events_created}</span>
            <span className="text-blue-600">Updated: {run.events_updated}</span>
            {dur && <span className="text-[var(--color-text-muted)]">Duration: {dur}</span>}
          </div>

          {run.error_message && (
            <div className="text-xs text-red-600 font-mono bg-red-50 rounded p-2 whitespace-pre-wrap">
              {run.error_message}
            </div>
          )}

          {report ? (
            <>
              <div className="flex gap-6 text-xs font-medium border-t border-[var(--color-border)] pt-3">
                <span className="text-[var(--color-text-secondary)]">Total: {report.total}</span>
                <span className="text-green-600">OK: {report.ok}</span>
                <span className="text-yellow-600">Date-only: {report.midnight_utc}</span>
                <span className="text-red-600">AI failed: {report.needs_review}</span>
              </div>
              {report.failed_events.length === 0 ? (
                <p className="text-xs text-[var(--color-text-muted)]">No extraction issues.</p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--color-text-muted)] border-b border-[var(--color-border)]">
                      <th className="pb-1 pr-3 font-medium">Event</th>
                      <th className="pb-1 pr-3 font-medium">Raw date text</th>
                      <th className="pb-1 font-medium">Issue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.failed_events.map((ev) => (
                      <tr
                        key={ev.id}
                        className="border-b border-[var(--color-border)] last:border-0"
                      >
                        <td className="py-1.5 pr-3 max-w-[220px]">
                          {ev.source_url ? (
                            <a
                              href={ev.source_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[var(--color-orange)] hover:underline truncate block"
                            >
                              {ev.title.slice(0, 48)}
                            </a>
                          ) : (
                            <span className="truncate block">{ev.title.slice(0, 48)}</span>
                          )}
                        </td>
                        <td className="py-1.5 pr-3 text-[var(--color-text-muted)] max-w-[260px] truncate">
                          {ev.raw_date_text ?? "—"}
                        </td>
                        <td className="py-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${issueBadgeClass(ev.issue)}`}
                          >
                            {issueLabel(ev.issue)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          ) : (
            <p className="text-xs text-[var(--color-text-muted)] border-t border-[var(--color-border)] pt-3">
              No extraction report — run predates the reporting feature.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ── Session detail view ──────────────────────────────────────────────────────

function pct(n: number, total: number) {
  if (total === 0) return "—";
  return `${Math.round((n / total) * 100)}%`;
}

function SessionDetail({ session, onBack }: { session: Session; onBack: () => void }) {
  const [auditState, setAuditState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [auditResult, setAuditResult] = useState<SessionAuditResult | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);

  const failCount = session.totalMidnight + session.totalNeeds;
  const hasReport = session.runs.some((r) => r.extraction_report);
  const alreadyAudited = session.runs.some((r) => r.extraction_report?.ai_audited_at);
  const dur = duration(session.startTime, session.endTime);

  async function runAudit() {
    setAuditState("running");
    setAuditError(null);
    try {
      const res = await adminFetch("/admin/api/session-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ run_ids: session.runs.map((r) => r.id) }),
      });
      const data = (await res.json()) as SessionAuditResult & { error?: string };
      if (!res.ok) {
        setAuditError(data.error ?? `HTTP ${res.status}`);
        setAuditState("error");
      } else {
        setAuditResult(data);
        setAuditState("done");
      }
    } catch (e) {
      setAuditError(e instanceof Error ? e.message : "Network error");
      setAuditState("error");
    }
  }

  // Use live audit result if available, else compute from stored ai stats
  const storedAiResolved = session.runs.reduce(
    (s, r) => s + (r.extraction_report?.ai_resolved ?? 0),
    0,
  );
  const storedAiFailed = session.runs.reduce(
    (s, r) => s + (r.extraction_report?.ai_failed ?? 0),
    0,
  );
  const storedAiUnavailable = session.runs.reduce(
    (s, r) => s + (r.extraction_report?.ai_unavailable ?? 0),
    0,
  );
  const storedAiWriteFailed = session.runs.reduce(
    (s, r) => s + (r.extraction_report?.ai_write_failed ?? 0),
    0,
  );
  const storedAiGone = session.runs.reduce((s, r) => s + (r.extraction_report?.ai_gone ?? 0), 0);
  const displayAudit =
    auditResult ??
    (alreadyAudited
      ? {
          total: session.totalEvents,
          by_rules: session.totalOk,
          midnight_utc: session.totalMidnight,
          needs_review: session.totalNeeds,
          ai_resolved: storedAiResolved,
          ai_failed: storedAiFailed,
          ai_unavailable: storedAiUnavailable,
          ai_write_failed: storedAiWriteFailed,
          ai_gone: storedAiGone,
          by_source: undefined as SessionAuditResult["by_source"] | undefined,
          audit_rows: undefined as SessionAuditResult["audit_rows"] | undefined,
        }
      : null);

  return (
    <div>
      {/* Back + heading + audit button */}
      <div className="flex items-start justify-between gap-4 mb-6">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] cursor-pointer shrink-0"
          >
            ← Back
          </button>
          <div>
            <h2 className="text-lg font-semibold">
              {fmtDate(session.startTime)} · {fmtTime(session.startTime)}
            </h2>
            <p className="text-xs text-[var(--color-text-muted)]">
              {session.runs.length} sources · {dur ?? "—"} total
            </p>
          </div>
        </div>

        {failCount > 0 && (
          <div className="flex flex-col items-end gap-1 shrink-0">
            <button
              onClick={runAudit}
              disabled={auditState === "running"}
              className={`text-sm px-4 py-1.5 rounded font-medium cursor-pointer transition-all disabled:cursor-not-allowed ${
                auditState === "done"
                  ? "bg-green-100 text-green-700"
                  : auditState === "error"
                    ? "bg-red-100 text-red-700"
                    : "bg-[var(--color-orange)] text-white hover:opacity-90 disabled:opacity-50"
              }`}
            >
              {auditState === "running"
                ? "Running AI Audit…"
                : auditState === "done"
                  ? "✓ Audit complete"
                  : alreadyAudited
                    ? "Re-run AI Audit"
                    : "Run AI Audit"}
            </button>
            {auditError && <span className="text-xs text-red-600">{auditError}</span>}
            {alreadyAudited && auditState === "idle" && (
              <span className="text-xs text-[var(--color-text-muted)]">Previously audited</span>
            )}
          </div>
        )}
      </div>

      {/* Aggregate stats cards */}
      {hasReport && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
          {[
            {
              label: "Total events",
              value: session.totalEvents,
              color: "text-[var(--color-text-primary)]",
            },
            { label: "Extracted by rules", value: session.totalOk, color: "text-green-600" },
            { label: "Date-only", value: session.totalMidnight, color: "text-yellow-600" },
            { label: "Needs review", value: session.totalNeeds, color: "text-red-600" },
          ].map(({ label, value, color }) => (
            <div
              key={label}
              className="border border-[var(--color-border)] rounded-lg bg-white px-4 py-3"
            >
              <div className={`text-2xl font-bold ${color}`}>{value}</div>
              <div className="text-xs text-[var(--color-text-muted)] mt-0.5">{label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Extraction bar */}
      {hasReport && session.totalEvents > 0 && (
        <div className="flex items-center gap-3 mb-6 px-1">
          <div className="flex h-2 flex-1 rounded-full overflow-hidden bg-gray-100">
            <div
              className="bg-green-500 h-full"
              style={{ width: `${(session.totalOk / session.totalEvents) * 100}%` }}
            />
            <div
              className="bg-yellow-400 h-full"
              style={{ width: `${(session.totalMidnight / session.totalEvents) * 100}%` }}
            />
            <div
              className="bg-red-400 h-full"
              style={{ width: `${(session.totalNeeds / session.totalEvents) * 100}%` }}
            />
          </div>
          <span
            className={`text-sm font-semibold shrink-0 ${failCount === 0 ? "text-green-600" : "text-orange-600"}`}
          >
            {Math.round((session.totalOk / session.totalEvents) * 100)}% extracted
          </span>
        </div>
      )}

      {/* AI Audit statistics table (matches audit report format) */}
      {displayAudit && (
        <div className="border border-[var(--color-border)] rounded-lg bg-white mb-6 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--color-border)] bg-gray-50">
            <span className="text-sm font-semibold">AI Audit Report</span>
            {auditResult?.audited_at && (
              <span className="ml-2 text-xs text-[var(--color-text-muted)]">
                {fmt(auditResult.audited_at)}
              </span>
            )}
          </div>
          {auditResult?.report_write_errors?.map(({ source, error }) => (
            <p
              key={source}
              role="alert"
              className="px-4 py-2 text-xs text-red-600 border-b border-[var(--color-border)]"
            >
              {`Audit not stored for ${source}: ${error}`}
            </p>
          ))}
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-[var(--color-text-muted)] border-b border-[var(--color-border)]">
                <th className="px-4 py-2 font-medium">Metric</th>
                <th className="px-4 py-2 font-medium text-right">Count</th>
                <th className="px-4 py-2 font-medium text-right">%</th>
              </tr>
            </thead>
            <tbody>
              {[
                { label: "Total events audited", value: displayAudit.total, color: "" },
                {
                  label: "Extracted by rule chain",
                  value: displayAudit.by_rules,
                  color: "text-green-600",
                },
                {
                  label: "Date-only (00:00 SGT)",
                  value: displayAudit.midnight_utc,
                  color: "text-yellow-600",
                },
                {
                  label: "Needs review (pre-audit)",
                  value: displayAudit.needs_review,
                  color: "text-orange-600",
                },
                {
                  label: "AI extraction (this audit)",
                  value: displayAudit.ai_resolved,
                  color: "text-blue-600",
                },
                {
                  label: "Extraction failed",
                  value: displayAudit.ai_failed,
                  color: "text-red-600",
                },
                ...(displayAudit.ai_unavailable
                  ? [
                      {
                        label: "AI unavailable (no answer, not counted)",
                        value: displayAudit.ai_unavailable,
                        color: "text-gray-600",
                      },
                    ]
                  : []),
                ...(displayAudit.ai_write_failed
                  ? [
                      {
                        label: "Write failed (event not updated)",
                        value: displayAudit.ai_write_failed,
                        color: "text-red-600",
                      },
                    ]
                  : []),
                ...(displayAudit.ai_gone
                  ? [
                      {
                        label: "Skipped (event no longer exists)",
                        value: displayAudit.ai_gone,
                        color: "text-gray-600",
                      },
                    ]
                  : []),
              ].map(({ label, value, color }) => (
                <tr key={label} className="border-b border-[var(--color-border)] last:border-0">
                  <td className="px-4 py-2 text-[var(--color-text-secondary)]">{label}</td>
                  <td className={`px-4 py-2 text-right font-medium ${color}`}>{value}</td>
                  <td className="px-4 py-2 text-right text-xs text-[var(--color-text-muted)]">
                    {pct(value, displayAudit.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Per-source breakdown */}
          {displayAudit.by_source && (
            <div className="border-t border-[var(--color-border)]">
              <div className="px-4 py-2 text-xs font-medium text-[var(--color-text-muted)] bg-gray-50">
                By source
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[var(--color-text-muted)] border-b border-[var(--color-border)]">
                    <th className="px-4 py-1.5 font-medium">Source</th>
                    <th className="px-4 py-1.5 font-medium text-right">Total</th>
                    <th className="px-4 py-1.5 font-medium text-right">Rules ok</th>
                    <th className="px-4 py-1.5 font-medium text-right">AI fixed</th>
                    <th className="px-4 py-1.5 font-medium text-right">Failed</th>
                  </tr>
                </thead>
                <tbody>
                  {displayAudit.by_source.map((s) => (
                    <tr
                      key={s.source}
                      className="border-b border-[var(--color-border)] last:border-0"
                    >
                      <td className="px-4 py-1.5 font-mono">{s.source}</td>
                      <td className="px-4 py-1.5 text-right">{s.total}</td>
                      <td className="px-4 py-1.5 text-right text-green-600">{s.by_rules}</td>
                      <td className="px-4 py-1.5 text-right text-blue-600">{s.ai_resolved}</td>
                      <td className="px-4 py-1.5 text-right text-red-600">{s.ai_failed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Event-level audit rows (from live result only) */}
          {auditResult?.audit_rows && auditResult.audit_rows.length > 0 && (
            <div className="border-t border-[var(--color-border)]">
              <div className="px-4 py-2 text-xs font-medium text-[var(--color-text-muted)] bg-gray-50">
                Event detail — {auditResult.audit_rows.length} processed
                {auditResult.skipped > 0 && ` (${auditResult.skipped} skipped, cap reached)`}
              </div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[var(--color-text-muted)] border-b border-[var(--color-border)]">
                    <th className="px-4 py-1.5 font-medium">Source</th>
                    <th className="px-4 py-1.5 font-medium">Event</th>
                    <th className="px-4 py-1.5 font-medium">Raw text</th>
                    <th className="px-4 py-1.5 font-medium">AI result</th>
                    <th className="px-4 py-1.5 font-medium text-right">Conf.</th>
                  </tr>
                </thead>
                <tbody>
                  {auditResult.audit_rows.map((row, i) => (
                    <tr key={i} className="border-b border-[var(--color-border)] last:border-0">
                      <td className="px-4 py-1.5 font-mono shrink-0">{row.source}</td>
                      <td className="px-4 py-1.5 max-w-[180px]">
                        {row.source_url ? (
                          <a
                            href={row.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[var(--color-orange)] hover:underline truncate block"
                          >
                            {row.title.slice(0, 40)}
                          </a>
                        ) : (
                          <span className="truncate block">{row.title.slice(0, 40)}</span>
                        )}
                      </td>
                      <td className="px-4 py-1.5 max-w-[200px] truncate text-[var(--color-text-muted)]">
                        {row.raw_date_text ?? "—"}
                      </td>
                      <td className="px-4 py-1.5">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            row.ai_result === "resolved"
                              ? "bg-blue-100 text-blue-700"
                              : row.ai_result === "failed" || row.ai_result === "write_failed"
                                ? "bg-red-100 text-red-700"
                                : "bg-gray-100 text-gray-600"
                          }`}
                        >
                          {row.ai_result === "resolved"
                            ? `✓ ${row.extracted_start ?? ""}`
                            : row.ai_result === "failed"
                              ? "failed"
                              : row.ai_result === "write_failed"
                                ? `write failed (${row.write_error})`
                                : row.ai_result === "gone"
                                  ? "skipped: event no longer exists"
                                  : `unavailable (${row.unavailable_reason})`}
                        </span>
                      </td>
                      <td className="px-4 py-1.5 text-right text-[var(--color-text-muted)]">
                        {row.confidence != null ? `${row.confidence}%` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Per-source run cards — grouped by source, latest run shown */}
      <div className="flex flex-col gap-2">
        {mergeRunsBySource(session.runs).map((run) => (
          <RunCard key={run.id} run={run} />
        ))}
      </div>
    </div>
  );
}

// ── Main page ────────────────────────────────────────────────────────────────

export default function RunsPage() {
  return (
    <Suspense fallback={<p className="text-[var(--color-text-muted)] text-sm">Loading runs…</p>}>
      <RunsPageContent />
    </Suspense>
  );
}

function RunsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [runs, setRuns] = useState<ScraperRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [triggerState, setTriggerState] = useState<"idle" | "triggering" | "triggered" | "error">(
    "idle",
  );
  const [triggerError, setTriggerError] = useState<string | null>(null);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
  // A failed read is not an empty history: without this, a 401 or 500 body has
  // no `runs`, becomes [], and renders "No runs found.".
  const [loadError, setLoadError] = useState<string | null>(null);
  // The query the runs on screen answer. A failed refresh of that same query
  // keeps them (a blip after "Run Scraper" must not wipe the history or close
  // an open session); a failed load of a different window clears them, since
  // they would read as that window's runs.
  const shownQuery = useRef<string | null>(null);
  // Paging is SERVER-side and the page unit is a DAY, not a row. Two reasons it
  // can't follow either existing admin pattern:
  //   - `scraper_runs` holds thousands of rows, each with an `extraction_report`
  //     blob carrying a `failed_events` array, so the full-client-load + slice
  //     used by /admin/category-keywords and /admin/rules would ship far more
  //     payload than the page ever shows;
  //   - `groupSessions` clusters rows by a 30-minute `started_at` gap, so a
  //     row-offset window (as on /admin/review) could split a session — and a
  //     split session isn't a smaller one, it renders a slow group with 6 sources
  //     instead of 13 and totals its events from those 6.
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_DAY_PAGE_SIZE);
  const [totalDays, setTotalDays] = useState(0);
  // Default is no range at all = ALL data. Not a today−Nd window: a silent
  // default is indistinguishable from missing data to whoever opens the page,
  // which is the same failure mode as the old 200-row cap.
  const [range, setRange] = useState<AdminDateRange>(ALL_DATES);
  // The route's day scan is capped at 900 rows (~44 days). When it fills, the
  // oldest day on screen is NOT the oldest that exists, and an admin who can't
  // tell those apart is back in the ambiguity the old 200-row cap created.
  const [scanTruncated, setScanTruncated] = useState(false);

  const selectedSession = searchParams.get("session");

  function selectSession(key: string) {
    router.replace(`/admin/runs?session=${encodeURIComponent(key)}`);
  }

  function clearSession() {
    router.replace("/admin/runs");
  }

  const loadRuns = useCallback(
    async (quiet = false) => {
      // An inverted range can't match anything, so don't ask. Firing the request
      // anyway would render an empty list that reads as "no runs in this range"
      // rather than "this range is impossible" — the filter itself shows the
      // error, and the previous result stays on screen.
      if (isInvertedRange(range)) return;
      if (!quiet) setRefreshing(true);
      // Replaces a bare `/admin/api/runs`, which returned whatever the route's
      // `.limit(200)` happened to cover — about four days out of four months of
      // history, with nothing on the page saying the rest existed.
      const q = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      // Omitted entirely when null — an empty `from=` would be a value the
      // route then has to interpret, rather than an absent bound.
      if (range.from) q.set("from", range.from);
      if (range.to) q.set("to", range.to);
      const query = q.toString();
      try {
        const res = await adminFetch(`/admin/api/runs?${query}`);
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ? `HTTP ${res.status}: ${body.error}` : `HTTP ${res.status}`);
        }
        const d = (await res.json()) as {
          runs: ScraperRun[];
          totalDays?: number;
          scanTruncated?: boolean;
        };
        setRuns(d.runs ?? []);
        setTotalDays(d.totalDays ?? 0);
        setScanTruncated(d.scanTruncated ?? false);
        shownQuery.current = query;
        setLoadError(null);
        setLastRefreshed(new Date());
      } catch (e) {
        if (query !== shownQuery.current) {
          shownQuery.current = null;
          setRuns([]);
          setTotalDays(0);
          setScanTruncated(false);
        }
        setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [page, pageSize, range],
  );

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

  async function triggerScraper() {
    setTriggerState("triggering");
    setTriggerError(null);
    try {
      const res = await adminFetch("/admin/api/trigger", { method: "POST" });
      const body = (await res.json()) as { success?: boolean; error?: string };
      if (res.ok) {
        setTriggerState("triggered");
        setTimeout(() => loadRuns(true), 5000);
        setTimeout(() => setTriggerState("idle"), 12000);
      } else {
        setTriggerState("error");
        setTriggerError(body.error ?? `HTTP ${res.status}`);
        setTimeout(() => setTriggerState("idle"), 8000);
      }
    } catch (e) {
      setTriggerState("error");
      setTriggerError(e instanceof Error ? e.message : "Network error");
      setTimeout(() => setTriggerState("idle"), 8000);
    }
  }

  const sessions = groupSessions(runs);
  const activeSession = selectedSession ? sessions.find((s) => s.key === selectedSession) : null;

  const pageCount = Math.max(1, Math.ceil(totalDays / pageSize));
  const pagerProps = {
    page: Math.min(page, pageCount - 1),
    pageCount,
    totalRows: totalDays,
    pageSize,
    unitLabel: "days",
    onPageChange: setPage,
  };

  const loadErrorBanner = loadError && (
    <p
      role="alert"
      className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3"
    >
      Couldn&apos;t load runs: {loadError}
    </p>
  );

  if (loading) {
    return <p className="text-[var(--color-text-muted)] text-sm">Loading runs…</p>;
  }

  // ── Detail view ────────────────────────────────────────────────────────────
  if (activeSession) {
    return (
      <>
        {loadErrorBanner}
        <SessionDetail session={activeSession} onBack={clearSession} />
      </>
    );
  }

  // ── List view ──────────────────────────────────────────────────────────────

  // Group sessions by date for section headers
  const byDate: { dateLabel: string; sessions: Session[] }[] = [];
  for (const session of sessions) {
    const label = fmtDate(session.startTime);
    const last = byDate[byDate.length - 1];
    if (last?.dateLabel === label) {
      last.sessions.push(session);
    } else {
      byDate.push({ dateLabel: label, sessions: [session] });
    }
  }

  return (
    <div>
      {/* Header */}
      <div className="flex items-center justify-between mb-6 gap-3 flex-wrap">
        <h1 className="text-xl font-semibold">Scraper Runs</h1>
        <div className="flex items-center gap-3 flex-wrap">
          {lastRefreshed && (
            <span className="text-xs text-[var(--color-text-muted)]">
              Updated {fmt(lastRefreshed.toISOString())}
            </span>
          )}
          <AdminDateRangeFilter
            value={range}
            onChange={(next) => {
              setRange(next);
              // Reset the offset with the range: page 3 of an unfiltered list and
              // page 3 of a two-day filter describe different windows, and keeping
              // the index lands past the end, rendering an empty page that reads
              // as "no runs in this range".
              setPage(0);
            }}
          />
          <PageSizeSelect
            pageSize={pageSize}
            options={DAY_PAGE_SIZE_OPTIONS}
            label="Days per page"
            onChange={(next) => {
              setPageSize(next);
              // Reset the offset with the size: page 1 at 7 days/page and page 1
              // at 3 cover different stretches of history, so keeping the index
              // would silently jump the window.
              setPage(0);
            }}
          />
          <button
            onClick={() => loadRuns()}
            disabled={refreshing}
            className="text-xs px-3 py-1 rounded border border-[var(--color-border)] hover:bg-gray-50 disabled:opacity-50 cursor-pointer transition-colors"
          >
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
          <div className="flex flex-col items-end gap-1">
            <button
              onClick={triggerScraper}
              disabled={triggerState !== "idle"}
              className={`text-sm px-4 py-1.5 rounded font-medium cursor-pointer transition-all disabled:cursor-not-allowed ${
                triggerState === "triggered"
                  ? "bg-green-100 text-green-700"
                  : triggerState === "error"
                    ? "bg-red-100 text-red-700"
                    : "bg-[var(--color-orange)] text-white hover:opacity-90 disabled:opacity-50"
              }`}
            >
              {triggerState === "triggering"
                ? "Triggering…"
                : triggerState === "triggered"
                  ? "✓ Triggered"
                  : triggerState === "error"
                    ? "Failed"
                    : "Run Scraper"}
            </button>
            {triggerError && (
              <span className="text-xs text-red-600 max-w-xs text-right">{triggerError}</span>
            )}
          </div>
        </div>
      </div>

      {/* Not an error: the scan is bounded by design. It names the remedy,
          because "narrow with From" is otherwise not discoverable. */}
      {scanTruncated && (
        <p
          role="status"
          aria-label="Older history beyond the scan"
          className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3"
        >
          Showing the {totalDays} most recent days this scan could reach. Older runs exist — set
          <strong> From</strong> to jump to an earlier window.
        </p>
      )}

      <Pager {...pagerProps} className="mb-4" />

      {/* Session list grouped by date */}
      {loadErrorBanner}
      {byDate.length === 0 ? (
        !loadError && <p className="text-[var(--color-text-muted)] text-sm">No runs found.</p>
      ) : (
        <div className="flex flex-col gap-6">
          {byDate.map(({ dateLabel, sessions: daySessions }) => (
            <div key={dateLabel}>
              <div className="flex items-center gap-3 mb-2">
                <span className="text-sm font-semibold text-[var(--color-text-primary)]">
                  {dateLabel}
                </span>
                <div className="flex-1 h-px bg-[var(--color-border)]" />
              </div>
              <div className="flex flex-col gap-2">
                {daySessions.map((session) => (
                  <SessionRow
                    key={session.key}
                    session={session}
                    onClick={() => selectSession(session.key)}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <Pager {...pagerProps} className="mt-6" />
    </div>
  );
}
