import { afterEach, beforeEach, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { takeUpserted } from "../helpers/upsert-capture.js";
import { scrapeSistic } from "../../src/sources/sistic.js";

/** teamLab Future World, "this permanent exhibition": its listing and its page of 2026-12-25. */
const FUTURE_WORLD = {
  alias: "asmfw2021",
  start_date: "Tue, 31 Dec 2030",
  end_date: "Tue, 31 Dec 2030",
  listed: "Tue, 31 Dec - Tue, 31 Dec 2030",
  event_date: "Daily",
  event_date_notes: "<p>Daily: 9am-6pm<br>(Last Entry at 5pm)</p>" as string | null,
  on_sale_date: "2021-06-07T15:57:00" as string | null,
};

/** What a run at `now` (SGT) writes for the event, or undefined when it writes no row. */
async function rowAt(now: string, event: typeof FUTURE_WORLD) {
  vi.setSystemTime(new Date(`${now}+08:00`));
  const { alias, start_date, end_date, listed, ...page } = event;
  const listing = { alias, title: alias, start_date, end_date, event_date: listed };
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("/api/event-detail")
      ? Response.json({ alias, ...page })
      : Response.json({ total_records: 1, data: [listing] }),
  );
  await scrapeSistic();
  return takeUpserted()[0];
}

beforeEach(() => {
  db.reset();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(["2026-12-25", "2027-06-15", "2028-02-29", "2030-12-30", "2030-12-31"])(
  "SISTIC: an attraction that sells tickets for its last day is on since the sale began, on %s (#826)",
  async (today) => {
    const row = await rowAt(`${today}T03:00`, FUTURE_WORLD);
    expect(row).toMatchObject({
      start_time: "2021-06-07T09:00:00+08:00",
      end_time: "2030-12-31T18:00:00+08:00",
      raw_date_text: FUTURE_WORLD.listed,
    });
    expect(row.is_recurring ?? false).toBe(false);
  },
);

it("SISTIC: such an attraction is over after its last day", async () => {
  expect(await rowAt("2031-01-01T03:00", FUTURE_WORLD)).toBeUndefined();
});

it("SISTIC: such an attraction without opening hours has no time", async () => {
  expect(
    await rowAt("2026-12-25T03:00", { ...FUTURE_WORLD, event_date_notes: null }),
  ).toMatchObject({
    start_time: "2021-06-07T00:00:00+08:00",
    end_time: "2030-12-31T00:00:00+08:00",
  });
});

// The museum writes its hours so on its other pages (asmimmnox2026). With the listing's one
// day for the run, the only session was on 31 Dec 2030, and the site shows sessions alone.
it("SISTIC: such an attraction has its hours by weekday from today on", async () => {
  const row = await rowAt("2026-12-25T03:00", {
    ...FUTURE_WORLD,
    event_date_notes: "<p>Sun - Thu: 10am - 7pm<br>Fri &amp; Sat: 10am - 9pm</p>",
  });
  expect(row).toMatchObject({
    start_time: "2021-06-07T10:00:00+08:00",
    is_recurring: true,
  });
  expect(row.end_time).toContain("2030-12-31");
  const shows = row._pendingOccurrences!.map((o) => `${o.date} ${o.start_time} ${o.end_time}`);
  expect(shows.slice(0, 3)).toEqual([
    "2026-12-25 10:00 21:00",
    "2026-12-26 10:00 21:00",
    "2026-12-27 10:00 19:00",
  ]);
  expect(shows).toHaveLength(367);
});

it.each([
  // comedy0727. Two of three texts of SISTIC name one day twice, and they are one-night shows.
  [
    "a show that is on for one night",
    {
      start_date: "Sat, 10 Jul 2027",
      end_date: "Sat, 10 Jul 2027",
      listed: "Sat, 10 Jul - Sat, 10 Jul 2027",
      event_date: "Sat, 10 Jul 2027, 7pm",
      event_date_notes: null,
      on_sale_date: "2026-04-30T10:00:00",
    },
    "2027-07-10",
  ],
  ["a one-night show years ahead", { event_date: "Tue, 31 Dec 2030, 8pm" }, "2030-12-31"],
  // asmed2027
  [
    "an exhibition that sells its tickets ahead",
    {
      start_date: "Sun, 28 Feb 2027",
      end_date: "Sun, 28 Feb 2027",
      listed: "Sun, 28 Feb - Sun, 28 Feb 2027",
      on_sale_date: "2026-12-23T10:00:00",
    },
    "2027-02-28",
  ],
  // clkc2015: a month, not a day, so nothing on the page contradicts it.
  [
    "a run of some weeks",
    {
      start_date: "Fri, 01 Nov 2030",
      end_date: "Sun, 01 Dec 2030",
      listed: "Fri, 01 Nov - Sun, 01 Dec 2030",
      on_sale_date: "2015-11-01T09:00:00",
    },
    "2030-11-01",
  ],
  ["a page that does not say when its sale began", { on_sale_date: null }, "2030-12-31"],
])("SISTIC: %s keeps the day of the listing (#826)", async (_, change, day) => {
  const row = await rowAt("2026-12-25T03:00", { ...FUTURE_WORLD, ...change });
  expect(row.start_time).toContain(day);
});
