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
 * (`eq`, `gt`, `gte`, `lt`, `is`, `cs`, `or`/`and`, the `event.` filters on
 * the embedded parent), `order` and `offset`/`limit`, and clamps every
 * response at 1,000 rows as PostgREST's db-max-rows does, so what comes back
 * is what the database would return.
 */

type Row = Record<string, unknown>;

const MAX_ROWS = 1000;

const concert = (
  id: string,
  opts: { recurring?: boolean; category?: string[]; end?: string } = {},
): Row => ({
  id,
  title: id,
  description: null,
  source: "sportshub",
  status: "active",
  category: opts.category ?? ["music"],
  is_recurring: opts.recurring ?? false,
  // 16 Jan 2027, 19:00-22:00 SGT. A run's end_time bounds the series.
  start_time: "2027-01-16T11:00:00+00:00",
  end_time: opts.end ?? "2027-01-16T14:00:00+00:00",
  on_sale_at: null,
  venue: null,
});

const night = (eventId: string, date: string): Row => ({
  event_id: eventId,
  date,
  start_time: "19:00:00",
  end_time: "22:00:00",
});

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
    case "eq":
      return String(v) === value;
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
    rows = events.filter((r) => matches(r, params));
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

  it("reads every future night past the 1,000-row clamp", async () => {
    // A nightly residency fills the first 1,000 occurrence rows (ordered by
    // date), so a run whose only night is later sits on the second page.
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
    expect(sent.filter((r) => r.table === "event_occurrences")).toHaveLength(2);
  });
});
