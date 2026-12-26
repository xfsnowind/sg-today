import { dayTimeLabel, pct, type AuditSummary } from "@/lib/admin/run-sessions";

export function AuditReport({
  summary,
  reported,
  skipped,
}: {
  summary: AuditSummary;
  /** The events that a report covers: what every count below the total is a part of. */
  reported: number;
  skipped: number;
}) {
  return (
    <div className="border border-[var(--color-border)] rounded-lg bg-white mb-6 overflow-hidden">
      <div className="px-4 py-2.5 border-b border-[var(--color-border)] bg-gray-50">
        <span className="text-sm font-semibold">AI Audit Report</span>
        {summary.auditedAt && (
          <span className="ml-2 text-xs text-[var(--color-text-muted)]">
            {dayTimeLabel(summary.auditedAt)}
          </span>
        )}
      </div>
      {summary.reportWriteErrors?.map(({ source, error }) => (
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
            { label: "Total events audited", value: summary.total, color: "", of: summary.total },
            {
              label: "Extracted by rule chain",
              value: summary.byRules,
              color: "text-green-600",
            },
            {
              label: "Date-only (00:00 SGT)",
              value: summary.midnight,
              color: "text-yellow-600",
            },
            {
              label: "Needs review (pre-audit)",
              value: summary.needsReview,
              color: "text-orange-600",
            },
            {
              label: "AI extraction (this audit)",
              value: summary.aiResolved,
              color: "text-blue-600",
            },
            {
              label: "Extraction failed",
              value: summary.aiFailed,
              color: "text-red-600",
            },
            ...(summary.aiUnavailable
              ? [
                  {
                    label: "AI unavailable (no answer, not counted)",
                    value: summary.aiUnavailable,
                    color: "text-gray-600",
                  },
                ]
              : []),
            ...(summary.aiWriteFailed
              ? [
                  {
                    label: "Write failed (event not updated)",
                    value: summary.aiWriteFailed,
                    color: "text-red-600",
                  },
                ]
              : []),
            ...(summary.aiGone
              ? [
                  {
                    label: "Skipped (event no longer exists)",
                    value: summary.aiGone,
                    color: "text-gray-600",
                  },
                ]
              : []),
            ...(summary.aiSkippedConfirmed
              ? [
                  {
                    label: "Skipped (already confirmed)",
                    value: summary.aiSkippedConfirmed,
                    color: "text-gray-600",
                  },
                ]
              : []),
          ].map(({ label, value, color, of = reported }) => (
            <tr key={label} className="border-b border-[var(--color-border)] last:border-0">
              <td className="px-4 py-2 text-[var(--color-text-secondary)]">{label}</td>
              <td className={`px-4 py-2 text-right font-medium ${color}`}>{value}</td>
              <td className="px-4 py-2 text-right text-xs text-[var(--color-text-muted)]">
                {pct(value, of)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Per-source breakdown */}
      {summary.bySource && (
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
              {summary.bySource.map((s) => (
                <tr key={s.source} className="border-b border-[var(--color-border)] last:border-0">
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
      {summary.rows && summary.rows.length > 0 && (
        <div className="border-t border-[var(--color-border)]">
          <div className="px-4 py-2 text-xs font-medium text-[var(--color-text-muted)] bg-gray-50">
            Event detail — {summary.rows.length} processed
            {skipped > 0 && ` (${skipped} skipped, cap reached)`}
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
              {summary.rows.map((row, i) => (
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
                              : row.ai_result === "skipped_confirmed"
                                ? "skipped: already confirmed"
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
  );
}
