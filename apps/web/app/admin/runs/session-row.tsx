"use client";

import { durationLabel, timeLabel, type Session } from "@/lib/admin/run-sessions";
import { ExtractionBar } from "./extraction-bar";

export function SessionRow({ session, onClick }: { session: Session; onClick: () => void }) {
  const failCount = session.totalMidnight + session.totalNeeds;
  const hasReport = session.runs.some((r) => r.extraction_report);
  const successRate =
    hasReport && session.totalEvents > 0
      ? Math.round((session.totalOk / session.totalEvents) * 100)
      : null;
  const dur = durationLabel(session.startTime, session.endTime);

  return (
    <button
      onClick={onClick}
      className="w-full text-left border border-[var(--color-border)] rounded-lg bg-white px-4 py-3 hover:border-[var(--color-orange)] hover:shadow-sm transition-all cursor-pointer"
    >
      <div className="flex items-center gap-4 flex-wrap">
        {/* Time */}
        <div className="shrink-0 w-36">
          <div className="text-sm font-semibold">{timeLabel(session.startTime)}</div>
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

        {successRate !== null && (
          <div className="flex items-center gap-2 shrink-0">
            <ExtractionBar
              ok={session.totalOk}
              midnight={session.totalMidnight}
              needs={session.totalNeeds}
              total={session.totalEvents}
              size="md"
            />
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
