/**
 * Summarise a recurring event's `event_occurrences` rows for /admin/review.
 *
 * WHY THIS EXISTS. The review page used to render only the parent event's
 * `start_time`/`end_time`, which for a recurring row are the FIRST and LAST day
 * kept as date-only placeholders. That made a 9-afternoon series
 * ("Fan Swap Zone at Kallang Wave Mall", 2026-08-25) read as one continuous
 * 11-week run at "8:00 am" — where the 8:00 was just `T00:00:00.000Z` rendered
 * in Asia/Singapore, not a time anyone published.
 *
 * The occurrence rows carry the truth the parent row cannot express: how many
 * discrete days there are, and the real clock time when every day shares one.
 *
 * Kept as a pure function so the span-vs-series distinction is unit-testable
 * without driving the client component (the page reads useSearchParams inside a
 * Suspense boundary, so rendering it in a test exercises the harness instead).
 */

export interface OccurrenceRow {
  date: string;
  start_time: string | null;
  end_time: string | null;
}

export interface OccurrenceSummary {
  /**
   * `none`   — no occurrence rows; the caller should show nothing.
   * `single` — exactly one day.
   * `span`   — consecutive days, so a first→last range IS the honest summary.
   * `series` — gaps between days; a range would invent availability.
   */
  kind: "none" | "single" | "span" | "series";
  count: number;
  firstDate: string | null;
  lastDate: string | null;
  /**
   * The clock time shared by EVERY occurrence, `HH:MM:SS` or
   * `HH:MM:SS-HH:MM:SS`, else null. This is the field that recovers the real
   * time when the parent row only has a midnight placeholder.
   */
  sharedTime: string | null;
  /** Sorted, date-bearing rows — for rendering the individual days. */
  dates: string[];
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Next calendar day for a YYYY-MM-DD string. Pure UTC arithmetic: the input is
 * a bare calendar date with no zone, so no SGT conversion is involved. */
function dayAfter(day: string): string {
  const next = new Date(`${day}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

export function summarizeOccurrences(rows: readonly OccurrenceRow[]): OccurrenceSummary {
  // PostgREST gives no order guarantee without an explicit .order(), and
  // contiguity is meaningless on unsorted input.
  const valid = rows
    .filter((r) => typeof r?.date === "string" && ISO_DAY_RE.test(r.date))
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));

  if (valid.length === 0) {
    return { kind: "none", count: 0, firstDate: null, lastDate: null, sharedTime: null, dates: [] };
  }

  const dates = valid.map((r) => r.date);
  const firstDate = dates[0];
  const lastDate = dates[dates.length - 1];

  // One time string per row, so "every day is 12:00-19:00" collapses to a
  // single label and any disagreement collapses to null.
  const timeKeys = new Set(
    valid.map((r) => (r.end_time ? `${r.start_time ?? ""}-${r.end_time}` : (r.start_time ?? ""))),
  );
  const only = timeKeys.size === 1 ? [...timeKeys][0] : "";
  const sharedTime = only !== "" && !only.startsWith("-") ? only : null;

  const kind =
    valid.length === 1
      ? "single"
      : dates.every((d, i) => i === 0 || dayAfter(dates[i - 1]) === d)
        ? "span"
        : "series";

  return { kind, count: valid.length, firstDate, lastDate, sharedTime, dates };
}

/**
 * True when an ISO instant is a date-only placeholder rather than a published
 * time — i.e. midnight in UTC (`…T00:00:00Z`, what the scrapers store for a
 * card that carried no clock time) or midnight in SGT (`…T00:00:00+08:00`, what
 * applyDateAutoFix emits).
 *
 * The page uses this to label such a value as a date rather than print a
 * "8:00 am" that no source ever claimed.
 */
export function isDateOnlyPlaceholder(iso: string): boolean {
  if (typeof iso !== "string" || iso === "") return false;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return false;
  // Midnight UTC: the scraper's date-only form.
  if (ms % 86_400_000 === 0) return true;
  // Midnight SGT (UTC+8) — 16:00Z the previous day.
  return /T00:00:00(?:\.0+)?\+08:00$/.test(iso);
}
