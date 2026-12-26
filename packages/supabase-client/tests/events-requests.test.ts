import { createClient } from "@supabase/supabase-js";
import type { Event } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getConcerts, type ConcertQuery } from "../src/concerts";
import { getEvents } from "../src/events";

/**
 * `getEvents` against a real supabase-js client whose `fetch` is a small
 * PostgREST stand-in, so the test reads what the database is asked and what
 * the caller gets back, not the builder calls in between. It pins the
 * category filter on both query paths (the `events` read and the
 * `event_occurrences` read) and the error thrown when a read fails, before
 * SWL-01 in #69 splits `getEvents` into a read plan and its I/O.
 *
 * The stand-in applies only the category filter (`cs` on `category` and
 * `event.category`) and answers every row otherwise, so a row that comes back
 * despite the filter shows the filter was not sent.
 */

const NOW = "2026-06-03T10:00:00+08:00"; // a Wednesday

const event = (id: string, category: string[], recurring = false): Event =>
  ({
    id,
    title: `${category.join("+")} ${recurring ? "series" : "one-off"}`,
    start_time: "2026-06-05T11:00:00.000Z",
    end_time: "2026-06-05T13:00:00.000Z",
    category,
    status: "active",
    is_recurring: recurring,
    source: "sistic",
    venue: null,
  }) as unknown as Event;

const ONE_OFF = [event("e-music", ["music"]), event("e-arts", ["arts"])];
const OCCURRENCES = [
  {
    date: "2026-06-06",
    start_time: "19:00:00",
    end_time: null,
    event: event("r-music", ["music"], true),
  },
  {
    date: "2026-06-06",
    start_time: "19:00:00",
    end_time: null,
    event: event("r-arts", ["arts"], true),
  },
];

interface Sent {
  table: string;
  method: string;
  params: URLSearchParams;
}

let sent: Sent[];
let fail: ((table: string) => Response | Error | null) | null;

/** `cs.{a,b}` on an array column: the row's array holds every listed value. */
function contains(filter: string | null, values: unknown): boolean {
  if (!filter) return true;
  const wanted = filter.replace(/^cs\.\{|\}$/g, "").split(",");
  return Array.isArray(values) && wanted.every((w) => values.includes(w));
}

async function postgrest(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const table = url.pathname.replace("/rest/v1/", "");
  sent.push({ table, method: init?.method ?? "GET", params: url.searchParams });
  const failure = fail?.(table);
  if (failure instanceof Error) throw failure;
  if (failure) return failure;

  const rows: unknown[] =
    table === "events"
      ? ONE_OFF.filter((r) =>
          url.searchParams.getAll("category").every((f) => contains(f, r.category)),
        )
      : OCCURRENCES.filter((r) =>
          url.searchParams.getAll("event.category").every((f) => contains(f, r.event.category)),
        );
  return new Response(JSON.stringify(rows), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Content-Range": rows.length ? `0-${rows.length - 1}/${rows.length}` : "*/0",
    },
  });
}

const client = createClient("https://stand-in.supabase.co", "anon-key", {
  global: { fetch: postgrest },
  auth: { persistSession: false, autoRefreshToken: false },
});

beforeEach(() => {
  sent = [];
  fail = null;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

const ids = (data: Event[]) => data.map((e) => e.id);
const filterOf = (table: string, param: string) =>
  sent.filter((r) => r.table === table).map((r) => r.params.getAll(param));

describe("getEvents category filter", () => {
  it("filters the events read and the occurrence read by the category", async () => {
    const { data, dbMatchCount } = await getEvents(client, { date: "week", category: "music" });
    expect(ids(data)).toEqual(["e-music", "r-music"]);
    expect(dbMatchCount).toBe(2);
    expect(filterOf("events", "category")).toEqual([["cs.{music}"]]);
    expect(filterOf("event_occurrences", "event.category")).toEqual([["cs.{music}"]]);
  });

  it("sends no category filter for 'all'", async () => {
    const { data } = await getEvents(client, { date: "week", category: "all" });
    expect(ids(data)).toEqual(["e-music", "e-arts", "r-music", "r-arts"]);
    expect(filterOf("events", "category")).toEqual([[]]);
    expect(filterOf("event_occurrences", "event.category")).toEqual([[]]);
  });

  it("filters the whole-window walk and the occurrence read under fetchAll", async () => {
    const { data } = await getEvents(client, { date: "week", category: "arts", fetchAll: true });
    expect(ids(data)).toEqual(["e-arts", "r-arts"]);
    expect(filterOf("events", "category")).toEqual([["cs.{arts}"]]);
    expect(filterOf("event_occurrences", "event.category")).toEqual([["cs.{arts}"]]);
  });

  it("filters the past archive, which reads no occurrences", async () => {
    const { data } = await getEvents(client, {
      date: "past",
      category: "arts",
      mockDate: "2026-06-10T10:00:00",
    });
    expect(ids(data)).toEqual(["e-arts"]);
    expect(filterOf("events", "category")).toEqual([["cs.{arts}"]]);
    expect(filterOf("event_occurrences", "event.category")).toEqual([]);
  });

  it("filters the occurrence count a later page reads", async () => {
    const { data } = await getEvents(client, { date: "week", category: "music", offset: 30 });
    expect(ids(data)).toEqual(["e-music"]);
    expect(sent.find((r) => r.table === "event_occurrences")?.method).toBe("HEAD");
    expect(filterOf("event_occurrences", "event.category")).toEqual([["cs.{music}"]]);
  });
});

describe("getEvents when a read fails", () => {
  const statementTimeout = () =>
    new Response(
      JSON.stringify({
        code: "57014",
        message: "canceling statement due to statement timeout",
        details: null,
        hint: null,
      }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );

  it.each(["events", "event_occurrences"])(
    "throws the error of a failed %s read",
    async (table) => {
      fail = (t) => (t === table ? statementTimeout() : null);
      await expect(getEvents(client, { date: "week" })).rejects.toMatchObject({
        code: "57014",
        message: "canceling statement due to statement timeout",
      });
    },
  );

  it("throws the error of a failed past read", async () => {
    fail = () => statementTimeout();
    await expect(getEvents(client, { date: "past" })).rejects.toMatchObject({ code: "57014" });
  });

  it("throws the error of a failed concert read", async () => {
    fail = () => statementTimeout();
    await expect(getConcerts(client)).rejects.toMatchObject({
      code: "57014",
    });
  });

  it("throws when a later page of the whole window fails", async () => {
    let page = 0;
    fail = (t) => {
      if (t !== "events") return null;
      if (++page > 1) return statementTimeout();
      return new Response(JSON.stringify(ONE_OFF), {
        status: 200,
        headers: { "Content-Type": "application/json", "Content-Range": "0-1/3" },
      });
    };
    await expect(getEvents(client, { date: "week", fetchAll: true })).rejects.toMatchObject({
      code: "57014",
    });
    expect(page).toBe(2);
  });

  it("throws when a later page cannot count the sessions", async () => {
    // The count is a HEAD request, whose answer has no body to read an error from.
    fail = (t) => (t === "event_occurrences" ? new Response(null, { status: 500 }) : null);
    await expect(getEvents(client, { date: "week", offset: 30 })).rejects.toBeDefined();
    expect(sent.find((r) => r.table === "event_occurrences")?.method).toBe("HEAD");
  });

  it("throws when the request never reaches the database", async () => {
    fail = () => new TypeError("fetch failed");
    await expect(getEvents(client, { date: "week" })).rejects.toMatchObject({
      message: "TypeError: fetch failed",
    });
  });
});

/**
 * #466: rows that tie on the sort column have no order that holds between two
 * requests, so a paged read needs a unique last key. `getEvents` reads pages in
 * every mode below: its own walk under `fetchAll`, the caller's "load more"
 * (`offset`) otherwise, and always for the occurrences.
 */
describe("page order", () => {
  const expectUniqueLastKey = () => {
    const orders = sent.map((r) => r.params.get("order"));
    expect(orders.length).toBeGreaterThan(0);
    for (const order of orders) expect(order).toMatch(/^[a-z_.]+,id\.asc$/);
  };

  it.each<[string, Parameters<typeof getEvents>[1]]>([
    ["one page", { date: "week" }],
    ["the whole window", { date: "week", fetchAll: true }],
    ["the past archive", { date: "past" }],
  ])("ends every sort with the unique id: %s", async (_mode, options) => {
    await getEvents(client, options);
    expectUniqueLastKey();
  });

  it.each<ConcertQuery>([{}, { orderBy: "on_sale_at" }])(
    "ends every sort with the unique id: concerts %o",
    async (query) => {
      await getConcerts(client, query);
      expectUniqueLastKey();
    },
  );
});
