/**
 * #266, #420: a description that writes out the dates of its event was read as "every
 * Saturday", because the weekly reading is asked first. The event then ended after its
 * first session, or started on a Saturday without one.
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
vi.mock("../../src/lib/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/upsert.js", () => import("../helpers/upsert-capture.js"));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { scrapeEventbrite } from "../../src/sources/eventbrite.js";
import { takeUpserted } from "../helpers/upsert-capture.js";

/** What is stored for an event listed from `first` to `last` with this description, read at `now`. */
async function stored(now: string, first: string, last: string, description: string) {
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
  const [row] = takeUpserted();
  const sgt = (iso: string | null | undefined) =>
    iso && new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 16);
  return [sgt(row.start_time), sgt(row.end_time)];
}

beforeEach(() => void vi.clearAllMocks());
afterEach(() => void vi.useRealTimers());

describe("eventbrite: a description with one dated line per session", () => {
  const SESSIONS =
    "Sat, 01 Aug 2026: 9.30AM - 12PM\nSat, 15 Aug 2026: 9.30AM - 12PM\nAll materials provided.";

  it("before the run the end is the last session's, not the first's", async () => {
    expect(await stored("2026-07-20T10:00", "2026-08-01", "2026-08-15", SESSIONS)).toEqual([
      "2026-08-01T09:30",
      "2026-08-15T12:00",
    ]);
  });

  it("during the run the next session is 15 Aug, not the Saturday after today", async () => {
    expect(await stored("2026-08-03T03:00", "2026-08-01", "2026-08-15", SESSIONS)).toEqual([
      "2026-08-15T09:30",
      "2026-08-15T12:00",
    ]);
  });

  it("reads the other ways to write such a list, between lines without a time", async () => {
    const notes = "Bring an apron.\nSat, 1 Aug & 15 Aug: 9.30am\nSat, 29 Aug 10am - 1pm\nSee you!";
    expect(await stored("2026-08-20T03:00", "2026-08-01", "2026-08-29", notes)).toEqual([
      "2026-08-29T10:00",
      "2026-08-29T13:00",
    ]);
  });

  // Each of these was, or may be, right as "every Saturday": 8 Aug is next.
  it.each([
    ["a line that names a weekday", "2026-08-15", `${SESSIONS}\nWe meet on Saturdays.`],
    ["a line that names it in short", "2026-08-15", `We meet on Sats.\n${SESSIONS}`],
    ["a line that says weekly", "2026-08-15", `A weekly class.\n${SESSIONS}`],
    ["dates that end before the run", "2026-08-29", SESSIONS],
    ["dates that start after the run", "2026-08-22", SESSIONS.replace("01 Aug", "22 Aug")],
    [
      "the first and the last date under headings",
      "2026-08-15",
      "Starts\nSat, 01 Aug 2026: 9.30AM\nEnds\nSat, 15 Aug 2026: 9.30AM",
    ],
    ["a line with a time and no date", "2026-08-15", `${SESSIONS}\nDoors open at 9am.`],
  ])("keeps the weekly reading beside %s", async (_, last, notes) => {
    const [start] = await stored("2026-08-03T03:00", "2026-08-01", last, notes);
    expect(start).toBe("2026-08-08T09:30");
  });
});

describe("eventbrite: a description with the run and its daily hours", () => {
  const RUN = "Sat, 19 Dec 2026 - Sun, 31 Jan 2027 10:00AM - 06:00PM";

  it.each(["2026-12-10T12:00", "2026-12-22T12:00"])(
    "at %s stores the series from its first day to its last",
    async (now) => {
      const notes = `${RUN} at the Botanic Gardens. Walk-in, no booking needed.`;
      expect(await stored(now, "2026-12-19", "2027-01-31", notes)).toEqual([
        "2026-12-19T10:00",
        "2027-01-31T18:00",
      ]);
    },
  );

  // Digital Twin Summit 2027, stored as 28 May alone.
  it("reads a run that writes its month once, on lines of its own", async () => {
    const notes = "Singapore\n27-28  May 2027\n8.00 am - 5:10 pm Singapore Standard Time";
    expect(await stored("2026-12-22T12:00", "2027-05-27", "2027-05-28", notes)).toEqual([
      "2027-05-27T08:00",
      "2027-05-28T17:10",
    ]);
  });

  it("one night over New Year ends the next morning", async () => {
    const notes = "Countdown! Thu, 31 Dec 2026 - Fri, 1 Jan 2027, 10pm - 2am. 21 and above.";
    expect(await stored("2026-12-22T12:00", "2026-12-31", "2027-01-01", notes)).toEqual([
      "2026-12-31T22:00",
      "2027-01-01T02:00",
    ]);
  });

  it.each([
    ["weekends only", "2027-01-31", `${RUN}, weekends only.`],
    ["every", "2027-01-31", `Every ${RUN}`],
    ["a run that ends later", "2027-02-28", `${RUN}.`],
    ["a run that starts before", "2027-01-31", RUN.replace("Sat, 19 Dec 2026", "Sat, 2 Jan 2027")],
  ])("keeps the weekly reading beside '%s'", async (_, last, notes) => {
    const [start] = await stored("2026-12-22T12:00", "2026-12-19", last, notes);
    expect(start).toBe("2026-12-26T10:00");
  });
});
