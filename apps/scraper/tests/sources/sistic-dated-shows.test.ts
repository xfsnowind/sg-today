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

/** SISTIC's listing and detail of 2026-12-23, cut to the fields that date an event. */
const PIANO_SALON = {
  alias: "lite_ffpianosalon0204",
  start_date: "Fri, 02 Apr 2027",
  end_date: "Sun, 04 Apr 2027",
  listed: "Fri, 02 Apr - Sun, 04 Apr 2027",
  event_date: "Fri, 02 Apr - Sun, 04 Apr 2027",
  event_date_notes: "<p>Fri, 02 April 2027 8PM - 9PM</p><p>Sun, 04 April 2027 12PM - 1PM</p>",
};
const MARK_LEE = {
  alias: "marklee0127",
  start_date: "Fri, 08 Jan 2027",
  end_date: "Sun, 10 Jan 2027",
  listed: "Fri, 08 Jan - Sun, 10 Jan 2027",
  event_date: "Fri, 8 Jan - Sat 9 Jan 2027, 8pm",
  event_date_notes: null as string | null,
};

type Page = typeof MARK_LEE & { publish_end_date_time?: string; isDown?: boolean };

/** What a run at `now` (SGT) writes for the event, or undefined when it writes no row. */
async function rowAt(
  now: string,
  { listed, event_date, event_date_notes, publish_end_date_time, isDown, ...event }: Page,
) {
  vi.setSystemTime(new Date(`${now}+08:00`));
  const listing = { ...event, title: event.alias, event_date: listed };
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.includes("/api/event-detail")) {
      return Response.json({ total_records: 1, data: [listing] });
    }
    if (isDown) return new Response("", { status: 503 });
    return Response.json({ event_date, event_date_notes, publish_end_date_time });
  });
  await scrapeSistic();
  const [row] = takeUpserted();
  return (
    row && {
      start: row.start_time,
      end: row.end_time,
      is_recurring: row.is_recurring ?? false,
      shows: (row._pendingOccurrences ?? []).map((o) =>
        [o.date, o.start_time, o.end_time].filter(Boolean).join(" "),
      ),
    }
  );
}

describe("SISTIC: an event whose page dates each show (#531)", () => {
  beforeEach(() => {
    db.reset();
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe("Final Fantasy Piano Salon: a line per show, the month written in full", () => {
    const shows = ["2027-04-02 20:00 21:00", "2027-04-04 12:00 13:00"];

    it("before the run", async () => {
      // The end was the first show's 9pm on the last day (#834).
      expect(await rowAt("2026-12-24T03:00", PIANO_SALON)).toEqual({
        start: "2027-04-02T20:00:00+08:00",
        end: "2027-04-04T13:00:00+08:00",
        is_recurring: true,
        shows,
      });
    });

    it("between the shows", async () => {
      expect(await rowAt("2027-04-03T03:00", PIANO_SALON)).toEqual({
        start: "2027-04-04T12:00:00+08:00",
        end: "2027-04-04T13:00:00+08:00",
        is_recurring: true,
        shows,
      });
    });

    it("after the last", async () => {
      expect(await rowAt("2027-04-04T15:00", PIANO_SALON)).toBeUndefined();
    });
  });

  describe("MARK LEE: no notes, two days and one time in event_date", () => {
    const row = {
      start: "2027-01-08T20:00:00+08:00",
      end: "2027-01-10T00:00:00+08:00",
      is_recurring: true,
      shows: ["2027-01-08 20:00", "2027-01-09 20:00"],
    };

    it("before the run", async () => {
      expect(await rowAt("2026-12-24T03:00", MARK_LEE)).toEqual(row);
    });

    it("between the shows", async () => {
      expect(await rowAt("2027-01-09T03:00", MARK_LEE)).toEqual(row);
    });

    // The listing names the 10th as the last day, and a run is written through its last
    // day (#182, it was not before). The row and its two shows stay as they were.
    it("on the last day of the listing", async () => {
      expect(await rowAt("2027-01-10T03:00", MARK_LEE)).toEqual(row);
    });

    it("after the run", async () => {
      expect(await rowAt("2027-01-11T03:00", MARK_LEE)).toBeUndefined();
    });
  });

  // #443, #182: a row that the site lists is not written over with the placeholder day
  // of an entry without a readable date. At 03:00 that day is yesterday, so the show
  // left the site on its last day.
  it("leaves the stored run alone through its last day when its date cannot be read", async () => {
    const undated = { ...MARK_LEE, listed: "10th January 2027", event_date: "10th January 2027" };
    const entry = { ...undated, start_date: null, end_date: null } as unknown as typeof MARK_LEE;
    const stored = {
      source: "sistic",
      source_id: MARK_LEE.alias,
      status: "active",
      start_time: "2027-01-08T12:00:00+00:00",
      end_time: "2027-01-09T16:00:00+00:00",
    };
    db.reset({ events: [stored] });
    expect(await rowAt("2027-01-10T03:00", entry)).toBeUndefined();
    expect(await rowAt("2027-01-11T03:00", entry)).toBeDefined();
  });

  it("reads an event_date with HTML in it", async () => {
    const event_date = "<b>8 &amp; 9 Jan 2027</b>, 8pm";
    expect(await rowAt("2026-12-24T03:00", { ...MARK_LEE, event_date })).toMatchObject({
      shows: ["2027-01-08 20:00", "2027-01-09 20:00"],
    });
  });

  it.each([
    ["Fri, 8 Jan - Sun 10 Jan 2027, 8pm"],
    ["Fri, 8 Jan 2027, 7.30pm - Sun, 10 Jan 2027, 7.30pm"],
    ["Daily except Mondays, 10am - 6pm"],
    ["9 &amp; 10 Jan 2027, 2pm<br>Open daily"],
  ])("keeps a run whose event_date names no single shows as one row: %s", async (event_date) => {
    expect(await rowAt("2026-12-24T03:00", { ...MARK_LEE, event_date })).toMatchObject({
      is_recurring: false,
      shows: [],
    });
  });

  it("gives a day without a year the year of the listing", async () => {
    const autumn = {
      ...MARK_LEE,
      start_date: "Fri, 08 Oct 2027",
      end_date: "Sat, 09 Oct 2027",
      listed: "Fri, 08 Oct - Sat, 09 Oct 2027",
      event_date: "Fri, 8 Oct & Sat, 9 Oct, 8pm",
    };
    expect((await rowAt("2026-12-24T03:00", autumn)).shows).toEqual([
      "2027-10-08 20:00",
      "2027-10-09 20:00",
    ]);
  });

  // The 14th is a Wednesday. As a Thursday it is that of 2022, and then the next show is a
  // Saturday of December.
  it.each(["Wed", "Thu"])(
    "starts with the first of the shows, '%s, 14 Apr' (#751)",
    async (day) => {
      const event_date = `${day}, 14 Apr - Sat, 24 Apr 2027`;
      const row = await rowAt("2026-12-24T03:00", {
        alias: "title0427",
        start_date: "Wed, 14 Apr 2027",
        end_date: "Sat, 24 Apr 2027",
        listed: event_date,
        event_date,
        event_date_notes: "<p>Wed - Fri (14 Apr - 23 Apr 2027): 8pm<br>Sat: 4pm</p>",
      });
      expect(row).toMatchObject({ start: "2027-04-14T20:00:00+08:00", is_recurring: true });
      expect(row.shows).toEqual([
        "2027-04-14 20:00",
        "2027-04-15 20:00",
        "2027-04-16 20:00",
        "2027-04-17 16:00",
        "2027-04-21 20:00",
        "2027-04-22 20:00",
        "2027-04-23 20:00",
        "2027-04-24 16:00",
      ]);
    },
  );

  // A session outside the run gave the first day of the run its hours: 3pm, then 10am.
  it.each([
    ["a preview before it", "Preview (13 Apr 2027): 3pm<br>Thu & Fri (15 Apr - 16 Apr 2027): 8pm"],
    [
      "the hours of the box office",
      "Thu & Fri (15 Apr - 16 Apr 2027): 8pm<br>Box office: Mon - Fri (1 Apr - 16 Apr 2027): 10am - 6pm",
    ],
  ])("starts with the first show of the run beside %s (#751)", async (_, event_date_notes) => {
    // The last two are not read as a run. The listing's first day stands in for its start.
    for (const event_date of [
      "Thu, 15 Apr - Fri, 16 Apr 2027",
      "15 Apr - 16 Apr 2027",
      "Thu, 15 Apr - Fri 16 Apr 2027, 8pm",
    ]) {
      const row = await rowAt("2026-12-24T03:00", {
        alias: "title0427",
        start_date: "Thu, 15 Apr 2027",
        end_date: "Fri, 16 Apr 2027",
        listed: "Thu, 15 Apr - Fri, 16 Apr 2027",
        event_date,
        event_date_notes,
      });
      expect(row, event_date).toMatchObject({ start: "2027-04-15T20:00:00+08:00" });
      expect(row.shows).toEqual(expect.arrayContaining(["2027-04-15 20:00", "2027-04-16 20:00"]));
    }
  });

  // As a Thursday the 14th is that of 2022, and then the next show is a Friday of December, 8pm.
  it.each(["Wed", "Thu"])(
    "starts at the time of the first show beside weekdays, '%s, 14 Apr' (#764)",
    async (day) => {
      const event_date = `${day}, 14 Apr - Sat, 24 Apr 2027`;
      const row = await rowAt("2026-12-24T03:00", {
        alias: "title0427",
        start_date: "Wed, 14 Apr 2027",
        end_date: "Sat, 24 Apr 2027",
        listed: event_date,
        event_date,
        event_date_notes: "<p>Wed, 14 Apr 2027: 3pm<br>Fri: 8pm</p>",
      });
      expect(row).toMatchObject({
        start: "2027-04-14T15:00:00+08:00",
        shows: ["2027-04-14 15:00", "2027-04-16 20:00", "2027-04-23 20:00"],
      });
    },
  );

  // It took "Sat," for every Saturday, and the event stayed on the 17th.
  it("goes on to the show in brackets when the dated one is over (#764)", async () => {
    const event_date = "Sat, 17 Apr - Sun, 18 Apr 2027";
    const row = await rowAt("2027-04-18T03:00", {
      alias: "title0427",
      start_date: "Sat, 17 Apr 2027",
      end_date: "Sun, 18 Apr 2027",
      listed: event_date,
      event_date,
      event_date_notes: "<p>Sat, 17 Apr 2027: 8pm<br>Sun (18 Apr 2027): 3pm</p>",
    });
    expect(row).toMatchObject({
      start: "2027-04-18T15:00:00+08:00",
      shows: ["2027-04-17 20:00", "2027-04-18 15:00"],
    });
  });

  // The site shows an event with sessions by these alone, and a row that has ended is not
  // written. So days in brackets that are over must not be all that is read (#751 review).
  describe("days in brackets beside the hours of the run", () => {
    /** The run and the event_date of the SkyPark Observation Deck. */
    const DECK = {
      alias: "cskypark2018",
      start_date: "Wed, 30 Nov 2022",
      end_date: "Fri, 31 Dec 2027",
      listed: "Daily",
      event_date: "Daily",
      event_date_notes: "Mon - Sun: 9am - 9pm<br>Fri & Sat (25 Dec - 26 Dec 2026): 12pm - 6pm",
    };
    const PLAY = {
      alias: "title0427",
      start_date: "Wed, 14 Apr 2027",
      end_date: "Sat, 24 Apr 2027",
      listed: "14 Apr - 24 Apr 2027",
      event_date: "14 Apr - 24 Apr 2027",
      event_date_notes: "Thu & Fri (15 Apr - 16 Apr 2027): 3pm - 5pm<br>Sat: 8pm - 10pm",
    };

    it.each([
      ["before them", "2026-12-24"],
      ["after them", "2026-12-28"],
    ])("has the daily hours of a run that event_date does not name, %s", async (_, today) => {
      const row = await rowAt(`${today}T03:00`, DECK);
      expect(row).toMatchObject({
        start: `${today}T09:00:00+08:00`,
        end: "2027-12-31T21:00:00+08:00",
        shows: expect.arrayContaining([
          "2026-12-25 12:00 18:00",
          "2026-12-26 12:00 18:00",
          "2026-12-28 09:00 21:00",
          "2027-06-30 09:00 21:00",
        ]),
      });
      expect(row.shows).not.toContain("2026-12-25 09:00 21:00");
    });

    // A run of ten days without weekdays gets no sessions (`shouldGenerateOccurrences`).
    it.each([
      ["before them", "2027-04-14", "2027-04-15T15:00:00+08:00"],
      ["after them", "2027-04-19", "2027-04-24T20:00:00+08:00"],
    ])("goes on to the Saturdays of a run without weekdays, %s", async (_, today, start) => {
      expect(await rowAt(`${today}T03:00`, PLAY)).toEqual({
        start,
        end: "2027-04-24T22:00:00+08:00",
        is_recurring: false,
        shows: [],
      });
    });

    // One date in brackets, and no range (#764).
    it.each([
      ["before it", "2026-12-24"],
      ["after it", "2026-12-26"],
    ])("has the daily hours beside a day in brackets, %s", async (_, today) => {
      const event_date_notes = "Mon - Sun: 9am - 9pm<br>Fri (25 Dec 2026): 12pm - 6pm";
      const row = await rowAt(`${today}T03:00`, { ...DECK, event_date_notes });
      expect(row).toMatchObject({
        start: `${today}T09:00:00+08:00`,
        end: "2027-12-31T21:00:00+08:00",
        shows: expect.arrayContaining(["2026-12-25 12:00 18:00", "2026-12-26 09:00 21:00"]),
      });
      expect(row.shows).not.toContain("2026-12-25 09:00 21:00");
    });

    it.each([
      ["before it", "2027-04-13", "2027-04-14T15:00:00+08:00"],
      ["after it", "2027-04-15", "2027-04-17T20:00:00+08:00"],
    ])("goes on to the Saturdays after a day in brackets, %s", async (_, today, start) => {
      const event_date_notes = "Wed (14 Apr 2027): 3pm - 5pm<br>Sat: 8pm - 10pm";
      expect(await rowAt(`${today}T03:00`, { ...PLAY, event_date_notes })).toMatchObject({
        start,
        end: "2027-04-24T22:00:00+08:00",
      });
    });

    it.each([
      ["a line that is not read", `${PLAY.event_date_notes}<br>Doors open at 7pm`],
      ["days of the run that no line names", "Thu & Fri (15 Apr - 16 Apr 2027): 3pm - 5pm"],
    ])("keeps the row after them beside %s", async (_, event_date_notes) => {
      const event_date = "Wed, 14 Apr - Sat, 24 Apr 2027";
      const run = { listed: event_date, event_date, event_date_notes };
      const row = await rowAt("2027-04-19T03:00", { ...PLAY, ...run });
      expect(row).toMatchObject({
        end: expect.stringContaining("2027-04-24"),
        shows: ["2027-04-15 15:00 17:00", "2027-04-16 15:00 17:00"],
      });
    });

    it("ends the run on the morning after its last day when the shows go past midnight", async () => {
      const event_date = "Wed, 14 Apr - Sat, 24 Apr 2027";
      const event_date_notes = "Thu & Fri (15 Apr - 16 Apr 2027): 10pm - 1am";
      const run = { listed: event_date, event_date, event_date_notes };
      const row = await rowAt("2027-04-20T03:00", { ...PLAY, ...run });
      expect(row?.end).toBe("2027-04-25T01:00:00+08:00");
    });

    // The listing gives a day without an hour, and that is its midnight.
    it("keeps the row on the last day of the run after a show without a closing hour", async () => {
      const event_date = "Wed, 14 Apr - Sat, 24 Apr 2027";
      const event_date_notes = "Thu & Fri (15 Apr - 16 Apr 2027): 8pm";
      const run = { listed: event_date, event_date, event_date_notes };
      expect(await rowAt("2027-04-24T03:00", { ...PLAY, ...run })).toMatchObject({
        end: "2027-04-24T20:00:00+08:00",
        shows: ["2027-04-15 20:00", "2027-04-16 20:00"],
      });
    });

    it.each([
      // Each year of the run has a Thursday and a Friday in it.
      ["a range", "Thu & Fri (13 Apr - 20 Apr): 3pm - 5pm", "2026-12-24"],
      ["two dates", "Thursday (12 Mar, 19 Mar) : 3PM - 5PM", "2022-11-30"],
    ])("keeps the row when neither %s nor the run says the year", async (_, notes, start) => {
      const event_date = "Wed, 30 Nov 2022 - Fri, 31 Dec 2027";
      const row = await rowAt("2026-12-24T03:00", {
        ...DECK,
        listed: event_date,
        event_date,
        event_date_notes: notes,
      });
      expect(row).toMatchObject({
        start: `${start}T15:00:00+08:00`,
        end: "2027-12-31T17:00:00+08:00",
      });
    });
  });

  // The weekday names of "Fri, 01 Jan - Sun, 14 Feb 2027" say that the event has sessions. These
  // runs have none, and the site shows an event without sessions on every day of its row.
  describe("weekdays in a run that is written without weekday names", () => {
    const winter = (end_date: string, event_date: string, event_date_notes: string) => ({
      alias: "winter0127",
      start_date: "Fri, 01 Jan 2027",
      end_date,
      listed: event_date,
      event_date,
      event_date_notes,
    });
    const days = (row: Awaited<ReturnType<typeof rowAt>>) => row.shows.map((s) => s.slice(0, 10));

    it.each([
      ["2026-12-24", 367],
      ["2026-12-26", 368],
    ])("has the daily hours beside a date without brackets, on %s (#787)", async (today, shows) => {
      const row = await rowAt(`${today}T03:00`, {
        alias: "cskypark2018",
        start_date: "Wed, 30 Nov 2022",
        end_date: "Fri, 31 Dec 2027",
        listed: "Daily",
        event_date: "Daily",
        event_date_notes: "Mon - Sun: 9am - 9pm<br>25 Dec 2026: 12pm - 6pm",
      });
      expect(row.end).toBe("2027-12-31T21:00:00+08:00");
      expect(row.shows).toHaveLength(shows);
      expect(row.shows).toEqual(
        expect.arrayContaining(["2026-12-25 12:00 18:00", "2026-12-26 09:00 21:00"]),
      );
      expect(row.shows).not.toContain("2026-12-25 09:00 21:00");
    });

    // The 16th is a Saturday, with another hour.
    it.each([
      ["2026-12-24", "2027-01-01T20:00:00+08:00"],
      ["2027-01-10", "2027-01-16T15:00:00+08:00"],
      ["2027-01-20", "2027-01-23T20:00:00+08:00"],
    ])("has the Saturdays beside a date of its own, on %s (#787)", async (today, start) => {
      const notes = "Sat: 8pm<br>16 Jan 2027: 3pm";
      const row = await rowAt(
        `${today}T03:00`,
        winter("Sun, 28 Mar 2027", "1 Jan - 28 Mar 2027", notes),
      );
      expect(row.start).toBe(start);
      expect(row.shows).toHaveLength(13);
      expect(row.shows.slice(0, 4)).toEqual([
        "2027-01-02 20:00",
        "2027-01-09 20:00",
        "2027-01-16 15:00",
        "2027-01-23 20:00",
      ]);
    });

    // From 31 January on fewer than 14 days were left after the next show, and it was on every day.
    it.each(["2027-01-30", "2027-01-31", "2027-02-06", "2027-02-08"])(
      "is on for the Saturdays alone until the run ends, on %s (#788)",
      async (today) => {
        const event = winter("Sun, 14 Feb 2027", "1 Jan - 14 Feb 2027", "Sat: 8pm");
        const row = await rowAt(`${today}T03:00`, event);
        expect(row.is_recurring).toBe(true);
        expect(days(row).filter((day) => day >= today)).toEqual(
          ["2027-01-30", "2027-02-06", "2027-02-13"].filter((day) => day >= today),
        );
      },
    );

    // The listing gives the last day as its midnight, and that was taken for the night before.
    it.each(["1 Jan - 13 Feb 2027", "Daily"])(
      "has the show on the last day of '%s'",
      async (run) => {
        const row = await rowAt("2027-02-01T03:00", winter("Sat, 13 Feb 2027", run, "Sat: 8pm"));
        expect(days(row).at(-1)).toBe("2027-02-13");
      },
    );

    it("is on for the day in brackets alone near the end of the run (#788)", async () => {
      const event = winter(
        "Sun, 28 Mar 2027",
        "1 Jan - 28 Mar 2027",
        "Wed (17 Mar 2027): 9am - 9pm",
      );
      expect(await rowAt("2027-03-23T03:00", event)).toMatchObject({
        is_recurring: true,
        shows: ["2027-03-17 09:00 21:00"],
      });
    });

    // The last show is on the 21st, and the row ends with it.
    it("counts the days of the run and not those up to the last show (#788)", async () => {
      const event = {
        ...winter(
          "Fri, 26 Feb 2027",
          "12 Feb - 26 Feb 2027",
          "Sat & Sun: 12pm<br>18 Feb 2027: 3pm",
        ),
        start_date: "Fri, 12 Feb 2027",
      };
      expect(days(await rowAt("2027-02-10T03:00", event))).toEqual([
        "2027-02-13",
        "2027-02-14",
        "2027-02-18",
        "2027-02-20",
        "2027-02-21",
      ]);
    });

    // The rule of 14 days as it was: such a run counts as one event from its first day on.
    it.each(["2026-12-24", "2027-01-05"])(
      "has no sessions in a run of 14 days, on %s",
      async (today) => {
        const event = winter("Thu, 14 Jan 2027", "1 Jan - 14 Jan 2027", "Sat: 8pm");
        expect(await rowAt(`${today}T03:00`, event)).toMatchObject({
          is_recurring: false,
          shows: [],
        });
      },
    );
  });

  // The page has one more line, and the shows on Saturdays and Sundays were on no day of the site.
  describe("a line below the schedule that says nothing of when (#797)", () => {
    const event = (event_date: string, event_date_notes: string) => ({
      alias: "winter0127",
      start_date: "Fri, 01 Jan 2027",
      end_date: "Sun, 28 Mar 2027",
      listed: event_date,
      event_date,
      event_date_notes,
    });
    const RUNS = ["Fri, 1 Jan - Sun, 28 Mar 2027", "1 Jan - 28 Mar 2027"];
    const REMARK = "Doors open an hour before";

    it.each(
      RUNS.flatMap((run) => [
        [run, "2027-01-05", "2027-01-09T15:00:00+08:00"],
        [run, "2027-03-22", "2027-03-27T15:00:00+08:00"],
      ]),
    )("has the 26 shows of '%s', on %s", async (run, today, start) => {
      const notes = `Sat & Sun: 3pm - 5pm<br>Sun, 21 Mar 2027: 3pm - 5pm<br>${REMARK}`;
      const row = await rowAt(`${today}T03:00`, event(run, notes));
      expect(row).toMatchObject({ start, is_recurring: true });
      expect(row.end).toBe("2027-03-28T17:00:00+08:00");
      expect(row.shows).toHaveLength(26);
    });

    it.each([
      ["a date", "Sun (21 Mar 2027): 11am"],
      ["a range", "Sun (21 Mar - 21 Mar 2027): 11am"],
    ])("has the weekdays beside %s in brackets", async (_, line) => {
      const notes = `Sat & Sun: 3pm - 5pm<br>${line}<br>${REMARK}`;
      const row = await rowAt("2027-03-20T03:00", event(RUNS[0], notes));
      expect(row.start).toBe("2027-03-20T15:00:00+08:00");
      expect(row.shows).toHaveLength(26);
      expect(row.shows.slice(-4)).toEqual([
        "2027-03-20 15:00 17:00",
        "2027-03-21 11:00",
        "2027-03-27 15:00 17:00",
        "2027-03-28 15:00 17:00",
      ]);
    });

    // On the 20th the 13th was over, and the site had the event on no day.
    it.each(
      RUNS.flatMap((run) => [
        [run, "2027-02-01"],
        [run, "2027-03-20"],
      ]),
    )("is open every day of '%s' beside one date, on %s", async (run, today) => {
      const notes = "Opening hours: 10am - 6pm<br>Sat, 13 Mar 2027: 10am - 8pm";
      const row = await rowAt(`${today}T03:00`, event(run, notes));
      expect(row).toMatchObject({ start: `${today}T10:00:00+08:00`, is_recurring: true });
      expect(row.end).toBe("2027-03-28T18:00:00+08:00");
      expect(row.shows).toHaveLength(87);
      expect(row.shows.filter((show) => show.startsWith("2027-03-13"))).toEqual([
        "2027-03-13 10:00 20:00",
      ]);
    });
  });

  // The page and the listing of 2026-12-25. The site had the workshop on no day of December.
  it.each([
    ["2026-12-24T03:00", "2026-12-24"],
    ["2026-12-31T03:00", "2026-12-31"],
  ])("has every day of a month that is 'Daily', at %s (#833)", async (now, today) => {
    const event_date = "Mon, 01 Sep - Thu, 31 Dec 2026";
    const row = await rowAt(now, {
      alias: "lite_commonTouchsep25",
      start_date: "Mon, 01 Sep 2025",
      end_date: "Thu, 31 Dec 2026",
      listed: event_date,
      event_date,
      event_date_notes:
        "<p><strong><u>November 2026 Sessions</u></strong><br>Every Monday, Thursday, Friday, " +
        "Saturday &amp; Sunday: 11AM &amp; 3PM<br><br><strong><u>December 2026 Sessions</u>" +
        "</strong><br>Daily: 11AM &amp; 3PM</p>",
    });
    expect(row).toMatchObject({ start: `${today}T11:00:00+08:00`, is_recurring: true });
    expect(row.shows).toHaveLength(44 + 62);
    expect(row.shows.at(-1)).toBe("2026-12-31 15:00");
    expect(row.shows.filter((show) => show.startsWith(today))).toEqual([
      `${today} 11:00`,
      `${today} 15:00`,
    ]);
  });

  // The page and the listing of 2026-12-25.
  it.each([
    ["2026-12-25T03:00", "2026-12-26T10:00:00+08:00"],
    ["2027-01-31T03:00", "2027-01-31T09:30:00+08:00"],
  ])("ends with the last session of its last day, at %s (#845)", async (now, start) => {
    const event_date = "Sat, 09 May - Sun, 31 Jan 2027";
    const row = await rowAt(now, {
      alias: "lite_chinesepenjing01",
      start_date: "Sat, 09 May 2026",
      end_date: "Sun, 31 Jan 2027",
      listed: event_date,
      event_date,
      event_date_notes:
        "<p><strong><u>December 2026 Sessions</u></strong><br>Saturday and Sunday : 10AM - " +
        "12.30PM, 2PM - 4.30PM or 6PM - 8.30PM<br><br><strong><u>January 2027 Sessions</u>" +
        "</strong><br>Saturday and Sunday : 9.30AM - 12PM &amp; 2PM - 4.30PM</p>",
    });
    expect(row).toMatchObject({ start, end: "2027-01-31T16:30:00+08:00" });
    expect(row.shows.at(-1)).toBe("2027-01-31 14:00 16:30");
  });

  // The listing and the page of 2026-12-25. Of all dates the site had 16 December alone.
  it.each([
    ["2026-12-15T03:00", "2026-12-15T11:00:00+08:00"],
    ["2026-12-16T03:00", "2026-12-16T14:30:00+08:00"],
    ["2026-12-25T03:00", "2026-12-28T11:00:00+08:00"],
    ["2027-03-31T03:00", "2027-03-31T11:00:00+08:00"],
  ])("reads a line that is marked with a star, at %s (#845)", async (now, start) => {
    const event_date = "Thu, 12 Feb - Wed, 31 Mar 2027";
    const row = await rowAt(now, {
      alias: "lite_believermusicvoiceandkeys0101afeb2026",
      start_date: "Thu, 12 Feb 2026",
      end_date: "Wed, 31 Mar 2027",
      listed: event_date,
      event_date,
      event_date_notes:
        "<p><strong><u>December Schedule</u></strong><br>Monday - Wednesday : 11AM - 8PM<br>" +
        "*Wed, 16 Dec 2026 : 2.30PM - 8PM<br><br><strong><u>January to March 2027 Schedule</u>" +
        "</strong><br>Mondays to Thursdays : 11AM - 8PM<br>Saturdays : 9AM - 5PM<br>" +
        "Sundays : 12PM - 5PM<br><br><strong>How will my timeslot be scheduled?</strong><br>" +
        "We will contact you within 3 working days after booking to confirm your preferred " +
        "timeslot.</p>",
    });
    expect(row).toMatchObject({ start, end: "2027-03-31T20:00:00+08:00" });
    // Three weekdays of December, and every day but Friday until the end of March.
    expect(row.shows).toHaveLength(14 + 77);
    expect(row.shows.filter((show) => show.startsWith("2026-12-1"))).toEqual([
      "2026-12-14 11:00 20:00",
      "2026-12-15 11:00 20:00",
      "2026-12-16 14:30 20:00",
    ]);
    expect(row.shows.at(-1)).toBe("2027-03-31 11:00 20:00");
  });

  // The listing and the page of 2026-12-25. Each day had one session of three or four, and at the
  // weekend of November not even that at its hour.
  describe("weekdays on one line and their times on the next (#845)", () => {
    const LAYERS = {
      alias: "lite_buildyourown3dworld",
      start_date: "Thu, 12 Nov 2026",
      end_date: "Thu, 31 Dec 2026",
      listed: "Thu, 12 Nov - Thu, 31 Dec 2026",
      event_date: "Thu, 12 Nov - Thu, 31 Dec 2026",
      event_date_notes:
        "<p><strong><u>November Sessions</u></strong><br><strong>Thursdays and Fridays&nbsp;" +
        "</strong><br>12PM - 1.30PM, 2PM - 3.30PM &amp; 4PM - 5.30PM<br><strong>Saturdays and " +
        "Sundays</strong><br>11AM - 12.30PM, 1PM - 2.30PM, 3PM - 4.30PM &amp; 5PM - 6.30PM<br><br>" +
        "<strong><u>December Sessions</u></strong><br><strong>Thursdays and Fridays&nbsp;</strong>" +
        "<br>12PM - 1.30PM, 2PM - 3.30PM &amp; 4PM - 5.30PM<br><strong>Saturdays and Sundays" +
        "</strong><br>12PM - 1.30PM, 2PM - 3.30PM &amp; 4PM - 5.30PM</p>",
    };

    it.each([
      ["2026-11-14T03:00", "2026-11-14T11:00:00+08:00"],
      ["2026-12-25T03:00", "2026-12-25T12:00:00+08:00"],
      ["2026-12-28T03:00", "2026-12-31T12:00:00+08:00"],
    ])("has every session under its month, at %s", async (now, start) => {
      const row = await rowAt(now, LAYERS);
      expect(row).toMatchObject({ start, end: "2026-12-31T17:30:00+08:00" });
      expect(row.shows).toHaveLength(6 * 3 + 6 * 4 + 9 * 3 + 8 * 3);
      const on = (day: string) =>
        row.shows.filter((show) => show.startsWith(day)).map((show) => show.slice(11));
      const three = ["12:00 13:30", "14:00 15:30", "16:00 17:30"];
      expect(on("2026-11-12")).toEqual(three);
      expect(on("2026-11-15")).toEqual([
        "11:00 12:30",
        "13:00 14:30",
        "15:00 16:30",
        "17:00 18:30",
      ]);
      expect(on("2026-12-26")).toEqual(three);
      expect(on("2026-12-28")).toEqual([]);
    });

    it("has every session without a month", async () => {
      const event_date_notes =
        "<p>Thursdays and Fridays:<br>12PM - 1.30PM &amp; 2PM - 3.30PM<br>Saturdays<br>11AM</p>";
      const row = await rowAt("2026-12-26T03:00", { ...LAYERS, event_date_notes });
      expect(row.start).toBe("2026-12-26T11:00:00+08:00");
      expect(row.shows.slice(0, 5)).toEqual([
        "2026-11-12 12:00 13:30",
        "2026-11-12 14:00 15:30",
        "2026-11-13 12:00 13:30",
        "2026-11-13 14:00 15:30",
        "2026-11-14 11:00",
      ]);
    });
  });

  // The listing and the page of 2026-12-25. The event began at the hour of its preview, and the
  // shows of 6pm were missing.
  describe("a preview before the run of the listing (#845)", () => {
    const REWRITES = {
      alias: "lite_rewrites2",
      start_date: "Sat, 16 Jan 2027",
      end_date: "Sun, 17 Jan 2027",
      listed: "Sat, 16 Jan - Sun, 17 Jan 2027",
      event_date: "Sat, 16 Jan - Sun, 17 Jan 2027",
      event_date_notes:
        "<p>Fri, 15 Jan 2027 7.30PM - 9PM (Preview)<br>Sat, 16 Jan 2027 2PM - 3.30PM &amp; " +
        "6PM - 7.30PM<br>Sun, 17 Jan 2027 2PM - 3.30PM &amp; 6PM - 7.30PM</p>",
    };

    it.each([
      ["2026-12-25T03:00", "2027-01-16T14:00:00+08:00"],
      ["2027-01-15T03:00", "2027-01-16T14:00:00+08:00"],
      ["2027-01-17T03:00", "2027-01-17T14:00:00+08:00"],
    ])("has all five shows, and starts with the first of the run, at %s", async (now, start) => {
      expect(await rowAt(now, REWRITES)).toEqual({
        start,
        end: "2027-01-17T19:30:00+08:00",
        is_recurring: true,
        shows: [
          "2027-01-15 19:30 21:00",
          "2027-01-16 14:00 15:30",
          "2027-01-16 18:00 19:30",
          "2027-01-17 14:00 15:30",
          "2027-01-17 18:00 19:30",
        ],
      });
    });

    it("keeps its hour when all shows are before the run", async () => {
      const before = { event_date_notes: "<p>Fri, 15 Jan 2027 7.30PM - 9PM (Preview)</p>" };
      const row = await rowAt("2026-12-25T03:00", { ...REWRITES, ...before });
      expect(row.start).toBe("2027-01-16T19:30:00+08:00");
    });
  });

  // One day is no run. Without sessions the site has the event until its end.
  it.each([
    ["Sat, 09 Jan 2027: 2PM - 4PM & 6PM - 8PM", "20:00"],
    ["Sat, 09 Jan 2027 2PM - 4PM & 6PM - 8PM", "20:00"],
    ["Sat, 09 Jan 2027: 2PM - 4PM (doors open at 1.30PM)", "16:00"],
  ])("is on until the last session of its only day: '%s' (#845)", async (notes, end) => {
    const row = await rowAt("2026-12-25T03:00", {
      alias: "title0127",
      start_date: "Sat, 09 Jan 2027",
      end_date: "Sat, 09 Jan 2027",
      listed: "Sat, 09 Jan - Sat, 09 Jan 2027",
      event_date: "Sat, 9 Jan 2027",
      event_date_notes: `<p>${notes}</p>`,
    });
    expect(row).toEqual({
      start: "2027-01-09T14:00:00+08:00",
      end: `2027-01-09T${end}:00+08:00`,
      is_recurring: false,
      shows: [],
    });
  });

  // The page and the listing of 2026-12-25: 9 Dec 2029 is a Sunday. The site had the course on
  // until then.
  describe("a show in a mistyped year (#834)", () => {
    const course = (first: string, more: Partial<typeof MARK_LEE> = {}) => ({
      alias: "lite_believermusicguitarcajon0605feb2026",
      start_date: "Mon, 23 Feb 2026",
      end_date: "Wed, 31 Mar 2027",
      listed: "Mon, 23 Feb - Wed, 31 Mar 2027",
      event_date: "Mon, 23 Feb - Wed, 31 Mar 2027",
      event_date_notes:
        `<p><strong><u>December 2026 Schedule</u></strong><br>${first} 3PM - 4PM<br>` +
        "Sat, 12 Dec 2026 10AM - 5PM<br>Wed, 16 Dec 2026 3PM - 4PM<br><br>" +
        "<strong><u>January to March 2027 Schedule</u></strong><br>Mondays : 1PM - 8PM<br>" +
        "Tuesdays : 6PM - 8PM<br>Wednesdays : 3PM - 8PM<br>Saturdays : 10AM - 5PM<br><br>" +
        "<strong>How will my timeslot be scheduled?</strong><br>We will contact you within 3 " +
        "working days after booking to confirm your preferred timeslot.</p>",
      ...more,
    });
    beforeEach(() => resetStructureWarnings());

    it("is left out, and the course ends with its last show", async () => {
      const row = await rowAt("2026-12-25T03:00", course("Wed, 09 Dec 2029"));
      expect(row).toMatchObject({
        start: "2027-01-02T10:00:00+08:00",
        end: "2027-03-31T20:00:00+08:00",
      });
      expect(row.shows).toHaveLength(54);
      expect(row.shows[0]).toBe("2026-12-12 10:00 17:00");
      expect(row.shows.at(-1)).toBe("2027-03-31 15:00 20:00");
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({
          source: "sistic",
          subject: "lite_believermusicguitarcajon0605feb2026",
          detail: expect.stringMatching(
            /^lite_believermusicguitarcajon0605feb2026: .*2029-12-09.*2027-03-31/,
          ),
          kind: "unwritten",
          count: 1,
        }),
      ]);
    });

    it("does not keep the row when all other shows are over", async () => {
      const dates = "Wed, 09 Dec 2029 3PM - 4PM<br>Sat, 12 Dec 2026 10AM - 5PM";
      const over = { end_date: "Sat, 12 Dec 2026", event_date_notes: dates };
      const run = { ...over, listed: "Wed, 09 Dec - Sat, 12 Dec 2026" };
      const row = course("", { ...run, start_date: "Wed, 09 Dec 2026", event_date: run.listed });
      expect(await rowAt("2026-12-25T03:00", row)).toBeUndefined();
    });

    // The listing itself can end the run too early: khufu2027 was listed until 30 November, and
    // its page said "2 Oct 2026 - 2 Apr 2027". Then the page is right.
    it.each([
      ["2 Oct 2026 - 2 Apr 2027", "Mon, 30 Nov 2026", "Fri, 2 Apr 2027", "2027-04-02"],
      ["2 Oct 2026 - 31 Oct 2027", "Thu, 31 Dec 2026", "Sun, 31 Oct 2027", "2027-10-31"],
      ["Fri, 2 Oct 2026 - Fri, 6 Oct 2028", "Mon, 30 Nov 2026", "Fri, 6 Oct 2028", "2028-10-06"],
      [
        "Fri, 2 October 2026 - Fri, 6 October 2028",
        "Mon, 30 Nov 2026",
        "Fri, 6 Oct 2028",
        "2028-10-06",
      ],
      ["Sat, 21 Nov 2026 & Sat, 10 Jul 2027", "Sat, 21 Nov 2026", "Sat, 10 Jul 2027", "2027-07-10"],
    ])("is no such show when the page says '%s'", async (event_date, end_date, last, day) => {
      const row = await rowAt("2026-11-20T03:00", {
        alias: "title0427",
        start_date: "Fri, 02 Oct 2026",
        end_date,
        listed: `Fri, 02 Oct - ${end_date}`,
        event_date,
        event_date_notes: `<p>Sat, 21 Nov 2026 8PM - 9PM<br>${last} 2PM - 3PM</p>`,
        publish_end_date_time: `${day}T23:59:00`,
      });
      expect(row).toMatchObject({
        end: `${day}T15:00:00+08:00`,
        shows: ["2026-11-21 20:00 21:00", `${day} 14:00 15:00`],
      });
      expect(drainStructureWarnings()).toEqual([]);
    });

    const january = (end_date: string, event_date_notes: string) => ({
      alias: "title0127",
      start_date: "Sat, 19 Dec 2026",
      end_date,
      listed: `Sat, 19 Dec - ${end_date}`,
      event_date: `Sat, 19 Dec - ${end_date}`,
      event_date_notes,
    });

    it("leaves the other shows in the order of the calendar", async () => {
      const notes =
        "Sat, 23 Jan 2027 3PM - 4PM<br>Sat, 30 Jan 2027 3PM - 5PM<br>" +
        "Sat, 2 Jan 2027 10AM - 11AM<br>Sat, 16 Jan 2029 10AM - 11AM";
      expect(await rowAt("2026-12-25T03:00", january("Sat, 30 Jan 2027", notes))).toMatchObject({
        start: "2027-01-02T10:00:00+08:00",
        end: "2027-01-30T17:00:00+08:00",
      });
    });

    // The site shows an event with sessions on their days alone: this one was on in 2029.
    it("leaves an event on its run when every show is one, and the digest says so", async () => {
      const notes = "Wed, 30 Dec 2029 3PM - 4PM<br>Thu, 31 Dec 2029 3PM - 4PM";
      expect(await rowAt("2026-12-25T03:00", january("Thu, 31 Dec 2026", notes))).toEqual({
        start: "2026-12-19T15:00:00+08:00",
        end: "2026-12-31T16:00:00+08:00",
        is_recurring: false,
        shows: [],
      });
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({
          detail: expect.stringMatching(/^title0127: .*2029-12-30, 2029-12-31.*2026-12-31/),
          kind: "unwritten",
        }),
      ]);
    });
  });

  // The listing and the page of 2026-12-25. The listing had not moved on when the exhibition was
  // extended, so the site had it on no day after 30 November.
  describe("a run that is longer on its page than in the listing (#844)", () => {
    const khufu = (more: Partial<Page> = {}): Page => ({
      alias: "khufu2027",
      start_date: "Fri, 02 Oct 2026",
      end_date: "Mon, 30 Nov 2026",
      listed: "Fri, 02 Oct - Mon, 30 Nov 2026",
      event_date: "2 Oct 2026 - 2 Apr 2027",
      event_date_notes: "<p>Daily: 10am - 5pm (timeslots every 30 mins)</p>",
      publish_end_date_time: "2027-04-30T23:59:00",
      ...more,
    });
    const untilApril = {
      start: "2026-10-02T10:00:00+08:00",
      end: "2027-04-02T17:00:00+08:00",
    };
    const stored = {
      id: "id-khufu2027",
      source: "sistic",
      source_id: "khufu2027",
      status: "active",
      start_time: untilApril.start,
      end_time: untilApril.end,
    };
    beforeEach(() => resetStructureWarnings());

    it.each(["2026-11-20T03:00", "2026-12-25T03:00", "2027-04-02T16:00"])(
      "is on until the last day of its page, at %s",
      async (now) => {
        expect(await rowAt(now, khufu())).toEqual({
          ...untilApril,
          is_recurring: false,
          shows: [],
        });
        expect(drainStructureWarnings()).toEqual([]);
      },
    );

    it("is over the day after", async () => {
      expect(await rowAt("2027-04-03T03:00", khufu())).toBeUndefined();
      db.reset({ events: [{ ...stored, end_time: "2027-12-31T17:00:00+08:00" }] });
      expect(await rowAt("2027-04-03T03:00", khufu())).toMatchObject(untilApril);
    });

    // An end at midnight is on for all of its day.
    it.each([
      "Doors open 30 minutes before the first show at 10am",
      "Daily: 10am - 1pm & 2pm - 5pm",
      "10am - 5pm: box office",
    ])("is on all of its last day when '%s' does not say when it closes", async (notes) => {
      const row = await rowAt("2026-12-25T03:00", khufu({ event_date_notes: `<p>${notes}</p>` }));
      expect(row).toMatchObject({ start: untilApril.start, end: "2027-04-02T00:00:00+08:00" });
    });

    it("has its weekly shows until then", async () => {
      const event_date_notes = "<p>Saturdays : 10AM - 5PM<br>Sundays : 1PM - 5PM</p>";
      const row = await rowAt("2026-12-25T03:00", khufu({ event_date_notes }));
      expect(row).toMatchObject({ start: "2026-12-26T10:00:00+08:00", is_recurring: true });
      expect(row.shows[0]).toBe("2026-10-03 10:00 17:00");
      expect(row.shows.at(-1)).toBe("2027-03-28 13:00 17:00");
    });

    // Which of the two is right, neither says. One day in the listing: `sistic-page-runs.test.ts`.
    it("ends as the listing says when no day is in both runs, and the digest names it", async () => {
      const page = khufu({ event_date: "1 Dec 2026 - 2 Apr 2027" });
      expect(await rowAt("2026-09-20T03:00", page)).toMatchObject({
        start: untilApril.start,
        end: "2026-11-30T17:00:00+08:00",
      });
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({
          subject: "khufu2027",
          detail: expect.stringMatching(/^khufu2027: .*2026-11-30.*no day in common/),
          kind: "unwritten",
        }),
      ]);
    });

    // On the site it would be on every day between the two.
    it("is not on until a later day that the page lists beside others, and the digest names it", async () => {
      const row = await rowAt("2026-11-20T03:00", {
        alias: "title0727",
        start_date: "Sat, 21 Nov 2026",
        end_date: "Sun, 22 Nov 2026",
        listed: "Sat, 21 Nov - Sun, 22 Nov 2026",
        event_date: "Sat, 21 Nov 2026 & Sat, 10 Jul 2027",
        event_date_notes: null,
        publish_end_date_time: "2027-07-10T23:59:00",
      });
      expect(row.end).toMatch(/^2026-11-22/);
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({
          subject: "title0727",
          detail: expect.stringMatching(/^title0727: .*2026-11-22.*not one run/),
          kind: "unwritten",
        }),
      ]);
    });

    // A run is one also with its hours or a word about it (review of #848).
    it.each([
      ["2 Oct 2026 - 2 Apr 2027, 10am - 5pm", null, "2027-04-02T00:00:00+08:00"],
      [
        "2 Oct 2026 - 2 Apr 2027, 10am - 5pm",
        "<p>Off-peak pricing applies</p>",
        "2027-04-02T00:00:00+08:00",
      ],
      ["2 Oct 2026 - 2 Apr 2027 (Extended)", "<p>Daily: 10am - 5pm</p>", untilApril.end],
    ])("is on until then when its page says '%s' and %s", async (event_date, notes, end) => {
      const page = khufu({ event_date, event_date_notes: notes });
      expect(await rowAt("2026-12-25T03:00", page)).toMatchObject({ start: untilApril.start, end });
      expect(drainStructureWarnings()).toEqual([]);
    });

    it.each(["<p>Daily: 10am - 5pm</p>", "<p>Off-peak pricing applies</p>"])(
      "is in the digest when its page says more than a run, and '%s'",
      async (event_date_notes) => {
        const event_date = "2 Oct 2026 - 2 Apr 2027 (Closed on Mondays)";
        const page = khufu({ event_date, event_date_notes });
        expect(await rowAt("2026-12-25T03:00", page)).toBeUndefined();
        expect(drainStructureWarnings()).toEqual([
          expect.objectContaining({
            subject: "khufu2027",
            detail: expect.stringContaining("that is not one run"),
          }),
        ]);
      },
    );

    // Its page and its notes agree on the last show, and no other day is one.
    it("has the later shows that the notes give", async () => {
      const page = khufu({
        event_date: "Fri, 27 Nov 2026 & Sat, 13 Mar 2027",
        event_date_notes: "<p>Fri, 27 Nov 2026 8PM - 9PM<br>Sat, 13 Mar 2027 8PM - 9PM</p>",
      });
      const row = await rowAt("2026-12-25T03:00", page);
      expect(row.shows).toEqual(["2026-11-27 20:00 21:00", "2027-03-13 20:00 21:00"]);
      expect(drainStructureWarnings()).toEqual([]);
    });

    // wizard1226: on 12 and 13 December 2026, and its page is up until 13 December 2027.
    it.each([
      [
        "Sat, 12 Dec - Sun, 13 Dec 2027",
        "2027-12-13",
        "2027-12-13 is the last day of the listing in another year",
      ],
      [
        "Sat, 12 Dec 2026 - Sun, 14 Mar 2028",
        "2028-03-14",
        "2026-12-12 or 2028-03-14 is another weekday",
      ],
    ])("is over when '%s' has a mistyped year, and the digest names it", async (...of) => {
      const [event_date, up, doubt] = of;
      const row = await rowAt("2027-03-01T03:00", {
        alias: "wizard1226",
        start_date: "Sat, 12 Dec 2026",
        end_date: "Sun, 13 Dec 2026",
        listed: "Sat, 12 Dec - Sun, 13 Dec 2026",
        event_date,
        event_date_notes: null,
        publish_end_date_time: `${up}T23:59:00`,
      });
      expect(row).toBeUndefined();
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({
          subject: "wizard1226",
          detail: expect.stringContaining(doubt),
          kind: "unwritten",
        }),
      ]);
    });

    // The end of its page, and not that of the listing, was asked whether it is over.
    it("ends with its last show when that is before the end of the listing", async () => {
      db.reset({ events: [stored] });
      const event_date_notes = "<p>Fri, 27 Nov 2026 8PM - 9PM<br>Sat, 28 Nov 2026 8PM - 9PM</p>";
      const row = await rowAt("2026-12-25T03:00", khufu({ event_date_notes }));
      expect(row.end).toBe("2026-11-28T21:00:00+08:00");
      expect(drainStructureWarnings()).toEqual([]);
    });

    // Its year can be mistyped.
    it.each([
      ["the page is taken down before", { publish_end_date_time: "2027-01-31T23:59:00" }],
      ["the page does not say until when it is up", { publish_end_date_time: undefined }],
    ])("ends as the listing says when %s, and the digest names it", async (_, more) => {
      expect(await rowAt("2026-12-25T03:00", khufu(more))).toBeUndefined();
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({
          source: "sistic",
          subject: "khufu2027",
          detail: expect.stringMatching(/^khufu2027: .*2026-11-30.*not up until 2027-04-02/),
          kind: "unwritten",
          count: 1,
        }),
      ]);
    });

    // The end of the listing would end the stored row for as long as the page is down.
    it("stays as it is stored when its page cannot be read", async () => {
      db.reset({ events: [stored] });
      expect(await rowAt("2026-12-25T03:00", khufu({ isDown: true }))).toBeUndefined();
      expect(drainStructureWarnings()).toEqual([
        expect.objectContaining({
          source: "sistic",
          detail: expect.stringMatching(/^khufu2027: .*Mon, 30 Nov 2026/),
        }),
      ]);
    });
  });

  it("takes no show from event_date when the notes say more than it", async () => {
    const event_date_notes = "<p>Matinee at 3pm on the second day</p>";
    expect(await rowAt("2026-12-24T03:00", { ...MARK_LEE, event_date_notes })).toMatchObject({
      is_recurring: false,
      shows: [],
    });
  });

  // The page has the nights on two lines, and `event_date` has lost the break between them: the
  // event was on for its run, and the second night at the hour of the first (#862).
  describe("two nights, and no space between them in event_date", () => {
    const twoNights = (alias: string, first: string, last: string, event_date: string) => ({
      alias,
      start_date: first,
      end_date: last,
      listed: `${first.slice(0, 11)} - ${last}`,
      event_date,
      event_date_notes: null,
    });
    const FRIEREN = twoNights(
      "frieren0627",
      "Sat, 19 Jun 2027",
      "Sun, 20 Jun 2027",
      "Sat, 19 Jun 2027 8pmSun, 20 Jun 2027 3pm",
    );

    it.each([
      [
        twoNights(
          "SOT2701-1a",
          "Fri, 08 Jan 2027",
          "Sat, 09 Jan 2027",
          "Fri, 8 January 2027, 7.30pmSat, 9 January 2027, 7.30pm",
        ),
        ["2027-01-08 19:30", "2027-01-09 19:30"],
      ],
      [
        twoNights(
          "SOT2708-1a",
          "Sat, 27 Feb 2027",
          "Sun, 28 Feb 2027",
          "27 Feb 2027, 7.30pm28 Feb 2027, 4pm",
        ),
        ["2027-02-27 19:30", "2027-02-28 16:00"],
      ],
      [
        twoNights(
          "SOT2718-1a",
          "Thu, 06 May 2027",
          "Fri, 07 May 2027",
          "Thu 6 May 2027, 7.30pmFri, 7 May 2027, 7.30pm",
        ),
        ["2027-05-06 19:30", "2027-05-07 19:30"],
      ],
      [FRIEREN, ["2027-06-19 20:00", "2027-06-20 15:00"]],
    ])("$alias has each at its own hour", async (page, shows) => {
      expect(await rowAt("2026-12-26T03:00", page)).toEqual({
        start: `${shows[0].replace(" ", "T")}:00+08:00`,
        end: expect.stringContaining(shows[1].slice(0, 10)),
        is_recurring: true,
        shows,
      });
    });

    it("has both on the day of the second", async () => {
      expect(await rowAt("2027-06-20T03:00", FRIEREN)).toMatchObject({
        shows: ["2027-06-19 20:00", "2027-06-20 15:00"],
      });
    });

    it("has none when the text says more than the nights", async () => {
      const event_date = `${FRIEREN.event_date}Encore: to be announced`;
      expect(await rowAt("2026-12-26T03:00", { ...FRIEREN, event_date })).toMatchObject({
        is_recurring: false,
        shows: [],
      });
    });
  });
});
