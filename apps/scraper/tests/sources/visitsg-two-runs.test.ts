/**
 * #453: a visitsg id is the path of the card's link, without its site. When two
 * sites use one path, the id went to whichever card the day's listing named
 * first, so the next listing could write one event over the other's row.
 *
 * Runs the real scraper and upsert over the shared PostgREST fake, one run per
 * day; nothing leaves the process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: {
      events: { unique: [["source", "source_id"]], defaults: (n) => ({ id: `row-${n}` }) },
    },
  });
});
vi.mock("../../src/lib/supabase.js", () => ({ supabase: db.client }));

import { scrapeVisitSG, type VisitSGCard } from "../../src/sources/stb.js";

const KAMPONG: VisitSGCard = {
  cardTitle_t: "Kampong Art Parade",
  cardDescription_t: "Art along the river",
  cardImageUrl: "https://a-festival.sg/parade.jpg",
  eventStartDate: "02-10-2027",
  eventEndDate: "02-10-2027",
  ctaUrl: "https://a-festival.sg/events/",
};
const RIVER: VisitSGCard = {
  cardTitle_t: "River Lantern Nights",
  cardDescription_t: "Lanterns on the water",
  eventStartDate: "03-20-2027",
  eventEndDate: "03-20-2027",
  ctaUrl: "https://b-festival.com/events/",
};

/** One daily scrape of a listing with these cards. */
async function dailyRun(cards: VisitSGCard[]) {
  vi.stubGlobal("fetch", async () => new Response(cards.map((c) => JSON.stringify(c)).join("\n")));
  return scrapeVisitSG();
}

/** The event each row holds, by its database id. */
const stored = () =>
  Object.fromEntries(db.rows("events").map((r) => [r.id, `${r.title} | ${r.image_url}`]));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-05T03:00:00+08:00") });
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  db.reset();
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("scrapeVisitSG — two sites with the same path keep their own rows (#453)", () => {
  it.each([
    ["the listing does not change", [KAMPONG, RIVER]],
    ["the first card leaves the listing", [RIVER]],
    ["the two cards swap places", [RIVER, KAMPONG]],
  ])("when %s", async (_, nextDay) => {
    await dailyRun([KAMPONG, RIVER]);
    const before = stored();
    expect(Object.values(before)).toHaveLength(2);
    await dailyRun(nextDay);
    expect(stored()).toEqual(before);
  });

  it("when the second site's event is listed only after the first one has gone", async () => {
    await dailyRun([KAMPONG]);
    await dailyRun([RIVER]);
    expect(Object.values(stored())).toEqual([
      "Kampong Art Parade | https://a-festival.sg/parade.jpg",
      "River Lantern Nights | null",
    ]);
  });
});

describe("scrapeVisitSG — an event keeps its row (#453)", () => {
  it.each([
    ["its site gets another address", { ctaUrl: "https://festival-tickets.com/events/" }],
    ["its link gains www.", { ctaUrl: "https://www.a-festival.sg/events/" }],
    ["its title changes", { cardTitle_t: "Kampong Art Parade 2027" }],
    [
      "its title changes and its link no longer names the site",
      { cardTitle_t: "Kampong Art Parade 2027", ctaUrl: "/events/" },
    ],
  ])("when %s", async (_, change) => {
    await dailyRun([KAMPONG]);
    const [id] = Object.keys(stored());
    await dailyRun([{ ...KAMPONG, ...change }]);
    expect(Object.keys(stored())).toEqual([id]);
  });

  it("writes nothing when it cannot tell whose the stored rows are", async () => {
    await dailyRun([KAMPONG]);
    const before = stored();
    db.fault = (r) =>
      r.table === "events" && r.op === "select"
        ? { error: { message: "canceling statement due to statement timeout" } }
        : undefined;
    await expect(dailyRun([RIVER])).rejects.toThrow(/statement timeout/);
    db.fault = undefined;
    expect(stored()).toEqual(before);
  });
});
