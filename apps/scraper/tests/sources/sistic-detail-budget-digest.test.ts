/**
 * The SISTIC detail-fetch budget is a ceiling that reports success: past it,
 * events keep their listing time and the run still says "ok". So hitting it
 * must reach the digest email, not just stdout (CLAUDE.md: scraper failures
 * must never be silent).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: {
      events: {
        unique: [["source", "source_id"]],
        children: { event_occurrences: "event_id" },
      },
    },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));

import {
  enrichWithDetailTimes,
  MAX_DETAIL_FETCHES,
  scrapeSistic,
} from "../../src/sources/sistic.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { renderHealthDigest } from "../lib/render-digest.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetStructureWarnings();
});

/** Midnight on 6 Apr SGT: the listing gave no time, so the row wants a detail fetch. */
const NO_TIME = "2026-04-05T16:00:00.000Z";
/** The listing gave the time, so the row needs no detail fetch for it. */
const TIMED = "2026-04-06T19:30:00+08:00";

/** One listing row per start time, in listing order, with ids `e0`, `e1`, ... */
function listingRows(starts: string[]) {
  const inserts = starts.map((start_time, i) => ({
    title: `Event ${i}`,
    start_time,
    category: ["music"],
    is_free: false,
    source: "sistic",
    source_id: `e${i}`,
  }));
  return { inserts, aliasMap: new Map(inserts.map((e, i) => [e.source_id, i])) };
}

const midnightRows = (n: number) => listingRows(Array<string>(n).fill(NO_TIME));

/** Every detail request answers with an 8pm show on the listing's day. */
function stubDetail() {
  const detail = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ event_date: "Mon, 6 Apr 2026, 8pm" }),
  });
  vi.stubGlobal("fetch", detail);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  return detail;
}
const FROM_DETAIL = "2026-04-06T20:00:00+08:00";

const renderRecorded = () =>
  renderHealthDigest({
    expectedEmptySources: ["activesg"],
    structureWarnings: drainStructureWarnings(),
  });

describe("SISTIC detail budget", () => {
  it("puts the skipped count in the digest and escalates its subject", async () => {
    const detail = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });
    vi.stubGlobal("fetch", detail);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    drainStructureWarnings();

    const { inserts, aliasMap } = midnightRows(MAX_DETAIL_FETCHES + 7);
    await enrichWithDetailTimes(inserts as never, aliasMap);

    expect(detail).toHaveBeenCalledTimes(MAX_DETAIL_FETCHES);
    const { subject, text } = await renderHealthDigest({
      structureWarnings: drainStructureWarnings(),
    });
    expect(text).toContain(
      `  - sistic: detail budget exhausted at ${MAX_DETAIL_FETCHES} — 7 events skipped this run\n` +
        "      expected: detailFetchBudget\n" +
        "      at: https://cms.sistic.com.sg/sistic/docroot/api/event-detail",
    );
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  // Our own cap stopped the read; the detail pages parsed fine. Filed as a
  // parser break, the digest sent the operator to the selectors (#340).
  it("tells the operator to raise the cap, not to fix the parser", async () => {
    stubDetail();
    const { inserts, aliasMap } = midnightRows(MAX_DETAIL_FETCHES + 7);
    await enrichWithDetailTimes(inserts as never, aliasMap);

    const { subject, text } = await renderRecorded();
    expect(text).toContain("Health:   ⛔ listing truncated by our fetch budget: sistic");
    expect(text).toContain(
      "⛔ Needs action (1):\n" +
        "  - sistic: our own fetch cap stopped the read early " +
        `(detail budget exhausted at ${MAX_DETAIL_FETCHES} — 7 events skipped this run).\n` +
        "    → Raise the cap or narrow the candidates.\n",
    );
    expect(text).toContain("Listing truncated");
    expect(text).not.toContain("Parser structure changed");
    expect(text).not.toContain("UPDATE the selectors");
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  // A row past the cap that wants no fetch lost nothing (#341).
  it("raises no alarm when every row that wanted a detail got one", async () => {
    const detail = stubDetail();
    const { inserts, aliasMap } = listingRows([
      ...Array<string>(MAX_DETAIL_FETCHES).fill(NO_TIME),
      ...Array<string>(5).fill(TIMED),
    ]);
    await enrichWithDetailTimes(inserts as never, aliasMap);

    expect(detail).toHaveBeenCalledTimes(MAX_DETAIL_FETCHES);
    expect(new Set(inserts.slice(0, MAX_DETAIL_FETCHES).map((e) => e.start_time))).toEqual(
      new Set([FROM_DETAIL]),
    );
    expect(inserts.slice(MAX_DETAIL_FETCHES).map((e) => e.start_time)).toEqual(
      Array(5).fill(TIMED),
    );
    const { subject, text } = await renderRecorded();
    expect(text).not.toContain("sistic");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it("counts only the rows past the cap that wanted a detail, for a start or a release time", async () => {
    const detail = stubDetail();
    const { inserts, aliasMap } = listingRows([
      ...Array<string>(MAX_DETAIL_FETCHES).fill(NO_TIME),
      ...Array<string>(5).fill(TIMED), // release time stored: nothing to fetch
      ...Array<string>(3).fill(NO_TIME),
      ...Array<string>(2).fill(TIMED), // release time never captured
    ]);
    const releaseKnown = new Set(inserts.slice(0, MAX_DETAIL_FETCHES + 8).map((e) => e.source_id));
    await enrichWithDetailTimes(inserts as never, aliasMap, undefined, undefined, releaseKnown);

    expect(detail).toHaveBeenCalledTimes(MAX_DETAIL_FETCHES);
    // The skipped rows are written with the listing's own time.
    expect(inserts.slice(MAX_DETAIL_FETCHES).map((e) => e.start_time)).toEqual([
      ...Array<string>(5).fill(TIMED),
      ...Array<string>(3).fill(NO_TIME),
      ...Array<string>(2).fill(TIMED),
    ]);
    const { subject, text } = await renderRecorded();
    expect(text).toContain(
      `detail budget exhausted at ${MAX_DETAIL_FETCHES} — 5 events skipped this run`,
    );
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  it("says nothing when every event fits the budget", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) }),
    );
    vi.spyOn(console, "log").mockImplementation(() => {});
    drainStructureWarnings();

    const { inserts, aliasMap } = midnightRows(3);
    await enrichWithDetailTimes(inserts as never, aliasMap);

    expect(drainStructureWarnings()).toEqual([]);
  });
});

describe("SISTIC detail loop", () => {
  // A failed request is only a missing time. An error in our own code must not
  // leave rows on their placeholder time under a run that says "success".
  it("fails the run on an error that is not a failed request", async () => {
    stubDetail();
    const { inserts, aliasMap } = midnightRows(3);
    const brokenSink = new Map();
    brokenSink.set = () => {
      throw new TypeError("a bug in the loop");
    };
    await expect(
      enrichWithDetailTimes(inserts as never, aliasMap, undefined, brokenSink),
    ).rejects.toThrow("a bug in the loop");
  });
});

describe("SISTIC detail budget over a whole scrape", () => {
  beforeEach(() => {
    db.reset();
    // The file's afterEach restores every mock, this one's answer included.
    vi.mocked(upsertEvents).mockResolvedValue({ created: 0, updated: 0 });
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    // Inside the listed run: scrapeSistic drops events that are over.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-09-03T12:00:00+08:00") });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  // 32 rows a page: the 40 pages the walk may read then hold more than the cap.
  const PER_PAGE = 32;
  const LISTED = 40 * PER_PAGE;

  /** A listing of Saturday shows, `e0` to `e1279`. Returns the detail urls requested. */
  function stubSaturdayShows(): string[] {
    const detailUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("event-detail")) {
          detailUrls.push(url);
          return {
            ok: true,
            status: 200,
            json: async () => ({ event_date_notes: "<p>Every Saturday, 2PM - 3PM</p>" }),
          };
        }
        const page = Number(new URL(url).searchParams.get("first") ?? 0) / 30;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            total_records: 1200,
            data: Array.from({ length: PER_PAGE }, (_, k) => ({
              alias: `e${page * PER_PAGE + k}`,
              title: `Saturday Show ${page * PER_PAGE + k}`,
              event_date: "Tue, 01 Sep - Wed, 30 Sep 2026",
              start_date: "Tue, 01 Sep 2026",
              end_date: "Wed, 30 Sep 2026",
              primary_genre: "Concerts",
            })),
          }),
        };
      }),
    );
    return detailUrls;
  }

  // The session-date step asked again, one by one, for every event the budget
  // had skipped, so the cap capped nothing for a listing of recurring runs (#447).
  it("fetches no detail page past the cap for session dates either", async () => {
    const detailUrls = stubSaturdayShows();

    await scrapeSistic();

    expect(detailUrls).toHaveLength(MAX_DETAIL_FETCHES);
    // Every event is still written. The ones past the cap get no session dates.
    const written = vi.mocked(upsertEvents).mock.calls.flatMap(([rows]) => rows);
    expect(written).toHaveLength(LISTED);
    expect(written.filter((e) => e.is_recurring)).toHaveLength(MAX_DETAIL_FETCHES);
    const { subject, text } = await renderRecorded();
    expect(text).toContain("⛔ Needs action (1):");
    expect(text).toContain(
      `detail budget exhausted at ${MAX_DETAIL_FETCHES} — ` +
        `${LISTED - MAX_DETAIL_FETCHES} events skipped this run`,
    );
    expect(subject).toContain("⛔ ACTION REQUIRED");
  });

  describe("written to the database", () => {
    const stored = (source_id: string, is_recurring: boolean) => ({
      id: `id-${source_id}`,
      source: "sistic",
      source_id,
      is_recurring,
    });
    const session = (source_id: string, date: string) => ({
      id: `${source_id} ${date}`,
      event_id: `id-${source_id}`,
      date,
      start_time: "14:00:00",
    });
    const saturdays = [session("e1279", "2026-09-05"), session("e1279", "2026-09-12")];
    const flagOf = (id: string) => db.rows("events").find((r) => r.source_id === id)?.is_recurring;

    beforeEach(async () => {
      const real = await vi.importActual<typeof import("../../src/lib/store/upsert.js")>(
        "../../src/lib/store/upsert.js",
      );
      vi.mocked(upsertEvents).mockImplementation(real.upsertEvents);
      vi.spyOn(console, "warn").mockImplementation(() => {});
      db.reset({
        events: [stored("e1278", false), stored("e1279", true)],
        // Many plain rows still have sessions from when they were recurring.
        event_occurrences: [...saturdays, session("e1278", "2026-09-05")],
      });
    });
    const sessionsOf = (id: string) =>
      db.rows("event_occurrences").filter((o) => o.event_id === `id-${id}`);

    // Written as not recurring, a Saturday show is listed on every day of its run.
    it("keeps a stored recurring event past the cap recurring, with its sessions", async () => {
      const detailUrls = stubSaturdayShows();

      await scrapeSistic();

      expect(detailUrls).toHaveLength(MAX_DETAIL_FETCHES);
      expect(db.rows("events")).toHaveLength(LISTED);
      expect(flagOf("e1279")).toBe(true);
      expect(sessionsOf("e1279")).toEqual(saturdays);
      // Neither a row stored as a plain run nor a new one becomes recurring.
      expect(flagOf("e1278")).toBe(false);
      expect(flagOf("e1277")).toBe(false);
      const { text } = await renderRecorded();
      expect(text).toContain("⛔ Needs action (1):");
    });

    // The site shows a recurring event by its sessions from today on. One that has
    // none left would be on no page, though its run is still listed.
    it("keeps the flag only for a session from today on, in Singapore time", async () => {
      // When the daily job runs: 3 Sep in Singapore, still 2 Sep in UTC.
      vi.setSystemTime(new Date("2026-09-03T03:00:00+08:00"));
      db.reset({
        events: [stored("e1276", true), stored("e1277", true), stored("e1278", true)],
        event_occurrences: [
          session("e1276", "2026-08-29"),
          session("e1276", "2026-09-02"),
          session("e1277", "2026-08-29"),
          session("e1277", "2026-09-03"),
          // e1278 has none at all.
        ],
      });
      stubSaturdayShows();

      await scrapeSistic();

      expect(flagOf("e1276")).toBe(false);
      expect(flagOf("e1277")).toBe(true);
      expect(flagOf("e1278")).toBe(false);
    });

    // Written without its stored flag, a recurring event becomes a plain run that
    // no later run can tell from the others.
    it("writes no event whose stored flag it could not read, and the next run recovers", async () => {
      stubSaturdayShows();
      // Reads of `events` before the upsert: stored release times, then the flags.
      let reads = 0;
      db.fault = (req) =>
        req.table === "events" && req.op === "select" && ++reads === 2
          ? { error: { message: "statement timeout" } }
          : undefined;

      await scrapeSistic();

      expect(flagOf("e1279")).toBe(true);
      expect(db.rows("events")).toHaveLength(MAX_DETAIL_FETCHES + 2); // and the two stored
      const { subject, text } = await renderRecorded();
      expect(text).toMatch(
        /sistic: a database step failed \(.*recurring.*not written this run.*statement timeout/,
      );
      expect(subject).toContain("⛔ ACTION REQUIRED");

      db.fault = undefined;
      await scrapeSistic();

      expect(flagOf("e1279")).toBe(true);
      expect(flagOf("e1278")).toBe(false);
      expect(sessionsOf("e1279")).toEqual(saturdays);
      expect(db.rows("events")).toHaveLength(LISTED);
    });
  });
});
