import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/require-admin";
import { isValidIsoDay } from "@sg-today/types";

export const runtime = "edge";

/** Days per page. Mirrors `PAGE_SIZE_OPTIONS` on the client. */
const ALLOWED_PAGE_SIZES = [3, 7, 14, 30];
const DEFAULT_PAGE_SIZE = 7;

/**
 * How many of the newest `scraper_runs` rows to scan when resolving the distinct
 * day list. Sits just under PostgREST's db-max-rows clamp of 1000, which the
 * probe could not exceed in one request anyway.
 *
 * This DOES bound how far back the pager can reach, and not by very much: a day
 * costs ~20 rows (4 fast + 13 slow + dedup across the three cron slots, plus any
 * manual re-runs), so 900 rows resolved 44 days on 2026-08-13 — back to
 * 2026-07-01, against 3,137 rows reaching to April. That is a deliberate,
 * order-of-magnitude improvement on the 4 days the old bare `.limit(200)`
 * allowed, not a claim of full history. Going further needs a real distinct-day
 * query (an RPC or a date-truncated view); a second `limit` page here would just
 * move the same ceiling.
 */
const DAY_SCAN_ROWS = 900;

export async function GET(request: Request) {
  try {
    await requireAdmin(request);
  } catch (r) {
    return r as Response;
  }
  const supabase = getAdminSupabase();

  const params = new URL(request.url).searchParams;
  const rawSize = Number(params.get("pageSize"));
  const pageSize = ALLOWED_PAGE_SIZES.includes(rawSize) ? rawSize : DEFAULT_PAGE_SIZE;
  const rawPage = Number(params.get("page"));
  const requestedPage = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 0;

  // Optional date filter. Absent (the default) means ALL data — no bound at all,
  // rather than a silent default window, which would hide history the same way
  // the old `.limit(200)` did with a friendlier-looking cause.
  const { from, to } = parseDayRange(params.get("from"), params.get("to"));

  // Resolve the window from DISTINCT DAYS, not a row offset. The client clusters
  // rows into sessions by a 30-minute `started_at` gap, and a row-offset window
  // can land mid-cluster — a split session renders a slow group with 6 sources
  // instead of 13 and totals its events from those 6, which looks like a partial
  // scrape rather than a paging artefact. Day boundaries are safe because the
  // cron slots (02:00 / 04:00 / 05:00 SGT) sit far from midnight.
  //
  // The date filter is applied HERE, to the probe itself, not to its result. The
  // probe only sees the newest DAY_SCAN_ROWS rows, so filtering its output would
  // return nothing for any window older than that — reading as "no runs happened"
  // instead of "outside the scan". Bounding the query instead also spends the
  // row budget measured from the requested window rather than always from today,
  // so an explicit `from` reaches history the default view cannot.
  let dayQuery = supabase
    .from("scraper_runs")
    .select("started_at")
    .order("started_at", { ascending: false })
    .limit(DAY_SCAN_ROWS);
  if (from) dayQuery = dayQuery.gte("started_at", `${from}T00:00:00+08:00`);
  if (to) dayQuery = dayQuery.lte("started_at", `${to}T23:59:59.999+08:00`);

  const { data: dayRows, error: dayError } = await dayQuery;

  if (dayError) return NextResponse.json({ error: dayError.message }, { status: 500 });

  const days: string[] = [];
  for (const row of dayRows ?? []) {
    const day = sgtDay(row.started_at as string);
    if (days[days.length - 1] !== day) days.push(day);
  }

  // The probe stopped at its row budget, so the oldest day it found is NOT the
  // oldest day that matches — there is more history behind it. Reported rather
  // than swallowed: an admin who cannot tell "end of history" from "end of scan"
  // is back in the exact ambiguity that made the old 200-row cap invisible.
  const scanTruncated = (dayRows?.length ?? 0) >= DAY_SCAN_ROWS;

  const totalDays = days.length;
  const pageCount = Math.max(1, Math.ceil(totalDays / pageSize));
  // Clamp rather than 404: a stale bookmark or a shrinking table must not error.
  const page = Math.min(requestedPage, pageCount - 1);
  const windowDays = days.slice(page * pageSize, page * pageSize + pageSize);

  if (windowDays.length === 0) {
    return NextResponse.json({
      runs: [],
      totalDays,
      page,
      pageSize,
      pageCount,
      from,
      to,
      scanTruncated,
    });
  }

  // Inclusive SGT-day bounds. `windowDays` is newest-first, so the last entry is
  // the older edge.
  const newest = windowDays[0];
  const oldest = windowDays[windowDays.length - 1];

  // No row `limit` here on purpose. A day is a variable number of rows, and
  // capping within the window would drop sources out of a session — the very
  // failure the old bare `.limit(200)` caused at the table level, where it hid
  // 2,937 of 3,137 rows behind a list that simply ended.
  const { data, error } = await supabase
    .from("scraper_runs")
    .select(
      "id, source, started_at, finished_at, status, events_found, events_created, events_updated, error_message, extraction_report",
    )
    .gte("started_at", `${oldest}T00:00:00+08:00`)
    .lte("started_at", `${newest}T23:59:59.999+08:00`)
    .order("started_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Echo the filter the route actually APPLIED. A malformed or inverted bound is
  // dropped server-side, so without this the client would keep showing a filter
  // that isn't in force and blame the data for the mismatch.
  return NextResponse.json({
    runs: data ?? [],
    totalDays,
    page,
    pageSize,
    pageCount,
    from,
    to,
    scanTruncated,
  });
}

/**
 * Validate an optional `?from=`/`?to=` pair of SGT calendar days.
 *
 * Mirrors `parseRangeParams` in `components/date-range-picker.tsx`: each bound
 * must be a real day, and an inverted pair is dropped WHOLE rather than swapped —
 * `from > to` describes a window that cannot contain anything, and silently
 * swapping it would answer a question nobody asked. Both invalid → all data.
 *
 * Validating here rather than passing through matters: a junk value reaching
 * PostgREST as a timestamp fails the whole request, so the page would show an
 * error where it should simply show everything.
 */
function parseDayRange(rawFrom: string | null, rawTo: string | null) {
  const from = isValidIsoDay(rawFrom) ? rawFrom : null;
  const to = isValidIsoDay(rawTo) ? rawTo : null;
  if (from && to && from > to) return { from: null, to: null };
  return { from, to };
}

/** The SGT calendar day an instant falls on, as `YYYY-MM-DD`. */
function sgtDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
}
