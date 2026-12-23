import { createClient } from "@supabase/supabase-js";
import type { Event } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getEvents } from "../src/events";

/**
 * #417: the concert reads (`concertsOnly`: /concerts, its markdown twin, the
 * home concert rail and its Sports Hub headliner read) list a recurring
 * concert, once, at its next performance.
 *
 * `getEvents` runs against a real supabase-js client whose `fetch` is a small
 * PostgREST stand-in over two tables. It applies the filters getEvents sends
 * (`eq`, `in`, `gt`, `gte`, `lt`, `is`, `not.is`, `cs`, `or`/`and`, the `event.`
 * filters on an embedded parent, the `event_occurrences.` filters on embedded
 * children), `order` and `offset`/`limit`, and clamps every response at 1,000
 * rows as PostgREST's db-max-rows does, so what comes back is what the
 * database would return.
 */

type Row = Record<string, unknown>;

const MAX_ROWS = 1000;

const concert = (
  id: string,
  opts: {
    recurring?: boolean;
    category?: string[];
    start?: string;
    end?: string;
    onSale?: string;
    source?: string;
  } = {},
): Row => ({
  id,
  title: id,
  description: null,
  source: opts.source ?? "sportshub",
  status: "active",
  category: opts.category ?? ["music"],
  is_recurring: opts.recurring ?? false,
  // 16 Jan 2027, 19:00-22:00 SGT. A run's end_time bounds the series.
  start_time: opts.start ?? "2027-01-16T11:00:00+00:00",
  end_time: opts.end ?? "2027-01-16T14:00:00+00:00",
  on_sale_at: opts.onSale ?? null,
  venue: null,
});

const night = (
  eventId: string,
  date: string,
  start: string | null = "19:00:00",
  end: string | null = "22:00:00",
): Row => ({ event_id: eventId, date, start_time: start, end_time: end });

const ONE_NIGHT = concert("one-night");
// Stored the way sports-hub.ts writes a timed contiguous run (BIGBANG,
// Westlife, Stray Kids): is_recurring, one occurrence per night.
const TWO_NIGHTS = concert("two-nights", { recurring: true, end: "2027-01-17T14:00:00+00:00" });
const ARTS_SERIES = concert("arts-series", {
  recurring: true,
  category: ["arts"],
  end: "2027-01-17T14:00:00+00:00",
});

let events: Row[];
let occurrences: Row[];

// --- PostgREST filter grammar, enough for what getEvents sends -------------

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function cmp(a: unknown, b: string): number {
  const ta = Date.parse(String(a));
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb)) return ta - tb;
  return String(a) < b ? -1 : String(a) > b ? 1 : 0;
}

function test(row: Row, column: string, opValue: string): boolean {
  const dot = opValue.indexOf(".");
  const op = opValue.slice(0, dot);
  const value = opValue.slice(dot + 1);
  const v = row[column];
  switch (op) {
    case "not":
      return !test(row, column, value);
    case "eq":
      return v != null && cmp(v, value) === 0;
    case "in":
      return v != null && splitTop(value.slice(1, -1)).some((one) => cmp(v, one) === 0);
    case "is":
      return value === "null" ? v == null : String(v) === value;
    case "cs": {
      const wanted = value.replace(/^\{|\}$/g, "").split(",");
      return Array.isArray(v) && wanted.every((w) => v.includes(w));
    }
    case "gt":
      return v != null && cmp(v, value) > 0;
    case "gte":
      return v != null && cmp(v, value) >= 0;
    case "lt":
      return v != null && cmp(v, value) < 0;
    default:
      throw new Error(`stand-in: unsupported operator ${op}`);
  }
}

/** `a.op.v`, `and(...)` or `or(...)` inside an `or=(...)` value. */
function term(row: Row, t: string): boolean {
  const m = /^(and|or)\((.*)\)$/.exec(t);
  if (m) {
    const parts = splitTop(m[2]);
    return m[1] === "and" ? parts.every((p) => term(row, p)) : parts.some((p) => term(row, p));
  }
  const dot = t.indexOf(".");
  return test(row, t.slice(0, dot), t.slice(dot + 1));
}

const RESERVED = new Set(["select", "order", "offset", "limit", "columns"]);

function matches(row: Row, params: URLSearchParams, prefix = ""): boolean {
  for (const [key, value] of params) {
    if (RESERVED.has(key)) continue;
    if (key === "or" || key.endsWith(".or")) {
      if (prefix ? key !== `${prefix}or` : key !== "or") continue;
      if (!term(row, `or${value}`)) return false;
      continue;
    }
    if (prefix ? !key.startsWith(prefix) : key.includes(".")) continue;
    if (!test(row, key.slice(prefix.length), value)) return false;
  }
  return true;
}

/** `col.asc` / `col.desc.nullslast`: the first key only, nulls last. */
function sorted(rows: Row[], order: string | null): Row[] {
  if (!order) return rows;
  const [column, dir] = order.split(",")[0].split(".");
  const sign = dir === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const av = a[column];
    const bv = b[column];
    if (av == null || bv == null) return av == null ? (bv == null ? 0 : 1) : -1;
    return sign * cmp(av, String(bv));
  });
}

let sent: { table: string; params: URLSearchParams }[];

async function postgrest(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const table = url.pathname.replace("/rest/v1/", "");
  const params = url.searchParams;
  sent.push({ table, params });

  let rows: Row[];
  if (table === "events") {
    const embeds = (params.get("select") ?? "").includes("event_occurrences(");
    rows = events
      .map((r) => {
        if (!embeds) return r;
        const own = occurrences
          .filter((o) => o.event_id === r.id && matches(o, params, "event_occurrences."))
          .map(({ date, start_time, end_time }) => ({ date, start_time, end_time }));
        return { ...r, event_occurrences: own };
      })
      // `event_occurrences=not.is.null` keeps the parents with an embedded row.
      .filter((r) => {
        const own = (r as Row).event_occurrences as Row[] | undefined;
        return matches({ ...r, event_occurrences: own?.length ? own : null }, params);
      });
  } else if (table === "event_occurrences") {
    rows = occurrences
      .map((o) => ({ ...o, event: events.find((e) => e.id === o.event_id)! }))
      .filter((o) => matches(o, params) && matches(o.event as Row, params, "event."))
      .map(({ date, start_time, end_time, event }) => ({ date, start_time, end_time, event }));
  } else {
    throw new Error(`stand-in: unexpected table ${table}`);
  }
  rows = sorted(rows, params.get("order"));
  const total = rows.length;
  const offset = Number(params.get("offset") ?? 0);
  const limit = Math.min(params.has("limit") ? Number(params.get("limit")) : total, MAX_ROWS);
  const page = rows.slice(offset, offset + limit);
  return new Response(JSON.stringify(page), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Content-Range": page.length
        ? `${offset}-${offset + page.length - 1}/${total}`
        : `*/${total}`,
    },
  });
}

const client = createClient("https://stand-in.supabase.co", "anon-key", {
  global: { fetch: postgrest },
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Set the clock to an SGT wall-clock time. */
const at = (sgt: string) => vi.setSystemTime(new Date(`${sgt}+08:00`));

/** [id, start_time] per row, by id: a row listed twice shows up twice. */
const listed = (data: Event[]) =>
  data.map((e) => [e.id, e.start_time]).sort((a, b) => a[0].localeCompare(b[0]));

beforeEach(() => {
  sent = [];
  events = [ONE_NIGHT, TWO_NIGHTS, ARTS_SERIES];
  occurrences = [
    night("two-nights", "2027-01-16"),
    night("two-nights", "2027-01-17"),
    night("arts-series", "2027-01-16"),
    night("arts-series", "2027-01-17"),
  ];
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-12-23T10:00:00");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("getEvents concertsOnly with a recurring concert (#417)", () => {
  it("leaves the date window's per-night rows as they were", async () => {
    const { data } = await getEvents(client, { from: "2027-01-16", to: "2027-01-17" });
    expect(data.map((e) => e.id).sort()).toEqual([
      "arts-series",
      "arts-series",
      "one-night",
      "two-nights",
      "two-nights",
    ]);
  });

  it("lists the run once, at its first night, beside a one-night show", async () => {
    const { data, count } = await getEvents(client, { concertsOnly: true, orderBy: "on_sale_at" });
    expect(listed(data)).toEqual([
      ["one-night", "2027-01-16T11:00:00+00:00"],
      ["two-nights", "2027-01-16T19:00:00+08:00"],
    ]);
    expect(count).toBe(2);
  });

  it("lists it in the Sports Hub headliner read", async () => {
    const { data } = await getEvents(client, { concertsOnly: true, source: "sportshub" });
    expect(listed(data)).toEqual([
      ["one-night", "2027-01-16T11:00:00+00:00"],
      ["two-nights", "2027-01-16T19:00:00+08:00"],
    ]);
  });

  it("moves it to night two once night one has started", async () => {
    at("2027-01-16T20:00:00");
    const { data, count } = await getEvents(client, { concertsOnly: true });
    expect(listed(data)).toEqual([["two-nights", "2027-01-17T19:00:00+08:00"]]);
    expect(count).toBe(1);
  });

  it("drops it once the last night has started", async () => {
    at("2027-01-17T20:00:00");
    const { data, count } = await getEvents(client, { concertsOnly: true });
    expect(data).toEqual([]);
    expect(count).toBe(0);
  });

  it("returns a one-night show exactly as the events table holds it", async () => {
    const { data } = await getEvents(client, { concertsOnly: true });
    expect(data.find((e) => e.id === "one-night")).toEqual(ONE_NIGHT);
  });

  it("counts a one-night show once when it also has an occurrence row", async () => {
    events = [ONE_NIGHT];
    occurrences = [night("one-night", "2027-01-16")];
    const { data, count } = await getEvents(client, { concertsOnly: true });
    expect(listed(data)).toEqual([["one-night", "2027-01-16T11:00:00+00:00"]]);
    expect(count).toBe(1);
  });

  it("lists a run whatever the number of nights the others have left", async () => {
    // One row per concert: a residency's 1,000 nights do not push another run
    // past the 1,000-row clamp, or cost a second request.
    const nightly = concert("nightly", { recurring: true, end: "2029-12-31T14:00:00+00:00" });
    const later = concert("later", { recurring: true, end: "2030-06-01T14:00:00+00:00" });
    events = [nightly, later];
    occurrences = [
      ...Array.from({ length: MAX_ROWS }, (_, i) =>
        night("nightly", new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10)),
      ),
      night("later", "2030-06-01"),
    ];
    const { data, count } = await getEvents(client, { concertsOnly: true });
    expect(listed(data)).toEqual([
      ["later", "2030-06-01T19:00:00+08:00"],
      ["nightly", "2027-01-01T19:00:00+08:00"],
    ]);
    expect(count).toBe(2);
    expect(sent.map((r) => r.table)).toEqual(["events"]);
  });

  it("borrows the parent's clock for a night stored without one", async () => {
    occurrences = [night("two-nights", "2027-01-17", null, null)];
    const { data } = await getEvents(client, { concertsOnly: true });
    const run = data.find((e) => e.id === "two-nights");
    expect(run?.start_time).toBe("2027-01-17T19:00:00+08:00");
    expect(run?.end_time).toBe("2027-01-17T22:00:00+08:00");
  });
});

// The run is listed at its next performance, and a range filter has to see the
// others: without them /concerts?from=2027-01-17 loses a run that plays then.
describe("getEvents concertsOnly: the performances still ahead", () => {
  it("carries every one, soonest first, and none that has started", async () => {
    occurrences = [
      night("two-nights", "2027-01-17", "19:00:00", null),
      night("two-nights", "2027-01-16"),
      night("two-nights", "2027-01-17", "14:00:00", "16:00:00"),
    ];
    const performances = async () =>
      (await getEvents(client, { concertsOnly: true })).data.find((e) => e.id === "two-nights")
        ?._upcoming_performances;
    const matineeDay = [
      { start_time: "2027-01-17T14:00:00+08:00", end_time: "2027-01-17T16:00:00+08:00" },
      { start_time: "2027-01-17T19:00:00+08:00", end_time: "2027-01-17T22:00:00+08:00" },
    ];
    expect(await performances()).toEqual([
      { start_time: "2027-01-16T19:00:00+08:00", end_time: "2027-01-16T22:00:00+08:00" },
      ...matineeDay,
    ]);
    at("2027-01-16T20:00:00");
    expect(await performances()).toEqual(matineeDay);
  });

  it("adds nothing when one performance is left, or to a one-night show", async () => {
    occurrences = [night("two-nights", "2027-01-17"), night("one-night", "2027-01-16")];
    const { data } = await getEvents(client, { concertsOnly: true });
    for (const e of data) {
      expect(e).not.toHaveProperty("_upcoming_performances");
      expect(e).not.toHaveProperty("event_occurrences");
    }
  });
});

// A performance that has not started is never over, whatever its end says.
describe("getEvents concertsOnly on show day, with an end before the start", () => {
  // sistic's "Hidden Parties": the nights carry a start and no end, and the
  // parent's end is a date-only marker, UTC midnight, which reads 08:00 SGT.
  const HIDDEN = concert("hidden", {
    recurring: true,
    source: "sistic",
    start: "2026-12-26T04:00:00+00:00",
    end: "2027-01-09T00:00:00+00:00",
  });

  it.each([
    ["07:00:00", "2026-12-26"],
    ["09:00:00", "2026-12-26"],
    ["11:59:00", "2026-12-26"],
    ["12:01:00", "2027-01-02"],
  ])("at %s lists the 12:00 show on %s", async (clock, day) => {
    events = [HIDDEN];
    occurrences = ["2026-12-26", "2027-01-02", "2027-01-09"].map((d) =>
      night("hidden", d, "12:00:00", null),
    );
    at(`2026-12-26T${clock}`);
    const { data, count } = await getEvents(client, { concertsOnly: true });
    expect(data.map((e) => [e.start_time, e.end_time])).toEqual([[`${day}T12:00:00+08:00`, null]]);
    expect(count).toBe(1);
  });

  it("ends a show past midnight on the next day", async () => {
    events = [concert("late", { recurring: true })];
    occurrences = [night("late", "2027-01-16", "22:00:00", "02:00:00")];
    for (const clock of ["01:00:00", "09:00:00", "21:59:00"]) {
      at(`2027-01-16T${clock}`);
      const { data } = await getEvents(client, { concertsOnly: true });
      expect(data.map((e) => [e.start_time, e.end_time])).toEqual([
        ["2027-01-16T22:00:00+08:00", "2027-01-17T02:00:00+08:00"],
      ]);
    }
  });

  it("keeps a one-night show too", async () => {
    // 22:00 SGT, with 02:00 stored on the same day.
    events = [
      concert("late", { start: "2027-01-16T14:00:00+00:00", end: "2027-01-15T18:00:00+00:00" }),
    ];
    occurrences = [];
    at("2027-01-16T09:00:00");
    const { data } = await getEvents(client, { concertsOnly: true });
    expect(data.map((e) => e.id)).toEqual(["late"]);
  });
});

// A source that names only the day stores SGT midnight: "time unknown", not a
// show that starts at midnight (#430).
describe("getEvents concertsOnly with a show whose time is unknown", () => {
  const ids = async () => {
    const { data, count } = await getEvents(client, { concertsOnly: true });
    expect(count).toBe(data.length);
    return data.map((e) => [e.id, e.start_time]);
  };

  it("lists a one-night show until its day is over", async () => {
    const start = "2027-01-07T16:00:00+00:00"; // 8 Jan 00:00 SGT
    events = [{ ...concert("jay-chou", { start }), end_time: null }];
    occurrences = [];
    for (const clock of ["07T23:59:59", "08T00:00:00", "08T09:00:00", "08T23:59:59"]) {
      at(`2027-01-${clock}`);
      expect(await ids(), clock).toEqual([["jay-chou", start]]);
    }
    at("2027-01-09T00:00:00");
    expect(await ids()).toEqual([]);
  });

  it("keeps a run at tonight's performance until its day is over", async () => {
    events = [
      {
        ...concert("bruno-mars", { recurring: true, start: "2027-04-12T16:00:00+00:00" }),
        end_time: null,
      },
    ];
    occurrences = ["2027-04-13", "2027-04-14"].map((d) => night("bruno-mars", d, null, null));
    at("2027-04-13T18:00:00");
    expect(await ids()).toEqual([["bruno-mars", "2027-04-13T00:00:00+08:00"]]);
    at("2027-04-14T18:00:00");
    expect(await ids()).toEqual([["bruno-mars", "2027-04-14T00:00:00+08:00"]]);
    at("2027-04-15T00:00:00");
    expect(await ids()).toEqual([]);
  });

  it("reads a session stored at 00:00:00 the same way", async () => {
    events = [concert("jazz", { recurring: true, start: "2027-04-12T16:00:00+00:00" })];
    occurrences = [night("jazz", "2027-04-13", "00:00:00", null)];
    at("2027-04-13T18:00:00");
    expect((await ids()).map(([id]) => id)).toEqual(["jazz"]);
    at("2027-04-14T00:00:00");
    expect(await ids()).toEqual([]);
  });

  it("still drops a show with a known time once it has started", async () => {
    events = [ONE_NIGHT]; // 16 Jan 19:00 SGT
    occurrences = [];
    at("2027-01-16T19:00:01");
    expect(await ids()).toEqual([]);
  });
});

// A run whose source gives days but no clock is one row, not recurring, from the
// first day's SGT midnight to the last day's (#461).
describe("getEvents concertsOnly with a run stored as one row without clock times", () => {
  const sgt = (day: string, clock = "00:00:00") =>
    new Date(`${day}T${clock}+08:00`).toISOString().replace(".000Z", "+00:00");
  const run = (id: string, first: string, last: string, source = "sportshub") =>
    concert(id, { source, start: sgt(first), end: sgt(last) });

  /** [id, start_time] per row; `count` must agree with the rows. */
  const days = async () => {
    const { data, count } = await getEvents(client, { concertsOnly: true });
    expect(count).toBe(data.length);
    return data.map((e) => [e.id, e.start_time]);
  };

  beforeEach(() => {
    events = [run("jay-chou", "2027-01-08", "2027-01-10")];
    occurrences = [];
  });

  it.each([
    ["before the run", "2027-01-07T12:00:00", "2027-01-08"],
    ["at the first second of day one", "2027-01-08T00:00:00", "2027-01-08"],
    ["on day one", "2027-01-08T12:00:00", "2027-01-08"],
    ["at the last second of day one", "2027-01-08T23:59:59", "2027-01-08"],
    ["at the first second of day two", "2027-01-09T00:00:00", "2027-01-09"],
    ["on day two", "2027-01-09T12:00:00", "2027-01-09"],
    ["at the first second of the last day", "2027-01-10T00:00:00", "2027-01-10"],
    ["at the last second of the last day", "2027-01-10T23:59:59", "2027-01-10"],
  ])("lists it once, %s, dated at the day it plays next", async (_when, clock, day) => {
    at(clock);
    expect(await days()).toEqual([["jay-chou", `${day}T00:00:00+08:00`]]);
  });

  it("drops it the day after", async () => {
    at("2027-01-11T00:00:00");
    expect(await days()).toEqual([]);
  });

  it("lists a two-day SISTIC run on its second day", async () => {
    events = [run("rockin-on-sonic", "2027-01-09", "2027-01-10", "sistic")];
    at("2027-01-10T18:00:00");
    expect(await days()).toEqual([["rockin-on-sonic", "2027-01-10T00:00:00+08:00"]]);
    at("2027-01-11T00:00:00");
    expect(await days()).toEqual([]);
  });

  // HTML built on day one is read on day two, and a page stays open past
  // midnight: `upcomingConcerts` moves the row to the next of these days.
  it("carries the days still ahead, with no end time", async () => {
    const ahead = async () => (await getEvents(client, { concertsOnly: true })).data[0];
    const day = (d: string) => ({ start_time: `${d}T00:00:00+08:00`, end_time: null });
    at("2027-01-08T03:00:00");
    expect(await ahead()).toMatchObject({
      ...day("2027-01-08"),
      _upcoming_performances: ["2027-01-08", "2027-01-09", "2027-01-10"].map(day),
    });
    at("2027-01-09T03:00:00");
    expect((await ahead())._upcoming_performances).toEqual(["2027-01-09", "2027-01-10"].map(day));
    at("2027-01-10T03:00:00");
    expect(await ahead()).toMatchObject(day("2027-01-10"));
    expect(await ahead()).not.toHaveProperty("_upcoming_performances");
  });

  it("lists it once when it also has stored occurrences", async () => {
    // SISTIC's older rows keep one occurrence, on the first day.
    occurrences = [night("jay-chou", "2027-01-08", null, null)];
    at("2027-01-09T12:00:00");
    expect(await days()).toEqual([["jay-chou", "2027-01-09T00:00:00+08:00"]]);
    occurrences = ["2027-01-08", "2027-01-09", "2027-01-10"].map((d) =>
      night("jay-chou", d, null, null),
    );
    expect(await days()).toEqual([["jay-chou", "2027-01-09T00:00:00+08:00"]]);
  });

  it("covers a run of a week, and leaves a longer one as stored", async () => {
    events = [
      run("week", "2027-01-08", "2027-01-14"),
      run("eight-days", "2027-01-08", "2027-01-15"),
      run("season-pass", "2027-01-08", "2027-06-30", "sistic"),
    ];
    const stored = sgt("2027-01-08");
    at("2027-01-08T12:00:00");
    expect((await days()).sort()).toEqual([
      ["eight-days", stored],
      ["season-pass", stored],
      ["week", "2027-01-08T00:00:00+08:00"],
    ]);
    for (const day of ["2027-01-09", "2027-01-11", "2027-01-14"]) {
      at(`${day}T12:00:00`);
      expect(await days(), day).toEqual([["week", `${day}T00:00:00+08:00`]]);
    }
    at("2027-01-15T00:00:00");
    expect(await days()).toEqual([]);
  });

  // Sentosa ends a party of one night at the next day's midnight, and its other
  // midnights bound an attraction.
  it("does not read another source's midnights as show days", async () => {
    events = [run("countdown-party", "2026-12-31", "2027-01-01", "sentosa")];
    at("2026-12-31T20:00:00");
    expect(await days()).toEqual([["countdown-party", sgt("2026-12-31")]]);
    at("2027-01-01T12:00:00");
    expect(await days()).toEqual([]);
  });

  // 08:00 SGT is UTC midnight, a date-only marker of some sources (#183).
  it.each([
    ["an 08:00 start", sgt("2027-01-08", "08:00:00"), sgt("2027-01-10")],
    ["an 08:00 end", sgt("2027-01-08"), sgt("2027-01-10", "08:00:00")],
    ["a clock at both ends", sgt("2027-01-08", "20:00:00"), sgt("2027-01-10", "22:00:00")],
  ])("leaves a row with %s alone", async (_what, start, end) => {
    events = [concert("other", { start, end })];
    at("2027-01-07T12:00:00");
    expect(await days()).toEqual([["other", start]]);
    at("2027-01-09T12:00:00");
    expect(await days()).toEqual([]);
  });

  it("does not lose a show whose end is stored before its start", async () => {
    events = [run("bad-end", "2027-01-08", "2027-01-06")];
    at("2027-01-08T12:00:00");
    expect(await days()).toEqual([["bad-end", sgt("2027-01-08")]]);
    at("2027-01-09T12:00:00");
    expect(await days()).toEqual([]);
  });
});

// #417 review: the runs came back on top of `limit`, so the rail's 16 + 12 rows
// were 58, all of them written into the prerendered home page.
describe("getEvents by date: a session whose end is not after its start", () => {
  // The run of a recurring event ends 17 Jan 2027 at the clock given.
  const run = (endClock: string) =>
    concert("run", { recurring: true, end: `2027-01-17T${endClock}:00+08:00` });
  const saturday = { from: "2027-01-16", to: "2027-01-16" };
  const session = async () => {
    const { data } = await getEvents(client, saturday);
    return data.map((e) => [e.start_time, e.end_time]);
  };

  it("lists a show that ends past midnight all day, with its end on the next day", async () => {
    events = [run("00:30")];
    occurrences = [night("run", "2027-01-16", "22:30:00", "00:30:00")];
    at("2027-01-16T12:00:00");
    expect(await session()).toEqual([["2027-01-16T22:30:00+08:00", "2027-01-17T00:30:00+08:00"]]);
  });

  // The run ends with a matinee, or on a day without a time: 08:00 SGT is UTC midnight.
  it.each(["15:00", "08:00"])(
    "gives no end to an evening show when the run's own is %s",
    async (endClock) => {
      events = [run(endClock)];
      occurrences = [night("run", "2027-01-16", "20:00:00", null)];
      at("2027-01-16T16:00:00");
      expect(await session()).toEqual([["2027-01-16T20:00:00+08:00", null]]);
    },
  );

  it("still borrows the run's end clock when it comes after the start", async () => {
    events = [run("22:00")];
    occurrences = [night("run", "2027-01-16", "20:00:00", null)];
    at("2027-01-16T16:00:00");
    expect(await session()).toEqual([["2027-01-16T20:00:00+08:00", "2027-01-16T22:00:00+08:00"]]);
  });
});

describe("getEvents concertsOnly: limit and paging count the runs", () => {
  // Newest release first: a run, a one-night show, a run, a one-night show.
  const RELEASES = ["2026-12-20", "2026-12-15", "2026-12-10", "2026-12-05"];
  beforeEach(() => {
    events = RELEASES.map((day, i) =>
      concert(i % 2 ? `single-${i}` : `run-${i}`, {
        recurring: i % 2 === 0,
        onSale: `${day}T02:00:00+00:00`,
      }),
    );
    occurrences = ["run-0", "run-2"].flatMap((id) => [
      night(id, "2027-01-16"),
      night(id, "2027-01-17"),
    ]);
  });

  it("returns `limit` rows, the first in the asked order, in one request", async () => {
    const page = await getEvents(client, { concertsOnly: true, orderBy: "on_sale_at", limit: 3 });
    expect(page.data.map((e) => e.id)).toEqual(["run-0", "single-1", "run-2"]);
    expect(page).toMatchObject({ count: 4, hasMore: true, nextOffset: 3 });
    expect(sent.map((r) => r.table)).toEqual(["events"]);
  });

  it("walks every concert once across pages", async () => {
    const seen: string[] = [];
    let offset = 0;
    for (;;) {
      const page = await getEvents(client, {
        concertsOnly: true,
        orderBy: "on_sale_at",
        limit: 3,
        offset,
      });
      expect(page.count).toBe(4);
      seen.push(...page.data.map((e) => e.id));
      if (!page.hasMore) break;
      offset = page.nextOffset;
    }
    expect(seen).toEqual(["run-0", "single-1", "run-2", "single-3"]);
  });

  it("orders a page by the next performance, not by the start of the series", async () => {
    // A weekly series from last year, next on 20 Jan, after the 16 Jan show.
    events = [
      concert("weekly", { recurring: true, start: "2026-01-07T11:00:00+00:00" }),
      concert("one-night"),
    ];
    occurrences = [night("weekly", "2027-01-20")];
    const { data } = await getEvents(client, { concertsOnly: true });
    expect(data.map((e) => e.id)).toEqual(["one-night", "weekly"]);
  });
});
