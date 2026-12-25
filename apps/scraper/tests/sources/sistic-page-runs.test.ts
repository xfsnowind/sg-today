/**
 * Events that SISTIC lists on one day, and whose page has the run or says "Daily" (#849). The site
 * had Moulin Rouge on one evening after its last show, and no exhibition of ArtScience Museum.
 *
 * The listings and the pages are those of 2026-12-25, cut to the fields that date an event.
 */
import type { ScraperEvent } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { takeUpserted } from "../helpers/upsert-capture.js";
import { addDays } from "../../src/lib/dates/sgt-time.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { pageRun } from "../../src/lib/handlers/sistic-detail.js";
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
  /** The ticket buttons. The museum has them under a heading for each month. */
  button_groups?: { title: string; buttons?: { text: string }[] }[];
  /** What the site answers when it is asked for the page. */
  answer?: () => Response;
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
    const { listed: _, answer, ...page } = pages.find((its) => its.alias === alias)!;
    return answer?.() ?? Response.json(page);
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

  // The first show that the notes give from Saturday on is that of a Saturday, at 4pm.
  it.each(["2026-12-25", "2026-12-26"])(
    "starts with the time of its first show, as read on %s",
    async (today) => {
      const row = await rowAt(`${today}T03:00`, {
        alias: "kumar0527",
        listed: ["Thu, 06 May 2027", "Sun, 23 May 2027"],
        event_date: "Thu, 6 May - Sun, 23 May 2027",
        event_date_notes:
          "<p>Off-peak pricing<br>Wed - Thu: 8pm (excluding eve of PH &amp; PH)<br><br>" +
          "Peak pricing<br>Wed - Fri: 8pm (including eve of PH &amp; PH)<br>" +
          "Sat: 4pm &amp; 8pm<br>Sun: 4pm</p>",
      });
      expect(row!.start).toBe("2027-05-06T20:00:00+08:00");
      expect(row!.shows).toHaveLength(5 + 2 * 6);
    },
  );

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

  // Its own page does not say on which weekends the shows are.
  it("keeps its stored row when the page of one show was not read", async () => {
    const row = { id: "id-1", source: "sistic", source_id: festival.alias, status: "active" };
    db.reset({
      events: [
        {
          ...row,
          start_time: "2027-01-22T16:30:00+08:00",
          end_time: "2027-02-28T00:00:00+08:00",
          is_recurring: true,
        },
      ],
      event_occurrences: [{ id: "show-1", event_id: "id-1", date: "2027-01-22" }],
    });
    const down = () => new Response("", { status: 503 });
    const rows = await scrape(
      "2026-12-25T03:00",
      festival,
      ...shows.map((show) => (show.alias.endsWith("c") ? { ...show, answer: down } : show)),
    );
    expect(rows.has(festival.alias)).toBe(false);
    expect(rows.has("kidsfest0227a")).toBe(true);
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ sample: festival.alias, kind: "unwritten" }),
    ]);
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

/** The buttons of a page that sells tickets for these months. */
const tickets = (...months: string[]) => ({ button_groups: months.map((title) => ({ title })) });

/** `count` days from `first` on. */
const daysFrom = (first: string, count: number) =>
  Array.from({ length: count }, (_, i) => addDays(first, i));

describe("SISTIC: one day in the listing, and Daily on the page (#849)", () => {
  const MORE_THAN_HUMAN: Page = {
    alias: "asmmth2026",
    listed: "Sun, 01 Nov 2026",
    event_date: "Daily",
    event_date_notes: "<p>Daily: 9am-6pm<br>(Last Entry at 5pm)</p>",
    publish_end_date_time: "2027-12-31T23:59:00",
    on_sale_date: "2026-10-28T10:00:00",
    images: [{ full_image: "/sites/default/files/2026-10/ASM_MTH_1194x556.jpg" }],
    ...tickets("Dec 2026", "Jan 2027", "Feb 2027"),
  };
  const ES_DEVLIN: Page = {
    ...MORE_THAN_HUMAN,
    alias: "asmed2027",
    listed: "Sun, 28 Feb 2027",
    publish_end_date_time: "2027-07-31T23:59:00",
    on_sale_date: "2026-12-23T10:00:00",
    images: [{ full_image: "/sites/default/files/2026-12/ASM_EsDevlin_1194x556.jpg" }],
    ...tickets("Jan 2027", "Feb 2027"),
  };
  // It left the listing under its own name in July.
  const INSECTS: Page = {
    ...MORE_THAN_HUMAN,
    alias: "asmfwimmfb2026",
    listed: "Wed, 15 Apr 2026",
    event_date_notes:
      "<p>Sun - Thu: 10am - 7pm<br>(Last Admission: 4pm)<br><br>Fri &amp; Sat: 10am - 9pm<br>" +
      "(Last Admission: 6pm)</p>",
    publish_end_date_time: "2027-04-19T23:59:00",
    on_sale_date: "2026-03-04T10:00:00",
    images: [{ full_image: "/sites/default/files/2026-03/ASM_FWIMMFB.jpg" }],
    ...tickets("Apr 2026", "May 2026"),
  };
  // Open since years, and its picture is of November 2024.
  const LIGHT_CANVAS: Page = {
    ...MORE_THAN_HUMAN,
    alias: "digitallightc",
    listed: "Thu, 25 Feb 2027",
    event_date_notes: "<p>Daily: 11am – 9pm\u200b<br>(Last ticket sales at 8pm)\u200b</p>",
    publish_end_date_time: "2040-01-01T00:00:00",
    on_sale_date: "2026-04-01T10:00:00",
    images: [{ full_image: "/sites/default/files/2024-11/DLC Image (1194 x 556).jpg" }],
    button_groups: [
      {
        title: "Digital Light Canvas",
        buttons: [{ text: "December 2026" }, { text: "January 2027" }],
      },
    ],
  };
  const daysOf = (row?: { shows: string[] }) => row?.shows.map((show) => show.slice(0, 10));

  it.each(["2026-12-01", "2026-12-25", "2027-01-28"])(
    "is on every day from today on, when its day in the listing is past: %s",
    async (today) => {
      expect(await rowAt(`${today}T03:00`, MORE_THAN_HUMAN)).toEqual({
        start: `${today}T09:00:00+08:00`,
        end: null, // the page does not say when it closes
        is_recurring: true,
        shows: daysFrom(today, 32).map((day) => `${day} 09:00 18:00`),
      });
      expect(digest()).toEqual([]);
    },
  );

  // It was on from its day in the listing, its last one with a ticket, until 31 March (#863).
  it.each([
    ["2027-02-01", 28],
    ["2027-02-10", 19],
    ["2027-02-28", 1],
  ])(
    "is on until the end of the last month of its tickets: on %s, for %i days",
    async (today, days) => {
      const row = await rowAt(`${today}T03:00`, ES_DEVLIN);
      expect(row).toMatchObject({
        start: `${today}T09:00:00+08:00`,
        end: null,
        is_recurring: true,
      });
      expect(daysOf(row)).toEqual(daysFrom(today, days));
      expect(digest()).toEqual([]);
    },
  );

  // Its tickets went on sale on 23 December, with buttons for January. It opens on 23 January.
  it.each(["2026-12-25", "2027-01-10", "2027-01-31"])(
    "is not on in the month in which it can open on any day, and the digest says so: on %s",
    async (today) => {
      const row = await rowAt(`${today}T03:00`, ES_DEVLIN);
      expect(row).toMatchObject({ start: "2027-02-01T09:00:00+08:00", is_recurring: true });
      expect(daysOf(row)).toEqual(daysFrom("2027-02-01", 28));
      expect(digest()).toEqual([
        expect.stringMatching(/^asmed2027: .*on which day it opens.* from 2027-02-01$/),
      ]);
    },
  );

  it("is on its day in the listing alone while its only month is the one it opens in", async () => {
    const page = {
      ...ES_DEVLIN,
      alias: "asmfwmthed2027",
      listed: "Fri, 26 Feb 2027",
      ...tickets("Jan 2027"),
    };
    expect(await rowAt("2026-12-25T03:00", page)).toMatchObject({
      start: "2027-02-26T09:00:00+08:00",
      is_recurring: false,
      shows: [],
    });
    expect(digest()).toEqual([
      expect.stringMatching(/^asmfwmthed2027: .*The listing stands.*on which day it opens/),
    ]);
  });

  it("is not on its day in the listing when no ticket is for that month, and the digest names it", async () => {
    const page = { ...MORE_THAN_HUMAN, listed: "Mon, 1 Mar 2027" };
    expect(daysOf(await rowAt("2027-02-10T03:00", page))).toEqual(daysFrom("2027-02-10", 19));
    expect(digest()).toEqual([
      expect.stringMatching(/^asmmth2026: .*2027-03-01.*not on the day of the listing/),
    ]);
  });

  it("the digest names a ticket button whose month is not read", async () => {
    const page = { ...MORE_THAN_HUMAN, ...tickets("Dec 2026", "January 2027 - Special Shows") };
    expect(daysOf(await rowAt("2026-12-25T03:00", page))).toEqual(daysFrom("2026-12-25", 7));
    expect(digest()).toEqual([
      expect.stringMatching(/^asmmth2026: .*"January 2027 - Special Shows".*is not read/),
    ]);
  });

  // No other field says on which days it is open.
  it.each([
    ["no buttons", { button_groups: [] }],
    [
      "buttons without a month",
      tickets("Es Devlin: A Memory Palace", "Available from 25 Jan 2027"),
    ],
  ])("is on its day in the listing alone with %s, and the digest names it", async (_, change) => {
    const page = { ...ES_DEVLIN, ...change };
    expect(await rowAt("2026-12-25T03:00", page)).toEqual({
      start: "2027-02-28T09:00:00+08:00",
      end: "2027-02-28T18:00:00+08:00",
      is_recurring: false,
      shows: [],
    });
    expect(digest()).toEqual([expect.stringMatching(/^asmed2027: .*no ticket button has a month/)]);
    expect(await rowAt("2027-03-01T03:00", page)).toBeUndefined();
  });

  it("has the hours of each weekday", async () => {
    const row = await rowAt("2026-06-01T03:00", { ...INSECTS, ...tickets("Jun 2026", "Jul 2026") });
    expect(row!.shows.slice(0, 7)).toEqual([
      "2026-06-01 10:00 19:00",
      "2026-06-02 10:00 19:00",
      "2026-06-03 10:00 19:00",
      "2026-06-04 10:00 19:00",
      "2026-06-05 10:00 21:00",
      "2026-06-06 10:00 21:00",
      "2026-06-07 10:00 19:00",
    ]);
    expect(row!.shows).toHaveLength(32);
  });

  it("is on every day without a time when the page has no hours", async () => {
    const row = await rowAt("2026-12-25T03:00", { ...MORE_THAN_HUMAN, event_date_notes: null });
    expect(row).toMatchObject({ start: "2026-12-25T00:00:00+08:00", end: null });
    expect(row!.shows).toEqual(daysFrom("2026-12-25", 32));
  });

  it("is on until its page is taken down", async () => {
    const page = { ...MORE_THAN_HUMAN, publish_end_date_time: "2027-01-03T23:59:00" };
    expect(daysOf(await rowAt("2026-12-25T03:00", page))).toEqual(daysFrom("2026-12-25", 10));
  });

  // Es Devlin's page is up until 31 July. No ticket is sold after that day.
  it("is not on after the last day of its page, also when that is still answered", async () => {
    const page = { ...ES_DEVLIN, ...tickets("Jul 2027", "Aug 2027") };
    expect(daysOf(await rowAt("2027-07-31T03:00", page))).toEqual(["2027-07-31"]);
    expect(await rowAt("2027-08-01T03:00", page)).toBeUndefined();
    expect(digest()).toEqual([
      expect.stringMatching(/^asmed2027: .*its page was up until 2027-07-31/),
    ]);
  });

  // Nobody changes the page of a ticket when its exhibition closes. It keeps its last months.
  it.each([
    ["2027-03-01", "2027-02-28", MORE_THAN_HUMAN],
    ["2027-03-01", "2027-02-28", ES_DEVLIN],
    ["2026-06-01", "2026-05-31", INSECTS],
    ["2026-12-25", "2026-05-31", INSECTS],
  ])("is not on after its last month: on %s, until %s", async (today, last, page) => {
    expect(await rowAt(`${today}T03:00`, page)).toBeUndefined();
    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({
        subject: page.alias,
        detail: expect.stringMatching(`^${page.alias}: the page says "Daily".* until ${last}$`),
        kind: "unwritten",
      }),
    ]);
  });

  it.each(["10am - 7pm<br>Closed on Tuesdays", "Opens 15 Mar 2027<br>Daily: 9am-6pm"])(
    "the digest names a page that says Daily, and in its notes: %s",
    async (event_date_notes) => {
      const page = { ...MORE_THAN_HUMAN, event_date_notes };
      expect(await rowAt("2026-12-25T03:00", page)).toBeDefined();
      expect(digest()).toEqual([expect.stringMatching(/^asmmth2026: .*"closed" or "opens"/)]);
    },
  );

  describe("an attraction that has been open for years", () => {
    it.each(["2026-12-25", "2027-02-25", "2027-02-26", "2030-06-01"])(
      "is on from today on, on %s",
      async (today) => {
        const row = await rowAt(`${today}T03:00`, LIGHT_CANVAS);
        expect(row).toMatchObject({ start: `${today}T11:00:00+08:00`, end: null });
        expect(row!.shows).toEqual(daysFrom(today, 32).map((day) => `${day} 11:00 21:00`));
        expect(digest()).toEqual([]);
      },
    );

    it.each([
      ["its picture is new", { images: MORE_THAN_HUMAN.images }],
      ["it has no picture", { images: [] }],
      ["its page is up for months", { publish_end_date_time: "2027-12-31T23:59:00" }],
    ])("is on in the months of its tickets alone when %s", async (_, change) => {
      const row = await rowAt("2027-01-10T03:00", { ...LIGHT_CANVAS, ...change });
      expect(daysOf(row)).toEqual(daysFrom("2027-01-10", 22));
    });
  });

  // cdinner1920: its notes name three weekdays with the times of a ship.
  it.each([
    ["Ongoing", "Tue, 29 Sep 2026", "2026-12-25T03:00"],
    ["Daily", ["Wed, 29 Apr 2026", "Thu, 31 Dec 2026"], "2027-01-02T03:00"],
  ] as [string, Page["listed"], string][])(
    "the digest names a page that says %s when the listing has it over",
    async (event_date, listed, now) => {
      const page = { ...MORE_THAN_HUMAN, alias: "cdinner1920", listed, event_date };
      expect(await rowAt(now, page)).toBeUndefined();
      expect(digest()).toEqual([
        expect.stringMatching(`^cdinner1920: the page says "${event_date}".*is over`),
      ]);
    },
  );
});

// The first days that a reader saw were 28 and 29 December 2026, and the last Tuesday was missing.
describe("SISTIC: a page that has the months of its run (#863)", () => {
  const TOUR: Page = {
    alias: "cespw1116",
    listed: ["Mon, 02 Nov 2026", "Tue, 28 Dec 2027"],
    event_date: "Jan -  Dec 2027",
    event_date_notes: "<p>Mon &amp; Tue: 1pm</p>",
    publish_end_date_time: "2027-12-31T23:59:00",
  };

  it.each([
    ["2026-12-26", "2027-01-04"],
    ["2027-03-03", "2027-03-08"],
    ["2027-12-28", "2027-12-28"],
  ])("has the shows of these months, on %s", async (today, next) => {
    const row = await rowAt(`${today}T03:00`, TOUR);
    expect(row).toMatchObject({ start: `${next}T13:00:00+08:00`, is_recurring: true });
    expect(row!.shows).toHaveLength(2 * 52);
    expect(row!.shows[0]).toBe("2027-01-04 13:00");
    expect(row!.shows.at(-1)).toBe("2027-12-28 13:00");
    expect(digest()).toEqual([]);
  });

  it.each([
    ["January to March 2027", "2027-01-04", "2027-03-30", "2027-03-31"],
    ["Jan 2027 - Mar 2027", "2027-01-04", "2027-03-30", "2027-03-31"],
    ["Nov 2026 - Jan 2027", "2026-11-02", "2027-01-26", "2027-01-31"],
    ["December &amp; January 2027", "2026-12-01", "2027-01-26", "2027-01-31"],
    ["February 2027", "2027-02-01", "2027-02-23", "2027-02-28"],
  ])("reads '%s'", async (event_date, first, last, end) => {
    const row = (await rowAt("2026-12-26T03:00", { ...TOUR, event_date }))!;
    expect([row.shows[0], row.shows.at(-1)]).toEqual([`${first} 13:00`, `${last} 13:00`]);
    expect(row.end).toContain(end);
  });

  it("has no show outside the run of the listing", async () => {
    const listed: Page["listed"] = ["Mon, 01 Mar 2027", "Fri, 30 Apr 2027"];
    const { shows } = (await rowAt("2026-12-26T03:00", { ...TOUR, listed }))!;
    expect([shows[0], shows.at(-1)]).toEqual(["2027-03-01 13:00", "2027-04-27 13:00"]);
  });

  it("has no run of its own when the listing has the same months", () => {
    const event = { source_id: "axs-naruto-2027" } as ScraperEvent;
    const bounds = { startDate: "Mon, 01 Feb 2027", endDate: "Wed, 30 Jun 2027" };
    expect(pageRun(event, { event_date: "February 2027 - June 2027" }, bounds)).toBeNull();
  });

  it("has the run of the listing when that is in none of the months, and the digest names it", async () => {
    const row = await rowAt("2026-12-26T03:00", { ...TOUR, event_date: "Jan - Oct 2026" });
    expect(row!.shows.at(-1)).toContain("2027-12-2");
    expect(digest()).toEqual([
      expect.stringMatching(/^cespw1116: .*"Jan - Oct 2026".*no day in common/),
    ]);
  });
});

// The page of the second show said that the event had begun hours before.
describe("SISTIC: two shows on one day (#849)", () => {
  it.each([
    ["frozen0427", "Sat, 03 Apr 2027", "Sat, 3 Apr 2027, 2.30pm & 7.30pm", null, "14:30", "19:30"],
    ["cmat0127", "Mon, 04 Jan 2027", "Mon, 4 Jan 2027, 10.30am & 3pm", null, "10:30", "15:00"],
    ["mob200127", "Sat, 30 Jan 2027", "Sat, 30 Jan 2027 2.30pm & 8pm", null, "14:30", "20:00"],
    [
      "httyd20127",
      "Sat, 23 Jan 2027",
      "Sat, 23 Jan 2027",
      "<p>3pm &amp; 8pm</p>",
      "15:00",
      "20:00",
    ],
  ])("%s has both", async (alias, listed, event_date, event_date_notes, first, second) => {
    const page = { alias, listed, event_date, event_date_notes };
    const row = await rowAt("2026-12-25T03:00", page);
    const day = row!.start.slice(0, 10);
    expect(row).toMatchObject({
      start: `${day}T${first}:00+08:00`,
      is_recurring: true,
      shows: [`${day} ${first}`, `${day} ${second}`],
    });
  });

  it.each([
    ["one show", "Fri, 29 Jan 2027 8pm", null],
    ["one show with its end", "Fri, 29 Jan 2027, 5pm - 7.30pm", null],
    ["one show, and when the doors open", "Fri, 29 Jan 2027, 8pm", "<p>Door open at 7pm</p>"],
    ["two shows on another day than the listing", "Sat, 30 Jan 2027, 2pm & 8pm", null],
  ])("has no sessions with %s", async (_, event_date, event_date_notes) => {
    const page = { alias: "1642564", listed: "Fri, 29 Jan 2027", event_date, event_date_notes };
    const row = await rowAt("2026-12-25T03:00", page);
    expect(row).toMatchObject({ is_recurring: false, shows: [] });
    expect(row!.start).toContain("2027-01-29");
  });

  // Both days and one time: the event was on its first day alone, and without its time.
  it("has the show of each day that the page writes as a run (message0127)", async () => {
    const row = await rowAt("2026-12-25T03:00", {
      alias: "message0127",
      listed: "Sun, 17 Jan 2027",
      event_date: "16 - 17 Jan 2027, 7.30pm",
      event_date_notes: null,
      publish_end_date_time: "2027-01-17T23:59:00",
    });
    expect(row).toMatchObject({
      start: "2027-01-16T19:30:00+08:00",
      shows: ["2027-01-16 19:30", "2027-01-17 19:30"],
    });
  });
});

// The review of #848. The listing alone has no time, and for Moulin Rouge another day.
describe("SISTIC: a page that could not be read", () => {
  const KHUFU: Page = {
    alias: "khufu2027",
    listed: ["Fri, 02 Oct 2026", "Mon, 30 Nov 2026"],
    event_date: "2 Oct 2026 - 2 Apr 2027",
    publish_end_date_time: "2027-04-02T23:59:00",
  };
  const LIGHT_CANVAS: Page = {
    alias: "digitallightc",
    listed: "Thu, 25 Feb 2027",
    event_date: "Daily",
    publish_end_date_time: "2040-01-01T00:00:00",
  };
  const down = () => new Response("", { status: 503 });
  const gone = () => new Response("", { status: 404 });
  const noSuchEvent = () => Response.json({ data: [], header: [] });

  /** Its row as an earlier run left it, with a show on each of `shows`. */
  const store = (page: Page, start_time: string, end_time: string | null, ...shows: string[]) => {
    const id = `id-${page.alias}`;
    const row = { id, source: "sistic", source_id: page.alias, status: "active" };
    db.reset({
      events: [{ ...row, start_time, end_time, is_recurring: shows.length > 0 }],
      event_occurrences: shows.map((date) => ({ id: `${id}-${date}`, event_id: id, date })),
    });
  };
  const storeKhufu = () => store(KHUFU, "2026-10-02T10:00:00+08:00", "2027-04-02T17:00:00+08:00");

  // When the listing has it over too, that the page is gone is an answer.
  it.each([
    ["with a 404", gone],
    ["that it has no such event", noSuchEvent],
  ])("ends with the listing when the page answers %s", async (_, answer) => {
    store(KHUFU, "2026-10-02T10:00:00+08:00", "2027-04-02T17:00:00+08:00", "2026-12-26");
    const row = await rowAt("2026-12-01T03:00", { ...KHUFU, answer });
    expect(row!.end).toContain("2026-11-30");
    expect(row!.is_recurring).toBe(false); // its stored shows are #773
    expect(digest()).toEqual([]);
  });

  it.each([
    ["on the last day of the listing", KHUFU, "2026-11-30T03:00", storeKhufu],
    [
      "that is listed on another day",
      MOULIN,
      "2027-02-20T03:00",
      () => store(MOULIN, "2027-02-20T14:00:00+08:00", "2027-03-28T00:00:00+08:00", "2027-02-20"),
    ],
    [
      "that is over, and that the listing has on a later day",
      MOULIN,
      "2027-03-30T03:00",
      () => store(MOULIN, "2027-03-28T14:00:00+08:00", "2027-03-28T00:00:00+08:00", "2027-03-28"),
    ],
    [
      "that is on every day, and has no end",
      LIGHT_CANVAS,
      "2026-12-26T03:00",
      () => store(LIGHT_CANVAS, "2026-12-25T11:00:00+08:00", null, "2026-12-25", "2026-12-26"),
    ],
  ] as [string, Page, string, () => void][])(
    "leaves the stored row of an event %s alone, and the digest names it",
    async (_, page, now, storeIt) => {
      for (const answer of [down, gone, noSuchEvent]) {
        storeIt();
        expect(await rowAt(now, { ...page, answer })).toBeUndefined();
        expect(drainStructureWarnings()).toEqual([
          expect.objectContaining({
            source: "sistic",
            detail: expect.stringMatching(/^1 event was not written/),
            sample: page.alias,
            kind: "unwritten",
          }),
        ]);
      }
    },
  );

  // A run by the listing is asked for a second time.
  it("writes an event whose page answers the second time", async () => {
    storeKhufu();
    const answers = [down];
    const answer = () => answers.shift()?.() ?? Response.json(page);
    const page = { ...KHUFU, event_date_notes: "Daily: 10am - 5pm" };
    const row = await rowAt("2026-11-30T03:00", { ...page, answer });
    expect(row).toMatchObject({
      start: "2026-10-02T10:00:00+08:00",
      end: "2027-04-02T17:00:00+08:00",
    });
    expect(digest()).toEqual([]);
  });

  it("leaves every row alone when the stored rows cannot be read either", async () => {
    db.fault = ({ table }) => (table === "events" ? { error: { message: "timeout" } } : undefined);
    expect(await rowAt("2026-12-25T03:00", { ...MOULIN, answer: down })).toBeUndefined();
  });

  it("writes a new event as the listing has it", async () => {
    const row = await rowAt("2026-12-25T03:00", { ...MOULIN, answer: down });
    expect(row).toMatchObject({ start: "2027-04-04T00:00:00+08:00", is_recurring: false });
    expect(digest()).toEqual([]);
  });
});
