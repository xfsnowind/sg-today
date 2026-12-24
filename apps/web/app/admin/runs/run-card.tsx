"use client";

import { useState } from "react";
import type { FailedEvent } from "@sg-today/types";
import { adminFetch } from "@/lib/admin-fetch";
import type { AiFixRequest, AiFixResponse } from "@/lib/admin/contracts";
import { dayTimeLabel, durationLabel, type MergedRun } from "@/lib/admin/run-sessions";
import type { ApiError } from "@/lib/api-answers";
import { ExtractionBar } from "./extraction-bar";

function issueLabel(issue: FailedEvent["issue"]) {
  if (issue === "midnight_utc") return "date only";
  if (issue === "needs_review") return "AI failed";
  return "no time";
}

function issueBadgeClass(issue: FailedEvent["issue"]) {
  if (issue === "needs_review") return "bg-red-100 text-red-700";
  return "bg-yellow-100 text-yellow-700";
}

export function RunCard({ run }: { run: MergedRun }) {
  const [expanded, setExpanded] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [fixResult, setFixResult] = useState<string | null>(null);
  const report = run.extraction_report;
  const failCount = report ? report.midnight_utc + report.needs_review : 0;
  const dur = durationLabel(run.started_at, run.finished_at);

  async function triggerAiFix() {
    setFixing(true);
    setFixResult(null);
    try {
      const res = await adminFetch("/admin/api/ai-fix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ run_id: run.reportRunId } satisfies AiFixRequest),
      });
      const data = (await res.json()) as AiFixResponse & Partial<ApiError>;
      if (!res.ok) {
        setFixResult(data.error ?? `HTTP ${res.status}`);
        return;
      }
      if ("message" in data) {
        setFixResult(data.message);
        return;
      }
      // A row that got no answer was left alone, so it is neither resolved nor failed.
      const reasons = [
        ...new Set((data.results ?? []).flatMap((r) => ("reason" in r ? [r.reason] : []))),
      ];
      const unanswered = data.unavailable
        ? `, ${data.unavailable} unavailable (${reasons.join(", ")})`
        : "";
      // A row whose event write failed was not changed, so it is not resolved either (#287).
      const writeErrors = [
        ...new Set((data.results ?? []).flatMap((r) => ("error" in r ? [r.error] : []))),
      ];
      const unwritten = data.write_failed
        ? `, ${data.write_failed} write failed (${writeErrors.join(", ")})`
        : "";
      // A row whose event was deleted since the run was not changed either (#362).
      const vanished = data.gone ? `, ${data.gone} skipped (event no longer exists)` : "";
      setFixResult(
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
          {dayTimeLabel(run.started_at)}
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
                <ExtractionBar
                  ok={report.ok}
                  midnight={report.midnight_utc}
                  needs={report.needs_review}
                  total={report.total}
                  size="sm"
                />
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
