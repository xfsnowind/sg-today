"use client";

import { useEffect, useState } from "react";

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

function fmt(iso: string) {
  return new Date(iso).toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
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

function RunCard({ run }: { run: ScraperRun }) {
  const [expanded, setExpanded] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [fixResult, setFixResult] = useState<string | null>(null);
  const report = run.extraction_report;
  const failCount = report ? report.midnight_utc + report.needs_review : 0;

  async function triggerAiFix() {
    setFixing(true);
    setFixResult(null);
    try {
      const res = await fetch("/admin/api/ai-fix", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ run_id: run.id }),
      });
      const data = (await res.json()) as { processed: number; resolved: number; message?: string };
      setFixResult(
        data.message ??
          `Processed ${data.processed} — ${data.resolved} resolved`,
      );
    } catch {
      setFixResult("Request failed");
    } finally {
      setFixing(false);
    }
  }

  return (
    <div className="border border-[var(--color-border)] rounded-lg bg-white overflow-hidden">
      {/* Header row */}
      <div className="flex items-center gap-4 px-4 py-3">
        <span className="font-mono text-sm font-semibold w-28 shrink-0">{run.source}</span>
        <span className="text-xs text-[var(--color-text-muted)] w-36 shrink-0">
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
          <div className="flex items-center gap-3 text-xs text-[var(--color-text-secondary)]">
            <span>{report.total} events</span>
            <span className="text-green-600">{report.ok} ok</span>
            {failCount > 0 && (
              <span className="text-orange-500 font-medium">{failCount} issues</span>
            )}
          </div>
        ) : (
          <span className="text-xs text-[var(--color-text-muted)]">
            {run.events_found} found
          </span>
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
          {report && (
            <button
              onClick={() => setExpanded((e) => !e)}
              className="text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] cursor-pointer"
            >
              {expanded ? "▲ hide" : "▼ details"}
            </button>
          )}
        </div>
      </div>

      {fixResult && (
        <div className="px-4 pb-2 text-xs text-[var(--color-text-secondary)]">
          AI fix: {fixResult}
        </div>
      )}

      {run.error_message && (
        <div className="px-4 pb-3 text-xs text-red-600 font-mono">{run.error_message}</div>
      )}

      {/* Expanded extraction report */}
      {expanded && report && (
        <div className="border-t border-[var(--color-border)] px-4 py-3">
          <div className="flex gap-6 text-xs text-[var(--color-text-secondary)] mb-3">
            <span>Total: {report.total}</span>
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
                  <th className="pb-1 pr-3 font-medium">Issue</th>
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
        </div>
      )}
    </div>
  );
}

export default function RunsPage() {
  const [runs, setRuns] = useState<ScraperRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [sourceFilter, setSourceFilter] = useState("all");

  useEffect(() => {
    fetch("/admin/api/runs")
      .then((r) => r.json())
      .then((d: { runs: ScraperRun[] }) => {
        setRuns(d.runs ?? []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const sources = ["all", ...Array.from(new Set(runs.map((r) => r.source))).sort()];
  const filtered = sourceFilter === "all" ? runs : runs.filter((r) => r.source === sourceFilter);

  if (loading) {
    return <p className="text-[var(--color-text-muted)] text-sm">Loading runs…</p>;
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-semibold">Scraper Runs</h1>
        <div className="flex items-center gap-2">
          <label className="text-sm text-[var(--color-text-secondary)]">Source:</label>
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="text-sm border border-[var(--color-border)] rounded px-2 py-1 bg-white"
          >
            {sources.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <p className="text-[var(--color-text-muted)] text-sm">No runs found.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((run) => (
            <RunCard key={run.id} run={run} />
          ))}
        </div>
      )}
    </div>
  );
}
