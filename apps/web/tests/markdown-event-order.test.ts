// @vitest-environment node
import type { Event } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeEvent } from "./helpers/event";

/**
 * Which 50 events a markdown page lists, and in which order (#753): the page is
 * cut at 50, and an assistant that reads it cannot scroll on. The feed reads the
 * same way (#760). The routes run with the real `getEvents` over an in-memory
 * database.
 */

const db = await vi.hoisted(async () => {
  const { fakePostgrest } =
    await import("../../../packages/supabase-client/tests/helpers/postgrest");
  return fakePostgrest();
});
vi.mock("@/lib/supabase-server", () => ({ getServerSupabase: () => db.client }));
vi.mock("@/i18n/navigation", () => ({ Link: "a" }));

import { GET } from "@/app/api/md/[[...path]]/route";
import { GET as feed } from "@/app/feed.xml/route";

/** `start` and `end` in SGT, like `2026-06-03T19:30`. */
function put(title: string, start: string, end: string | null, more: Partial<Event> = {}): void {
  const sgt = (t: string) => new Date(`${t}:00+08:00`).toISOString();
  db.events.push({
    ...makeEvent({ id: title, title, source: "onepa", ...more }),
    start_time: sgt(start),
    end_time: end && sgt(end),
  });
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Courses since April. The first ends on `firstEnd`, each next one a day later. */
function putRunning(count: number, firstEnd = "2026-07-01"): void {
  const first = new Date(`${firstEnd}T00:00:00Z`).getTime();
  for (let i = 0; i < count; i++) {
    const end = new Date(first + i * 86_400_000).toISOString().slice(0, 10);
    put(`running ${i}`, `2026-04-${pad(1 + (i % 28))}T10:00`, `${end}T12:00`);
  }
}

function putSession(event_id: string, date: string, start_time: string, end_time: string): void {
  db.occurrences.push({ id: `${event_id} on ${date}`, event_id, date, start_time, end_time });
}

async function open(path: string) {
  const { pathname, search } = new URL(path, "https://sgtoday.sg");
  const response = await GET(new Request(`https://sgtoday.sg/api/md${pathname}${search}`), {
    params: Promise.resolve({ path: pathname.split("/").filter(Boolean) }),
  });
  const lines = (await response.text()).split("\n");
  return {
    titles: lines.filter((l) => l.startsWith("### ")).map((l) => l.slice(4)),
    headings: lines.filter((l) => l.startsWith("## ")).map((l) => l.slice(3)),
    count: lines.find((l) => /^_.*events?\b.*_$/.test(l)),
  };
}

/** The requests to one table: method and offset. */
const sent = (table: string) =>
  db.sent.filter((r) => r.table === table).map((r) => `${r.method} ${r.params.get("offset")}`);

const at = (sgt: string) => vi.setSystemTime(new Date(`${sgt}:00+08:00`));

beforeEach(() => {
  db.events = [];
  db.occurrences = [];
  db.sent = [];
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-06-03T09:00"); // a Wednesday
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the 50 events a markdown page lists (#753)", () => {
  it.each(["/", "/events/today"])("%s: what starts today is in front", async (path) => {
    putRunning(220);
    for (let i = 0; i < 38; i++)
      put(`today ${pad(i)}`, `2026-06-03T10:${pad(i)}`, "2026-06-03T22:00");
    put("series", "2026-05-01T10:20", "2026-06-30T11:00", { is_recurring: true });
    putSession("series", "2026-06-03", "10:20:30", "11:00:00");

    const { titles, count } = await open(path);

    const today = Array.from({ length: 38 }, (_, i) => `today ${pad(i)}`);
    today.splice(21, 0, "series"); // 10:20:30, between 10:20 and 10:21
    expect(titles).toEqual([...today, ...Array.from({ length: 11 }, (_, i) => `running ${i}`)]);
    expect(count).toBe("_Showing the first 50 events; more are listed on the web page._");
  });

  it("tonight's shows come before this morning's, which are over", async () => {
    at("2026-06-03T18:00");
    putRunning(3);
    for (let i = 0; i < 60; i++)
      put(`morning ${pad(i)}`, `2026-06-03T09:${pad(i)}`, "2026-06-03T11:00");
    for (let i = 0; i < 5; i++) put(`tonight ${i}`, `2026-06-03T20:0${i}`, "2026-06-03T22:00");

    const { titles } = await open("/events/today");

    expect(titles).toHaveLength(50);
    expect(titles.slice(0, 9)).toEqual([
      ...Array.from({ length: 5 }, (_, i) => `tonight ${i}`),
      ...Array.from({ length: 3 }, (_, i) => `running ${i}`),
      "morning 00",
    ]);
  });

  it("a day with fewer than 50 events lists all of them, each part in time order", async () => {
    at("2026-06-03T18:00");
    putRunning(2);
    put("tonight", "2026-06-03T20:00", "2026-06-03T22:00");
    put("no end, over", "2026-06-03T14:00", null);
    put("morning", "2026-06-03T09:00", "2026-06-03T11:00");
    put("tea time", "2026-06-03T17:00", "2026-06-03T19:00");

    const { titles, count } = await open("/events/today");

    expect(titles).toEqual([
      "tea time",
      "tonight",
      "running 0",
      "running 1",
      "morning",
      "no end, over",
    ]);
    expect(count).toBe("_6 events._");
  });

  it.each([
    ["/events/week", ["Wednesday 3 Jun", "Friday 5 Jun", "Saturday 6 Jun", "Ongoing"]],
    ["/events/weekend", ["Saturday 6 Jun", "Ongoing"]],
    ["/events/next-week", ["Monday 8 Jun", "Ongoing"]],
    ["/?from=2026-06-05&to=2026-06-07", ["Friday 5 Jun", "Saturday 6 Jun", "Ongoing"]],
    ["/?from=2026-06-05", ["Friday 5 Jun", "Saturday 6 Jun", "Monday 8 Jun", "Ongoing"]],
    ["/?to=2026-06-05", ["Wednesday 3 Jun", "Friday 5 Jun", "Ongoing"]],
  ])("%s has no heading of a day outside the window", async (path, headings) => {
    putRunning(3);
    for (const day of ["03", "05", "06", "08"]) {
      put(`on the ${day}`, `2026-06-${day}T19:00`, `2026-06-${day}T21:00`);
    }
    const page = await open(path);
    expect(page.headings).toEqual(headings);
    expect(page.titles.slice(-3)).toEqual(["running 0", "running 1", "running 2"]);
  });

  it("shows without an end that are over do not push out a later day", async () => {
    at("2026-06-07T09:00"); // Sunday, the last day of the week
    putRunning(60);
    for (let i = 0; i < 60; i++) put(`past ${i}`, `2026-06-0${1 + (i % 6)}T19:${pad(i)}`, null);
    for (let i = 0; i < 3; i++) put(`sunday ${i}`, `2026-06-07T2${i}:00`, null);

    const { titles } = await open("/events/week");

    expect(titles.slice(0, 4)).toEqual(["sunday 0", "sunday 1", "sunday 2", "running 0"]);
    expect(titles).toHaveLength(50);
  });

  it("sessions of a series do not take the place of an event that begins earlier", async () => {
    at("2026-06-07T09:00"); // Sunday
    for (let i = 0; i < 60; i++) put(`past ${i}`, `2026-06-0${1 + (i % 6)}T19:${pad(i)}`, null);
    for (let i = 0; i < 3; i++) put(`morning ${i}`, `2026-06-07T1${i}:00`, "2026-06-07T13:00");
    for (let i = 0; i < 60; i++) {
      put(`series ${i}`, "2026-05-01T20:00", "2026-06-30T21:00", { is_recurring: true });
      putSession(`series ${i}`, "2026-06-07", `20:${pad(i)}:00`, "21:30:00");
    }

    const { titles } = await open("/events/week");

    const morning = ["morning 0", "morning 1", "morning 2"];
    expect(titles).toEqual([...morning, ...Array.from({ length: 47 }, (_, i) => `series ${i}`)]);
  });

  it("among what is over, too, a session gives way to an event that began earlier", async () => {
    at("2026-06-03T22:00");
    for (let i = 0; i < 40; i++) put(`morning ${i}`, `2026-06-03T09:${pad(i)}`, "2026-06-03T11:00");
    for (let i = 0; i < 40; i++) {
      put(`series ${i}`, "2026-05-01T19:00", "2026-06-30T20:00", { is_recurring: true });
      putSession(`series ${i}`, "2026-06-03", `19:${pad(i)}:00`, "20:30:00");
    }

    const { titles } = await open("/events/today");

    expect(titles).toEqual([
      ...Array.from({ length: 40 }, (_, i) => `morning ${i}`),
      ...Array.from({ length: 10 }, (_, i) => `series ${i}`),
    ]);
  });

  // The local copy of 24 Dec 2026 has 58 coming sessions of events that are not marked recurring.
  it("an event with a session in the window is listed once, also when it is not recurring", async () => {
    putRunning(2);
    put("workshop", "2026-05-01T13:00", "2026-06-30T14:30");
    putSession("workshop", "2026-06-05", "13:00:00", "14:30:00");
    put("morning class", "2026-06-05T09:00", "2026-06-05T10:00");
    putSession("morning class", "2026-06-05", "09:00:00", "10:00:00");

    const { titles, headings, count } = await open("/?from=2026-06-05&to=2026-06-05");

    expect(titles).toEqual(["morning class", "workshop", "running 0", "running 1"]);
    expect(headings).toEqual(["Friday 5 Jun", "Ongoing"]);
    expect(count).toBe("_4 events._");
  });

  it("reads one row more than it lists, and not the running ones when today fills the page", async () => {
    putRunning(220);
    for (let i = 0; i < 60; i++) put(`today ${i}`, `2026-06-03T10:${pad(i)}`, "2026-06-03T22:00");

    const { titles } = await open("/");

    expect(titles.every((t) => t.startsWith("today"))).toBe(true);
    const reads = db.sent.filter((r) => r.table === "events").map((r) => r.params.get("limit"));
    expect(reads).toEqual(["51"]);
  });

  it.each([
    [["until July"], "_Showing the first 1 event; more are listed on the web page._"],
    // Not "no events": tonight's show is one that was not read.
    [[], "_The events of this view are listed on the web page._"],
  ])(
    "a long past is read four times, and the list ends there, with %j in it",
    async (current, count) => {
      for (let i = 0; i < 300; i++)
        put(`past ${i}`, `2026-0${1 + (i % 5)}-${pad(1 + (i % 28))}T19:00`, null);
      for (const title of current) put(title, "2026-01-10T10:00", "2026-07-01T12:00");
      put("tonight", "2026-06-03T20:00", null);
      // Both are known, but events before them are not: the page would hide the gap.
      put("series", "2026-05-01T20:00", "2026-06-30T21:00", { is_recurring: true });
      putSession("series", "2026-06-03", "21:00:00", "22:00:00");
      put("since November", "2025-11-01T10:00", "2026-07-01T12:00");

      const page = await open("/?from=2025-12-20&to=2026-06-03");

      expect(page.titles).toEqual(current);
      expect(page.count).toBe(count);
      expect(sent("events")).toEqual(["GET 0", "GET 51", "GET 102", "GET 153"]);
      expect(sent("event_occurrences")).toEqual(["GET 0"]);
    },
  );

  it("running events that are on the page with a session cost no request each", async () => {
    for (let i = 0; i < 10; i++) put(`today ${i}`, `2026-06-03T10:0${i}`, "2026-06-03T22:00");
    for (let i = 0; i < 40; i++) {
      put(`course ${i}`, "2026-05-01T20:00", "2026-07-01T21:00");
      putSession(`course ${i}`, "2026-06-03", "20:00:00", "21:00:00");
    }
    putRunning(40, "2026-08-01");

    const { titles, count } = await open("/events/today");

    expect(titles.filter((t) => /^(today|course) /.test(t))).toHaveLength(50);
    expect(count).toBe("_Showing the first 50 events; more are listed on the web page._");
    expect(sent("events")).toEqual(["GET 0", "GET 0"]); // what starts, what runs already
  });

  // The query cannot tell a party until 12 am from an event whose last day this is,
  // so it reads both, the earliest end in front, and the party is dropped (#182).
  describe("parties that ended at the first midnight of the view", () => {
    const names = (count: number) => Array.from({ length: count }, (_, i) => `running ${i}`);
    const putParties = (count: number, day: string, midnight: string) => {
      for (let i = 0; i < count; i++)
        put(`party ${i}`, `${day}T20:00`, `${midnight}T00:00`, { source: "eventbrite" });
    };

    it.each([
      ["/events/today", "2026-06-02", "2026-06-03"],
      ["/events/tomorrow", "2026-06-03", "2026-06-04"],
    ])("%s: they take no place on the page", async (path, day, midnight) => {
      putParties(3, day, midnight);
      putRunning(60);

      const { titles, count } = await open(path);

      expect(titles).toEqual(names(50));
      expect(count).toBe("_Showing the first 50 events; more are listed on the web page._");
      // The second read asks for the three that are missing, after the 51 rows of the first.
      const reads = db.sent.map((r) => `${r.params.get("offset")} of ${r.params.get("limit")}`);
      expect(reads.slice(-2)).toEqual(["0 of 51", "51 of 3"]);
    });

    it("a view with fewer than 50 events says how many it has", async () => {
      putParties(3, "2026-06-02", "2026-06-03");
      putRunning(49);

      const { titles, count } = await open("/events/today");

      expect(titles).toEqual(names(49));
      expect(count).toBe("_49 events._");
    });
  });

  it("a search keeps its read and its order", async () => {
    putRunning(3);
    put("running late", "2026-06-03T10:00", "2026-06-03T12:00");

    const { titles } = await open("/?search=running");

    expect(titles).toEqual(["running 0", "running 1", "running 2", "running late"]);
    const reads = db.sent.filter((r) => r.table === "events").map((r) => r.params.get("limit"));
    expect(reads).toEqual(["200"]);
  });
});

describe("the events of feed.xml (#760)", () => {
  const items = async () =>
    [...(await (await feed()).text()).matchAll(/<item>\n<title>(.*)<\/title>/g)].map((m) => m[1]);

  it("what starts today is in front of what has run for months", async () => {
    putRunning(60);
    put("tonight", "2026-06-03T20:00", "2026-06-03T22:00");

    const titles = await items();

    expect(titles).toEqual(["tonight", ...Array.from({ length: 49 }, (_, i) => `running ${i}`)]);
  });

  it("a party that ended at midnight takes no place in it (#182)", async () => {
    for (let i = 0; i < 3; i++)
      put(`party ${i}`, "2026-06-02T20:00", "2026-06-03T00:00", { source: "eventbrite" });
    putRunning(60);

    expect(await items()).toEqual(Array.from({ length: 50 }, (_, i) => `running ${i}`));
  });

  it("every session of today is in it, next to 50 one-off events at most", async () => {
    for (let i = 0; i < 60; i++) put(`today ${i}`, `2026-06-03T10:${pad(i)}`, "2026-06-03T22:00");
    for (let i = 0; i < 25; i++) {
      put(`series ${i}`, "2026-05-01T20:00", "2026-06-30T21:00", { is_recurring: true });
      putSession(`series ${i}`, "2026-06-03", i ? `20:${pad(i)}:00` : "07:00:00", "21:30:00");
    }

    const titles = await items();

    expect(titles.filter((t) => t.startsWith("today"))).toHaveLength(50);
    expect(titles.filter((t) => t.startsWith("series"))).toHaveLength(25);
  });
});
