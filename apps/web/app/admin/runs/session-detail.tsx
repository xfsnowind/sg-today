"use client";

import { useState } from "react";
import { adminFetch } from "@/lib/admin-fetch";
import type { SessionAuditRequest, SessionAuditResponse } from "@/lib/admin/contracts";
import {
  dayLabel,
  durationLabel,
  mergeRunsBySource,
  storedAuditSummary,
  timeLabel,
  toAuditSummary,
  type Session,
} from "@/lib/admin/run-sessions";
import type { ApiError } from "@/lib/api-answers";
import { AuditReport } from "./audit-report";
import { ExtractionBar } from "./extraction-bar";
import { RunCard } from "./run-card";

export function SessionDetail({ session, onBack }: { session: Session; onBack: () => void }) {
  const [auditState, setAuditState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [auditResult, setAuditResult] = useState<SessionAuditResponse | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);

  const failCount = session.totalMidnight + session.totalNeeds;
  const hasReport = session.runs.some((r) => r.extraction_report);
  const storedAudit = storedAuditSummary(session);
  const dur = durationLabel(session.startTime, session.endTime);

  async function runAudit() {
    setAuditState("running");
    setAuditError(null);
    try {
      const res = await adminFetch("/admin/api/session-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          run_ids: session.runs.map((r) => r.id),
        } satisfies SessionAuditRequest),
      });
      const data = (await res.json()) as SessionAuditResponse & Partial<ApiError>;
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

  const summary = auditResult ? toAuditSummary(auditResult) : storedAudit;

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
              {dayLabel(session.startTime)} · {timeLabel(session.startTime)}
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
                  : storedAudit
                    ? "Re-run AI Audit"
                    : "Run AI Audit"}
            </button>
            {auditError && <span className="text-xs text-red-600">{auditError}</span>}
            {storedAudit && auditState === "idle" && (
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

      {hasReport && session.totalEvents > 0 && (
        <div className="flex items-center gap-3 mb-6 px-1">
          <ExtractionBar
            ok={session.totalOk}
            midnight={session.totalMidnight}
            needs={session.totalNeeds}
            total={session.totalEvents}
            size="lg"
          />
          <span
            className={`text-sm font-semibold shrink-0 ${failCount === 0 ? "text-green-600" : "text-orange-600"}`}
          >
            {Math.round((session.totalOk / session.totalEvents) * 100)}% extracted
          </span>
        </div>
      )}

      {summary && <AuditReport summary={summary} skipped={auditResult?.skipped ?? 0} />}

      {/* Per-source run cards — grouped by source, latest run shown */}
      <div className="flex flex-col gap-2">
        {mergeRunsBySource(session.runs).map((run) => (
          <RunCard key={run.id} run={run} />
        ))}
      </div>
    </div>
  );
}
