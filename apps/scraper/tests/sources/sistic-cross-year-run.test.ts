import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/autofix/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
  applyPriceAutoFix: vi.fn().mockResolvedValue(undefined),
  applyOccurrenceAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn().mockResolvedValue(null),
  putCachedDeepSeekDate: vi.fn().mockResolvedValue(undefined),
  hashRawText: (s: string, t: string) => `${s}:${t}`,
  CACHE_TTL_DAYS: 30,
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import type { ScraperEvent } from "@sg-today/types";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import {
  enrichWithDetailTimes,
  generateSisticOccurrences,
  scrapeSistic,
} from "../../src/sources/sistic.js";
import {
  isWithinStructuredRun,
  structuredRunHasEnded,
} from "../../src/lib/handlers/sistic-listing.js";
import { sgtDate } from "../../src/lib/dates/sgt-time.js";
import { sisticRows } from "../helpers/sistic-rows.js";

// SISTIC writes the year only at the end of a range, so a run that crosses New
// Year leaves its first day year-less: "Wed, 30 Dec - Sun, 14 Feb 2027" (#267,
// #268). 53 stored rows carry such a string, skyparknye1226 among them.
const serveDetail = (event_date: string, event_date_notes: string | null) =>
  mockFetch.mockImplementation(async (url: string) =>
    String(url).includes("/api/event-detail")
      ? {
          ok: true,
          json: async () => ({ event_date, event_date_notes, publish_end_date_time: null }),
        }
      : { ok: false, status: 404 },
  );

const running = (eventDate: string, start: string, end: string): ScraperEvent[] => [
  {
    title: "A show that crosses New Year",
    // Midnight UTC, the listing API's own start: this is what makes the event
    // a detail-enrichment candidate.
    start_time: start,
    end_time: end,
    category: ["theatre"],
    is_free: false,
    source: "sistic",
    source_id: "cross-year-run",
    raw_date_text: eventDate,
  },
];

describe("SISTIC: a run that crosses New Year", () => {
  beforeEach(() => {
    // Saturday 2 Jan 2027, 09:00 SGT — the run has started.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-02T01:00:00.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("keeps a running show on the first day of its run, not the last", async () => {
    const eventDate = "Wed, 30 Dec - Sun, 14 Feb 2027";
    serveDetail(eventDate, null);
    const inserts = running(eventDate, "2026-12-30T00:00:00.000Z", "2027-02-14T00:00:00.000Z");

    await enrichWithDetailTimes(sisticRows(inserts));

    // The start used to be moved to 14 Feb 2027, the LAST day of the run, so
    // the show was listed on that one day and nowhere in between.
    expect(inserts[0].start_time).toBe("2026-12-30T00:00:00+08:00");
  });

  it("writes every weekly session of a run that started in the old year", async () => {
    const eventDate = "Sat, 05 Dec - Sat, 27 Feb 2027";
    serveDetail(eventDate, "<p>Every Saturday : 2PM - 3PM</p>");
    const inserts = running(eventDate, "2026-12-05T00:00:00.000Z", "2027-02-27T00:00:00.000Z");

    await generateSisticOccurrences(sisticRows(inserts));

    // 5 Dec used to be read as 5 Dec 2027, after the end of the run, and a
    // backwards window holds no Saturday: the event was stored with no session
    // at all and, with `is_recurring` unset, as one long block of days.
    expect(inserts[0].is_recurring).toBe(true);
    const dates = inserts[0]._pendingOccurrences!.map((o) => o.date);
    expect(dates[0]).toBe("2026-12-05");
    expect(dates[dates.length - 1]).toBe("2027-02-27");
    expect(inserts[0]._pendingOccurrences![0].start_time).toBe("14:00");
  });
});

// PR #475 review: the listing's own start_date for these is a year before the
// one the text's only year gave. The weekday in the text says so too.
describe("SISTIC: a run longer than a year", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => vi.useRealTimers());

  const COOL_CATS = "Thu, 04 Dec - Sat, 30 Jan 2027";
  const NOTES = "<p>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>";
  const sessionsAhead = async (today: string) => {
    vi.setSystemTime(new Date(`${today}T04:00:00.000Z`));
    serveDetail(COOL_CATS, NOTES);
    const inserts = running(COOL_CATS, "2025-12-04T00:00:00.000Z", "2027-01-30T00:00:00.000Z");
    await generateSisticOccurrences(sisticRows(inserts));
    expect(inserts[0].is_recurring).toBe(true);
    return inserts[0]._pendingOccurrences!.map((o) => o.date).filter((d) => d >= today);
  };

  it("lists the next session in July, not the first one of the following December", async () => {
    const ahead = await sessionsAhead("2026-07-15");
    expect(ahead[0]).toBe("2026-07-17");
    expect(ahead).toHaveLength(58); // 29 Fridays and 29 Saturdays
  });

  it("still lists the last sessions, more than 366 days after the run began", async () => {
    const ahead = await sessionsAhead("2026-12-22");
    expect(ahead[0]).toBe("2026-12-25");
    expect(ahead[ahead.length - 1]).toBe("2027-01-30");
    expect(ahead).toHaveLength(12);
  });

  it("does not move a running show's start a year late", async () => {
    // axs-foofighters-2026: 5 Nov 2026 is a Thursday, and it has begun.
    vi.setSystemTime(new Date("2026-12-23T04:00:00.000Z"));
    const eventDate = "Thu, 05 Nov - Tue, 25 Jan 2028";
    serveDetail(eventDate, null);
    const inserts = running(eventDate, "2026-11-05T00:00:00.000Z", "2028-01-25T00:00:00.000Z");

    await enrichWithDetailTimes(sisticRows(inserts));

    expect(inserts[0].start_time).toBe("2026-11-05T00:00:00+08:00");
    expect(inserts[0].end_time).toBe("2028-01-25T00:00:00.000Z");
  });
});

// PR #475 review: the weekday that finds a start more than a year back finds a
// wrong one when it is misspelled. The listing's own start_date has the year.
describe("SISTIC: a start whose weekday and listing disagree on the year", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => vi.useRealTimers());

  const NOTES = "<p>Every Saturday : 2PM - 3PM</p>";

  it("keeps the listing's start of a run that is on", async () => {
    vi.setSystemTime(new Date("2026-06-07T04:00:00.000Z"));
    // 5 Jun 2026 is a Friday. 5 Jun 2025 was a Thursday.
    const eventDate = "Thu, 05 Jun - Sun, 14 Jun 2026";
    serveDetail(eventDate, null);
    const inserts = running(eventDate, "2026-06-05T00:00:00.000Z", "2026-06-14T00:00:00.000Z");

    await enrichWithDetailTimes(
      sisticRows(inserts, { startDate: "Fri, 05 Jun 2026", endDate: "Sun, 14 Jun 2026" }),
    );

    expect(inserts[0].start_time).toBe("2026-06-05T00:00:00+08:00");
  });

  it("lists no weekly session before the listing's start", async () => {
    vi.setSystemTime(new Date("2026-12-23T04:00:00.000Z"));
    // 3 Feb 2027 is a Wednesday. 3 Feb 2026 was a Tuesday.
    const event_date = "Tue, 03 Feb - Sun, 28 Mar 2027";
    const listing = {
      title: "A Saturday show",
      alias: "cross-year-run",
      event_date,
      start_date: "Wed, 03 Feb 2027",
      end_date: "Sun, 28 Mar 2027",
    };
    mockFetch.mockImplementation(async (url: string) =>
      Response.json(
        String(url).includes("/api/event-detail")
          ? { event_date, event_date_notes: NOTES }
          : { total_records: 1, data: [listing] },
      ),
    );

    await scrapeSistic();

    const [written] = vi.mocked(upsertEvents).mock.calls[0];
    const dates = written[0]._pendingOccurrences!.map((o) => o.date);
    expect(dates).toHaveLength(8);
    expect(dates[0]).toBe("2027-02-06");
  });

  it("does not move the start of a run across New Year to its last day", async () => {
    vi.setSystemTime(new Date("2027-01-02T04:00:00.000Z"));
    // 30 Dec 2026 is a Wednesday. 30 Dec 2027, after the end, is a Thursday.
    const eventDate = "Thu, 30 Dec - Sun, 14 Feb 2027";
    serveDetail(eventDate, NOTES);
    const inserts = running(eventDate, "2026-12-30T00:00:00.000Z", "2027-02-14T00:00:00.000Z");
    const listing = { startDate: "Wed, 30 Dec 2026", endDate: "Sun, 14 Feb 2027" };

    await generateSisticOccurrences(sisticRows(inserts, listing));

    expect(inserts[0]._pendingOccurrences).toHaveLength(7);
    serveDetail(eventDate, null);
    await enrichWithDetailTimes(sisticRows(inserts, listing));
    expect(inserts[0].start_time).toBe("2026-12-30T00:00:00+08:00");
  });

  it("follows the listing to a start more than a year back", async () => {
    vi.setSystemTime(new Date("2026-12-23T04:00:00.000Z"));
    // 4 Dec 2025 was a Thursday. 4 Dec 2024 was a Wednesday.
    const eventDate = "Wed, 04 Dec - Sat, 30 Jan 2027";
    serveDetail(eventDate, null);
    const inserts = running(eventDate, "2025-12-04T00:00:00.000Z", "2027-01-30T00:00:00.000Z");

    await enrichWithDetailTimes(
      sisticRows(inserts, { startDate: "Thu, 04 Dec 2025", endDate: "Sat, 30 Jan 2027" }),
    );

    expect(inserts[0].start_time).toBe("2025-12-04T00:00:00+08:00");
  });

  it.each([
    ["a year early", "Fri, 05 Jun - Sun, 14 Jun 2026", "05 Jun 2025", "2026-06-05"],
    ["after the run's end", "Fri, 05 Jun - Sun, 14 Jun 2026", "05 Jun 2028", "2026-06-05"],
    ["a year early for a long run", "Thu, 04 Dec - Sat, 30 Jan 2027", "04 Dec 2024", "2025-12-04"],
  ])("keeps the weekday's year when the listing is %s", async (_, eventDate, listed, start) => {
    vi.setSystemTime(new Date("2026-06-07T04:00:00.000Z"));
    serveDetail(eventDate, null);
    const inserts = running(eventDate, "2025-01-01T00:00:00.000Z", "2027-01-30T00:00:00.000Z");

    const endDate = eventDate.split(" - ")[1];
    await enrichWithDetailTimes(sisticRows(inserts, { startDate: listed, endDate }));

    expect(inserts[0].start_time).toBe(`${start}T00:00:00+08:00`);
  });
});

it("SISTIC: a session on a day the calendar does not have is named in the digest", async () => {
  resetStructureWarnings();
  const eventDate = "Sun, 28 Feb - Mon, 01 Mar 2027";
  serveDetail(eventDate, "<p>Sun, 28 Feb 2027 8PM</p><p>Mon, 29 Feb 2027 8PM</p>");
  const inserts = running(eventDate, "2027-02-28T00:00:00.000Z", "2027-03-01T00:00:00.000Z");

  await generateSisticOccurrences(sisticRows(inserts));

  expect(inserts[0]._pendingOccurrences!.map((o) => o.date)).toEqual(["2027-02-28"]);
  expect(drainStructureWarnings()).toEqual([
    expect.objectContaining({
      source: "sistic",
      kind: "unwritten",
      sample: expect.stringContaining("29 Feb 2027"),
    }),
  ]);
});

// #598: "31 Feb 2027" was read as 3 March in every field of the listing.
describe("SISTIC: a listing whose dates are not on the calendar", () => {
  const TODAY = "2026-12-23";
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${TODAY}T04:00:00.000Z`));
    vi.mocked(upsertEvents).mockClear();
    resetStructureWarnings();
  });
  afterEach(() => vi.useRealTimers());

  async function scrape(
    [event_date, start_date, end_date]: [string, string, string],
    notes: string | null = null,
  ) {
    mockFetch.mockImplementation(async (url: string) =>
      Response.json(
        String(url).includes("/api/event-detail")
          ? { event_date, event_date_notes: notes }
          : {
              total_records: 1,
              data: [{ title: "Swan Lake", alias: "swan0327", event_date, start_date, end_date }],
            },
      ),
    );
    await scrapeSistic();
    const [[row]] = vi.mocked(upsertEvents).mock.calls[0];
    return { row, named: drainStructureWarnings().map((w) => [w.kind, w.detail]) };
  }

  it("ends a run on the last day of a month that lacks its last day", async () => {
    const { row, named } = await scrape(
      ["Mon, 01 Mar - Sat, 31 Apr 2027", "Mon, 01 Mar 2027", "Sat, 31 Apr 2027"],
      "<p>Every Saturday : 2PM - 3PM</p>",
    );
    expect(sgtDate(row.start_time)).toBe("2027-03-01");
    expect(sgtDate(row.end_time!)).toBe("2027-04-30");
    expect(row._pendingOccurrences!.map((o) => o.date).at(-1)).toBe("2027-04-24");
    expect(named).toEqual([
      ["unwritten", '"31 Apr 2027" is not on the calendar, so the event ends on 2027-04-30'],
    ]);
  });

  // The shared parser behind the handler read the last day as the first.
  it("does not start a run without a first day on its last, when the text has clock times", async () => {
    const { row, named } = await scrape([
      "Wed, 31 Feb 2027, 7.30pm - Tue, 27 Apr 2027, 7.30pm",
      "Wed, 31 Feb 2027",
      "Tue, 27 Apr 2027",
    ]);
    expect(sgtDate(row.start_time)).toBe(TODAY);
    expect(named).toEqual([
      ["unwritten", '"31 Feb 2027" is not on the calendar, so no date was read from it'],
    ]);
  });

  // The row waits on today for the backstop. Its Saturdays are not on until March.
  it("gives a run without a first day no weekly sessions from today", async () => {
    const { row, named } = await scrape(
      ["Wed, 31 Feb - Fri, 30 Apr 2027", "Wed, 31 Feb 2027", "Fri, 30 Apr 2027"],
      "<p>Every Saturday : 2PM - 3PM</p>",
    );
    expect(sgtDate(row.start_time)).toBe(TODAY);
    expect(row._pendingOccurrences).toBeUndefined();
    expect(named).toEqual([
      ["unwritten", '"31 Feb 2027" is not on the calendar, so no date was read from it'],
    ]);
  });
});

describe("SISTIC: a run's window with a bound that is not on the calendar", () => {
  const inRun = (day: string) => isWithinStructuredRun(day, "Fri, 31 Apr 2026", "Wed, 31 Feb 2027");

  it("still leaves out what lies before or after it", () => {
    expect(inRun("2026-05-01")).toBe(true);
    expect(inRun("2027-02-28")).toBe(true);
    expect(inRun("2026-04-29")).toBe(false);
    expect(inRun("2027-05-01")).toBe(false);
  });

  it("is over after the last day of that month", () => {
    const at = (day: string) => Date.parse(`${day}T04:00:00Z`);
    expect(structuredRunHasEnded("Wed, 31 Feb 2027", at("2027-02-27"))).toBe(false);
    expect(structuredRunHasEnded("Wed, 31 Feb 2027", at("2027-02-28"))).toBe(true);
  });
});
