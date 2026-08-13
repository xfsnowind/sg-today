import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/require-admin";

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

  // Resolve the window from DISTINCT DAYS, not a row offset. The client clusters
  // rows into sessions by a 30-minute `started_at` gap, and a row-offset window
  // can land mid-cluster — a split session renders a slow group with 6 sources
  // instead of 13 and totals its events from those 6, which looks like a partial
  // scrape rather than a paging artefact. Day boundaries are safe because the
  // cron slots (02:00 / 04:00 / 05:00 SGT) sit far from midnight.
  const { data: dayRows, error: dayError } = await supabase
    .from("scraper_runs")
    .select("started_at")
    .order("started_at", { ascending: false })
    .limit(DAY_SCAN_ROWS);

  if (dayError) return NextResponse.json({ error: dayError.message }, { status: 500 });

  const days: string[] = [];
  for (const row of dayRows ?? []) {
    const day = sgtDay(row.started_at as string);
    if (days[days.length - 1] !== day) days.push(day);
  }

  const totalDays = days.length;
  const pageCount = Math.max(1, Math.ceil(totalDays / pageSize));
  // Clamp rather than 404: a stale bookmark or a shrinking table must not error.
  const page = Math.min(requestedPage, pageCount - 1);
  const windowDays = days.slice(page * pageSize, page * pageSize + pageSize);

  if (windowDays.length === 0) {
    return NextResponse.json({ runs: [], totalDays, page, pageSize, pageCount });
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

  return NextResponse.json({ runs: data ?? [], totalDays, page, pageSize, pageCount });
}

/** The SGT calendar day an instant falls on, as `YYYY-MM-DD`. */
function sgtDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
}
