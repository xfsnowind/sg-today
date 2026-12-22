/**
 * getZeroStreaks must PAGE its read of `scraper_runs` (#85).
 *
 * PostgREST clamps every response at `db-max-rows` (1000). 15 sources x 90 days
 * is 1,350 rows, so one unpaged read kept only the newest ~66 days. The days
 * past the cut looked like "no run", which the streak walk skips, so a source
 * dry for 80 days was reported as dry for 67.
 *
 * The fake below behaves like PostgREST over Postgres: it clamps each response
 * at `maxRows`, returns `count` only when asked for it, and gives no stable
 * order to rows whose sort keys tie. All 15 sources start in the same
 * `Promise.allSettled`, so their `started_at` values tie in production too.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

interface RunRow {
  id: string;
  source: string;
  started_at: string;
  events_found: number;
  status: string;
}

const server = vi.hoisted(() => ({
  rows: [] as RunRow[],
  maxRows: 1000,
  failOnRequest: -1,
  failMessage: "statement timeout",
  failStatus: 500,
  throwOnRequest: -1,
  requests: 0,
}));

function query() {
  let wantCount = false;
  let since = -Infinity;
  const orders: Array<{ col: keyof RunRow; ascending: boolean }> = [];

  const respond = (from: number, to: number) => {
    const request = server.requests++;
    if (request === server.failOnRequest) {
      return Promise.resolve({
        data: null,
        error: { message: server.failMessage },
        count: null,
        status: server.failStatus,
      });
    }
    if (request === server.throwOnRequest) return Promise.reject(new TypeError("fetch failed"));
    // Postgres orders tied rows however the plan happens to, and the plan can
    // change with OFFSET/LIMIT. Model that by flipping the tie order per request.
    const tieDirection = request % 2 === 0 ? 1 : -1;
    const matched = server.rows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => Date.parse(row.started_at) >= since)
      .sort((a, b) => {
        for (const { col, ascending } of orders) {
          if (a.row[col] !== b.row[col]) {
            return (a.row[col] < b.row[col] ? -1 : 1) * (ascending ? 1 : -1);
          }
        }
        return (a.index - b.index) * tieDirection;
      })
      .map(({ row }) => row);
    const data = matched.slice(from, Math.min(to + 1, from + server.maxRows));
    return Promise.resolve({ data, error: null, count: wantCount ? matched.length : null });
  };

  const builder = {
    select(_columns: string, opts?: { count?: string }) {
      wantCount = opts?.count === "exact";
      return builder;
    },
    gte(_col: string, value: string) {
      since = Date.parse(value);
      return builder;
    },
    order(col: keyof RunRow, opts?: { ascending?: boolean }) {
      orders.push({ col, ascending: opts?.ascending ?? true });
      return builder;
    },
    range: (from: number, to: number) => respond(from, to),
    // Thenable on purpose: the old read awaited the builder with no .range().
    // oxlint-disable-next-line no-thenable
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      respond(0, Number.MAX_SAFE_INTEGER).then(resolve, reject),
  };
  return builder;
}

vi.mock("../../src/lib/supabase.js", () => ({ supabase: { from: () => query() } }));

import { getZeroStreaks } from "../../src/lib/zero-streaks.js";

const SOURCES = [
  "eventbrite",
  "sistic",
  "onepa",
  "luma",
  "visitsg",
  "gbtb",
  "natgallery",
  "sentosa",
  "nparks",
  "sportshub",
  "esplanade",
  "nlb",
  "mandai",
  "activesg",
  "meetup",
];
const NOW = Date.parse("2026-12-20T03:00:00Z"); // 11:00 SGT

/** One run per source per day for `days` days, every source started at 03:00 SGT. */
function dailyRuns(days: number, found: (source: string) => number): RunRow[] {
  const rows: RunRow[] = [];
  for (let d = 0; d < days; d++) {
    const sgtDay = new Date(Date.UTC(2026, 11, 20) - d * 86_400_000).toISOString().slice(0, 10);
    const startedAt = new Date(`${sgtDay}T03:00:00+08:00`).toISOString();
    for (const source of SOURCES) {
      rows.push({
        id: `${sgtDay}-${source}`,
        source,
        started_at: startedAt,
        events_found: found(source),
        status: "success",
      });
    }
  }
  return rows;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  server.maxRows = 1000;
  server.failOnRequest = -1;
  server.failMessage = "statement timeout";
  server.failStatus = 500;
  server.throwOnRequest = -1;
  server.requests = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("getZeroStreaks over a server that clamps each response", () => {
  it("counts all 80 dry days, not only the days inside the first 1000 rows", async () => {
    server.rows = dailyRuns(80, (s) => (s === "sportshub" ? 0 : 10));

    expect(await getZeroStreaks()).toEqual({ streaks: { sportshub: 80 } });
  });

  it("counts every day when the server clamps below the page size it was asked for", async () => {
    server.maxRows = 400;
    server.rows = dailyRuns(80, (s) => (s === "sportshub" ? 0 : 10));

    expect(await getZeroStreaks()).toEqual({ streaks: { sportshub: 80 } });
  });

  it("keeps every source's run when a page boundary splits runs with the same started_at", async () => {
    server.rows = dailyRuns(80, () => 0);

    const { streaks } = await getZeroStreaks();

    expect(streaks).toEqual(Object.fromEntries(SOURCES.map((s) => [s, 80])));
  });

  // #238: a failed read used to return `{}`, which is also the answer when no
  // source is dry, so the digest called an 80-day outage a quiet day.
  it("reports the failed read and no streaks, not a short one, when a later page fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    server.failOnRequest = 1;
    server.rows = dailyRuns(80, (s) => (s === "sportshub" ? 0 : 10));

    expect(await getZeroStreaks()).toEqual({ streaks: {}, readError: "statement timeout" });
    expect(warn).toHaveBeenCalled();
  });

  // postgrest-js turns a non-OK response with an empty body (a gateway 502/504)
  // into `{ message: "" }`; an empty error read as no error in the digest.
  it("names the HTTP status when the failed read has an empty message", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    server.failOnRequest = 0;
    server.failMessage = "";
    server.failStatus = 504;
    server.rows = dailyRuns(80, (s) => (s === "sportshub" ? 0 : 10));

    expect(await getZeroStreaks()).toEqual({ streaks: {}, readError: "HTTP 504" });
  });

  it("reports the error when the read throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    server.throwOnRequest = 0;
    server.rows = dailyRuns(80, (s) => (s === "sportshub" ? 0 : 10));

    expect(await getZeroStreaks()).toEqual({ streaks: {}, readError: "TypeError: fetch failed" });
  });
});
