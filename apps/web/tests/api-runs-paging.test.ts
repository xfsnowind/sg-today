/**
 * `/admin/api/runs` must page its reads, and the page unit is a DAY.
 *
 * The bug this fixes: the route ended in a bare `.limit(200)` with no count. Each
 * scrape session writes one `scraper_runs` row per source (4 fast + 13 slow +
 * dedup, plus any manual re-runs), so 200 rows is only about four days — and with
 * 3,137 rows in the table on 2026-08-13, the newest 200 spanned exactly
 * 2026-08-10..08-13. Everything before that was not merely un-rendered, it was
 * never FETCHED, and nothing on the page said so: the list just stopped, which
 * reads as "this is all the history there is".
 *
 * Why the page unit is a day rather than a row offset. The page clusters rows
 * into SESSIONS client-side by a 30-minute `started_at` gap. A row-offset window
 * can land mid-session, and a split session is not a smaller session — it is a
 * WRONG one: the tail page would show a slow group with 6 sources instead of 13
 * and compute its event totals from those 6, silently under-reporting a run that
 * actually succeeded. Days are safe because the three cron slots (02:00 / 04:00 /
 * 05:00 SGT) put every session comfortably inside one SGT day, so a day boundary
 * can never fall inside a 30-minute cluster.
 *
 * Consequence the route must own: a day is a variable number of rows, so the
 * window has to be resolved from distinct dates, NOT computed as
 * `page * pageSize` rows.
 *
 * Known remaining ceiling: the day list comes from scanning the newest
 * `DAY_SCAN_ROWS` (900) rows, which resolved 44 days on 2026-08-13 — back to
 * 2026-07-01, not all of the history to April. Deliberate: 900 is just under
 * PostgREST's db-max-rows clamp, so reaching further needs a real distinct-day
 * query (RPC or date-truncated view) rather than a bigger number here.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

/** Every query the route issued, in order. */
interface RecordedQuery {
  table: string;
  columns: string;
  count?: string;
  head?: boolean;
  gte?: string;
  lte?: string;
  limit?: number;
  order?: { column: string; ascending?: boolean };
  range?: { from: number; to: number };
}

let recorded: RecordedQuery[] = [];
/** Rows the fake DB returns for the row query, set per test. */
let rows: Array<Record<string, unknown>> = [];
/** Distinct `started_at` days the fake DB holds, newest first. */
let days: string[] = [];

function makeBuilder(table: string) {
  const q: RecordedQuery = { table, columns: "" };
  recorded.push(q);

  const builder: Record<string, unknown> = {};
  // The route resolves the day window with one query and the rows with another;
  // both terminate by being awaited, so the builder is thenable.
  const result = () => {
    // A distinct-day probe selects only started_at; the row read selects the
    // full column list. Distinguish on that rather than on call order, so the
    // route is free to reorder its queries.
    const isDayProbe = q.columns.trim() === "started_at";
    return {
      data: isDayProbe ? days.map((d) => ({ started_at: `${d}T02:00:00+00:00` })) : rows,
      error: null,
      count: isDayProbe ? days.length : rows.length,
    };
  };

  for (const method of ["select", "order", "gte", "lte", "limit", "range", "eq", "not"]) {
    builder[method] = (...args: unknown[]) => {
      if (method === "select") {
        q.columns = args[0] as string;
        const opts = args[1] as { count?: string; head?: boolean } | undefined;
        if (opts?.count) q.count = opts.count;
        if (opts?.head) q.head = true;
      }
      if (method === "order") {
        q.order = {
          column: args[0] as string,
          ascending: (args[1] as { ascending?: boolean } | undefined)?.ascending,
        };
      }
      if (method === "gte") q.gte = args[1] as string;
      if (method === "lte") q.lte = args[1] as string;
      if (method === "limit") q.limit = args[0] as number;
      if (method === "range") q.range = { from: args[0] as number, to: args[1] as number };
      return builder;
    };
  }
  // Thenable on purpose: a PostgREST builder is awaited directly, so the fake has
  // to be too. That is exactly the shape oxlint's no-thenable rule warns about.
  // oxlint-disable-next-line no-thenable
  builder.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve);
  return builder;
}

vi.mock("@/lib/supabase-admin", () => ({
  getAdminSupabase: () => ({ from: (table: string) => makeBuilder(table) }),
}));

vi.mock("@/lib/require-admin", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ email: "admin@example.com" }),
}));

import { GET } from "@/app/admin/api/runs/route";

function makeRow(day: string, source: string) {
  return {
    id: `${day}-${source}`,
    source,
    started_at: `${day}T02:00:00+00:00`,
    finished_at: `${day}T02:05:00+00:00`,
    status: "success",
    events_found: 10,
    events_created: 2,
    events_updated: 8,
    error_message: null,
    extraction_report: null,
  };
}

function get(query = "") {
  return GET(new Request(`https://sgtoday.sg/admin/api/runs${query}`));
}

beforeEach(() => {
  recorded = [];
  rows = [];
  days = [];
});

describe("GET /admin/api/runs — day-window paging", () => {
  it("no longer caps the read with a bare limit(200)", async () => {
    days = ["2026-08-13", "2026-08-12"];
    rows = [makeRow("2026-08-13", "sistic")];

    await get();

    // The 200-row ceiling is the bug: it hid 2,937 of 3,137 rows behind a list
    // that simply ended. Any `limit` here must be a day-window bound, never a
    // flat row cap.
    const rowRead = recorded.find((q) => q.columns.includes("extraction_report"));
    expect(rowRead).toBeDefined();
    expect(rowRead!.limit).toBeUndefined();
  });

  it("reports the total number of days so the page can size the pager", async () => {
    days = ["2026-08-13", "2026-08-12", "2026-08-11", "2026-08-10", "2026-08-09"];
    rows = [makeRow("2026-08-13", "sistic")];

    const body = (await (await get()).json()) as { totalDays: number };

    // Without an exact total the page cannot tell "last page" from "the history
    // ends here" — the same ambiguity that made the old truncation invisible.
    expect(body.totalDays).toBe(5);
  });

  it("bounds the row read to the requested page's days, not to a row offset", async () => {
    days = ["2026-08-13", "2026-08-12", "2026-08-11", "2026-08-10", "2026-08-09", "2026-08-08"];
    rows = [makeRow("2026-08-09", "sistic")];

    await get("?page=1&pageSize=3");

    const rowRead = recorded.find((q) => q.columns.includes("extraction_report"))!;
    // Page 1 at 3 days/page = the 4th..6th newest days. A row-offset window
    // (rows 3..5) would slice mid-session; a day window cannot.
    expect(rowRead.gte).toContain("2026-08-08");
    expect(rowRead.lte).toContain("2026-08-10");
    expect(rowRead.range).toBeUndefined();
  });

  it("returns every row in the window — a day is a variable number of rows", async () => {
    days = ["2026-08-13"];
    const sources = ["sistic", "eventbrite", "onepa", "luma", "visitsg", "gbtb", "nparks"];
    rows = sources.map((s) => makeRow("2026-08-13", s));

    const body = (await (await get("?page=0&pageSize=1")).json()) as { runs: unknown[] };

    // 18+ rows a day, and a manual re-run adds more. Capping rows within a day
    // would drop sources out of a session and under-report its totals.
    expect(body.runs).toHaveLength(sources.length);
  });

  it("defaults to the newest page when no page param is given", async () => {
    days = ["2026-08-13", "2026-08-12", "2026-08-11", "2026-08-10", "2026-08-09"];
    rows = [makeRow("2026-08-13", "sistic")];

    await get();

    const rowRead = recorded.find((q) => q.columns.includes("extraction_report"))!;
    // An admin opening the page wants today, not April.
    expect(rowRead.lte).toContain("2026-08-13");
  });

  it("clamps a page past the end instead of erroring", async () => {
    days = ["2026-08-13", "2026-08-12"];
    rows = [];

    const res = await get("?page=99&pageSize=7");

    // A stale bookmark must not 500.
    expect(res.status).toBe(200);
  });

  it("ignores a junk pageSize rather than issuing an unbounded read", async () => {
    days = ["2026-08-13", "2026-08-12"];
    rows = [makeRow("2026-08-13", "sistic")];

    const res = await get("?pageSize=abc&page=-4");

    expect(res.status).toBe(200);
    const rowRead = recorded.find((q) => q.columns.includes("extraction_report"))!;
    expect(rowRead.gte).toBeDefined();
    expect(rowRead.lte).toBeDefined();
  });

  it("still gates on requireAdmin before touching the DB", async () => {
    const { requireAdmin } = await import("@/lib/require-admin");
    vi.mocked(requireAdmin).mockRejectedValueOnce(
      new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
    );

    const res = await get();

    expect(res.status).toBe(401);
    expect(recorded).toHaveLength(0);
  });
});
