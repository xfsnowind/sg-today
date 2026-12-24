import type { EventFilters } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEvents } from "../src/events";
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
