import type { Event } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEvents, type EventFilters } from "../src/events";
import { CLOCKS, rowLines, seedJune2026 } from "./helpers/event-rows";
import { fakePostgrest, transcript } from "./helpers/postgrest";

/**
 * Every filter combination the app reads with, recorded: the requests sent to
 * PostgREST, parameter by parameter, and the rows, order and paging that come
 * back. Recorded before #163 took `getEvents` apart, so any difference in a
 * file of `__golden__/event-reads` is a change in what a page reads or shows.
 *
 * To re-record after an intended change: `pnpm exec vitest run
 * tests/event-reads.test.ts -u`, then read the diff of every file.
 */

const db = fakePostgrest();

async function record(filters: EventFilters): Promise<string> {
  db.sent = [];
  const { data, ...page } = await getEvents(db.client, filters);
  return [
    `## ${JSON.stringify(filters)}`,
    transcript(db.sent),
    `=> ${data.length} rows ${JSON.stringify(page)}`,
    rowLines(data),
  ].join("\n");
}

const golden = async (name: string, cases: EventFilters[]) => {
  const recorded: string[] = [];
  for (const filters of cases) recorded.push(await record(filters));
  await expect(`${recorded.join("\n\n")}\n`).toMatchFileSnapshot(
    `__golden__/event-reads/${name}.txt`,
  );
};

const at = (sgt: string) => vi.setSystemTime(new Date(`${sgt}+08:00`));

beforeEach(() => {
  seedJune2026(db);
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const PRESETS = ["today", "tomorrow", "weekend", "week", "next-week", "past"] as const;

describe("getEvents, recorded", () => {
  it.each(CLOCKS)("every date view at %s SGT", async (clock) => {
    at(clock);
    await golden(`dates-${clock.replaceAll(":", "")}`, [
      ...PRESETS.map((date) => ({ date, limit: 200 })),
      { from: "2026-06-07", to: "2026-06-07", limit: 200 },
      { from: "2026-06-08", to: "2026-06-08", limit: 200 },
      { to: "2026-06-08", limit: 200 },
    ]);
  });

  it("the filters, alone and together", async () => {
    at(CLOCKS[0]);
    await golden("filters", [
      {},
      { date: "today", category: "all", limit: 50 },
      { date: "week", category: "music", limit: 200 },
      { date: "week", search: "jazz", limit: 200 },
      { date: "week", category: "music", search: "jazz", limit: 200 },
      { date: "past", category: "music", search: "jazz", limit: 200 },
      { date: "week", search: "Late (jazz), *show*" },
      { date: "week", search: "(*)" },
      { date: "week", source: ["natgallery", "gbtb"], fetchAll: true },
    ]);
  });

  it("a custom range, complete or not", async () => {
    at(CLOCKS[0]);
    await golden("ranges", [
      { from: "2026-06-06", to: "2026-06-08", date: "past", category: "music", search: "jazz" },
      { from: "2026-06-08" },
      { to: "2026-06-04" },
      { from: "2026-06-08", to: "2026-06-06" },
      { from: "2026-13-01", date: "tomorrow" },
      { from: "2026-06-06", to: "2026-06-07", fetchAll: true },
    ]);
  });

  it("pages, and the whole window", async () => {
    at(CLOCKS[0]);
    await golden("pages", [
      { date: "week", limit: 5 },
      { date: "week", limit: 5, offset: 5 },
      { date: "week", fetchAll: true, limit: 200 },
      { date: "week", fetchAll: true, limit: 200, offset: 5 },
      { date: "past", fetchAll: true, limit: 2 },
      { date: "past", fetchAll: true, limit: 2, offset: 2 },
      { date: "today", mockDate: "2026-06-08T00:01:00", fetchAll: true },
      { date: "past", mockDate: "nonsense" },
    ]);
  });

  it("a view in parts", async () => {
    at(CLOCKS[0]);
    await golden("parts", [
      { date: "today", part: "starting", limit: 51 },
      { date: "today", part: "running", limit: 51 },
      { date: "today", part: "over", limit: 51 },
      { date: "tomorrow", part: "running", limit: 51 },
      { date: "week", category: "music", part: "starting", limit: 2 },
      { date: "week", category: "music", part: "starting", limit: 2, offset: 2 },
      { date: "week", part: "over", limit: 51 },
      { from: "2026-06-06", part: "running", limit: 51 },
    ]);
  });

  // Nights up to 22 June are in the June rows, so a walk needs its own.
  it("a window longer than one response", async () => {
    at(CLOCKS[0]);
    const [row] = db.events;
    const [night] = db.occurrences;
    db.events = [
      ...Array.from({ length: 1003 }, (_, i) => ({ ...row, id: `event ${1000 + i}` })),
      ...db.events.filter((e) => e.is_recurring),
    ];
    db.occurrences = Array.from({ length: 1002 }, (_, i) => ({
      ...night,
      id: `night ${1000 + i}`,
      date: "2026-06-04",
    }));
    for (const e of db.events) if (!e.is_recurring) e.start_time = "2026-06-04T12:00:00+00:00";

    const sent = async (filters: EventFilters) => {
      db.sent = [];
      const { data, ...page } = await getEvents(db.client, filters);
      const ids = new Set(data.map((e) => e.id));
      const asked = db.sent.map(
        ({ method, table, params }) =>
          `${method} ${table} ${params.get("offset") ?? "-"}+${params.get("limit") ?? "-"}`,
      );
      return { asked: asked.sort(), rows: data.length, ids: ids.size, ...page };
    };
    expect(await sent({ date: "week", fetchAll: true })).toEqual({
      asked: [
        "GET event_occurrences 0+1000",
        "GET event_occurrences 1000+1000",
        "GET events 0+1000",
        "GET events 1000+1000",
      ],
      rows: 2005,
      ids: 1004,
      dbMatchCount: 2005,
      hasMore: false,
      nextOffset: 1003,
    });
    expect(await sent({ date: "week", limit: 200, offset: 200 })).toEqual({
      asked: ["GET events 200+200", "HEAD event_occurrences -+-"],
      rows: 200,
      ids: 200,
      dbMatchCount: 2005,
      hasMore: true,
      nextOffset: 400,
    });
  });
});

describe("getEvents, the tomorrow view (#761)", () => {
  const tomorrow = async () =>
    (await getEvents(db.client, { date: "tomorrow" })).data.map((e) => e.id);

  beforeEach(() => {
    const [row] = db.events;
    // `start` and `end` in SGT.
    const put = (id: string, start: string, end: string) =>
      db.events.push({
        ...row,
        id,
        start_time: new Date(`${start}:00+08:00`).toISOString(),
        end_time: new Date(`${end}:00+08:00`).toISOString(),
      });
    db.events = [];
    db.occurrences = [];
    put("ends tonight", "2026-06-03T19:00", "2026-06-03T22:00");
    put("run from tonight", "2026-06-03T19:30", "2026-06-13T22:00");
    put("running", "2026-06-01T10:00", "2026-06-10T22:00");
    // What an end at midnight means is open (#182): listed, as before.
    put("running until midnight", "2026-06-01T10:00", "2026-06-04T00:00");
    put("tomorrow", "2026-06-04T19:00", "2026-06-04T22:00");
  });

  it.each(["2026-06-03T09:00:00", "2026-06-03T21:00:00"])(
    "holds what is on tomorrow, and not what ends today, at %s SGT",
    async (clock) => {
      at(clock);
      expect(await tomorrow()).toEqual([
        "running",
        "running until midnight",
        "run from tonight",
        "tomorrow",
      ]);
    },
  );
});

describe("getEvents, a view read in parts (#753)", () => {
  const VIEWS: EventFilters[] = [
    { date: "today" },
    { date: "tomorrow" },
    { date: "weekend" },
    { date: "week" },
    { date: "next-week" },
    { from: "2026-06-06", to: "2026-06-08" },
    { from: "2026-06-06" },
    { to: "2026-06-08" },
  ];
  const read = async (view: EventFilters, part?: EventFilters["part"]) =>
    (await getEvents(db.client, { ...view, part, limit: 200 })).data;
  const ids = (rows: Event[]) => rows.map((e) => `${e.id} at ${e.start_time}`);

  it.each(CLOCKS)("the parts together are the view, at %s SGT", async (clock) => {
    at(clock);
    for (const view of VIEWS) {
      const parts = [
        ...(await read(view, "starting")),
        ...(await read(view, "running")),
        ...(await read(view, "over")),
      ];
      expect(ids(parts).sort(), JSON.stringify(view)).toEqual(ids(await read(view)).sort());
    }
  });

  it("the rows that already run come with the one that ends first in front", async () => {
    at(CLOCKS[0]);
    expect((await read({ date: "today" }, "running")).map((e) => e.id)).toEqual([
      "exhibition until the 8th",
      "exhibition",
    ]);
  });

  it("what starts can be read without the sessions, for a caller that has them", async () => {
    at(CLOCKS[0]);
    const view = { date: "week", part: "starting", limit: 200 } as const;
    const { data: whole } = await getEvents(db.client, view);
    db.sent = [];
    const { data } = await getEvents(db.client, { ...view, withSessions: false });

    expect(whole.some((e) => e._occurrence_date)).toBe(true);
    expect(data.map((e) => e.id)).toEqual(
      whole.filter((e) => !e._occurrence_date).map((e) => e.id),
    );
    expect(db.sent.map((r) => r.table)).toEqual(["events"]);
  });

  it("rows that are over take no place among those that start", async () => {
    at("2026-06-07T10:00:00");
    const { data } = await getEvents(db.client, { date: "week", part: "starting", limit: 3 });
    const oneOff = data.filter((e) => !e.is_recurring);
    expect(oneOff.map((e) => e.id)).toEqual([
      // No time of day is known, so it is never over (`isEventOver`).
      "2026-06-02T00:00",
      "2026-06-03T00:00",
      "2026-06-04T00:00",
    ]);
  });

  it("what ends before tomorrow is not running tomorrow", async () => {
    at("2026-06-03T23:59:30");
    db.events.push({
      ...db.events[0],
      id: "tonight",
      start_time: "2026-06-03T12:00:00+00:00",
      end_time: "2026-06-03T15:59:59+00:00",
    });
    expect((await read({ date: "tomorrow" }, "running")).map((e) => e.id)).toEqual([
      "2026-06-03T23:59",
      "exhibition until the 8th",
      "exhibition",
    ]);
  });
});
