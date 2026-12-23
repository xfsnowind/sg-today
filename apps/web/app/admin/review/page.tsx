"use client";

export const runtime = "edge";

import { Suspense, useEffect, useState, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import { adminFetch } from "@/lib/admin-fetch";
import type { ConfirmRequest } from "@/lib/admin/contracts";
import type { ApiError } from "@/lib/api-answers";
import { normalizeExtractLogic } from "@/lib/extract-logic";
import { runRuleInSandbox } from "@/lib/rule-sandbox";
import { readErrorMessage, type SingleRowRead } from "@/lib/read-error";
import { DEFAULT_PAGE_SIZE, Pager, PageSizeSelect } from "../pager";
import {
  summarizeOccurrences,
  isDateOnlyPlaceholder,
  type OccurrenceRow,
  type OccurrenceSummary,
} from "@/lib/occurrence-summary";

interface ReviewEvent {
  id: string;
  title: string;
  source: string;
  source_url: string | null;
  raw_date_text: string | null;
  start_time: string;
  end_time: string | null;
  review_status: string;
  deepseek_response: Record<string, unknown> | null;
  is_recurring: boolean | null;
}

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
  // the demotion has not run yet.
  if (!summary || summary.kind === "none") {
    return (
      <>
        <p>{formatSgtSmart(event.start_time)}</p>
        {event.end_time && <p>to {formatSgtSmart(event.end_time)}</p>}
        {event.is_recurring &&
          (occurrencesFailed ? (
            <p className="text-red-700">occurrence dates not loaded</p>
          ) : (
            <p className="text-amber-600">recurring, no occurrences yet</p>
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

function EventDetail({ eventId, onDone }: { eventId: string; onDone: () => void }) {
  const [event, setEvent] = useState<Record<string, unknown> | null>(null);
  const [startDate, setStartDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endDate, setEndDate] = useState("");
  const [endTime, setEndTime] = useState("");
  const [saveRule, setSaveRule] = useState(false);
  const [ruleName, setRuleName] = useState("");
  const [ruleRegex, setRuleRegex] = useState("");
  const [ruleFunc, setRuleFunc] = useState("");
  const [testOutput, setTestOutput] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    getSupabase()
      .from("events")
      .select("*")
      .eq("id", eventId)
      .single()
      .then(({ data, error, status }: SingleRowRead) => {
        if (error) {
          setLoadError(readErrorMessage(error, status));
          return;
        }
        if (!data) return;
        setEvent(data);
        const ds = data.deepseek_response as Record<string, unknown> | null;
        if (ds?.extracted) {
          const ext = ds.extracted as Record<string, string | null>;
          setStartDate(ext.start_date ?? "");
          setStartTime(ext.start_time ?? "");
          setEndDate(ext.end_date ?? "");
          setEndTime(ext.end_time ?? "");
        }
        if (ds?.rule) {
          const rule = ds.rule as Record<string, unknown>;
          setRuleName(String(rule.pattern_name ?? ""));
          setRuleRegex(String(rule.regex_pattern ?? ""));
          setRuleFunc(String(rule.extract_function ?? ""));
          setSaveRule(ds.is_reusable === true);
        }
      });
  }, [eventId]);

  async function handleTestRule() {
    if (!event?.raw_date_text || !ruleFunc) return;
    const run = await runRuleInSandbox(
      normalizeExtractLogic(ruleFunc),
      String(event.raw_date_text),
    );
    setTestOutput(
      JSON.stringify(
        run.ok ? { success: true, result: run.value } : { success: false, error: run.error },
        null,
        2,
      ),
    );
  }

  async function handleSave(withRule: boolean) {
    if (!event) return;
    setSaving(true);

    const startISO =
      startDate && startTime
        ? `${startDate}T${startTime}:00+08:00`
        : startDate
          ? `${startDate}T00:00:00+08:00`
          : null;
    const endISO =
      endDate && endTime
        ? `${endDate}T${endTime}:00+08:00`
        : endDate
          ? `${endDate}T00:00:00+08:00`
          : null;

    // A refused or failed save keeps the editor open and says why (#286).
    let failure: string | null = null;
    try {
      const res = await adminFetch("/admin/api/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: event.id as string,
          startTime: startISO,
          endTime: endISO,
          saveRule: withRule,
          rule: withRule
            ? {
                source: event.source as string,
                pattern_name: ruleName,
                regex_pattern: ruleRegex,
                extract_function: normalizeExtractLogic(ruleFunc),
                example_input: event.raw_date_text as string | null,
              }
            : null,
        } satisfies ConfirmRequest),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as Partial<ApiError> | null;
        failure = body?.error || `HTTP ${res.status}`;
      }
    } catch (e) {
      failure = (e instanceof Error && e.message) || String(e);
    }

    setSaving(false);
    setSaveError(failure);
    if (failure === null) onDone();
  }

  if (!event)
    return loadError !== null ? (
      <p role="alert" className="text-sm text-red-700 bg-red-50 px-4 py-3">
        Couldn&apos;t load this event: {loadError}
      </p>
    ) : (
      <p className="text-[var(--color-text-muted)] py-6 text-center text-sm">Loading...</p>
    );

  const ds = event.deepseek_response as Record<string, unknown> | null;

  return (
    <div
      className="border-t border-[var(--color-border)] p-4 space-y-5"
      onClick={(e) => e.stopPropagation()}
    >
      {event.source_url ? (
        <a
          href={String(event.source_url)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-[var(--color-orange)] hover:underline"
        >
          Open source page ↗
        </a>
      ) : null}

      <div>
        <label className="block text-xs font-medium text-[var(--color-text-muted)] mb-1">
          Raw Date Text
        </label>
        <div className="bg-[var(--color-surface)] rounded-lg p-3 text-sm font-mono">
          {String(event.raw_date_text ?? "N/A")}
        </div>
      </div>

      {ds && (
        <div className="bg-[var(--color-surface)] rounded-lg p-4">
          <p className="text-xs font-medium text-[var(--color-text-muted)] mb-2">
            DeepSeek Attempt (confidence: {String(ds.confidence ?? "?")})
          </p>
          <div className="text-xs font-mono space-y-1">
            <p>Extracted: {JSON.stringify(ds.extracted)}</p>
            <p>Reusable: {String(ds.is_reusable)}</p>
          </div>
        </div>
      )}

      <div>
        <h3 className="text-sm font-medium mb-3">Your Correction</h3>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-[var(--color-text-muted)] mb-1">Start Date</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--color-text-muted)] mb-1">
              Start Time (SGT)
            </label>
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--color-text-muted)] mb-1">End Date</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--color-text-muted)] mb-1">
              End Time (SGT)
            </label>
            <input
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
            />
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--color-border)] pt-4">
        <label className="flex items-center gap-2 text-sm mb-3 cursor-pointer">
          <input
            type="checkbox"
            checked={saveRule}
            onChange={(e) => setSaveRule(e.target.checked)}
            className="accent-[var(--color-orange)]"
          />
          Save rule to rule list
        </label>

        {saveRule && (
          <div className="space-y-3 pl-6">
            <div>
              <label className="block text-xs text-[var(--color-text-muted)] mb-1">Rule Name</label>
              <input
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--color-text-muted)] mb-1">
                Regex Pattern
              </label>
              <input
                value={ruleRegex}
                onChange={(e) => setRuleRegex(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--color-text-muted)] mb-1">
                JS Extract Function
              </label>
              <textarea
                value={ruleFunc}
                onChange={(e) => setRuleFunc(e.target.value)}
                rows={6}
                className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm font-mono"
              />
            </div>
            <button
              onClick={handleTestRule}
              className="px-4 py-1.5 rounded-lg bg-[var(--color-surface)] text-sm font-medium border border-[var(--color-border)] hover:bg-gray-100 cursor-pointer"
            >
              Test Rule
            </button>
            {testOutput && (
              <pre className="bg-[var(--color-surface)] rounded-lg p-3 text-xs font-mono overflow-auto max-h-40">
                {testOutput}
              </pre>
            )}
          </div>
        )}
      </div>

      <div className="flex gap-3">
        <button
          onClick={() => handleSave(false)}
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-white border border-[var(--color-border)] text-sm font-medium hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
        >
          Save Event Only
        </button>
        {saveRule && (
          <button
            onClick={() => handleSave(true)}
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-[var(--color-orange)] text-white text-sm font-medium hover:bg-[var(--color-orange-light)] disabled:opacity-50 cursor-pointer"
          >
            Save Event + Rule
          </button>
        )}
      </div>
      {saveError !== null && (
        <p
          role="alert"
          className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
        >
          Save failed: {saveError}
        </p>
      )}
    </div>
  );
}

const VALID_FILTERS = ["needs_review", "auto_resolved", "confirmed", "all"] as const;
type FilterValue = (typeof VALID_FILTERS)[number];

function AdminReviewPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [events, setEvents] = useState<ReviewEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilterState] = useState<FilterValue>(() => {
    const f = searchParams.get("filter") as FilterValue;
    return VALID_FILTERS.includes(f) ? f : "needs_review";
  });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Server-side pagination. Unlike the other admin list pages this one does NOT
  // load every row: filtering is server-side and each row carries a
  // `deepseek_response` blob, so one window at a time is both the cheaper and the
  // more honest read. `total` is the exact matching count.
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [total, setTotal] = useState(0);
  // Per-event occurrence summaries for the CURRENT page only. A recurring
  // event's parent start_time/end_time are just its first and last day kept as
  // date-only placeholders, so without these a 9-afternoon series and an
  // 11-week continuous run render identically.
  const [occurrences, setOccurrences] = useState<Record<string, OccurrenceSummary>>({});
  // A failed read is not an empty queue, and a failed occurrences chunk is not
  // the end of a series (#256).
  const [loadError, setLoadError] = useState<string | null>(null);
  const [occurrencesError, setOccurrencesError] = useState<string | null>(null);

  function setFilter(newFilter: FilterValue) {
    setFilterState(newFilter);
    // Reset the offset: asking the server for rows 50-99 of a freshly filtered
    // set would skip its first 50 and render a page that looks half-empty.
    setPage(0);
    const params = new URLSearchParams();
    if (newFilter !== "needs_review") params.set("filter", newFilter);
    const qs = params.toString();
    router.replace(qs ? `/admin/review?${qs}` : "/admin/review", { scroll: false });
  }

  const load = useCallback(async () => {
    setLoading(true);
    const from = page * pageSize;
    let query = getSupabase()
      .from("events")
      .select(
        "id, title, source, source_url, raw_date_text, start_time, end_time, review_status, deepseek_response, is_recurring",
        // The exact count is what makes the backlog size visible. Without it the
        // previous `.limit(100)` made 512 pending rows and 100 pending rows render
        // identically, so an admin working the queue would see it go empty and
        // conclude the backlog was clear.
        { count: "exact" },
      )
      .not("review_status", "is", null)
      // Only rows that are actually live. Without this, a `cancelled` row (the
      // upstream listing went away) or a `duplicate` row (dedup already chose a
      // keeper) renders next to its live twin and reads as a duplicate the
      // pipeline failed to catch — which is exactly how the 2026-08-10 "three
      // identical BNI Ambitious sessions" report arose: the organiser had
      // published two Eventbrite listings for the same slot, one was delisted
      // and correctly marked `cancelled`, and this page showed it anyway.
      .eq("status", "active")
      .order("created_at", { ascending: false })
      // One upsert batch shares a created_at, and ties have no stable order
      // between pages (#466).
      .order("id");

    if (filter !== "all") {
      query = query.eq("review_status", filter);
    }

    // Replaces a hard `.limit(100)`: rows past the ceiling were not merely
    // un-rendered, they were never fetched, and nothing on the page said so.
    const { data, count, error, status } = await query.range(from, from + pageSize - 1);
    if (error) {
      setEvents([]);
      setOccurrences({});
      setLoadError(readErrorMessage(error, status));
      setLoading(false);
      return;
    }
    setLoadError(null);
    const rows = (data ?? []) as ReviewEvent[];
    setEvents(rows);
    setTotal(count ?? 0);
    setLoading(false);

    // Occurrences for the recurring rows in this window. Scoped to one page of
    // parents (<= 100 ids), so this is a bounded read rather than a table scan.
    const recurringIds = rows.filter((e) => e.is_recurring).map((e) => e.id);
    if (recurringIds.length === 0) {
      setOccurrences({});
      setOccurrencesError(null);
      return;
    }
    // PostgREST clamps every response at db-max-rows (1000). A page of 100
    // long-running series can exceed that, and a truncated read would make
    // events that DO have occurrences look like they have fewer — the same
    // clamp that produced a phantom orphan count in the scraper audit. Page
    // explicitly and stop on the exact count.
    const collected: Array<OccurrenceRow & { event_id: string }> = [];
    const CHUNK = 1000;
    for (let offset = 0; ; offset += CHUNK) {
      const {
        data: occ,
        error: occError,
        status: occStatus,
      } = await getSupabase()
        .from("event_occurrences")
        .select("event_id, date, start_time, end_time")
        .in("event_id", recurringIds)
        .order("date", { ascending: true })
        .order("id")
        .range(offset, offset + CHUNK - 1);
      // A failed chunk comes back with data null. Read as an empty batch, it
      // ended the loop and the dates read so far showed as the whole series.
      if (occError) {
        setOccurrences({});
        setOccurrencesError(readErrorMessage(occError, occStatus));
        return;
      }
      const batch = (occ ?? []) as Array<OccurrenceRow & { event_id: string }>;
      collected.push(...batch);
      if (batch.length < CHUNK) break;
    }

    const byEvent = new Map<string, OccurrenceRow[]>();
    for (const row of collected) {
      const list = byEvent.get(row.event_id);
      if (list) list.push(row);
      else byEvent.set(row.event_id, [row]);
    }
    const summaries: Record<string, OccurrenceSummary> = {};
    for (const [eventId, list] of byEvent) summaries[eventId] = summarizeOccurrences(list);
    setOccurrences(summaries);
    setOccurrencesError(null);
  }, [filter, page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  function handleDone() {
    setExpandedId(null);
    load();
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const pagerProps = {
    page: Math.min(page, pageCount - 1),
    pageCount,
    totalRows: total,
    pageSize,
    onPageChange: (next: number) => {
      // Collapse first: the expanded row is about to leave the window, and a
      // stale expandedId would leave an open editor for an event no longer shown.
      setExpandedId(null);
      setPage(next);
    },
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <h1 className="font-[family-name:var(--font-display)] font-bold text-2xl">Event Review</h1>
        <div className="flex items-center gap-2 flex-wrap">
          {/* The exact backlog size for the active filter. Previously unknowable
              from this page at all. */}
          {loadError === null && (
            <span className="text-xs text-[var(--color-text-muted)]">{total} total</span>
          )}
          {(["needs_review", "auto_resolved", "confirmed", "all"] as const).map((f) => (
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

      {loadError !== null && (
        <p
          role="alert"
          className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3"
        >
          Couldn&apos;t load events: {loadError}
        </p>
      )}
      {occurrencesError !== null && (
        <p
          role="alert"
          className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3"
        >
          Couldn&apos;t load occurrence dates: {occurrencesError}
        </p>
      )}
      {loading ? (
        <p className="text-[var(--color-text-muted)] py-12 text-center">Loading...</p>
      ) : events.length === 0 ? (
        loadError === null && (
          <p className="text-[var(--color-text-muted)] py-12 text-center">No events to review</p>
        )
      ) : (
        <div>
          <Pager {...pagerProps} className="mb-4" />
          <div className="space-y-3">
            {events.map((ev) => (
              <div
                key={ev.id}
                className="bg-white rounded-xl border border-[var(--color-border)] overflow-hidden"
              >
                <div
                  onClick={() => setExpandedId(expandedId === ev.id ? null : ev.id)}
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
                {expandedId === ev.id && <EventDetail eventId={ev.id} onDone={handleDone} />}
              </div>
            ))}
          </div>
          <Pager {...pagerProps} className="mt-6" />
        </div>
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
