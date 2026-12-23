/**
 * getZeroStreaks must PAGE its read of `scraper_runs` (#85).
 *
 * PostgREST clamps every response at `db-max-rows` (1000). 15 sources x 90 days
 * is 1,350 rows, so one unpaged read kept only the newest ~66 days. The days
 * past the cut looked like "no run", which the streak walk skips, so a source
 * dry for 80 days was reported as dry for 67.
 *
 * The shared fake (`tests/helpers/supabase-fake.ts`) behaves like PostgREST
 * over Postgres: it clamps each response at `maxRows`, returns `count` only
 * when asked for it, and, with `unstableTies`, gives no stable order to rows
 * whose sort keys tie. All 15 sources start in the same `Promise.allSettled`,
 * so their `started_at` values tie in production too. It also answers a read
 * awaited with no `.range()`, which is how the old read went out.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

interface RunRow {
  id: string;
  source: string;
  started_at: string;
  events_found: number;
  status: string;
}

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({ unstableTies: true });
});

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { getZeroStreaks } from "../../src/lib/health/zero-streaks.js";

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
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("getZeroStreaks over a server that clamps each response", () => {
  it("counts all 80 dry days, not only the days inside the first 1000 rows", async () => {
    db.reset({ scraper_runs: dailyRuns(80, (s) => (s === "sportshub" ? 0 : 10)) });

    expect(await getZeroStreaks()).toEqual({ streaks: { sportshub: 80 } });
  });

  it("counts every day when the server clamps below the page size it was asked for", async () => {
    db.reset({ scraper_runs: dailyRuns(80, (s) => (s === "sportshub" ? 0 : 10)) });
    db.maxRows = 400;

    expect(await getZeroStreaks()).toEqual({ streaks: { sportshub: 80 } });
  });

  it("keeps every source's run when a page boundary splits runs with the same started_at", async () => {
    db.reset({ scraper_runs: dailyRuns(80, () => 0) });

    const { streaks } = await getZeroStreaks();

    expect(streaks).toEqual(Object.fromEntries(SOURCES.map((s) => [s, 80])));
  });

  // #238: a failed read used to return `{}`, which is also the answer when no
  // source is dry, so the digest called an 80-day outage a quiet day.
  it("reports the failed read and no streaks, not a short one, when a later page fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    db.reset({ scraper_runs: dailyRuns(80, (s) => (s === "sportshub" ? 0 : 10)) });
    db.fault = (r) => (r.n === 2 ? { error: { message: "statement timeout" } } : undefined);

    expect(await getZeroStreaks()).toEqual({ streaks: {}, readError: "statement timeout" });
    expect(warn).toHaveBeenCalled();
  });

  // postgrest-js turns a non-OK response with an empty body (a gateway 502/504)
  // into `{ message: "" }`; an empty error read as no error in the digest.
  it("names the HTTP status when the failed read has an empty message", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    db.reset({ scraper_runs: dailyRuns(80, (s) => (s === "sportshub" ? 0 : 10)) });
    db.fault = (r) => (r.n === 1 ? { error: { message: "" }, status: 504 } : undefined);

    expect(await getZeroStreaks()).toEqual({ streaks: {}, readError: "HTTP 504" });
  });

  it("reports the error when the read throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    db.reset({ scraper_runs: dailyRuns(80, (s) => (s === "sportshub" ? 0 : 10)) });
    db.fault = (r) => (r.n === 1 ? { reject: new TypeError("fetch failed") } : undefined);

    expect(await getZeroStreaks()).toEqual({ streaks: {}, readError: "TypeError: fetch failed" });
  });
});
