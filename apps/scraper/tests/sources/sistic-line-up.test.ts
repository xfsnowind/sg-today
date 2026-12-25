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
import { renderHealthDigest } from "../lib/render-digest.js";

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

/** The lines of the digest under Watch. */
const watched = () =>
  drainStructureWarnings()
    .filter(({ kind }) => kind === "unwritten")
    .map(({ detail, sample }) => (sample ? `${detail}: ${sample}` : detail));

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
      "• 29–30 Jan – 80s Soul Night",
      "Sat, 16 Jan and Fri, 22 Jan - The Sextet",
      "9th January – 2 Tone Collective",
    );
    expect((await comingShows(event)).dates).toEqual([
      "2026-12-25",
      "2026-12-26",
      ...january(8, 9, 16, 22, 29, 30),
    ]);
  });

  // Nobody has to do anything about them, but one can be left out by mistake (#903).
  it("names in one line of the digest the shows that the line-ups leave out", async () => {
    for (const event of RECORDED) await comingShows(event);
    const { text } = await renderHealthDigest({ structureWarnings: drainStructureWarnings() });
    const days = "2026-12-25, 2026-12-26, 2027-01-01, 2027-01-02";
    expect(text).toContain(
      "✅ No action needed (1):\n" +
        "  - sistic: 4 weekly shows are not on the site on the days that their line-up leaves out: " +
        `The Jazz Social at The Lobby Lounge (${days}); ` +
        `The Lobby Lounge: Live Jazz Night (${days}); ` +
        `Live at Cool Cats (${days}); ` +
        "Jazzing Around at The Capitol Jazz Club (2027-01-01, 2027-01-02).",
    );
    expect(text).not.toContain("Watch");
  });

  it("names a date of the line-up on which the show is not (made up)", async () => {
    const event = withLineUp("8 & 9 Jan – The Trio", "15 & 16 Jan – The Quartet", "17 Jan – Late");
    expect((await comingShows(event)).dates).toContain("2027-01-16");
    expect(watched()).toContain(
      'lite_thejazzsocial11: its line-up has 2027-01-17, and "Every Friday & Saturday : 8PM - 10.30PM" ' +
        "has no show on that day, so the site has none either",
    );
  });

  // The guests of the weeks after them are not known yet.
  it("is on every week after the last date of its line-up (made up)", async () => {
    const event = withLineUp(
      "8 & 9 Jan – Nesia Ardi",
      "15 & 16 Jan – James Flynn",
      "22 & 23 Jan – Jacintha",
      "More artists to be announced",
    );
    expect((await comingShows(event)).dates).toEqual([
      "2026-12-25",
      "2026-12-26",
      ...january(8, 9, 15, 16, 22, 23, 29, 30),
    ]);
  });

  it.each([
    "31 Dec – New Year's Eve Countdown",
    "5 December – Album launch",
    "26 Dec – Boxing Day",
  ])("is on every week of a month that has '%s' alone (made up)", async (special) => {
    const event = withLineUp(special, ...around("15 & 16 Jan – James Flynn"));
    const { start, dates } = await comingShows(event);
    expect(start).toBe("2026-12-25T20:00:00+08:00");
    expect(dates).toEqual(["2026-12-25", "2026-12-26", ...january(8, 9, 15, 16, 22, 23, 29, 30)]);
  });

  it.each([
    "CANCELLED",
    "James Flynn (CANCELLED)",
    "James Flynn (postponed)",
    "Closed for a party",
  ])("is not on on a day of its line-up with '%s' (made up)", async (who) => {
    const { dates } = await comingShows(withLineUp(...around(`15 & 16 Jan – ${who}`)));
    expect(dates).toEqual(["2026-12-25", "2026-12-26", ...january(8, 9, 22, 23, 29, 30)]);
  });
});

/** A line-up of January with `line` in the place of its second weekend. */
const around = (line: string) => [
  "8 & 9 Jan – Nesia Ardi",
  line,
  "22 & 23 Jan – Jacintha",
  "29 & 30 Jan – Rob Collins",
];

// A line-up that is not read in full says nothing of the days that it seems to leave out (#903).
describe("SISTIC: a weekly show whose line-up has a line that is not read (#899, made up)", () => {
  it.each([
    "15 & 16 Jan (TBC)",
    "15 & 16 Jan TBC",
    "15 & 16 Jan, 8pm – James Flynn",
    "15 to 17 Jan – James Flynn",
    "15/16 January – James Flynn",
    "Jan 15 & 16 – James Flynn",
    "14 Jan onwards – guests to be announced",
    "James Flynn – 15 & 16 Jan",
    "James Flynn is back from 14 to 17 January!",
    "15 & 16 January 2026 – James Flynn", // a mistyped year
    "15 & 16 Jan – James Flynn (the bar is closed at 1am)",
    "15th & 16th of January – James Flynn",
    "Friday 15th and Saturday 16th of January – James Flynn",
    "15&16Jan – James Flynn",
    "15/1 & 16/1 – James Flynn",
    "1月15日和16日 – James Flynn",
    "Fri, 16 Jan – James Flynn", // a mistyped day
    "15 & 32 Jan – James Flynn",
    "All other nights: The House Band",
    "On all other weekends, our resident trio takes the stage.",
    "The House Band plays every Friday & Saturday.",
    "Our resident trio is back in the new year!",
    "Our resident jazz trio is back in the new year!",
    "Other nights: The Trio",
    "All other Fridays & Saturdays: The Trio",
    "The House Band plays every Wednesday and on 15 & 16 January",
  ])("is on every week beside '%s', and the digest has the line", async (line) => {
    expect((await comingShows(withLineUp(...around(line)))).dates).toEqual(EVERY_WEEK);
    expect(watched()).toEqual([
      expect.stringContaining(`its line-up is not used, because "${line}" is not read`),
    ]);
  });

  it.each([
    "Tickets for January are on sale from 1 December",
    "The lounge is closed on 1 & 2 January",
    "Every Wednesday: The House Band",
  ])("follows its line-up beside '%s'", async (line) => {
    const lines = around("15 & 16 Jan – James Flynn");
    expect((await comingShows(withLineUp(line, ...lines))).dates).toEqual([
      "2026-12-25",
      "2026-12-26",
      ...january(8, 9, 15, 16, 22, 23, 29, 30),
    ]);
  });
});

/** The shows from `day` on of an event with these notes and this line-up. */
const datesOn = async (day: string, notes: string, lines: string[], end = "Sat, 30 Jan 2027") => {
  const { listed, page } = withLineUp(...lines);
  const run = { event_date: `Fri, 06 Nov 2026 - ${end}` };
  const event = {
    listed: { ...listed, ...run, end_date: end },
    page: { ...page, ...run, event_date_notes: `<p>${notes}</p>` },
  };
  return (await comingShows(event, day)).dates;
};

// Whether a line-up is the whole programme is read from the page, and not from what is left of it
// on the day of the run: 15 January was on the site until the 8th, and gone from the 9th on (#903).
describe("SISTIC: a line-up leaves out the same shows on every day of the run (made up)", () => {
  const FRI_SAT = "Every Friday & Saturday : 8PM - 10.30PM";
  const FRI_TO_SUN = "Every Friday, Saturday & Sunday : 8PM - 10.30PM";
  const THU_TO_SAT = "Every Thursday, Friday & Saturday : 8PM - 10.30PM";
  const SATURDAYS = "Every Saturday : 8PM - 10.30PM";
  const FULL = around("15 & 16 Jan – James Flynn");

  it.each([
    ["two special nights", FRI_SAT, ["9 Jan – Album Launch", "16 Jan – Special Guest"], []],
    [
      "guests on Saturdays, and a band on Fridays",
      FRI_SAT,
      ["Every Friday: resident trio", ...[9, 16, 23, 30].map((day) => `${day} Jan – Guest ${day}`)],
      [],
    ],
    [
      "a line-up without its Sundays",
      FRI_TO_SUN,
      [...FULL, "Every Sunday – Open Jam"],
      january(1, 2),
    ],
    [
      "a line-up without its Thursdays",
      THU_TO_SAT,
      ["Thursdays: The House Band", ...FULL],
      january(1, 2),
    ],
    [
      "a line-up with a single Friday",
      FRI_SAT,
      ["8 Jan – Gala", ...[9, 16, 23, 30].map((day) => `${day} Jan – Guest ${day}`)],
      [],
    ],
    [
      "guests on two weekends",
      FRI_SAT,
      ["8 & 9 Jan – Nesia Ardi", "22 & 23 Jan – Jacintha", "All other nights: The House Band"],
      [],
    ],
    [
      "guests on three weekends",
      FRI_SAT,
      [
        "8 & 9 Jan – Nesia",
        "22 & 23 Jan – Jacintha",
        "29 & 30 Jan – Rob",
        "All other nights: Band",
      ],
      [],
    ],
    [
      "a line-up with a weekend off",
      FRI_SAT,
      ["8 & 9 Jan – Nesia Ardi", "22 & 23 Jan – Jacintha", "29 & 30 Jan – Rob Collins"],
      january(1, 2, 15, 16),
    ],
    [
      "a line-up with a line that is not read",
      FRI_SAT,
      ["1 & 2 Jan – The Trio", "8 & 9 Jan – Jacintha", "Flynn – 15 & 16 Jan", "29 & 30 Jan – Rob"],
      [],
    ],
    ["two nights that are sold out", SATURDAYS, ["2 Jan – Sold out", "16 Jan – Fully booked"], []],
    [
      "three nights that are sold out",
      SATURDAYS,
      ["2 Jan – SOLD OUT", "9 Jan – (Fully booked)", "23 Jan – sold-out!"],
      [],
    ],
    [
      "two special nights of a show on Saturdays",
      SATURDAYS,
      ["2 Jan – New Year Special", "16 Jan – Anniversary Night"],
      [],
    ],
    [
      "a line-up of a show on Saturdays",
      SATURDAYS,
      ["9 Jan – Nesia Ardi", "23 Jan – Jacintha", "30 Jan – Rob Collins"],
      january(2, 16),
    ],
    [
      "a line-up with nights that are sold out",
      FRI_SAT,
      around("15 & 16 Jan – SOLD OUT"),
      january(1, 2),
    ],
  ])("%s", async (_, notes, lines, gone) => {
    for (const day of ["2026-12-25", "2027-01-03", "2027-01-09", "2027-01-16", "2027-01-19"]) {
      const everyWeek = await datesOn(day, notes, []);
      const expected = everyWeek.filter((date) => !gone.includes(date));
      expect({ day, dates: await datesOn(day, notes, lines) }).toEqual({ day, dates: expected });
    }
  });

  // The weekly shows of a run that goes on for more than a year begin with the day of the run.
  it("in a run that goes on for more than a year", async () => {
    const lines = around("15 & 16 Jan – James Flynn").filter((line) => !line.startsWith("22"));
    for (const day of ["2026-12-25", "2027-01-09", "2027-01-16", "2027-01-19"]) {
      const dates = await datesOn(day, FRI_SAT, lines, "Fri, 28 Jan 2028");
      expect(dates).toContain("2027-01-30");
      expect(dates).not.toContain("2027-01-22");
      expect(dates).not.toContain("2027-01-23");
    }
  });
});

describe("SISTIC: a weekly show whose page has dates that are no line-up (#899, made up)", () => {
  const datesWith = (notes: string, ...lines: string[]) => datesOn("2026-12-25", notes, lines);

  // Talks and specials: the doors are open on the other days too.
  it.each([
    ["Monday - Sunday : 10AM - 7PM", ["27 December – Curator's Tour", "30 December – Artist Talk"]],
    ["Monday - Sunday : 10AM - 7PM", ["29 Jan – Artist Talk", "30 Jan – Closing Party"]],
    ["Monday - Saturday : 2PM - 4PM", ["16 January – New Year Special", "23 January – Again"]],
  ])("is on every day of '%s' beside %s", async (notes, lines) => {
    const dates = await datesWith(notes);
    expect(dates.length).toBeGreaterThan(30);
    expect(await datesWith(notes, ...lines)).toEqual(dates);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it.each([
    ["one special night", ["2 Jan – New Year's Special"]],
    ["one special night a month", ["26 Dec – Boxing Day Special", "2 Jan – New Year's Special"]],
    ["one special weekend", ["1 & 2 Jan – New Year's Special"]],
    ["two special nights in a month", ["9 Jan – Album Launch", "16 Jan – Special Guest"]],
    ["notes of the house", ["24 December – kitchen closes at 9pm", "31 December – champagne"]],
    ["the days of a sale", ["Tickets are on sale from 8 & 9 Jan – hurry", "9 Jan – last call"]],
    ["hours", ["8 & 9 Jan: 8pm", "15 & 16 Jan: 8pm"]],
    ["days without a show", ["1 & 2 Jan – No show", "8 & 9 Jan – Closed"]],
    ["no dates", ["A new chapter every weekend"]],
    ["days that do not exist", ["30 Feb – Nesia Ardi", "31 Feb – Jacintha"]],
  ])("is on every week beside %s", async (_, lines) => {
    expect((await comingShows(withLineUp(...lines))).dates).toEqual(EVERY_WEEK);
  });
});
