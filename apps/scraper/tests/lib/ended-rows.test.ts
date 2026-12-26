/**
 * Which rows a detail-page scraper may skip because the event is over.
 *
 * Why this exists (esplanade, found 2026-12-06). The scraper read the first
 * 200 of the sitemap's 1,164 current-year-or-later event URLs. The sitemap
 * lists the plain `/whats-on/2026/` pages first (alphabetically, most of them
 * past), so every `/whats-on/2027/` page and all 933 festival-and-series pages
 * fell past the cap: the festival rows were last written 2026-09-27, and only
 * 6 esplanade rows were still live in December. The budget went on re-reading
 * shows that had already closed.
 *
 * Skipping a row that ended is what frees that budget. Two guards keep the skip
 * from freezing a row forever:
 *   - a grace period, so an event that ended yesterday is still re-read once;
 *   - a re-check window on `updated_at`, so an ended row is re-read every
 *     RECHECK_DAYS anyway. A date we parsed wrong (esplanade has history: five
 *     rules once read US M/D as D/M) would otherwise put a December show in
 *     March and stop us ever looking again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

type Call = { op: string; args: unknown[] };
let calls: Call[] = [];
let pages: Array<Array<{ source_id: string }>> = [];
let total: number | null = 0;
let dbError: { message: string } | null = null;
let fromThrows = false;

vi.mock("../../src/lib/store/supabase.js", () => {
  const builder: Record<string, unknown> = {};
  for (const op of ["select", "eq", "or", "gte", "order", "range"]) {
    builder[op] = (...args: unknown[]) => {
      calls.push({ op, args });
      if (op === "range") {
        const page = pages.shift() ?? [];
        return Promise.resolve({
          data: dbError ? null : page,
          count: dbError ? null : total,
          error: dbError,
        });
      }
      return builder;
    };
  }
  // loadUnendedRowIds' query: `.in(...).or(...)` is awaited without `.range()`.
  builder.in = (...args: unknown[]) => {
    calls.push({ op: "in", args });
    return {
      or: (...orArgs: unknown[]) => {
        calls.push({ op: "or", args: orArgs });
        return Promise.resolve({ data: dbError ? null : (pages.shift() ?? []), error: dbError });
      },
    };
  };
  return {
    supabase: {
      from: (table: string) => {
        calls.push({ op: "from", args: [table] });
        if (fromThrows) throw new TypeError("supabase.from is not a function");
        return builder;
      },
    },
  };
});

import { hasEndedPastGrace, ENDED_GRACE_DAYS } from "../../src/lib/store/ended-grace.js";
import {
  loadEndedRowIds,
  loadUnendedRowIds,
  RECHECK_DAYS,
} from "../../src/lib/store/ended-rows.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { renderHealthDigest } from "./render-digest.js";

const NOW = new Date("2026-12-06T03:00:00.000Z");
const DAY = 86_400_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  calls = [];
  pages = [];
  total = 0;
  dbError = null;
  fromThrows = false;
  resetStructureWarnings();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("loadEndedRowIds", () => {
  it("returns the source ids of rows the query selects", async () => {
    pages = [[{ source_id: "2026-a" }, { source_id: "2026-b" }]];
    total = 2;
    const ids = await loadEndedRowIds("esplanade");
    expect([...ids].sort()).toEqual(["2026-a", "2026-b"]);
  });

  it("filters in the QUERY: this source, ended before the grace cut-off, re-checked recently", async () => {
    pages = [[]];
    await loadEndedRowIds("esplanade");

    const endedBefore = new Date(NOW.getTime() - ENDED_GRACE_DAYS * DAY).toISOString();
    const checkedSince = new Date(NOW.getTime() - RECHECK_DAYS * DAY).toISOString();
    expect(calls.find((c) => c.op === "from")?.args).toEqual(["events"]);
    expect(calls).toContainEqual({ op: "eq", args: ["source", "esplanade"] });
    // A row with no end_time ended when it started.
    expect(calls).toContainEqual({
      op: "or",
      args: [`end_time.lt.${endedBefore},and(end_time.is.null,start_time.lt.${endedBefore})`],
    });
    expect(calls).toContainEqual({ op: "gte", args: ["updated_at", checkedSince] });
  });

  it("keeps the guards meaningful: a grace of days, a re-check within weeks", () => {
    expect(ENDED_GRACE_DAYS).toBeGreaterThanOrEqual(1);
    expect(RECHECK_DAYS).toBeGreaterThan(ENDED_GRACE_DAYS);
    expect(RECHECK_DAYS).toBeLessThanOrEqual(60);
  });

  it("pages by rows received until the count is reached", async () => {
    const big = Array.from({ length: 1000 }, (_, i) => ({ source_id: `p0-${i}` }));
    pages = [big, [{ source_id: "p1-0" }]];
    total = 1001;
    const ids = await loadEndedRowIds("esplanade");
    expect(ids.size).toBe(1001);
    const ranges = calls.filter((c) => c.op === "range").map((c) => c.args);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  // Best-effort, the `loadKnownOnSaleIds` contract: the skip only SAVES
  // requests, so a failed read degrades to "know nothing" (fetch everything,
  // bounded by the caller's budget) — logged, never swallowed.
  // natgallery stores a long-running exhibition with no end_time: its start is
  // months past and it is still on (Lai Foong Moi, 2026-12-24).
  it("knownEndOnly leaves out a row with no end_time", async () => {
    pages = [[{ source_id: "a" }]];
    total = 1;
    await loadEndedRowIds("natgallery", { knownEndOnly: true });
    const or = calls.find((c) => c.op === "or");
    expect(or?.args[0]).toMatch(/^end_time\.lt\.[^,]+$/);
  });

  // "16, 23 & 30 Jan" is stored with the end of 16 Jan. From 24 Jan its page
  // would not be read for up to 30 days, with a session still to come.
  it("knownEndOnly leaves out a recurring row, whose end_time is one session's", async () => {
    pages = [[], []];
    await loadEndedRowIds("natgallery", { knownEndOnly: true });
    expect(calls).toContainEqual({ op: "eq", args: ["is_recurring", false] });
    calls.length = 0;
    await loadEndedRowIds("esplanade");
    expect(calls.some((c) => c.op === "eq" && c.args[0] === "is_recurring")).toBe(false);
  });

  it("a DB error returns an empty set and logs it", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    dbError = { message: "connection reset" };
    const ids = await loadEndedRowIds("esplanade");
    expect(ids.size).toBe(0);
    expect(err.mock.calls.some((c) => String(c.join(" ")).includes("connection reset"))).toBe(true);
  });

  // Esplanade's truncation line used to be the only trace of a failing read;
  // natgallery has no budget, so it would have had none.
  it("a DB error reaches the digest as a database failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    drainStructureWarnings();
    dbError = { message: "connection reset" };
    await loadEndedRowIds("natgallery");
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        source: "natgallery",
        kind: "database",
        sample: "connection reset",
      }),
    ]);
  });

  it("a thrown client error returns an empty set and logs it", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    fromThrows = true;
    const ids = await loadEndedRowIds("esplanade");
    expect(ids.size).toBe(0);
    expect(err).toHaveBeenCalled();
  });
});

/**
 * The same "ended" test `loadEndedRowIds` runs in SQL, for an event already in
 * memory. upsert uses it to keep DeepSeek off events nobody can see: on
 * 2026-12-07 the first esplanade run after the cap lift sent 21 recurring rows
 * through the occurrence backstop and 17 had ended (BURP closed in February) —
 * 33k of the day's 129k tokens, for schedules the Past archive never shows.
 */
describe("hasEndedPastGrace", () => {
  const iso = (offsetDays: number) => new Date(NOW.getTime() + offsetDays * DAY).toISOString();

  it("an event that ended more than ENDED_GRACE_DAYS ago has ended", () => {
    expect(
      hasEndedPastGrace({ start_time: iso(-40), end_time: iso(-(ENDED_GRACE_DAYS + 1)) }),
    ).toBe(true);
  });

  it("an event inside the grace window has not, so a late schedule change is still caught", () => {
    expect(
      hasEndedPastGrace({ start_time: iso(-40), end_time: iso(-(ENDED_GRACE_DAYS - 1)) }),
    ).toBe(false);
  });

  it("the boundary is strict, like the query's lt", () => {
    expect(hasEndedPastGrace({ start_time: iso(-40), end_time: iso(-ENDED_GRACE_DAYS) })).toBe(
      false,
    );
  });

  it("a long run that started long ago but ends in the future has not ended", () => {
    expect(hasEndedPastGrace({ start_time: iso(-200), end_time: iso(30) })).toBe(false);
  });

  it("with no end_time, start_time decides (the query's fallback)", () => {
    expect(hasEndedPastGrace({ start_time: iso(-(ENDED_GRACE_DAYS + 1)) })).toBe(true);
    expect(hasEndedPastGrace({ start_time: iso(-(ENDED_GRACE_DAYS + 1)), end_time: null })).toBe(
      true,
    );
    expect(hasEndedPastGrace({ start_time: iso(2), end_time: null })).toBe(false);
  });

  it("reads the offset in the string, not the host zone", () => {
    // 2026-11-28 23:30 SGT is 15:30Z — 7d11h30m before NOW, so past the grace.
    expect(hasEndedPastGrace({ start_time: "2026-11-28T23:30:00+08:00" })).toBe(true);
    // 2026-11-29 20:00 SGT is 12:00Z — 6d15h before NOW, still inside it.
    expect(hasEndedPastGrace({ start_time: "2026-11-29T20:00:00+08:00" })).toBe(false);
  });

  it("an unreadable or missing time is not ended: the caller keeps its old behaviour", () => {
    expect(hasEndedPastGrace({ start_time: "not a date" })).toBe(false);
    expect(hasEndedPastGrace({ start_time: "" })).toBe(false);
    expect(hasEndedPastGrace({ start_time: iso(-60), end_time: "garbage" })).toBe(false);
  });

  it("takes an explicit now", () => {
    const end = iso(-(ENDED_GRACE_DAYS + 1));
    expect(
      hasEndedPastGrace({ start_time: iso(-40), end_time: end }, NOW.getTime() - 5 * DAY),
    ).toBe(false);
  });
});

/**
 * #127 — SISTIC drops a listing entry once its end_time passes, so an entry
 * whose run moved into the past (a shortened run, or a parse fix that pulls a
 * wrong future end back) never reached its stored row, which kept its old
 * future end_time and stayed on the site as ongoing. The scraper asks which of
 * its ended entries still have a row the site shows, and writes only those.
 */
describe("loadUnendedRowIds", () => {
  it("returns the ids whose stored row the query selects", async () => {
    pages = [[{ source_id: "shortened-run" }]];
    const ids = await loadUnendedRowIds("sistic", ["shortened-run", "long-gone"]);
    expect([...ids]).toEqual(["shortened-run"]);
  });

  it("filters in the QUERY: this source, these ids, a row the site still lists", async () => {
    pages = [[]];
    await loadUnendedRowIds("sistic", ["a", "b"]);

    // The last midnight, not the clock: an event without a time is on all day (#182).
    const midnight = "2026-12-05T16:00:00.000Z";
    expect(calls.find((c) => c.op === "from")?.args).toEqual(["events"]);
    expect(calls).toContainEqual({ op: "eq", args: ["source", "sistic"] });
    expect(calls).toContainEqual({ op: "in", args: ["source_id", ["a", "b"]] });
    // getEvents' window of today: an end since that midnight, or a start without an end.
    expect(calls).toContainEqual({
      op: "or",
      args: [`end_time.gte.${midnight},and(end_time.is.null,start_time.gte.${midnight})`],
    });
  });

  it("reads the ids in chunks, so the GET URL stays short", async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `id-${i}`);
    pages = [[{ source_id: "id-0" }], [{ source_id: "id-60" }], [{ source_id: "id-110" }]];
    const live = await loadUnendedRowIds("sistic", ids);
    expect([...live].sort()).toEqual(["id-0", "id-110", "id-60"]);
    const chunks = calls.filter((c) => c.op === "in").map((c) => (c.args[1] as string[]).length);
    expect(chunks).toEqual([50, 50, 20]);
  });

  it("no ids, no query", async () => {
    const ids = await loadUnendedRowIds("sistic", []);
    expect(ids.size).toBe(0);
    expect(calls).toEqual([]);
  });

  // A failed read leaves the scraper where it was before #127: ended entries
  // are not written this run. Nothing else would notice, so the digest has to
  // carry it (CLAUDE.md "never silent", rule 2): a console line reaches nobody.
  it("a DB error returns an empty set and puts the failure in the digest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    dbError = { message: "connection reset" };
    const ids = await loadUnendedRowIds("sistic", ["a", "b"]);
    expect(ids.size).toBe(0);
    const [warning, ...rest] = drainStructureWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ source: "sistic" });
    expect(warning.detail).toContain("2 ended entries");
    expect(warning.sample).toContain("connection reset");
  });

  // An id the caller must not write while its row is unknown (a listing entry
  // whose date could not be read) counts as shown when nobody could look.
  it("a DB error returns the ids the caller wants treated as still shown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    dbError = { message: "connection reset" };
    const ids = await loadUnendedRowIds("sistic", ["a", "b"], ["b"]);
    expect([...ids]).toEqual(["b"]);
    drainStructureWarnings();
  });

  // #248 review: filed as a parser break, the digest told the operator to
  // re-read the page and update the selectors for a failed Supabase read.
  it("a DB error renders in the digest as a database failure that points at Supabase", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    dbError = { message: "connection reset" };
    await loadUnendedRowIds("sistic", ["a", "b"]);

    const { text } = await renderHealthDigest({
      structureWarnings: drainStructureWarnings(),
    });

    expect(text).toContain("Health:   ⛔ database step failed: sistic");
    expect(text).toContain(
      "  - sistic: a database step failed (stored-row read failed — 2 ended entries not " +
        'checked, so a stale future end_time may stay live). Saw "connection reset".',
    );
    expect(text).toContain("Check Supabase");
    expect(text).toContain("Database step failed");
    expect(text).not.toContain("Parser structure changed");
    expect(text).not.toContain("parser could not read it");
    expect(text).not.toMatch(/selector/i);
  });

  it("a thrown client error returns an empty set and puts the failure in the digest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fromThrows = true;
    const ids = await loadUnendedRowIds("sistic", ["a"]);
    expect(ids.size).toBe(0);
    const warnings = drainStructureWarnings();
    expect(warnings).toHaveLength(1);
    expect(warnings[0].sample).toContain("supabase.from is not a function");
  });
});
