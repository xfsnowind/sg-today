import { startOfSgtDay, type Event } from "@sg-today/types";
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
    const tomorrow = startOfSgtDay(new Date(Date.now() + 86_400_000));
    for (const view of VIEWS) {
      const parts = [
        ...(await read(view, "starting")),
        ...(await read(view, "running")),
        ...(await read(view, "over")),
      ];
      // `tomorrow` also holds what runs now and ends before tomorrow. That is in no part.
      const whole = (await read(view)).filter(
        (e) => view.date !== "tomorrow" || new Date(e.end_time ?? e.start_time) >= tomorrow,
      );
      expect(ids(parts).sort(), JSON.stringify(view)).toEqual(ids(whole).sort());
    }
  });

  it("the rows that already run come with the one that ends first in front", async () => {
    at(CLOCKS[0]);
    expect((await read({ date: "today" }, "running")).map((e) => e.id)).toEqual([
      "exhibition until the 8th",
      "exhibition",
    ]);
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
