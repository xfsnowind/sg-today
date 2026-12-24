/**
 * A post chooses among EVERY event of its days (#548). The read stopped at the
 * first 200 by start time, so for 14 weekly posts in a row nothing on the
 * Sunday was ever considered.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Event } from "@sg-today/types";

type Row = Event & { venue: { name: string } };
type Answer = { data: Row[] | null; error: { message: string } | null; count: number | null };

// The `events` table: it applies the filters, the order and the range for real, and
// never answers with more than `maxRows`, as PostgREST does.
const db = vi.hoisted(() => ({
  rows: [] as unknown[],
  maxRows: 1000,
  failFrom: Infinity,
}));
vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: () => {
      let rows = db.rows as Row[];
      const keys: (keyof Row)[] = [];
      let [from, to] = [0, Infinity];
      const keep = (test: (row: Row) => boolean) => ((rows = rows.filter(test)), query);
      const query = {
        select: () => query,
        eq: (key: keyof Row, value: unknown) => keep((row) => row[key] === value),
        gte: (key: keyof Row, at: string) =>
          keep((row) => Date.parse(String(row[key])) >= Date.parse(at)),
        lt: (key: keyof Row, at: string) =>
          keep((row) => Date.parse(String(row[key])) < Date.parse(at)),
        contains: (key: keyof Row, [value]: string[]) =>
          keep((row) => (row[key] as string[]).includes(value)),
        order: (key: keyof Row) => (keys.push(key), query),
        limit: (count: number) => ((to = count - 1), query),
        range: (first: number, last: number) => (([from, to] = [first, last]), query),
        then: (done: (answer: Answer) => void) => {
          if (from >= db.failFrom)
            return done({ data: null, error: { message: "timeout" }, count: null });
          const sorted = [...rows].sort((a, b) => {
            const key = keys.find((k) => a[k] !== b[k]);
            return key ? (String(a[key]) < String(b[key]) ? -1 : 1) : 0;
          });
          const data = sorted.slice(from, Math.min(to + 1, from + db.maxRows));
          done({ data, error: null, count: rows.length });
        },
      };
      return query;
    },
  },
}));

import { queryEvents } from "../../src/social/query.js";
import { THEMES, type ThemeKey } from "../../src/social/types.js";

const SUNDAY = "2027-01-10"; // the `next-week` post: Mon 11 to Sun 17 January
const THURSDAY = "2027-01-14"; // the `live-music` post: Mon 18 to Sun 24 January

let n = 0;
function event(title: string, start: string | number, over: Record<string, unknown> = {}) {
  n += 1;
  return {
    id: `ev-${String(n).padStart(4, "0")}`,
    title,
    description: null,
    start_time: new Date(start).toISOString(),
    end_time: null,
    category: ["arts"],
    is_free: false,
    is_sold_out: false,
    price_min: 20,
    price_max: 20,
    status: "active",
    source: "visitsg",
    source_url: `https://example.sg/${n}`,
    image_url: `https://img.example.sg/${n}.jpg`,
    venue: { name: "Community Hall" },
    ...over,
  };
}

/** `count` events that score alike, half an hour apart from the Monday of `next-week` on. */
const ordinary = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    event(`Workshop ${i}`, Date.parse("2027-01-11T10:00:00+08:00") + i * 30 * 60_000),
  );

const pick = async (theme: ThemeKey, releaseDate: string) => {
  const { events } = await queryEvents(THEMES[theme], 17, "cn", {
    releaseDate,
    dedupUrls: null,
    enrichImages: false,
  });
  return events.map((e) => e.title);
};

beforeAll(() => void vi.spyOn(console, "log").mockImplementation(() => {}));
afterAll(() => void vi.restoreAllMocks());
beforeEach(() => Object.assign(db, { maxRows: 1000, failFrom: Infinity }));

describe("a week with more than 200 events", () => {
  it.each([1000, 100])("picks the best one on Sunday evening, %i rows a read", async (maxRows) => {
    const best = event("Sunday Finale", "2027-01-17T20:00:00+08:00", {
      venue: { name: "Esplanade" },
      is_free: true,
    });
    Object.assign(db, { rows: [best, ...ordinary(250)], maxRows });

    expect((await pick("next-week", SUNDAY))[0]).toBe("Sunday Finale");
  });

  it("fails when a later page cannot be read, instead of choosing among the first", async () => {
    Object.assign(db, { rows: ordinary(250), maxRows: 100, failFrom: 100 });

    await expect(pick("next-week", SUNDAY)).rejects.toMatchObject({ message: "timeout" });
  });
});

it("live-music finds the ticket news of a show months out behind 220 others", async () => {
  const arena = event("Arena Headliner", "2027-04-10T20:00:00+08:00", {
    category: ["music"],
    source: "sportshub",
    on_sale_at: "2027-01-08T10:00:00+08:00",
  });
  // On between the post and the show, with tickets nobody calls news.
  const others = Array.from({ length: 220 }, (_, i) =>
    event(`Recital ${i}`, Date.parse("2027-01-18T19:00:00+08:00") + i * 6 * 3_600_000, {
      category: ["music"],
    }),
  );
  db.rows = [arena, ...others];

  expect(await pick("live-music", THURSDAY)).toContain("Arena Headliner");
});
