import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What a run of weeks is stored as, for the five sources that take its sessions from
 * its date text: the flag, the pattern and the sessions. Every case holds for all five.
 *
 * luma, meetup and esplanade have a timestamp for a text, which names no weekday. So
 * the cases with a schedule stub what `parseOccurrenceText` read. Everything else is real.
 */
const db = await vi.hoisted(async () => {
  // eventbrite reads its key at import, and refuses to run without one.
  vi.stubEnv("EVENTBRITE_API_KEY", "eb_test_key");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));
vi.mock("../../src/lib/occurrences/occurrence-text-parser.js", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("../../src/lib/occurrences/occurrence-text-parser.js")>();
  return { ...real, parseOccurrenceText: vi.fn(real.parseOccurrenceText) };
});

import type { ScraperEvent } from "@sg-today/types";
import {
  parseOccurrenceText,
  type OccurrenceTextResult,
} from "../../src/lib/occurrences/occurrence-text-parser.js";
import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import type { ScraperFn } from "../../src/runner.js";
import { scrapeEsplanade } from "../../src/sources/esplanade.js";
import { scrapeEventbrite } from "../../src/sources/eventbrite.js";
import { scrapeLuma } from "../../src/sources/luma.js";
import { scrapeMeetup } from "../../src/sources/meetup.js";
import { scrapeSportsHub } from "../../src/sources/sports-hub.js";
import {
  ESPLANADE,
  EVENTBRITE,
  KALLANG,
  LUMA,
  MEETUP,
  MEETUP_API,
  esplanadeUrl,
  eventbriteEvent,
  jsonLd,
  kallangShows,
  kallangUrl,
  lumaEntry,
  meetupList,
  nextData,
  siteWith,
  sitemap,
  type Body,
} from "../helpers/source-pages.js";
import { visit } from "../helpers/stub-site.js";

afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.mocked(parseOccurrenceText).mockClear();
  clearRuleCache();
});

/** A start and an end on the clock in Singapore: "2027-01-09T07:00". */
type Run = [first: string, last: string];

const utc = (sgt: string) => new Date(`${sgt}:00+08:00`).toISOString();
/** "1/9/2027 7:00:00 AM +08:00", as Esplanade writes it. */
const usDate = (sgt: string) => {
  const [, year, month, day, hour, minute] = /(\d+)-(\d+)-(\d+)T(\d+):(\d+)/.exec(sgt)!;
  const clock = `${+hour % 12 || 12}:${minute}:00 ${+hour < 12 ? "AM" : "PM"}`;
  return `${+month}/${+day}/${year} ${clock} +08:00`;
};

const SOURCES: Array<{ name: string; run: ScraperFn; site: (run: Run) => Record<string, Body> }> = [
  {
    name: "luma",
    run: scrapeLuma,
    site: ([first, last]) => {
      const [start_at, end_at] = [utc(first), utc(last)];
      const entry = lumaEntry(1);
      const run = { ...entry, start_at, event: { ...entry.event, start_at, end_at } };
      return {
        [LUMA]: "<html></html>",
        [`${LUMA}/singapore`]: nextData({ initialData: { data: { events: [run] } } }),
        [`${LUMA}/discover/singapore/`]: nextData({ initialEvents: [] }),
      };
    },
  },
  {
    name: "meetup",
    run: scrapeMeetup,
    site: ([first, last]) => {
      const { pageInfo, edges } = meetupList.data.recommendedEvents;
      const node = {
        ...edges[0].node,
        dateTime: `${first}:00+08:00`,
        endTime: `${last}:00+08:00`,
        eventType: "PHYSICAL",
      };
      return {
        [MEETUP_API]: { data: { recommendedEvents: { pageInfo, edges: [{ node }] } } },
        [MEETUP]: "<html></html>",
      };
    },
  },
  {
    name: "eventbrite",
    run: scrapeEventbrite,
    site: ([first, last]) => {
      const [[start_date, start_time], [end_date, end_time]] = [first.split("T"), last.split("T")];
      const run = { start_date, start_time, end_date, end_time, is_free: true };
      return {
        [EVENTBRITE]: { image_sizes: {} },
        [`${EVENTBRITE}/destination/search/`]: {
          events: { results: [{ ...eventbriteEvent(1), ...run }], pagination: {} },
        },
      };
    },
  },
  {
    name: "esplanade",
    run: scrapeEsplanade,
    site: ([first, last]) => ({
      [ESPLANADE]: sitemap([esplanadeUrl(1)]),
      [esplanadeUrl(1)]: jsonLd({
        name: "Run",
        startDate: usDate(first),
        endDate: usDate(last),
      }),
    }),
  },
  {
    name: "sportshub",
    run: scrapeSportsHub,
    // The card names the first day, and the page the hours and the end.
    site: ([first, last]) => ({
      [KALLANG]: "<html></html>",
      [`${KALLANG}/en/things-to-do/events.html`]: kallangShows([first.slice(0, 10)]),
      [kallangUrl(1)]: jsonLd({
        startDate: `${first}:00+08:00`,
        endDate: `${last}:00+08:00`,
      }),
    }),
  },
];

const MORNINGS: Run = ["2027-01-09T07:00", "2027-01-31T07:30"];
const NIGHTS: Run = ["2027-01-09T22:00", "2027-01-31T02:00"];
const [SUN, FRI, SAT] = [0, 5, 6];

describe.each(SOURCES)("$name: a run of weeks", ({ name, run, site }) => {
  /** The row of `days`, when its text gives `schedule`. Without one the text is read. */
  async function stored(days: Run, schedule?: OccurrenceTextResult): Promise<ScraperEvent> {
    if (schedule) vi.mocked(parseOccurrenceText).mockReturnValueOnce(schedule);
    const { rows, outcome } = await visit(run, siteWith(site(days)));
    expect(outcome).toMatchObject({ found: 1 });
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect([utc(days[0]), utc(days[1])]).toEqual(
      [row.start_time, row.end_time!].map((iso) => new Date(iso).toISOString()),
    );
    return row;
  }
  const sessionsOf = (row: ScraperEvent) =>
    row._pendingOccurrences?.map((o) => `${o.date} ${o.start_time}-${o.end_time}`);

  it("is recurring without sessions when its text has no schedule", async () => {
    const row = await stored(MORNINGS);
    expect(row.raw_date_text).toBeTruthy();
    expect(row.is_recurring).toBe(true);
    expect(row.recurrence_pattern).toBe(row.raw_date_text);
    expect(row._pendingOccurrences).toBeUndefined();
    // The third argument names the source in the digest, when a day is not on the calendar.
    expect(vi.mocked(parseOccurrenceText).mock.calls).toEqual([
      [row.raw_date_text, row.raw_date_text, name],
    ]);
  });

  it("is no series when it is two weeks or less", async () => {
    const row = await stored(["2027-01-09T07:00", "2027-01-23T07:00"]);
    expect(row.is_recurring ?? false).toBe(false);
    expect(row.recurrence_pattern).toBeUndefined();
    expect(row._pendingOccurrences).toBeUndefined();
  });

  it("has the sessions that its text lists", async () => {
    const occurrences = [
      { date: "2027-01-12", start_time: "18:00", end_time: null },
      { date: "2027-01-19", start_time: "19:30", end_time: "21:00" },
    ];
    const row = await stored(MORNINGS, { occurrences, weekdays: [SAT] });
    expect(row).toMatchObject({ is_recurring: true, recurrence_pattern: row.raw_date_text });
    expect(row._pendingOccurrences).toEqual(occurrences);
  });

  it("is on the weekdays of its text from the first day to the last, at its own hours", async () => {
    // 07:00 on Saturday 9 January in Singapore is still Friday in UTC, and has no session.
    const row = await stored(MORNINGS, { weekdays: [SUN, FRI, SAT] });
    expect(row).toMatchObject({ is_recurring: true, recurrence_pattern: row.raw_date_text });
    expect(sessionsOf(row)).toEqual(
      ["09", "10", "15", "16", "17", "22", "23", "24", "29", "30", "31"].map(
        (d) => `2027-01-${d} 07:00-07:30`,
      ),
    );
  });

  it("has no session on the morning that its last night ends", async () => {
    const row = await stored(NIGHTS, { weekdays: [SUN, SAT] });
    expect(sessionsOf(row)).toEqual(
      ["09", "10", "16", "17", "23", "24", "30"].map((d) => `2027-01-${d} 22:00-02:00`),
    );
  });

  it("takes the days and the hours of its text over its own", async () => {
    const row = await stored(MORNINGS, {
      weekdays: [SAT],
      startTime: "14:00",
      endTime: "15:30",
      startDate: "2027-01-02",
      endDate: "2027-01-16",
    });
    expect(sessionsOf(row)).toEqual(["02", "09", "16"].map((d) => `2027-01-${d} 14:00-15:30`));
  });

  it("has every session of a week with more than one time", async () => {
    const row = await stored(MORNINGS, {
      weekdays: [SUN, SAT],
      startTime: "10:00",
      slots: [
        { weekday: SUN, start_time: "10:00", end_time: null },
        { weekday: SAT, start_time: "14:00", end_time: "15:00" },
        { weekday: SAT, start_time: "17:00", end_time: "18:00" },
      ],
      endDate: "2027-01-10",
    });
    expect(sessionsOf(row)).toEqual([
      "2027-01-09 14:00-15:00",
      "2027-01-09 17:00-18:00",
      "2027-01-10 10:00-null",
    ]);
  });

  // A midnight on Kallang's page is not read, so sportshub has no such row.
  if (name !== "sportshub") {
    it("has sessions without hours when it has none itself", async () => {
      const row = await stored(["2027-01-09T00:00", "2027-01-31T00:00"], { weekdays: [SUN] });
      expect(sessionsOf(row)).toEqual(
        ["10", "17", "24", "31"].map((d) => `2027-01-${d} null-null`),
      );
    });
  }

  it("is recurring without sessions when none of its days has one", async () => {
    const row = await stored(MORNINGS, { weekdays: [3], endDate: "2027-01-10" });
    expect(row).toMatchObject({ is_recurring: true, recurrence_pattern: row.raw_date_text });
    expect(row._pendingOccurrences).toBeUndefined();
  });
});

// The text is read twice: for the start, the first Saturday after the run on 24 December,
// and for the sessions.
it("sportshub: a card with a weekly text and no end has the session of its first day", async () => {
  const listing = kallangShows(["2027-01-09"]).replace("1 Mar 2027", "Every Saturday, 2pm");
  const { rows } = await visit(
    scrapeSportsHub,
    siteWith({
      [KALLANG]: "<html></html>",
      [`${KALLANG}/en/things-to-do/events.html`]: listing,
    }),
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    start_time: "2026-12-26T14:00:00+08:00",
    end_time: null,
    is_recurring: true,
    recurrence_pattern: "Every Saturday, 2pm",
    _pendingOccurrences: [{ date: "2026-12-26", start_time: "14:00", end_time: null }],
  });
});
