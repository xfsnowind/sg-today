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
/** Distinct `started_at` days the fake DB holds, newest first. A full timestamp stands as it is. */
let days: string[] = [];
/**
 * Days the fake DB holds that are OLDER than the probe's row budget can reach
 * when it walks back from today. Reachable only if the route pushes a `gte` into
 * the probe query — which is what makes the "beyond the budget" test real rather
 * than an artefact of a fake with unlimited scan depth.
 */
let deepPastDays: string[] = [];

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
    if (!isDayProbe) return { data: rows, error: null, count: rows.length };
    // The probe honours its own gte/lte so a date filter can be observed to
    // narrow the SCAN, not merely to slice the scan's result. That distinction
    // is the whole point of the filter tests below.
    // `deepPastDays` are only visible to a probe that carries a lower bound;
    // an unbounded probe walks back from today and exhausts its row budget
    // before reaching them, exactly as the real 900-row cap does.
    const visible = q.gte ? [...days, ...deepPastDays] : days;
    const within = visible.filter(
      (d) => (!q.gte || d >= q.gte.slice(0, 10)) && (!q.lte || d <= q.lte.slice(0, 10)),
    );
    return {
      data: within.slice(0, q.limit ?? within.length).map((d) => ({
        started_at: d.includes("T") ? d : `${d}T02:00:00+00:00`,
      })),
      error: null,
      count: within.length,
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

vi.mock("@/lib/admin/supabase-admin", () => ({
  getAdminSupabase: () => ({ from: (table: string) => makeBuilder(table) }),
}));

vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ ok: true, email: "admin@example.com" }),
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
  deepPastDays = [];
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

  it("files a run under its SGT day, which starts at 16:00 UTC", async () => {
    days = ["2026-08-12T16:00:00+00:00", "2026-08-12T15:59:59.999+00:00"];

    const body = (await (await get()).json()) as { totalDays: number };

    expect(body.totalDays).toBe(2);
    const rowRead = recorded.find((q) => q.columns.includes("extraction_report"))!;
    expect(rowRead.gte).toBe("2026-08-12T00:00:00+08:00");
    expect(rowRead.lte).toBe("2026-08-13T23:59:59.999+08:00");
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
    const { requireAdmin } = await import("@/lib/admin/require-admin");
    vi.mocked(requireAdmin).mockResolvedValueOnce({
      ok: false,
      response: new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
    });

    const res = await get();

    expect(res.status).toBe(401);
    expect(recorded).toHaveLength(0);
  });
});

/**
 * Optional `?from=`/`?to=` date filter. Default is NEITHER param, meaning "all
 * data" — the unfiltered newest-first walk the tests above pin.
 *
 * The filter has to narrow the day PROBE, not just its result. The probe is
 * capped at `DAY_SCAN_ROWS` (900) newest rows, which reaches ~44 days back; a
 * filter applied only to the probe's output would find zero days for any window
 * older than that and render an empty page, which reads as "no runs happened"
 * rather than "outside the scan". Pushing the bounds into the probe query also
 * turns the 900-row budget into days measured FROM the requested window instead
 * of always from today — so an explicit `from` reaches history the default view
 * structurally cannot.
 */
describe("GET /admin/api/runs — date filter", () => {
  it("treats no from/to as all data and does not bound the probe", async () => {
    days = ["2026-08-13", "2026-08-12"];
    rows = [makeRow("2026-08-13", "sistic")];

    await get();

    const probe = recorded.find((q) => q.columns.trim() === "started_at")!;
    // Default null = all data. A silent default window would hide history the
    // same way the old limit(200) did, just with a friendlier-looking cause.
    expect(probe.gte).toBeUndefined();
    expect(probe.lte).toBeUndefined();
  });

  it("pushes both bounds into the day probe, not just into the row read", async () => {
    days = ["2026-08-13", "2026-08-12", "2026-08-11", "2026-08-10"];
    rows = [makeRow("2026-08-11", "sistic")];

    await get("?from=2026-08-10&to=2026-08-11");

    const probe = recorded.find((q) => q.columns.trim() === "started_at")!;
    expect(probe.gte).toContain("2026-08-10");
    expect(probe.lte).toContain("2026-08-11");
  });

  it("counts only the days inside the filter, so the pager sizes to the filter", async () => {
    days = ["2026-08-13", "2026-08-12", "2026-08-11", "2026-08-10", "2026-08-09"];
    rows = [makeRow("2026-08-11", "sistic")];

    const body = (await (await get("?from=2026-08-10&to=2026-08-12")).json()) as {
      totalDays: number;
    };

    // 08-10..08-12 = 3 days. A totalDays that ignored the filter would render
    // pages the filter can never fill.
    expect(body.totalDays).toBe(3);
  });

  it("reaches history beyond the probe's row budget when given an explicit from", async () => {
    // A far-past window the probe cannot reach by walking back from today —
    // the case that comes back empty if the filter only slices the scan's
    // output instead of bounding the scan.
    days = ["2026-08-13", "2026-08-12"];
    deepPastDays = ["2026-04-05", "2026-04-04", "2026-04-03"];
    rows = [makeRow("2026-04-04", "sistic")];

    const body = (await (await get("?from=2026-04-03&to=2026-04-05")).json()) as {
      totalDays: number;
      runs: unknown[];
    };

    expect(body.totalDays).toBe(3);
    expect(body.runs).toHaveLength(1);
  });

  it("accepts a one-sided from with no to", async () => {
    days = ["2026-08-13", "2026-08-12", "2026-08-11"];
    rows = [makeRow("2026-08-12", "sistic")];

    await get("?from=2026-08-12");

    const probe = recorded.find((q) => q.columns.trim() === "started_at")!;
    expect(probe.gte).toContain("2026-08-12");
    expect(probe.lte).toBeUndefined();
  });

  it("accepts a one-sided to with no from", async () => {
    days = ["2026-08-13", "2026-08-12", "2026-08-11"];
    rows = [makeRow("2026-08-11", "sistic")];

    await get("?to=2026-08-11");

    const probe = recorded.find((q) => q.columns.trim() === "started_at")!;
    expect(probe.lte).toContain("2026-08-11");
    expect(probe.gte).toBeUndefined();
  });

  it("ignores a malformed bound instead of passing it to the DB", async () => {
    days = ["2026-08-13", "2026-08-12"];
    rows = [makeRow("2026-08-13", "sistic")];

    const res = await get("?from=2026-13-01&to=not-a-date");

    // Shape-valid-but-impossible dates and junk alike degrade to "all data"
    // rather than reaching PostgREST, where a bad timestamp fails the request.
    expect(res.status).toBe(200);
    const probe = recorded.find((q) => q.columns.trim() === "started_at")!;
    expect(probe.gte).toBeUndefined();
    expect(probe.lte).toBeUndefined();
  });

  it("drops an inverted range whole rather than querying an empty window", async () => {
    days = ["2026-08-13", "2026-08-12"];
    rows = [makeRow("2026-08-13", "sistic")];

    const body = (await (await get("?from=2026-08-13&to=2026-08-01")).json()) as {
      totalDays: number;
    };

    // from > to describes a window that cannot contain anything. Matching
    // `parseRangeParams` on the public side, the pair is discarded rather than
    // silently swapped — a swap would answer a question nobody asked.
    const probe = recorded.find((q) => q.columns.trim() === "started_at")!;
    expect(probe.gte).toBeUndefined();
    expect(probe.lte).toBeUndefined();
    expect(body.totalDays).toBe(2);
  });

  it("flags when the day scan hit its row budget, so 'oldest' isn't implied", async () => {
    // The probe stops at DAY_SCAN_ROWS rows. Verified on production: with no
    // filter that is 44 days (to 2026-07-01) out of history reaching April, and
    // even `from=2026-06-01` still bottoms out at 07-01 because the budget fills
    // before June. The last day in the list is then NOT the oldest day that
    // matches — the client has to be able to say so instead of implying it
    // reached the end.
    days = Array.from({ length: 900 }, (_, i) =>
      new Date(Date.UTC(2026, 7, 13 - i)).toISOString().slice(0, 10),
    );
    rows = [];

    const body = (await (await get()).json()) as { scanTruncated: boolean };

    expect(body.scanTruncated).toBe(true);
  });

  it("does not flag truncation when the scan fit inside the budget", async () => {
    days = ["2026-08-13", "2026-08-12"];
    rows = [makeRow("2026-08-13", "sistic")];

    const body = (await (await get()).json()) as { scanTruncated: boolean };

    expect(body.scanTruncated).toBe(false);
  });

  it("still applies the day-window paging inside a filter", async () => {
    days = ["2026-08-13", "2026-08-12", "2026-08-11", "2026-08-10", "2026-08-09", "2026-08-08"];
    rows = [makeRow("2026-08-09", "sistic")];

    await get("?from=2026-08-08&to=2026-08-13&page=1&pageSize=3");

    const rowRead = recorded.find((q) => q.columns.includes("extraction_report"))!;
    // Page 1 of the FILTERED day list — the filter and the pager compose rather
    // than one overriding the other.
    expect(rowRead.gte).toContain("2026-08-08");
    expect(rowRead.lte).toContain("2026-08-10");
  });

  it("gates the filtered read on requireAdmin too", async () => {
    const { requireAdmin } = await import("@/lib/admin/require-admin");
    vi.mocked(requireAdmin).mockResolvedValueOnce({
      ok: false,
      response: new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
    });

    const res = await get();

    expect(res.status).toBe(401);
    expect(recorded).toHaveLength(0);
  });
});
