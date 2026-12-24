import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

// #86 — the sitemap buckets each event into a {date}/{category} cell so each
// cell carries its own `lastModified` instead of one global timestamp. These
// tests seed one event, run sitemap(), and read which entries it dated: the
// SGT day boundaries and the category fallback as a crawler sees them.

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake");
  return fakeSupabase();
});
vi.mock("@/lib/supabase-server", () => ({ getServerSupabase: () => db.client }));

import sitemap from "@/app/sitemap";

const NOW = new Date("2026-04-15T06:00:00Z"); // Wed 14:00 SGT (2026-04-15 SGT)

// The newest active row: an exhibition that opened last month, outside every
// date bucket. It dates the home page and every cell that has no event.
const NEWEST = "2026-04-15T05:00:00.000Z";
// The seeded event's timestamp. The entries it dates are its cells.
const ROW_TS = "2026-04-14T03:00:00.000Z";

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

/** The English sitemap URLs whose lastModified is the seeded event's. */
async function cellsDatedBy(startTime: string, category: string[] | null): Promise<string[]> {
  db.reset({
    events: [
      {
        id: "exhibition",
        status: "active",
        category: ["arts"],
        start_time: "2026-03-10T02:00:00Z",
        updated_at: NEWEST,
      },
      { id: "event", status: "active", category, start_time: startTime, updated_at: ROW_TS },
    ],
  });
  const entries = await sitemap();
  // The reads ran: a failed one dates every entry by the request time instead.
  expect(entries[0]).toMatchObject({ url: "https://sgtoday.sg", lastModified: new Date(NEWEST) });
  return entries
    .filter((e) => !e.url.includes("/zh") && (e.lastModified as Date).toISOString() === ROW_TS)
    .map((e) => e.url);
}

describe("sitemap per-cell lastModified: the date bucket (#86)", () => {
  it("buckets the same SGT day into 'today'", async () => {
    expect(await cellsDatedBy("2026-04-15T08:00:00+08:00", ["music"])).toEqual([
      "https://sgtoday.sg/events/today",
      "https://sgtoday.sg/events/today/music",
    ]);
  });

  it("changes the day at SGT midnight, 16:00 UTC", async () => {
    const today = "https://sgtoday.sg/events/today";
    expect(await cellsDatedBy("2026-04-14T15:59:59Z", ["music"])).toEqual([]);
    expect(await cellsDatedBy("2026-04-14T16:00:00Z", ["music"])).toContain(today);
    expect(await cellsDatedBy("2026-04-15T15:59:59Z", ["music"])).toContain(today);
    expect(await cellsDatedBy("2026-04-15T16:00:00Z", ["music"])).toContain(
      "https://sgtoday.sg/events/tomorrow",
    );
  });

  it("buckets the next SGT day into 'tomorrow'", async () => {
    expect(await cellsDatedBy("2026-04-16T10:00:00+08:00", ["music"])).toEqual([
      "https://sgtoday.sg/events/tomorrow",
      "https://sgtoday.sg/events/tomorrow/music",
    ]);
  });

  it("buckets a Saturday afternoon into 'weekend'", async () => {
    expect(await cellsDatedBy("2026-04-18T14:00:00+08:00", ["music"])).toEqual([
      "https://sgtoday.sg/events/weekend",
      "https://sgtoday.sg/events/weekend/music",
    ]);
  });

  it("buckets a Friday in the same week into 'week'", async () => {
    expect(await cellsDatedBy("2026-04-17T10:00:00+08:00", ["music"])).toEqual([
      "https://sgtoday.sg/events/week",
      "https://sgtoday.sg/events/week/music",
    ]);
  });

  it("buckets day 8 into 'next-week'", async () => {
    expect(await cellsDatedBy("2026-04-23T10:00:00+08:00", ["music"])).toEqual([
      "https://sgtoday.sg/events/next-week",
      "https://sgtoday.sg/events/next-week/music",
    ]);
  });

  it("dates no cell for an event outside the rolling window (>14d ahead)", async () => {
    expect(await cellsDatedBy("2026-06-01T10:00:00+08:00", ["music"])).toEqual([]);
  });
});

describe("sitemap per-cell lastModified: the category bucket (#86)", () => {
  const TODAY = "2026-04-15T19:00:00+08:00";

  it("files null/empty categories under 'others'", async () => {
    const others = ["https://sgtoday.sg/events/today", "https://sgtoday.sg/events/today/others"];
    expect(await cellsDatedBy(TODAY, null)).toEqual(others);
    expect(await cellsDatedBy(TODAY, [])).toEqual(others);
  });

  it("files an event under its first primary category", async () => {
    expect(await cellsDatedBy(TODAY, ["music", "arts"])).toEqual([
      "https://sgtoday.sg/events/today",
      "https://sgtoday.sg/events/today/music",
    ]);
    expect(await cellsDatedBy(TODAY, ["family", "workshops"])).toEqual([
      "https://sgtoday.sg/events/today",
      "https://sgtoday.sg/events/today/family",
    ]);
  });

  it("files it under 'others' when no category in the list is a known primary", async () => {
    expect(await cellsDatedBy(TODAY, ["unknown-tag"])).toEqual([
      "https://sgtoday.sg/events/today",
      "https://sgtoday.sg/events/today/others",
    ]);
  });
});

describe("sitemap per-cell lastModified: several events in one cell", () => {
  const lastModified = async (rows: { category: string[]; updated_at: string | null }[]) => {
    db.reset({
      events: [
        { id: "a", status: "active", start_time: "2026-03-10T02:00:00Z", updated_at: NEWEST },
        ...rows.map((row, i) => ({
          id: `b${i}`,
          status: "active",
          start_time: "2026-04-15T19:00:00+08:00",
          ...row,
        })),
      ],
    });
    const entries = await sitemap();
    return (path: string) =>
      (
        entries.find((e) => e.url === `https://sgtoday.sg${path}`)!.lastModified as Date
      ).toISOString();
  };
  const OLDER = "2026-04-13T03:00:00.000Z";

  it.each([
    ["last", [OLDER, ROW_TS]],
    ["first", [ROW_TS, OLDER]],
  ])("takes the newest update, read %s", async (_when, updates) => {
    const at = await lastModified(
      updates.map((updated_at) => ({ category: ["arts"], updated_at })),
    );
    expect(at("/events/today")).toBe(ROW_TS);
    expect(at("/events/today/arts")).toBe(ROW_TS);
  });

  it("dates each category by its own events, and the day by all of them", async () => {
    const at = await lastModified([
      { category: ["arts"], updated_at: OLDER },
      { category: ["music"], updated_at: ROW_TS },
    ]);
    expect(at("/events/today")).toBe(ROW_TS);
    expect(at("/events/today/arts")).toBe(OLDER);
    expect(at("/events/today/music")).toBe(ROW_TS);
  });

  it("passes over an event that was never dated", async () => {
    const at = await lastModified([
      { category: ["arts"], updated_at: null },
      { category: ["arts"], updated_at: OLDER },
    ]);
    expect(at("/events/today/arts")).toBe(OLDER);
  });
});
