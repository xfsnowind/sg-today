/**
 * #266: a description that lists the dates of its event was read as "every Saturday". The
 * event then ended after its first session, or started on a Saturday without one.
 *
 * Offline: fetch is stubbed, and there is no DeepSeek key.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  // eventbrite reads its key at import.
  vi.stubEnv("EVENTBRITE_API_KEY", "test-api-key");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { scrapeEventbrite } from "../../src/sources/eventbrite.js";
import { takeUpserted } from "../helpers/upsert-capture.js";

/** The row of an event listed from `first` to `last` with this description, read at `now`. */
async function written(
  now: string,
  first: string,
  last: string,
  description: string,
  listed: { name?: string; summary?: string; start_time?: string; end_time?: string } = {},
) {
  vi.useRealTimers();
  vi.useFakeTimers({ now: new Date(`${now}+08:00`), toFake: ["Date"] });
  const event = {
    id: "dates-1",
    name: "Saturday Pottery Sessions",
    summary: "Hands-on pottery mornings",
    start_date: first,
    start_time: "08:00", // UTC midnight: the description is read for a time
    end_date: last,
    end_time: "12:00",
    timezone: "Asia/Singapore",
    is_free: true,
    image: { url: "https://img.evbuc.com/pottery.jpg" },
    locations: [{ type: "country", name: "Singapore" }],
    ...listed,
  };
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const body =
      init?.method === "POST"
        ? { events: { results: [event], pagination: { continuation: null } } }
        : url.includes("/events/dates-1")
          ? { description: { text: description } }
          : {};
    return { ok: true, status: 200, json: async () => body };
  });
  await scrapeEventbrite();
  return takeUpserted()[0];
}

/** What is stored of that row. */
async function stored(...listing: Parameters<typeof written>) {
  const row = await written(...listing);
  const sgt = (iso: string | null | undefined) =>
    iso && new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 16);
  return {
    start: sgt(row.start_time),
    end: sgt(row.end_time),
    recurring: row.is_recurring ?? false,
    sessions: row._pendingOccurrences ?? null,
  };
}

/** One event on one day, which is how the weekly reading stores a series. */
const single = (start: string, end: string) => ({ start, end, recurring: false, sessions: null });

beforeEach(() => void vi.clearAllMocks());
afterEach(() => void vi.useRealTimers());

describe("eventbrite: a description that opens with the dates of its sessions", () => {
  const LISTED =
    "Sat, 01 Aug 2026: 9.30AM - 12PM\nSat, 15 Aug 2026: 9.30AM - 12PM\nAll materials provided.";
  const morning = (date: string) => ({ date, start_time: "09:30", end_time: "12:00" });
  const sessions = [morning("2026-08-01"), morning("2026-08-15")];

  it("before the run the end is the last session's, not the first's", async () => {
    expect(await stored("2026-07-20T10:00", "2026-08-01", "2026-08-15", LISTED)).toEqual({
      start: "2026-08-01T09:30",
      end: "2026-08-15T12:00",
      recurring: true,
      sessions,
    });
  });

  it("during the run the next session is 15 Aug, not the Saturday after today", async () => {
    expect(await stored("2026-08-03T03:00", "2026-08-01", "2026-08-15", LISTED)).toEqual({
      start: "2026-08-15T09:30",
      end: "2026-08-15T12:00",
      recurring: true,
      sessions,
    });
  });

  // The purge of the next morning deletes an event by its end (#845).
  it("the end is that of the last session of the last day", async () => {
    const list =
      "Sat, 1 Aug 2026: 10am - 11am\nSun, 2 Aug 2026: 10am - 11am & 3pm - 4pm\nSee you there!";
    const row = await stored("2026-07-20T10:00", "2026-08-01", "2026-08-02", list);
    expect(row).toMatchObject({ start: "2026-08-01T10:00", end: "2026-08-02T16:00" });
    expect(row.sessions).toHaveLength(3);
  });

  // The run ends before the session of its last day only when its 00:00 is a time (#581).
  it("starts on the last day it lists when the API ends that day at 00:00", async () => {
    const row = await stored("2026-08-03T03:00", "2026-08-01", "2026-08-15", LISTED, {
      end_time: "00:00",
    });
    expect(row).toEqual({
      start: "2026-08-15T09:30",
      end: "2026-08-15T12:00",
      recurring: true,
      sessions,
    });
  });

  // The stored text has the first 120 characters: 5, 12 and 19 Dec. The site shows a
  // recurring event only on its sessions, so this one would be gone in January.
  it("has every session of a long list", async () => {
    const days = "2026-12-05 2026-12-12 2026-12-19 2026-12-26 2027-01-02 2027-01-09 2027-01-30";
    const list = "Sat, 5 Dec 2026, 12 Dec 2026, 19 Dec 2026: 10am\nSat, 26 Dec 2026: 10am";
    const more = "Sat, 2 Jan 2027: 10am\nSat, 9 Jan 2027: 10am\nSat, 30 Jan 2027: 10am\nSee you!";
    const row = await stored("2027-01-05T03:00", "2026-12-05", "2027-01-30", `${list}\n${more}`);
    expect(row.start).toBe("2027-01-09T10:00");
    expect(row.sessions?.map((s) => s.date)).toEqual(days.split(" "));
  });

  it("has the text it stores for a pattern, which is not the whole list", async () => {
    const list = `${LISTED}\n${"Bring an apron. ".repeat(10)}`;
    const row = await written("2026-07-20T10:00", "2026-08-01", "2026-08-15", list);
    const excerpt = list.slice(0, 120).replaceAll("\n", " ");
    expect(row.raw_date_text).toBe(
      `2026-08-01 08:00 | to 2026-08-15 12:00 | desc: ${excerpt}`.trim(),
    );
    expect(row.recurrence_pattern).toBe(row.raw_date_text);
  });

  // The daily purge deletes a row by its end (#612).
  it("has no end when neither its dates nor the API give a time for one", async () => {
    const notes = "Sat, 1 Aug 2026: 3pm\nSat, 15 Aug 2026: 3pm";
    const days = { start_time: "00:00", end_time: "00:00" };
    const row = await stored("2026-07-20T10:00", "2026-08-01", "2026-08-15", notes, days);
    expect(row).toMatchObject({ start: "2026-08-01T15:00", end: null, recurring: true });
  });

  it("has both sessions of a day", async () => {
    const notes = "Sat, 1 Aug 2026: 3pm & 8pm\nSat, 15 Aug 2026: 3pm";
    const row = await stored("2026-07-20T10:00", "2026-08-01", "2026-08-15", notes);
    expect(row.start).toBe("2026-08-01T15:00");
    expect(row.sessions?.map((s) => `${s.date} ${s.start_time}`)).toEqual([
      "2026-08-01 15:00",
      "2026-08-01 20:00",
      "2026-08-15 15:00",
    ]);
  });

  // Each of these was, or may be, right as "every Saturday": 8 Aug is next.
  it.each([
    ["a line that names a weekday", "2026-08-15", `${LISTED}\nWe meet on Saturday mornings.`],
    ["a line that names it in short", "2026-08-15", `${LISTED}\nWe meet on Sats.`],
    ["a line that says weekly", "2026-08-15", `${LISTED}\nA weekly class.`],
    ["dates that end before the run", "2026-08-29", LISTED],
    ["dates that start after the run", "2026-08-22", LISTED.replace("01 Aug", "22 Aug")],
    ["a heading", "2026-08-15", `First and last lesson\n${LISTED}`],
    [
      "a heading for each date",
      "2026-08-15",
      "Starts\nSat, 01 Aug 2026: 9.30AM\nEnds\nSat, 15 Aug 2026: 9.30AM",
    ],
    ["a line with a time and no date", "2026-08-15", `${LISTED}\nDoors open at 9am.`],
  ])("keeps the weekly reading beside %s", async (_, last, notes) => {
    const row = await stored("2026-08-03T03:00", "2026-08-01", last, notes);
    expect(row).toMatchObject({ start: "2026-08-08T09:30", recurring: false, sessions: null });
  });

  it.each([
    { name: "Every Saturday: Pottery" },
    { name: "Pottery, each Saturday" },
    { name: "Weekly Pottery" },
    { name: "Daily Pottery" },
    { name: "Pottery Saturdays" },
    { summary: "Hands-on pottery every Saturday" },
  ])("keeps the weekly reading of an event that is about %o", async (about) => {
    expect(await stored("2026-08-03T03:00", "2026-08-01", "2026-08-15", LISTED, about)).toEqual(
      single("2026-08-08T09:30", "2026-08-08T12:00"),
    );
  });

  // Nothing read these before, so the event keeps the times of the API.
  it.each([
    ["2026-12-05", "Registration closes\n5 Dec 12pm\nBreakfast is served, then the talks begin."],
    ["2026-12-05", "5 Dec 12pm\nRegistration closes, and breakfast is served."],
    ["2026-12-06", "5 Dec, 10am & 6 Dec, 10am\nBreakfast is served at the lobby."],
  ])("up to %s '%s' stays unread", async (last, notes) => {
    expect(await stored("2026-12-01T12:00", "2026-12-05", last, notes)).toEqual(
      single("2026-12-05T08:00", `${last}T12:00`),
    );
  });

  it("an event on one day is no series", async () => {
    const notes = "Sat, 5 Dec 2026: 3pm - 5pm & 7pm - 9pm\nAll materials provided.";
    expect(await stored("2026-12-01T12:00", "2026-12-05", "2026-12-05", notes)).toEqual(
      single("2026-12-05T15:00", "2026-12-05T17:00"),
    );
  });
});

// #612: the weekly reading ends the row with its next session, and the daily purge deletes a
// row by its end. The sessions after that one went with it.
describe("eventbrite: a weekly line that lists its dates", () => {
  const WEEKLY = "Every Saturday (5 Dec, 12 Dec, 19 Dec, 26 Dec): 10AM - 12PM";
  const dates = (row: Awaited<ReturnType<typeof stored>>) => row.sessions?.map((s) => s.date);

  it("ends with the last session, not with the next", async () => {
    const row = await stored("2026-12-07T12:00", "2026-12-05", "2027-01-30", WEEKLY);
    expect(row).toMatchObject({ start: "2026-12-12T10:00", end: "2026-12-26T12:00" });
    expect(dates(row)).toEqual(["2026-12-05", "2026-12-12", "2026-12-19", "2026-12-26"]);
  });

  it("ends the morning after the last night, though the next night ends that day too", async () => {
    const nights = "Every Friday and Saturday (11 Dec, 12 Dec): 10PM - 2AM";
    const row = await stored("2026-12-10T12:00", "2026-12-04", "2027-01-30", nights);
    expect(row).toMatchObject({ start: "2026-12-11T22:00", end: "2026-12-13T02:00" });
  });

  it("has no end when the last session has none", async () => {
    const row = await stored(
      "2026-12-07T12:00",
      "2026-12-05",
      "2027-01-30",
      "Every Saturday (5 Dec, 12 Dec, 19 Dec): 10AM - 12PM & 26 Dec: 10AM",
    );
    expect(row).toMatchObject({ start: "2026-12-12T10:00", end: null });
    expect(dates(row)).toContain("2026-12-26");
  });

  it.each(["12.75PM", "25PM"])("has no end when the last session ends at %s", async (end) => {
    const notes = `Every Saturday (5 Dec, 12 Dec): 10AM - 12PM & 26 Dec: 10AM - ${end}`;
    const row = await stored("2026-12-07T12:00", "2026-12-05", "2027-01-30", notes);
    expect(row).toMatchObject({ start: "2026-12-12T10:00", end: null });
  });

  it("keeps the end of a next session that is after the last one listed", async () => {
    const row = await stored("2026-12-27T12:00", "2026-12-05", "2027-01-30", WEEKLY);
    expect(row).toMatchObject({ start: "2027-01-02T10:00", end: "2027-01-02T12:00" });
  });

  it("does not take in a night that starts after the run ended that morning", async () => {
    const nights = "Every Saturday and Sunday (12 Dec, 19 Dec, 20 Dec): 10PM - 2AM";
    const run = { end_time: "02:00" };
    const row = await stored("2026-12-19T23:00", "2026-12-12", "2026-12-20", nights, run);
    expect(row.end).toBe("2026-12-20T02:00");
  });

  it("does not end after the run for a date that the description lists behind it", async () => {
    const row = await stored("2026-12-07T12:00", "2026-12-05", "2026-12-19", WEEKLY);
    expect(row).toMatchObject({ start: "2026-12-12T10:00", end: "2026-12-19T12:00" });
  });
});

// The eventbrite half of #420, still open: these start on a Saturday of the run, or on its
// last day. A run may be a weekly course, and a series needs the sessions of each day.
describe("eventbrite: any other description keeps the reading it had", () => {
  const RUN = "Sat, 19 Dec 2026 - Sun, 31 Jan 2027 10:00AM - 06:00PM";

  it.each([
    [`${RUN} at the Botanic Gardens. Walk-in.`, "2026-12-26T10:00", "2026-12-26T18:00"],
    [RUN, "2026-12-26T10:00", "2026-12-26T18:00"],
    ["19 Dec 2026 - 31 Jan 2027, 10am - 6pm", "2027-01-31T10:00", "2027-01-31T18:00"],
  ])("'%s'", async (notes, start, end) => {
    expect(await stored("2026-12-22T12:00", "2026-12-19", "2027-01-31", notes)).toEqual(
      single(start, end),
    );
  });

  // Read as a week it would be on today alone, and not on the other days of its run.
  it("the days of a week stay unread", async () => {
    const notes = "Monday to Sunday: 10am - 6pm";
    expect(await stored("2026-12-22T12:00", "2026-12-19", "2026-12-28", notes)).toEqual(
      single("2026-12-19T08:00", "2026-12-28T12:00"),
    );
  });

  it("a list that is not the run of the API keeps it too", async () => {
    const notes = "9 Jun, 16 Jun & 23 Jun 2026 8pm - 10pm";
    expect(await stored("2026-06-01T12:00", "2026-06-09", "2026-06-30", notes)).toEqual(
      single("2026-06-23T20:00", "2026-06-23T22:00"),
    );
  });
});
