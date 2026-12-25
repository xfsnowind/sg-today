/**
 * #827: the search lists an event without its time, or with only the first and last day of a
 * series, and the description has the rest. On a day on which the description was not read the
 * event went back to the time of the listing.
 *
 * Runs the source, the upsert and the session writes over the shared PostgREST fake. Fetch is
 * stubbed, and there is no DeepSeek key.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  // eventbrite reads its key at import.
  vi.stubEnv("EVENTBRITE_API_KEY", "test-api-key");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { addReplaceOccurrences, fakeSupabase } = await import("../helpers/supabase-fake.js");
  const fake = fakeSupabase({
    schema: {
      events: {
        unique: [["source", "source_id"]],
        defaults: (n) => ({ id: `row-${n}`, review_status: null }),
      },
    },
  });
  addReplaceOccurrences(fake);
  return fake;
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { resetFetchFailures } from "../../src/lib/health/fetch-failure-stats.js";
import { scrapeEventbrite } from "../../src/sources/eventbrite.js";

const API = "https://www.eventbriteapi.com/v3/events";
const TEXT =
  "Sat, 01 Aug 2026: 9.30AM - 12PM\nSat, 15 Aug 2026: 9.30AM - 12PM\nAll materials provided.";

/** A search result at 08:00, where the API also puts an event without a time. */
const listed = (over: Record<string, unknown> = {}) => ({
  id: "pottery",
  name: "Saturday Pottery Sessions",
  summary: "Hands-on pottery mornings",
  start_date: "2026-08-01",
  start_time: "08:00",
  end_date: "2026-08-15",
  end_time: "12:00",
  timezone: "Asia/Singapore",
  is_free: true,
  image: { url: "https://img.evbuc.com/pottery.jpg" },
  locations: [{ type: "country", name: "Singapore" }],
  ...over,
});

const ok = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body });
const described = (text: string | null) => ok({ description: { text } });
const priced = (extra: object = {}) =>
  ok({
    is_free: false,
    ticket_classes: [{ cost: { value: 2500, currency: "SGD" }, on_sale_status: "AVAILABLE" }],
    ...extra,
  });

type Answer = () => Promise<unknown>;

/** One daily run at 3am. Returns the requests about single events, without the key. */
async function run(day: string, results: unknown[], answer: (url: string) => Answer) {
  vi.setSystemTime(new Date(`${day}T03:00:00+08:00`));
  const asked: string[] = [];
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") return ok({ events: { results, pagination: {} } })();
    const request = url.replace(/[?&]token=.*$/, "");
    asked.push(request.replace(`${API}/`, ""));
    return answer(request)();
  });
  await scrapeEventbrite();
  return asked;
}

const sgt = (iso: unknown) =>
  iso && new Date(Date.parse(String(iso)) + 8 * 3_600_000).toISOString().slice(0, 16);

/** The stored row of one event, and its sessions. */
function stored(id = "pottery") {
  const row = db.rows("events").find((r) => r.source_id === id)!;
  return {
    start: sgt(row.start_time),
    end: sgt(row.end_time),
    recurring: row.is_recurring,
    text: row.raw_date_text,
    sessions: db
      .rows("event_occurrences")
      .filter((o) => o.event_id === row.id)
      .map((o) => `${o.date} ${o.start_time}`),
  };
}

const LISTING = {
  start: "2026-08-01T08:00",
  end: "2026-08-15T12:00",
  recurring: false,
  text: "2026-08-01 08:00",
};
const READ = {
  start: "2026-08-01T09:30",
  end: "2026-08-15T12:00",
  recurring: true,
  text: expect.stringContaining(
    "2026-08-01 08:00 | to 2026-08-15 12:00 | desc: Sat, 01 Aug 2026: 9.30AM",
  ),
  sessions: ["2026-08-01 09:30", "2026-08-15 09:30"],
};

beforeEach(() => {
  db.reset();
  resetFetchFailures();
  resetStructureWarnings();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("eventbrite: a day without the description (#827)", () => {
  it.each<[string, Answer]>([
    ["the request fails", async () => ({ ok: false, status: 500 })],
    ["the API refuses it", async () => ({ ok: false, status: 429 })],
    [
      "the network fails",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
    ["the answer cannot be read", ok(null)],
  ])("keeps the times and sessions that were read before: %s", async (_what, failure) => {
    await run("2026-07-20", [listed()], () => described(TEXT));
    expect(stored()).toEqual(READ);

    await run("2026-07-21", [listed({ name: "Pottery on Saturdays" })], () => failure);

    expect(stored()).toEqual(READ);
    expect(db.rows("events")[0].title, "the rest of the row is of today").toBe(
      "Pottery on Saturdays",
    );
  });

  it("keeps them for an event over the limit of descriptions", async () => {
    await run("2026-07-20", [listed()], () => described(TEXT));

    const earlier = Array.from({ length: 50 }, (_, i) =>
      listed({ id: `e${i}`, start_date: "2026-07-30", end_date: "2026-07-30" }),
    );
    const asked = await run("2026-07-21", [listed(), ...earlier], () => described(null));

    expect(asked).toHaveLength(50);
    expect(asked).not.toContain("pottery/");
    expect(stored()).toEqual(READ);
  });

  it.each([
    ["the run is moved", { start_date: "2026-08-08", end_date: "2026-08-22" }],
    ["the run is longer", { end_date: "2026-08-22" }],
    ["the run is shorter, and a session is gone", { end_date: "2026-08-08" }],
    ["its last day ends later", { end_time: "13:00" }],
  ])("takes the times of the listing when %s", async (_what, change) => {
    await run("2026-07-20", [listed()], () => described(TEXT));

    const now = listed(change);
    await run("2026-07-21", [now], () => async () => ({ ok: false, status: 500 }));

    expect(stored()).toMatchObject({
      start: `${now.start_date}T08:00`,
      end: `${now.end_date}T${now.end_time}`,
      recurring: false,
      text: `${now.start_date} 08:00`,
    });
  });

  it("takes them for an event that is new, and for one whose description says nothing", async () => {
    const failed = async () => ({ ok: false, status: 500 });
    await run("2026-07-20", [listed()], () => failed);
    expect(stored()).toMatchObject(LISTING);

    await run("2026-07-21", [listed()], () => described(TEXT));
    await run("2026-07-22", [listed()], () => described(null));
    expect(stored()).toMatchObject(LISTING);
  });

  // A row that is over is hidden, and the purge deletes it, while the event is still listed.
  it("takes them when the stored time is over", async () => {
    const once = "Every Saturday: 9.30AM - 12PM. All materials provided.";
    await run("2026-07-20", [listed()], () => described(once));
    expect(stored()).toMatchObject({ start: "2026-08-01T09:30", end: "2026-08-01T12:00" });

    await run("2026-08-03", [listed()], () => async () => ({ ok: false, status: 500 }));

    expect(stored()).toMatchObject(LISTING);
  });
});

describe("eventbrite: the description that comes with the price (#827)", () => {
  const paid = (over: Record<string, unknown> = {}) => listed({ is_free: false, ...over });

  it("is read without a request of its own", async () => {
    const asked = await run("2026-07-20", [paid()], () =>
      priced({ description: { text: TEXT, html: `<p>${TEXT}</p>` } }),
    );

    expect(asked).toEqual(["pottery/?expand=ticket_classes"]);
    expect(stored()).toEqual(READ);
    expect(db.rows("events")[0].price_min).toBe(25);
  });

  it("is not asked for again when the event has none", async () => {
    for (const description of [null, { text: null }]) {
      const asked = await run("2026-07-20", [paid()], () => priced({ description }));
      expect(asked).toEqual(["pottery/?expand=ticket_classes"]);
      expect(stored()).toMatchObject(LISTING);
    }
  });

  it("is asked for when that answer has no such field, or cannot be read", async () => {
    for (const price of [priced(), priced({ ticket_classes: {} })]) {
      const asked = await run("2026-07-20", [paid()], (url) =>
        url.includes("expand=ticket_classes") ? price : described(TEXT),
      );
      expect(asked).toEqual(["pottery/?expand=ticket_classes", "pottery/"]);
      expect(stored()).toEqual(READ);
    }
  });

  it("is still read after the API refused the one of another event", async () => {
    const free = (id: string, day: string) => listed({ id, start_date: day });
    const events = [
      free("a", "2026-07-30"),
      free("b", "2026-07-31"),
      paid(),
      free("c", "2026-08-02"),
    ];

    const asked = await run("2026-07-20", events, (url) =>
      url.includes("expand=ticket_classes")
        ? priced({ description: { text: TEXT } })
        : url.endsWith("/a/")
          ? described("Bring an apron and a friend.")
          : async () => ({ ok: false, status: 429 }),
    );

    expect(asked).toEqual(["pottery/?expand=ticket_classes", "a/", "b/"]);
    expect(stored()).toEqual(READ);
    expect(drainStructureWarnings()).toMatchObject([
      {
        kind: "unwritten",
        selector: "event descriptions",
        detail:
          "read 2 of 4 event descriptions before the API refused one, so the others keep the " +
          "times that are stored, and a new event has those of the listing",
      },
    ]);
  });
});
