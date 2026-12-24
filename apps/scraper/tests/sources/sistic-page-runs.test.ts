/**
 * Events that SISTIC lists on one day, and whose page has the run or says "Daily" (#849). The site
 * had Moulin Rouge on one evening after its last show, and no exhibition of ArtScience Museum.
 *
 * The listings and the pages are those of 2026-12-25, cut to the fields that date an event.
 */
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
import { parseOccurrenceText } from "../../src/lib/occurrences/occurrence-text-parser.js";
import { scrapeSistic } from "../../src/sources/sistic.js";

interface Page {
  alias: string;
  title?: string;
  /** The day of the listing, or its first and its last day. */
  listed: string | [string, string];
  event_date: string;
  event_date_notes?: string | null;
  publish_end_date_time?: string;
  on_sale_date?: string;
  images?: { full_image: string }[];
}

/** What a run at `now` (SGT) writes, by the id of the event. */
async function scrape(now: string, ...pages: Page[]) {
  vi.setSystemTime(new Date(`${now}+08:00`));
  const data = pages.map(({ alias, title = alias, listed }) => {
    const [start_date, end_date] = [listed].flat().length > 1 ? listed : [listed, listed].flat();
    const event_date = `${start_date.slice(0, 11)} - ${end_date}`;
    return { alias, title, start_date, end_date, event_date };
  });
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.includes("/api/event-detail")) {
      return Response.json({ total_records: data.length, data });
    }
    const alias = new URL(url).searchParams.get("code");
    const { listed: _, ...page } = pages.find((its) => its.alias === alias)!;
    return Response.json(page);
  });
  await scrapeSistic();
  return new Map(
    takeUpserted().map((row) => [
      row.source_id,
      {
        start: row.start_time,
        end: row.end_time,
        is_recurring: row.is_recurring ?? false,
        shows: (row._pendingOccurrences ?? []).map((o) =>
          [o.date, o.start_time, o.end_time].filter(Boolean).join(" "),
        ),
      },
    ]),
  );
}

/** What such a run writes for one event, or undefined when it writes no row. */
const rowAt = async (now: string, page: Page) => (await scrape(now, page)).get(page.alias);

const digest = () => drainStructureWarnings().map(({ detail }) => detail);

const MOULIN: Page = {
  alias: "moulin0427",
  listed: "Sun, 04 Apr 2027",
  event_date: "Tue, 16 Feb - Sun, 28 Mar 2027",
  event_date_notes:
    "<p>Off-peak pricing<br>Tues – Wed: 8pm (excluding PH)<br><br>Peak pricing<br>" +
    "Wed &amp; Thurs: 8pm (including PH)<br>Sun: 2pm &amp; 7pm<br><br>Super Peak pricing<br>" +
    "Thurs &amp; Fri: 8pm (including eve of PH &amp; PH)<br>Sat: 2pm &amp; 8pm</p>",
  publish_end_date_time: "2027-04-04T23:59:00",
};
const MJ: Page = {
  alias: "mjthemusical0927",
  listed: "Sat, 31 Jul 2027",
  event_date: "1 Aug – 29 Aug 2027",
  event_date_notes:
    "<p>Off-peak pricing<br>Tues – Thu: 8pm<br>Sun: 7pm (excluding eve of PH &amp; PH)<br><br>" +
    "Peak pricing<br>Fri: 8pm<br>Sat: 2pm &amp; 8pm<br>" +
    "Sun: 1.30pm &amp; 7pm (including eve of PH &amp; PH)</p>",
  publish_end_date_time: "2027-09-19T23:59:00",
};
const KIDSFEST: Page = {
  alias: "kidsfest0227",
  title: "KidsFest! 2027",
  listed: "Sun, 28 Feb 2027",
  event_date: "22 January – 28 February 2027",
  publish_end_date_time: "2027-02-28T23:59:00",
};

beforeEach(() => {
  db.reset();
  resetStructureWarnings();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SISTIC: one day in the listing, and a run on the page (#849)", () => {
  const withoutNotes = (page: Page): Page => ({ ...page, event_date_notes: null });

  it.each([
    [MOULIN, "2027-02-16", "2027-03-28", "2027-03-29"],
    [MJ, "2027-08-01", "2027-08-29", "2027-08-30"],
    [KIDSFEST, "2027-01-22", "2027-02-28", "2027-03-01"],
  ])("$alias is on from the first to the last day of its page", async (page, first, last, over) => {
    const run = { start: `${first}T00:00:00+08:00`, end: `${last}T00:00:00+08:00` };
    for (const day of ["2026-12-25", first, last]) {
      expect(await rowAt(`${day}T03:00`, withoutNotes(page))).toMatchObject(run);
    }
    expect(await rowAt(`${over}T03:00`, withoutNotes(page))).toBeUndefined();
  });

  // Whether the day of the listing has a show too, neither says.
  it.each([
    [MOULIN, "2027-04-04"],
    [MJ, "2027-07-31"],
  ])("the digest names $alias, whose day in the listing is not in that run", async (page, day) => {
    await rowAt("2026-12-25T03:00", page);
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        source: "sistic",
        subject: page.alias,
        detail:
          `${page.alias}: the page says "${page.event_date}", and the listing ${day}. ` +
          "The page stands, and the event is not on the day of the listing",
        kind: "unwritten",
      }),
    ]);
  });

  it("the digest does not name a run that has the day of the listing", async () => {
    await rowAt("2026-12-25T03:00", withoutNotes(KIDSFEST));
    expect(digest()).toEqual([]);
  });

  it.each([
    ["was not changed since last year", { event_date: "1 Aug – 29 Aug 2026" }, "336 days apart"],
    [
      "is taken down before",
      { publish_end_date_time: "2027-08-20T23:59:00" },
      "not up until 2027-08-29",
    ],
    ["has another weekday", { event_date: "1 Aug – Mon, 29 Aug 2027" }, "another weekday"],
    // 1 August was a Monday in 2022.
    [
      "has the weekday of another year",
      { event_date: "Mon, 1 Aug – Sun, 29 Aug 2027" },
      "from 2022-08-01 on, and longer than a year",
    ],
    ["says more", { event_date: "1 Aug – 29 Aug 2027 (except 9 Aug)" }, "that is not one run"],
  ])("stays on the day of the listing when the page %s", async (_, change, doubt) => {
    const row = await rowAt("2026-12-25T03:00", { ...withoutNotes(MJ), ...change });
    expect(row!.start).toContain("2027-07-31");
    expect(digest()).toEqual([expect.stringMatching(`^mjthemusical0927: .*${doubt}`)]);
  });
});

// The shows of a week stand under their prices, and one that costs more on a holiday stands there
// twice. Each week was counted by hand: 8 shows, and none on a Monday.
describe("SISTIC: a week of shows under their prices (#849)", () => {
  const between = (shows: string[], from: string, to: string) =>
    shows.filter((show) => show >= from && show.slice(0, 10) <= to);

  it("has the 48 shows of Moulin Rouge", async () => {
    const row = await rowAt("2026-12-25T03:00", MOULIN);
    expect(row).toMatchObject({
      start: "2027-02-16T20:00:00+08:00",
      is_recurring: true,
    });
    expect(row!.end).toContain("2027-03-28");
    expect(row!.shows).toHaveLength(6 * 8);
    expect(row!.shows.at(-1)).toBe("2027-03-28 19:00");
    expect(between(row!.shows, "2027-02-22", "2027-02-28")).toEqual([
      "2027-02-23 20:00",
      "2027-02-24 20:00",
      "2027-02-25 20:00",
      "2027-02-26 20:00",
      "2027-02-27 14:00",
      "2027-02-27 20:00",
      "2027-02-28 14:00",
      "2027-02-28 19:00",
    ]);
  });

  it("has the 34 shows of MJ", async () => {
    const row = await rowAt("2026-12-25T03:00", MJ);
    expect(row).toMatchObject({ start: "2027-08-01T13:30:00+08:00", is_recurring: true });
    expect(row!.shows).toHaveLength(2 + 4 * 8);
    expect(row!.shows.at(-1)).toBe("2027-08-29 19:00");
    expect(between(row!.shows, "2027-08-02", "2027-08-08")).toEqual([
      "2027-08-03 20:00",
      "2027-08-04 20:00",
      "2027-08-05 20:00",
      "2027-08-06 20:00",
      "2027-08-07 14:00",
      "2027-08-07 20:00",
      "2027-08-08 13:30",
      "2027-08-08 19:00",
    ]);
  });

  it.each([
    ["the opening day", "2027-02-16T03:00", "2027-02-16T20:00:00+08:00"],
    ["a Monday", "2027-03-01T03:00", "2027-03-02T20:00:00+08:00"],
    ["the last day", "2027-03-28T03:00", "2027-03-28T14:00:00+08:00"],
  ])("starts with the next show on %s", async (_, now, start) => {
    const row = await rowAt(now, MOULIN);
    expect(row!.start).toBe(start);
    expect(row!.shows).toHaveLength(48);
  });

  // The rest of it would be a week with a show too few, or with a wrong time.
  it("has no show of a week that is read in part, and the digest names it", async () => {
    const event_date_notes = MOULIN.event_date_notes!.replace("Sat: 2pm", "Sat matinee: 2pm");
    const row = await rowAt("2026-12-25T03:00", { ...MOULIN, event_date_notes });
    expect(row).toMatchObject({ is_recurring: false, shows: [] });
    expect([row!.start, row!.end].map((time) => time!.slice(0, 10))).toEqual([
      "2027-02-16",
      "2027-03-28",
    ]);
    expect(digest()).toContain(
      '"Sat matinee: 2pm & 8pm" cannot be read, so no show of its week is',
    );
  });

  // Without prices the brackets say that there is no show.
  it("does not pass over a holiday in another text", () => {
    const run = { startDate: "2027-02-16", endDate: "2027-03-28" };
    const notes = "Tues - Wed: 8pm (excluding PH)<br>Sat: 2pm & 8pm";
    const read = parseOccurrenceText(notes, MOULIN.event_date, "sistic", run);
    expect(read?.slots).toBeUndefined();
  });
});

// The page has the weekdays of each show and not its weekends. Each show has a row and a page too.
describe("SISTIC: a festival beside its shows (#849)", () => {
  const WEEKEND = "Fri: 4.30pm &amp; 7pm<br>Sat &amp; Sun: 11am, 2pm &amp; 4.30pm";
  const SHOWS: [string, string, string, string][] = [
    ["a", "Room on the Broom", WEEKEND, "Fri, 22 Jan 2027 - Sun, 24 Jan 2027"],
    [
      "b",
      "Horrible Histories: Awful Egyptians",
      "Fri: 4.30pm &amp; 7pm<br>Sat: 4.30pm<br>Sun: 11am &amp; 2pm",
      "Fri, 29 Jan 2027 - Sun, 31 Jan 2027",
    ],
    [
      "c",
      "Horrible Histories: Best of Barmy Britain",
      "Sat: 11am &amp; 2pm<br>Sun: 4.30pm",
      "Sat, 30 Jan 2027 - Sun, 31 Jan 2027",
    ],
    ["d", "The Gruffalo", WEEKEND, "Fri, 12 Feb 2027 - Sun, 21 Feb 2027"],
    ["e", "Stick Man", WEEKEND, "Fri, 26 Feb 2027 - Sun, 28 Feb 2027"],
  ];
  const festival: Page = {
    ...KIDSFEST,
    event_date_notes: `<p>${SHOWS.map(([, title, notes]) => `${title}<br>${notes}`).join("<br><br>")}</p>`,
  };
  const shows = SHOWS.map(([letter, title, notes, event_date]): Page => {
    const [first, last] = event_date.split(" - ");
    return {
      alias: `kidsfest0227${letter}`,
      title,
      listed: [first, last],
      event_date,
      event_date_notes: `<p>${notes}</p>`,
      publish_end_date_time: "2027-02-28T23:59:00",
    };
  });
  const daysOf = (row?: { shows: string[] }) => [...new Set(row!.shows.map((s) => s.slice(5, 10)))];

  it("is on when one of them is, and not on the weekend between two of them", async () => {
    const rows = await scrape("2026-12-25T03:00", festival, ...shows);
    const row = rows.get("kidsfest0227")!;
    expect(row).toMatchObject({ start: "2027-01-22T16:30:00+08:00", is_recurring: true });
    expect(row.end).toContain("2027-02-28");
    expect(daysOf(row)).toEqual([
      ...["01-22", "01-23", "01-24", "01-29", "01-30", "01-31"],
      ...["02-12", "02-13", "02-14", "02-19", "02-20", "02-21", "02-26", "02-27", "02-28"],
    ]);
    const all = shows.flatMap(({ alias }) => rows.get(alias)!.shows);
    expect(row.shows).toEqual(all.sort());
    expect(row.shows).toHaveLength(40);
    expect(digest()).toEqual([]);
  });

  it("goes on with the shows that are still to come", async () => {
    const rows = await scrape("2027-02-22T03:00", festival, shows[4]);
    const row = rows.get("kidsfest0227")!;
    expect(row.start).toBe("2027-02-26T16:30:00+08:00");
    expect(daysOf(row)).toEqual(["02-26", "02-27", "02-28"]);
  });

  // jason0527 and jason0527a are two evenings of one comedian.
  it("is not made of another event whose id is longer by a letter", async () => {
    const evening = (alias: string, listed: string, title: string): Page => ({
      alias,
      title,
      listed,
      event_date: `${listed}, 8pm`,
    });
    const rows = await scrape(
      "2026-12-25T03:00",
      evening("jason0527", "Fri, 21 May 2027", "Jason Leong"),
      evening("jason0527a", "Wed, 19 May 2027", "Jason Leong"),
    );
    expect(rows.get("jason0527")).toMatchObject({
      start: "2027-05-21T20:00:00+08:00",
      is_recurring: false,
    });
  });
});
