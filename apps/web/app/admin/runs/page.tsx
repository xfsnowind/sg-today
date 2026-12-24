"use client";

export const runtime = "edge";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { parseDayRange, type ScraperRun } from "@sg-today/types";
import { adminFetch } from "@/lib/admin-fetch";
import type { RunsQuery, RunsResponse, TriggerResponse } from "@/lib/admin/contracts";
import type { ApiError } from "@/lib/api-answers";
import { dayLabel, dayTimeLabel, groupSessions, type Session } from "@/lib/admin/run-sessions";
import { DAY_PAGE_SIZE_OPTIONS, DEFAULT_DAY_PAGE_SIZE } from "@/lib/admin-day-pages";
import { Pager, PageSizeSelect } from "@/app/admin/pager";
import {
  AdminDateRangeFilter,
  ALL_DATES,
  type AdminDateRange,
} from "@/app/admin/date-range-filter";
import { ReadErrorAlert } from "@/app/admin/read-error-alert";
import { SessionDetail } from "./session-detail";
import { SessionRow } from "./session-row";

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
      // The route drops a bound it cannot use, so asking with one would answer
      // another question: an inverted range (the filter shows the error), or a
      // year still being typed ("0202"). The previous result stays on screen.
      const usable = parseDayRange(range.from, range.to);
      if (usable.from !== range.from || usable.to !== range.to) return;
      if (!quiet) setRefreshing(true);
      // Replaces a bare `/admin/api/runs`, which returned whatever the route's
      // `.limit(200)` happened to cover — about four days out of four months of
      // history, with nothing on the page saying the rest existed.
      const q: RunsQuery = { page: String(page), pageSize: String(pageSize) };
      // Omitted entirely when null — an empty `from=` would be a value the
      // route then has to interpret, rather than an absent bound.
      if (range.from) q.from = range.from;
      if (range.to) q.to = range.to;
      const query = new URLSearchParams(q).toString();
      try {
        const res = await adminFetch(`/admin/api/runs?${query}`);
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as Partial<ApiError> | null;
          throw new Error(body?.error ? `HTTP ${res.status}: ${body.error}` : `HTTP ${res.status}`);
        }
        const d = (await res.json()) as RunsResponse;
        if (latestLoadRuns.current !== loadRuns) return;
        setRuns(d.runs ?? []);
        setTotalDays(d.totalDays ?? 0);
        setScanTruncated(d.scanTruncated ?? false);
        shownQuery.current = query;
        setLoadError(null);
        setLastRefreshed(new Date());
      } catch (e) {
        if (latestLoadRuns.current !== loadRuns) return;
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

  /** The load for the page and dates on screen. An answer to any other comes too late to show. */
  const latestLoadRuns = useRef(loadRuns);
  useEffect(() => {
    latestLoadRuns.current = loadRuns;
    loadRuns();
  }, [loadRuns]);

  async function triggerScraper() {
    setTriggerState("triggering");
    setTriggerError(null);
    try {
      const res = await adminFetch("/admin/api/trigger", { method: "POST" });
      const body = (await res.json()) as TriggerResponse & Partial<ApiError>;
      if (res.ok) {
        setTriggerState("triggered");
        // By then the page or the dates may be others.
        setTimeout(() => latestLoadRuns.current(true), 5000);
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

  const loadErrorBanner = loadError && <ReadErrorAlert what="runs" message={loadError} />;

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
    const label = dayLabel(session.startTime);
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
              Updated {dayTimeLabel(lastRefreshed.toISOString())}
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
