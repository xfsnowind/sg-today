/**
 * A post chooses among EVERY event of its days (#548). The read stopped at the
 * first 200 by start time, so for 14 weekly posts in a row nothing on the
 * Sunday was ever considered.
 *
 * The database is the shared PostgREST fake and the event pages a stub.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { selectPost } from "../../src/social/phase-a-io.js";
import { queryEvents } from "../../src/social/query.js";
import { THEMES, type ThemeKey } from "../../src/social/types.js";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  // Postgres gives rows that tie no fixed order.
  return fakeSupabase({ unstableTies: true });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

const SUNDAY = "2027-01-10"; // the `next-week` post: Mon 11 to Sun 17 January
const THURSDAY = "2027-01-14"; // the `live-music` post: Mon 18 to Sun 24 January

let n = 0;
function event(title: string, start: Date | string, over: Record<string, unknown> = {}) {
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
const ordinary = (count: number, over: Record<string, unknown> = {}) =>
  Array.from({ length: count }, (_, i) =>
    event(
      `Workshop ${i}`,
      new Date(Date.parse("2027-01-11T10:00:00+08:00") + i * 30 * 60_000),
      over,
    ),
  );

const pick = async (theme: ThemeKey, releaseDate: string) => {
  const { events } = await queryEvents(THEMES[theme], 17, "cn", {
    releaseDate,
    platform: "rednote",
  });
  return events.map((e) => e.title);
};

const page = vi.fn(async (_url: string) => new Response("<html>Open</html>", { status: 200 }));

beforeAll(() => {
  vi.stubGlobal("fetch", page);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
beforeEach(() => page.mockClear());

describe("a week with more than 200 events", () => {
  // The database never answers with more than its own limit, whatever is asked.
  it.each([1000, 100])(
    "picks the best one on Sunday evening, read %i rows at a time",
    async (maxRows) => {
      const best = event("Sunday Finale", "2027-01-17T20:00:00+08:00", {
        venue: { name: "Esplanade" },
        is_free: true,
      });
      db.reset({ events: [best, ...ordinary(250)] });
      db.maxRows = maxRows;

      expect((await pick("next-week", SUNDAY))[0]).toBe("Sunday Finale");
    },
  );

  it("fails when a later page cannot be read, instead of choosing among the first", async () => {
    db.reset({ events: ordinary(250) });
    db.maxRows = 100;
    db.fault = ({ range }) => (range![0] > 0 ? { error: { message: "timeout" } } : undefined);

    await expect(pick("next-week", SUNDAY)).rejects.toMatchObject({ message: "timeout" });
  });

  it("opens no more event pages than a week with 60", async () => {
    const pagesOpened = async (events: number) => {
      db.reset({ events: ordinary(events) });
      page.mockClear();
      const post = await selectPost(
        { platform: "rednote", theme: "next-week", audience: "cn", max: 17 },
        SUNDAY,
      );
      expect(post.picked).toHaveLength(17);
      return page.mock.calls.length;
    };
    expect(await pagesOpened(60)).toBe(51);
    expect(await pagesOpened(250)).toBe(51);
  });
});

// #869: a slide prints the text as it is, so it is in the language of the platform's posts.
it("writes the price in Chinese for RedNote and in English for Instagram", async () => {
  const start = "2027-01-13T19:00:00+08:00";
  db.reset({
    events: [
      event("Free Talk", start, { is_free: true, price_min: null, price_max: null }),
      event("Card & Culture", start, { price_min: 0, price_max: 19, source: "eventbrite" }),
    ],
  });
  const prices = async (platform: "rednote" | "instagram") => {
    const job = { platform, theme: "next-week", audience: "general", max: 2 } as const;
    const { events } = await selectPost(job, SUNDAY);
    return events.map((e) => e.price_fact.text).sort();
  };

  expect(await prices("rednote")).toEqual(["免费", "免费 – $19"]);
  expect(await prices("instagram")).toEqual(["Free", "Free – $19"]);
});

it("live-music finds the ticket news of a show months out behind 200 others", async () => {
  const arena = event("Arena Headliner", "2027-04-10T20:00:00+08:00", {
    category: ["music"],
    source: "sportshub",
    on_sale_at: "2027-01-08T10:00:00+08:00",
  });
  // On between the post and the show, with tickets nobody calls news.
  const others = Array.from({ length: 220 }, (_, i) =>
    event(`Recital ${i}`, new Date(Date.parse("2027-01-18T19:00:00+08:00") + i * 6 * 3_600_000), {
      category: ["music"],
    }),
  );
  db.reset({ events: [arena, ...others] });

  expect(await pick("live-music", THURSDAY)).toContain("Arena Headliner");
});

it("the same command picks the same events again when they start and score alike", async () => {
  const start = "2027-01-13T19:00:00+08:00";
  db.reset({ events: Array.from({ length: 40 }, (_, i) => event(`Talk ${i}`, start)) });

  expect(await pick("next-week", SUNDAY)).toEqual(await pick("next-week", SUNDAY));
});
