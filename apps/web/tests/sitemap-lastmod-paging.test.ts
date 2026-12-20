import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";

/**
 * #105: the sitemap read active events once with `.limit(5000)`, but PostgREST
 * clamps every response at db-max-rows = 1000 (supabase/config.toml). With
 * 24,837 active rows (2026-12-20) only the 1,000 most recently updated reached
 * the per-cell loop, so a cell whose newest row ranked lower fell back to the
 * global newest timestamp.
 *
 * The mock is a small PostgREST: it applies eq/gte/lt filters and order, and
 * clamps any .limit()/.range() to DB_MAX_ROWS.
 */
const DB_MAX_ROWS = 1000;

type Row = { status: string; category: string[]; start_time: string; updated_at: string };

const NEWEST = "2026-12-16T03:30:00.000Z";
const NEWER = "2026-12-16T03:00:00.000Z";
const OLDER = "2026-12-15T03:00:00.000Z";

// 1,000 today/music rows updated recently, then ONE row, updated a day earlier,
// that is the only row in next-week/tech. Sorted by updated_at desc it is row
// 1,001, so a single clamped read never sees it. The newest row of all is an
// exhibition that started last month: outside every date bucket, but it still
// dates the home page.
const ROWS: Row[] = [
  ...Array.from({ length: 1000 }, () => ({
    status: "active",
    category: ["music"],
    start_time: "2026-12-16T10:00:00.000Z",
    updated_at: NEWER,
  })),
  {
    status: "active",
    category: ["tech"],
    start_time: "2026-12-25T10:00:00.000Z",
    updated_at: OLDER,
  },
  {
    status: "active",
    category: ["arts"],
    start_time: "2026-11-10T02:00:00.000Z",
    updated_at: NEWEST,
  },
];

// Set by a test to make one query fail the way supabase-js does: data null,
// error set. `pageFrom` fails the paged read at that offset; `oneRow` fails the
// global-newest query.
const fail = vi.hoisted(() => ({ pageFrom: null as number | null, oneRow: false }));

vi.mock("@/lib/supabase-server", () => {
  function query() {
    const filters: Array<(r: Row) => boolean> = [];
    const sorts: Array<{ col: keyof Row; asc: boolean }> = [];
    const run = (from: number, to: number) => {
      const rows = ROWS.filter((r) => filters.every((f) => f(r)));
      rows.sort((a, b) => {
        for (const { col, asc } of sorts) {
          const c = String(a[col]).localeCompare(String(b[col]));
          if (c !== 0) return asc ? c : -c;
        }
        return 0;
      });
      return Promise.resolve({
        data: rows.slice(from, Math.min(to + 1, from + DB_MAX_ROWS)),
        count: rows.length,
        error: null,
      });
    };
    const chain = {
      select: () => chain,
      eq: (col: keyof Row, v: string) => (filters.push((r) => r[col] === v), chain),
      gte: (col: keyof Row, v: string) => (
        filters.push((r) => Date.parse(String(r[col])) >= Date.parse(v)), chain
      ),
      lt: (col: keyof Row, v: string) => (
        filters.push((r) => Date.parse(String(r[col])) < Date.parse(v)), chain
      ),
      order: (col: keyof Row, opts?: { ascending?: boolean }) => (
        sorts.push({ col, asc: opts?.ascending !== false }), chain
      ),
      limit: (n: number) =>
        fail.oneRow
          ? Promise.resolve({ data: null, count: null, error: { message: "boom" } })
          : run(0, n - 1),
      range: (from: number, to: number) =>
        from === fail.pageFrom
          ? Promise.resolve({ data: null, count: null, error: { message: "boom" } })
          : run(from, to),
    };
    return chain;
  }
  return { getServerSupabase: () => ({ from: () => query() }) };
});

import sitemap from "@/app/sitemap";

const REQUEST_TIME_ISO = "2026-12-16T04:00:00.000Z";

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(REQUEST_TIME_ISO)); // Wed 12:00 SGT
});
afterAll(() => {
  vi.useRealTimers();
});
afterEach(() => {
  fail.pageFrom = null;
  fail.oneRow = false;
});

function lastmod(entries: Awaited<ReturnType<typeof sitemap>>, url: string): string {
  const entry = entries.find((e) => e.url === url);
  expect(entry, url).toBeDefined();
  return (entry!.lastModified as Date).toISOString();
}

describe("sitemap lastmod reads past the 1,000-row clamp (#105)", () => {
  it("dates next-week/tech by its own row, not by the global newest", async () => {
    const entries = await sitemap();
    expect(lastmod(entries, "https://sgtoday.sg/events/next-week/tech")).toBe(OLDER);
    expect(lastmod(entries, "https://sgtoday.sg/events/next-week")).toBe(OLDER);
  });

  it("dates the bucketed cells by their own rows", async () => {
    const entries = await sitemap();
    expect(lastmod(entries, "https://sgtoday.sg/events/today/music")).toBe(NEWER);
  });

  it("keeps the home page on the newest active row, even one outside the buckets", async () => {
    const entries = await sitemap();
    expect(lastmod(entries, "https://sgtoday.sg")).toBe(NEWEST);
    expect(lastmod(entries, "https://sgtoday.sg/events/weekend/tech")).toBe(NEWEST);
  });
});

// A failed page must not pass as a short last page: that returned the rows read
// so far as complete, and the cells they missed took the global lastmod (#105's
// symptom). Every entry falls back to request time instead, as when Supabase is
// unreachable.
describe("sitemap lastmod when a read fails", () => {
  it("drops a partial page walk when page 2 errors", async () => {
    fail.pageFrom = DB_MAX_ROWS;
    const entries = await sitemap();
    expect(lastmod(entries, "https://sgtoday.sg/events/today/music")).toBe(REQUEST_TIME_ISO);
    expect(lastmod(entries, "https://sgtoday.sg/events/next-week/tech")).toBe(REQUEST_TIME_ISO);
    expect(lastmod(entries, "https://sgtoday.sg")).toBe(REQUEST_TIME_ISO);
  });

  it("falls back the same way when the global-newest query errors", async () => {
    fail.oneRow = true;
    const entries = await sitemap();
    expect(lastmod(entries, "https://sgtoday.sg/events/today/music")).toBe(REQUEST_TIME_ISO);
    expect(lastmod(entries, "https://sgtoday.sg")).toBe(REQUEST_TIME_ISO);
  });
});
