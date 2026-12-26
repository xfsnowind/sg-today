/**
 * Schedules that SISTIC's pages wrote in a way that was not read, or not in full (#868), and rows whose
 * start or end was not that of their shows.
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
import { sgtDate } from "../../src/lib/dates/sgt-time.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { scrapeSistic } from "../../src/sources/sistic.js";

interface Page {
  alias: string;
  /** The first and the last day of the listing. */
  listed: [string, string];
  event_date: string;
  event_date_notes?: string | null;
  publish_end_date_time?: string;
}

/** What a run at 3am of `day` writes. */
async function rowAt({ listed: [start_date, end_date], ...page }: Page, day = "2026-12-25") {
  vi.setSystemTime(new Date(`${day}T03:00+08:00`));
  const event_date = `${start_date.slice(0, 11)} - ${end_date}`;
  const listed = { alias: page.alias, title: page.alias, start_date, end_date, event_date };
  vi.stubGlobal("fetch", async (url: string) =>
    Response.json(url.includes("/api/event-detail") ? page : { total_records: 1, data: [listed] }),
  );
  await scrapeSistic();
  const [row] = takeUpserted();
  const shows = (row._pendingOccurrences ?? []).map((o) =>
    [o.date, o.start_time, o.end_time].filter(Boolean).join(" "),
  );
  return {
    start: row.start_time,
    end: row.end_time && sgtDate(row.end_time) + row.end_time.slice(10, 16),
    shows,
    /** The first show of the run, the last, and how many there are. */
    span: [shows[0], shows.at(-1), shows.length],
  };
}

beforeEach(() => {
  db.reset();
  resetStructureWarnings();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SISTIC: every show of a schedule in a form that is seen once (#868)", () => {
  const POTTERY: Page = {
    alias: "lite_potterypainting1",
    listed: ["Thu, 29 Oct 2026", "Sun, 31 Jan 2027"],
    event_date: "Thu, 29 Oct - Sun, 31 Jan 2027",
    event_date_notes: "<p>Fridays - Sundays: 1PM - 3PM &amp; 4PM &amp; 6PM</p>",
    publish_end_date_time: "2027-01-31T18:00:00",
  };

  // Its page is taken down at 6pm on the last day, which is when a last show ends. The page of
  // `lite_guidedtingkatpainting1` has the same days and "1PM - 3PM & 4PM - 6PM".
  it("has the session at 4pm beside that at 1pm (lite_potterypainting1)", async () => {
    const { span, end } = await rowAt(POTTERY);
    expect(span).toEqual(["2026-10-30 13:00 15:00", "2027-01-31 16:00 18:00", 84]);
    expect(end).toBe("2027-01-31T18:00");
  });

  it("does not make an end of a time that the page does not end with", async () => {
    const { shows } = await rowAt({ ...POTTERY, publish_end_date_time: "2027-01-31T23:59:00" });
    expect(shows).not.toContain("2027-01-31 16:00 18:00");
  });

  const PARTIES: Page = {
    alias: "1724160",
    listed: ["Sat, 19 Dec 2026", "Sat, 09 Jan 2027"],
    event_date: "Sat, 19 Dec 2026 - Sat, 9 Jan 2027",
    event_date_notes:
      "<p><strong>Blue Singles Rave: EDM/Pop</strong><br>19 Dec 2026, 12pm, 5pm &amp; 10pm<br><br>" +
      "<strong>White Rave: Retro/Oldies</strong><br>26 Dec 2026, 12pm, 5pm &amp; 10pm<br><br>" +
      "<strong>Black Rock Out: Rock/Emo</strong><br>2 Jan 2027, 12pm, 5pm &amp; 10pm<br><br>" +
      "<strong>Pink Rave: Hip Hop/Latin</strong><br>9 Jan 2027, 12pm, 5pm &amp; 10pm</p>",
  };

  it("has all shows of a day that stand under a title (1724160)", async () => {
    const days = ["2026-12-19", "2026-12-26", "2027-01-02", "2027-01-09"];
    expect((await rowAt(PARTIES)).shows).toEqual(
      days.flatMap((day) => [`${day} 12:00`, `${day} 17:00`, `${day} 22:00`]),
    );
  });

  it.each(["Box office", "Tickets", "Doors open"])(
    "does not take '%s' for the title of a show (made up)",
    async (title) => {
      const event_date_notes = PARTIES.event_date_notes!.replace(
        "Blue Singles Rave: EDM/Pop",
        title,
      );
      const { shows } = await rowAt({ ...PARTIES, event_date_notes });
      expect(shows).not.toContain("2026-12-19 17:00");
    },
  );

  it.each([
    ["Pink Rave: Hip Hop/Latin", "Postponed"],
    ["9 Jan 2027, 12pm, 5pm &amp; 10pm", "9 Jan 2027, 12pm, 5pm &amp; 10pm<br>Called off"],
    ["Pink Rave: Hip Hop/Latin", "Called off<br>Pink Rave: Hip Hop/Latin"],
  ])("does not read the dates alone when '%s' is '%s' (made up)", async (from, to) => {
    const event_date_notes = PARTIES.event_date_notes!.replace(from, to);
    const { shows } = await rowAt({ ...PARTIES, event_date_notes });
    expect(shows).not.toContain("2027-01-09 17:00");
  });

  it("has the shows of the weekdays in event_date (nila0327)", async () => {
    const row = await rowAt({
      alias: "nila0327",
      listed: ["Sat, 06 Mar 2027", "Sun, 28 Mar 2027"],
      event_date:
        "PerformancesFrom 6 Mar 2027Mon, Tue, Wed, Thu & Fri: 9.30am & 11.30am" +
        "Sat & Sun: 11am & 2pm",
      event_date_notes: null,
    });
    expect(row.start).toBe("2027-03-06T11:00:00+08:00");
    expect(row.span).toEqual(["2027-03-06 11:00", "2027-03-28 14:00", 46]);
    expect(row.shows).toEqual(expect.arrayContaining(["2027-03-08 09:30", "2027-03-08 11:30"]));
  });

  const CHINATOWN: Page = {
    alias: "chinatown2027",
    listed: ["Wed, 06 Jan 2027", "Wed, 30 Jun 2027"],
    event_date: "Every Wed & Thu, from Jan - Jun 2027",
    event_date_notes: "<p>9.30pm &amp; 3pm<br>Blocked out dates: 20 Jan, 3 &amp; 4 Feb 2027</p>",
  };

  it("has the weeks of event_date at the times of the notes, but for the blocked days (chinatown2027)", async () => {
    const { shows, span } = await rowAt(CHINATOWN);
    // 51 days from 6 January to 30 June, 3 of them blocked.
    expect(span).toEqual(["2027-01-06 15:00", "2027-06-30 21:30", 96]);
    const days = new Set(shows.map((show) => show.slice(0, 10)));
    for (const blocked of ["2027-01-20", "2027-02-03", "2027-02-04"]) {
      expect(days).not.toContain(blocked);
    }
    expect(days).toContain("2027-01-21");
  });

  it("has no show of such weeks beside a line that is not read (made up)", async () => {
    const event_date_notes = "<p>9.30am &amp; 3pm<br>Not on the first week of a month</p>";
    expect((await rowAt({ ...CHINATOWN, event_date_notes })).shows).toEqual([]);
  });

  const weekends = (...days: string[]) =>
    `<p>${days.map((it) => `Sat &amp; Sun: ${it}`).join("<br>")}</p>`;
  const CRUISE: Page = {
    alias: "cruise0227",
    listed: ["Sun, 01 Nov 2026", "Sun, 28 Feb 2027"],
    event_date: "Every Sat & SunFrom Oct - Dec 2026: 2pm",
    event_date_notes: weekends(
      "3 Oct - 4 Oct",
      "31 Oct - 1 Nov&nbsp;",
      "19 Dec - 20 Dec&nbsp;",
      "26 Dec - 27 Dec",
      "02 Jan - 03 Jan",
      "16 Jan - 17 Jan&nbsp;",
      "27 Feb - 28 Feb",
    ),
  };

  // Cut: its page has every weekend. The one of 9 January is left out here.
  it("has the days of the notes at the time of event_date (cruise0227)", async () => {
    const { shows, start } = await rowAt(CRUISE);
    expect(shows).toEqual([
      "2026-11-01 14:00",
      "2026-12-19 14:00",
      "2026-12-20 14:00",
      "2026-12-26 14:00",
      "2026-12-27 14:00",
      "2027-01-02 14:00",
      "2027-01-03 14:00",
      "2027-01-16 14:00",
      "2027-01-17 14:00",
      "2027-02-27 14:00",
      "2027-02-28 14:00",
    ]);
    expect(start).toBe("2026-12-26T14:00:00+08:00");
    // Each day has its year: "19 Dec" was asked about 2027 too, and the digest had a line for it.
    expect(drainStructureWarnings()).toEqual([]);
  });

  const SAUCE: Page = {
    alias: "sa0227",
    listed: ["Sat, 16 Jan 2027", "Sun, 28 Feb 2027"],
    event_date: "Sat, 16 Jan 2027 - Sun, 28 Feb 2027",
    event_date_notes:
      "<p>Sat, 16 Jan: 10am<br>\u200b\u200bSun, 31 Jan: 3pm<br>Sat, 13 Feb: 3pm<br>" +
      "Sun, 28 Jan: 10am</p>",
  };

  // The 28th of January is a Thursday, and the run ends on Sunday 28 February.
  it("is on on the last day of its run when that has the weekday and another month (sa0227)", async () => {
    expect((await rowAt(SAUCE)).shows).toEqual([
      "2027-01-16 10:00",
      "2027-01-31 15:00",
      "2027-02-13 15:00",
      "2027-02-28 10:00",
    ]);
    expect(drainStructureWarnings().map(({ detail }) => detail)).toEqual([
      'sa0227: "Sun, 28 Jan" is read as the last day of its run, 2027-02-28, because 28 Jan is no Sun',
    ]);
  });

  it.each([
    ["Thu, 28 Jan", "the date has its weekday"],
    ["Sun, 27 Jan", "the run ends on another day"],
    ["Mon, 28 Jan", "the last day has another weekday"],
  ])("leaves '%s' as it is written: %s (made up)", async (day) => {
    const event_date_notes = SAUCE.event_date_notes!.replace("Sun, 28 Jan", day);
    const { shows } = await rowAt({ ...SAUCE, event_date_notes });
    expect(shows).toContain(`2027-01-${day.slice(5, 7)} 10:00`);
    expect(shows).toHaveLength(4);
  });

  it("reads '10.am' as 10am (letsgoeast)", async () => {
    const row = await rowAt({
      alias: "letsgoeast",
      listed: ["Thu, 31 Dec 2026", "Thu, 31 Dec 2026"],
      event_date: "On Sale",
      event_date_notes: "<p>Tour Time: 10.am - 2pm</p>",
      publish_end_date_time: "2027-06-30T23:59:00",
    });
    expect(row).toMatchObject({ start: "2026-12-31T10:00:00+08:00", end: "2026-12-31T14:00" });
  });

  it("has both days of event_date beside a note on the doors (piece0127)", async () => {
    const row = await rowAt({
      alias: "piece0127",
      listed: ["Sat, 30 Jan 2027", "Sun, 31 Jan 2027"],
      event_date: "Sat & Sun, 30 & 31 Jan 2027, 7.30pm",
      event_date_notes: "<p>Door opens 1 hour before show start</p>",
    });
    expect(row.shows).toEqual(["2027-01-30 19:30", "2027-01-31 19:30"]);
  });
});

describe("SISTIC: a row starts with its first show and ends with its last (#868)", () => {
  it("does not start on the day of its sale (intan2026)", async () => {
    const row = await rowAt({
      alias: "intan2026",
      listed: ["Wed, 25 Nov 2026", "Mon, 28 Dec 2026"],
      event_date: "Mon, 28 Dec 2026, 9am to 11am & 3pm to 5pm",
      event_date_notes: null,
      publish_end_date_time: "2026-12-28T23:59:00",
    });
    expect(row).toMatchObject({
      start: "2026-12-28T09:00:00+08:00",
      end: "2026-12-28T17:00",
      shows: ["2026-12-28 09:00 11:00", "2026-12-28 15:00 17:00"],
    });
  });

  // It was on the site as an event that began on 5 March, a Thursday.
  it("starts with its next show when the run began on a day without one (lite_batiktotebag03)", async () => {
    const page = {
      alias: "lite_batiktotebag03",
      listed: ["Thu, 05 Mar 2026", "Fri, 26 Mar 2027"] as [string, string],
      event_date: "Thu, 05 Mar - Fri, 26 Mar 2027",
      event_date_notes: "<p>Every Friday 8PM - 9.30PM</p>",
      publish_end_date_time: "2027-03-26T21:30:00",
    };
    expect(await rowAt(page, "2026-12-26")).toMatchObject({
      start: "2027-01-01T20:00:00+08:00",
      end: "2027-03-26T21:30",
    });
  });

  // The hours of the last day, which is when SISTIC takes each of these pages down.
  it.each([
    [
      "lite_innermonologuemosaic1",
      ["Sun, 06 Sep 2026", "Thu, 31 Dec 2026"],
      "<p>Thursday &amp; Sunday : 11AM - 12.30PM, 2PM - 3.30PM &amp; 5PM - 6.30PM</p>",
      "2026-12-31T18:30",
    ],
    [
      "lite_kuehmagnetworkshop2025",
      ["Sat, 06 Sep 2025", "Sun, 27 Dec 2026"],
      "<p>Friday, 2PM to 5PM<br />\r\nSaturday and Sunday 1PM to 4PM</p>\r\n",
      "2026-12-27T16:00",
    ],
    [
      "lite_paintabloom123",
      ["Sat, 21 Mar 2026", "Sun, 27 Dec 2026"],
      "<p>Every Saturday : 2.30PM - 4.30PM &amp; 4.30PM - 6.30PM</p><p>Every Sunday : 11AM - 1PM</p>",
      "2026-12-27T13:00",
    ],
    [
      "lite_peranakanculturekebaya1928",
      ["Tue, 02 Sep 2025", "Thu, 31 Dec 2026"],
      "<p>Every Tuesday &amp; Thursday : 4PM - 6PM</p><p>Every Saturday : 10AM - 12PM</p>",
      "2026-12-31T18:00",
    ],
  ] as [string, [string, string], string, string][])(
    "ends with the last show of its last day (%s)",
    async (alias, listed, event_date_notes, end) => {
      const event_date = `${listed[0].slice(0, 11)} - ${listed[1]}`;
      const page = {
        alias,
        listed,
        event_date,
        event_date_notes,
        publish_end_date_time: `${end}:00`,
      };
      expect((await rowAt(page)).end).toBe(end);
    },
  );

  it("ends on the morning after a last show that goes past midnight (made up)", async () => {
    const { end } = await rowAt({
      alias: "night0127",
      listed: ["Fri, 01 Jan 2027", "Sat, 30 Jan 2027"],
      event_date: "Fri, 01 Jan - Sat, 30 Jan 2027",
      event_date_notes:
        "<p>Every Friday : 7PM - 9PM</p><p>Every Saturday : 8PM - 10PM &amp; 11PM - 2AM</p>",
    });
    expect(end).toBe("2027-01-31T02:00");
  });
});
