"use client";

export const runtime = "edge";

import { Suspense, useEffect, useRef, useState, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  readOccurrences,
  readReviewPage,
  REVIEW_FILTERS,
  type ReviewEvent,
  type ReviewFilter,
} from "@/lib/admin/review-queue";
import { useLatest } from "@/lib/hooks/use-latest";
import { isDateOnlyPlaceholder, type OccurrenceSummary } from "@/lib/admin/occurrence-summary";
import { getSupabase } from "@/lib/supabase";
import { ActionErrorNotice } from "../action-error-notice";
import { DEFAULT_PAGE_SIZE, Pager, PageSizeSelect } from "../pager";
import { ReadErrorAlert } from "../read-error-alert";
import { EventDetail } from "./event-detail";

/** SGT date, with the clock time omitted when the value is a date-only
 * placeholder (SGT midnight). Printing "12:00 am" for it implies a start time
 * the source never published. */
function formatSgtSmart(iso: string): string {
  const dateOnly = isDateOnlyPlaceholder(iso);
  return new Date(iso).toLocaleString("en-SG", {
    timeZone: "Asia/Singapore",
    dateStyle: "medium",
    ...(dateOnly ? {} : { timeStyle: "short" as const }),
  });
}

/** Turn `HH:MM:SS` / `HH:MM:SS-HH:MM:SS` into `12:00 pm` / `12:00 pm-7:00 pm`. */
function formatClock(t: string): string {
  const one = (hms: string) => {
    const [h, m] = hms.split(":");
    const hour = Number(h);
    if (!Number.isFinite(hour)) return hms;
    const suffix = hour < 12 ? "am" : "pm";
    const h12 = hour % 12 === 0 ? 12 : hour % 12;
    return `${h12}:${m ?? "00"} ${suffix}`;
  };
  const [start, end] = t.split("-");
  return end ? `${one(start)}\u2013${one(end)}` : one(start);
}

/**
 * The date cell for a review row.
 *
 * A recurring event's parent `start_time`/`end_time` are only its first and last
 * day. Rendering that as a range told the admin the event runs continuously —
 * "Fan Swap Zone at Kallang Wave Mall" showed 3 Oct → 22 Dec 2026 for what is
 * really 9 separate afternoons (2026-08-25). When occurrence rows exist they are
 * the authority: show the discrete count and the real shared time, both of which
 * the parent row cannot express.
 */
function OccurrenceDates({
  event,
  summary,
  occurrencesFailed,
}: {
  event: ReviewEvent;
  summary: OccurrenceSummary | undefined;
  occurrencesFailed: boolean;
}) {
  // Non-recurring, or occurrences not loaded / genuinely absent: the parent
  // row's own span is all there is. An is_recurring row with no occurrences is
  // itself worth flagging — the scraper demotes those, so seeing one here means
  // the demotion has not run yet. Without a summary the occurrences are still
  // being read, or that read failed.
  if (!summary || summary.kind === "none") {
    return (
      <>
        <p>{formatSgtSmart(event.start_time)}</p>
        {event.end_time && <p>to {formatSgtSmart(event.end_time)}</p>}
        {event.is_recurring &&
          (occurrencesFailed ? (
            <p className="text-red-700">occurrence dates not loaded</p>
          ) : (
            summary && <p className="text-amber-600">recurring, no occurrences yet</p>
          ))}
      </>
    );
  }

  if (summary.kind === "series") {
    return (
      <>
        <p className="font-medium text-[var(--color-text)]">{summary.count} dates</p>
        <p>
          {formatSgtSmart(`${summary.firstDate}T00:00:00+08:00`)} –{" "}
          {formatSgtSmart(`${summary.lastDate}T00:00:00+08:00`)}
        </p>
        {summary.sharedTime && <p>{formatClock(summary.sharedTime)}</p>}
      </>
    );
  }

  // `span` / `single`: consecutive days (or one day), so a range is honest.
  return (
    <>
      <p>{formatSgtSmart(`${summary.firstDate}T00:00:00+08:00`)}</p>
      {summary.kind === "span" && <p>to {formatSgtSmart(`${summary.lastDate}T00:00:00+08:00`)}</p>}
      {summary.sharedTime && <p>{formatClock(summary.sharedTime)}</p>}
      {summary.kind === "span" && <p>{summary.count} days</p>}
    </>
  );
}

function AdminReviewPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [events, setEvents] = useState<ReviewEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilterState] = useState<ReviewFilter>(() => {
    const f = searchParams.get("filter") as ReviewFilter;
    return REVIEW_FILTERS.includes(f) ? f : "needs_review";
  });
  // The opened row. Each opening is a new object, so the answer to a save closes
  // the editor that sent it and no other (#672).
  const [opened, setOpened] = useState<{ event: ReviewEvent } | null>(null);
  const latestOpened = useLatest(opened);
  // Saves that failed when their editor was no longer there to say so (#682).
  const [failedSaves, setFailedSaves] = useState<{ id: string; title: string; reason: string }[]>(
    [],
  );
  // Server-side pagination. Unlike the other admin list pages this one does NOT
  // load every row: filtering is server-side and each row carries a
  // `deepseek_response` blob, so one window at a time is both the cheaper and the
  // more honest read. `total` is the exact matching count.
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [total, setTotal] = useState(0);
  // The occurrence summaries read so far, by event. A recurring event's parent
  // start_time/end_time are just its first and last day kept as date-only
  // placeholders, so without these a 9-afternoon series and an 11-week
  // continuous run render identically. A new list adds to them, because the open
  // row can outlive the list it came with (#682).
  const [occurrences, setOccurrences] = useState<Record<string, OccurrenceSummary>>({});
  // A failed read is not an empty queue, and a failed occurrences chunk is not
  // the end of a series (#256).
  const [loadError, setLoadError] = useState<string | null>(null);
  const [occurrencesError, setOccurrencesError] = useState<string | null>(null);

  function setFilter(newFilter: ReviewFilter) {
    setFilterState(newFilter);
    // Reset the offset: asking the server for rows 50-99 of a freshly filtered
    // set would skip its first 50 and render a page that looks half-empty.
    setPage(0);
    const params = new URLSearchParams();
    if (newFilter !== "needs_review") params.set("filter", newFilter);
    const qs = params.toString();
    router.replace(qs ? `/admin/review?${qs}` : "/admin/review", { scroll: false });
  }

  // One number per read. Any answer but the newest comes too late to show: it
  // belongs to another filter or page, or is from before a save.
  const readSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++readSeq.current;
    const isStale = () => seq !== readSeq.current;
    setLoading(true);
    setLoadError(null);
    setOccurrencesError(null);
    const queue = await readReviewPage(getSupabase(), { filter, page, pageSize });
    if (isStale()) return;
    if (!queue.ok) {
      setEvents([]);
      setTotal(0);
      setLoadError(queue.error);
      setLoading(false);
      return;
    }
    setEvents(queue.events);
    setTotal(queue.total);
    setLoading(false);

    // The list is on screen before the dates of its recurring events are read.
    const recurring = queue.events.filter((e) => e.is_recurring).map((e) => e.id);
    const dates = await readOccurrences(getSupabase(), recurring);
    if (isStale()) return;
    if (dates.ok) setOccurrences((before) => ({ ...before, ...dates.byEvent }));
    setOccurrencesError(dates.ok ? null : dates.error);
  }, [filter, page, pageSize]);

  /** The load for the filter and page on screen. A save can be answered after they have changed. */
  const latestLoad = useLatest(load);
  useEffect(() => {
    // The opened row leaves with its list when the filter or the page changes.
    setOpened(null);
    load();
  }, [load]);

  function handleDone(saved: NonNullable<typeof opened>, failure: string | null) {
    const { id, title } = saved.event;
    // An editor that is still open says itself why its save failed (#286).
    const unseen = failure !== null && latestOpened.current !== saved;
    setFailedSaves((all) => [
      ...all.filter((f) => f.id !== id),
      ...(unseen ? [{ id, title, reason: failure }] : []),
    ]);
    if (failure !== null) return;
    setOpened((current) => (current === saved ? null : current));
    latestLoad.current();
  }

  const expandedId = opened?.event.id;
  // The opened row stays until it is closed, also when the list was read again
  // without it: its editor holds what was typed.
  const rows =
    opened && !events.some((e) => e.id === expandedId) ? [opened.event, ...events] : events;

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  // The last event of this page was confirmed, so what is now the last page is
  // shown. An open editor is a row too: it keeps its page, as another one closes it.
  const emptied = !loading && rows.length === 0 && total > 0;
  useEffect(() => {
    if (emptied) setPage(pageCount - 1);
  }, [emptied, pageCount]);
  const pagerProps = {
    page: Math.min(page, pageCount - 1),
    pageCount,
    totalRows: total,
    pageSize,
    onPageChange: setPage,
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <h1 className="font-[family-name:var(--font-display)] font-bold text-2xl">Event Review</h1>
        <div className="flex items-center gap-2 flex-wrap">
          {/* The exact backlog size for the active filter. Previously unknowable
              from this page at all. */}
          {!loading && loadError === null && (
            <span className="text-xs text-[var(--color-text-muted)]">{total} total</span>
          )}
          {REVIEW_FILTERS.map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${filter === f ? "bg-[var(--color-orange)] text-white" : "bg-white text-[var(--color-text-secondary)] border border-[var(--color-border)]"}`}
            >
              {f.replace("_", " ")}
            </button>
          ))}
          <PageSizeSelect
            pageSize={pageSize}
            onChange={(n) => {
              setPageSize(n);
              setPage(0);
            }}
            label="Events per page"
          />
        </div>
      </div>

      {loadError !== null && <ReadErrorAlert what="events" message={loadError} />}
      {occurrencesError !== null && (
        <ReadErrorAlert what="occurrence dates" message={occurrencesError} />
      )}
      {/* An open editor keeps the list on screen while a save reads it again. */}
      {(loading && !opened) || emptied ? (
        <p className="text-[var(--color-text-muted)] py-12 text-center">Loading...</p>
      ) : rows.length === 0 ? (
        loadError === null && (
          <p className="text-[var(--color-text-muted)] py-12 text-center">No events to review</p>
        )
      ) : (
        <div>
          <Pager {...pagerProps} className="mb-4" />
          <div className="space-y-3">
            {rows.map((ev) => (
              <div
                key={ev.id}
                className="bg-white rounded-xl border border-[var(--color-border)] overflow-hidden"
              >
                <div
                  onClick={() => setOpened(expandedId === ev.id ? null : { event: ev })}
                  className="p-4 hover:bg-gray-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <span
                          className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                            ev.review_status === "needs_review"
                              ? "bg-amber-100 text-amber-700"
                              : ev.review_status === "auto_resolved"
                                ? "bg-green-100 text-green-700"
                                : "bg-blue-100 text-blue-700"
                          }`}
                        >
                          {ev.review_status}
                        </span>
                        <span className="text-xs text-[var(--color-text-muted)]">{ev.source}</span>
                      </div>
                      <h3 className="font-medium text-sm truncate">{ev.title}</h3>
                      {ev.raw_date_text && (
                        <p className="text-xs text-[var(--color-text-muted)] mt-1 truncate">
                          Raw: {ev.raw_date_text}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right text-xs text-[var(--color-text-muted)]">
                        <OccurrenceDates
                          event={ev}
                          summary={occurrences[ev.id]}
                          occurrencesFailed={occurrencesError !== null}
                        />
                      </div>
                      <span className="text-[var(--color-text-muted)] text-sm">
                        {expandedId === ev.id ? "▲" : "▼"}
                      </span>
                    </div>
                  </div>
                </div>
                {opened?.event.id === ev.id && (
                  <EventDetail eventId={ev.id} onDone={(failure) => handleDone(opened, failure)} />
                )}
              </div>
            ))}
          </div>
          <Pager {...pagerProps} className="mt-6" />
        </div>
      )}

      {failedSaves.length > 0 && (
        <ActionErrorNotice
          message={
            <div>
              {failedSaves.map((f) => (
                <p key={f.id}>{`Save failed for "${f.title}": ${f.reason}`}</p>
              ))}
            </div>
          }
          onDismiss={() => setFailedSaves([])}
        />
      )}
    </div>
  );
}

export default function AdminReviewPage() {
  return (
    <Suspense
      fallback={<p className="text-[var(--color-text-muted)] py-12 text-center">Loading...</p>}
    >
      <AdminReviewPageInner />
    </Suspense>
  );
}
