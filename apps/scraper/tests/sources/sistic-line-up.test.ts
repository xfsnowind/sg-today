/**
 * A weekly show whose page has a line-up with dates is on on these dates (#899). "Every Friday &
 * Saturday" put four jazz nights on the site for 1 January 2027, and none of them could be booked.
 *
 * `line-ups-2026-12-25.json` is what SISTIC answered on that day, cut to the fields that date an event
 * and the description.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { takeUpserted } from "../helpers/upsert-capture.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { scrapeSistic } from "../../src/sources/sistic.js";

interface Recorded {
  listed: { alias: string; title: string; start_date: string; end_date: string };
  page: { event_date_notes: string; description: string };
}

const RECORDED: Recorded[] = JSON.parse(
  readFileSync(new URL("../fixtures/sistic/line-ups-2026-12-25.json", import.meta.url), "utf8"),
);
const recorded = (alias: string) => RECORDED.find(({ listed }) => listed.alias === alias)!;

/** What a run at 3am of `day` writes: its start, its end, and the shows from that day on. */
async function comingShows({ listed, page }: Recorded, day = "2026-12-25") {
  vi.setSystemTime(new Date(`${day}T03:00+08:00`));
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(url.includes("/api/event-detail") ? page : { total_records: 1, data: [listed] }),
  );
  await scrapeSistic();
  const [row] = takeUpserted();
  const shows = (row._pendingOccurrences ?? []).filter(({ date }) => date >= day);
  return {
    start: row.start_time,
    end: row.end_time,
    hours: [...new Set(shows.map((show) => `${show.start_time}-${show.end_time}`))],
    dates: shows.map(({ date }) => date),
  };
}

/** The Jazz Social with another line-up. */
const withLineUp = (...lines: string[]): Recorded => {
  const { listed, page } = recorded("lite_thejazzsocial11");
  return { listed, page: { ...page, description: `<p>${lines.join("<br>")}</p>` } };
};

const january = (...days: number[]) => days.map((day) => `2027-01-${String(day).padStart(2, "0")}`);
const EVERY_WEEK = ["2026-12-25", "2026-12-26"].concat(january(1, 2, 8, 9, 15, 16, 22, 23, 29, 30));

beforeEach(() => {
  db.reset();
  resetStructureWarnings();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SISTIC: a weekly show whose page has a line-up (#899)", () => {
  it.each([
    ["lite_thejazzsocial11", "20:00", "22:30"],
    ["lite_frasershousejazznight1", "20:00", "22:30"],
    ["lite_coolcats12", "21:00", "23:30"],
  ])("%s: is on on the dates of its line-up, and starts with the next", async (alias, from, to) => {
    expect(await comingShows(recorded(alias))).toEqual({
      start: `2027-01-08T${from}:00+08:00`,
      end: `2027-01-30T${to}:00+08:00`,
      hours: [`${from}-${to}`],
      dates: january(8, 9, 15, 16, 22, 23, 29, 30),
    });
  });

  // Its line-up is of January alone.
  it("is on every week of a month that the line-up does not have", async () => {
    expect(await comingShows(recorded("lite_thecapitoljazzclub02"))).toEqual({
      start: "2026-12-25T21:00:00+08:00",
      end: "2027-01-29T23:30:00+08:00",
      hours: ["21:00-23:30"],
      dates: ["2026-12-25", "2026-12-26", ...january(8, 9, 15, 16, 22, 23, 29)],
    });
  });

  it("starts with the show of today, and not with the week after it", async () => {
    const { start } = await comingShows(recorded("lite_thejazzsocial11"), "2027-01-09");
    expect(start).toBe("2027-01-09T20:00:00+08:00");
  });

  it("reads days in a row, months in full and days with a weekday (made up)", async () => {
    const event = withLineUp(
      "25 - 26 December: The Trio",
      "Fri, 8 January 2027 | The Quartet",
      "• 30 Jan – The Quintet",
      "Sat, 16 Jan and Fri, 22 Jan - The Sextet",
    );
    expect((await comingShows(event)).dates).toEqual([
      "2026-12-25",
      "2026-12-26",
      ...january(8, 16, 22, 30),
    ]);
  });

  it("names a date of the line-up on which the show is not (made up)", async () => {
    const event = withLineUp("8 & 9 Jan – The Trio", "16 & 17 Jan – The Quartet");
    expect((await comingShows(event)).dates).toEqual([
      "2026-12-25",
      "2026-12-26",
      ...january(8, 9, 16),
    ]);
    expect(drainStructureWarnings().map(({ detail }) => detail)).toEqual([
      'lite_thejazzsocial11: its line-up has 2027-01-17, and "Every Friday & Saturday : 8PM - 10.30PM" ' +
        "has no show on that day, so the site has none either",
    ]);
  });
});

describe("SISTIC: a weekly show whose page has dates that are no line-up (#899, made up)", () => {
  it.each([
    ["one special night", ["2 Jan – New Year's Special"]],
    ["one special night a month", ["26 Dec – Boxing Day Special", "2 Jan – New Year's Special"]],
    ["the days of a sale", ["Tickets are on sale from 8 & 9 Jan – hurry", "9 Jan – last call"]],
    ["hours", ["8 & 9 Jan: 8pm", "15 & 16 Jan: 8pm"]],
    ["days without a show", ["1 & 2 Jan – No show", "8 & 9 Jan – Closed"]],
    ["no dates", ["A new chapter every weekend"]],
  ])("is on every week beside %s", async (_, lines) => {
    expect((await comingShows(withLineUp(...lines))).dates).toEqual(EVERY_WEEK);
  });
});
