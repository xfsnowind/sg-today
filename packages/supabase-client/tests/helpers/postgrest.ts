import { createClient } from "@supabase/supabase-js";

/**
 * A real supabase-js client whose `fetch` is a small PostgREST over an `events`
 * and an `event_occurrences` table, so a test reads what the database is asked
 * and gets back what the database would return.
 *
 * It applies the filters the read functions send (`eq`, `neq`, `in`, `gt`, `gte`,
 * `lt`, `is`, `not.is`, `cs`, `ilike`, `or`/`and`, the `event.` filters on an
 * embedded parent, the `event_occurrences.` filters on embedded children),
 * `order` with its null placement, and `offset`/`limit`, and clamps every
 * response at 1,000 rows as PostgREST's db-max-rows does. Any other operator
 * throws. `select` is not applied: rows come back whole.
 */

export type Row = Record<string, unknown>;

export interface SentRequest {
  method: string;
  table: string;
  params: URLSearchParams;
  prefer: string | null;
}

export const MAX_ROWS = 1000;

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

const instant = (s: string) => (/^\d{4}-\d\d-\d\d/.test(s) ? Date.parse(s) : NaN);

function cmp(a: unknown, b: string): number {
  const ta = instant(String(a));
  const tb = instant(b);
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
    case "neq":
      return v != null && cmp(v, value) !== 0;
    case "in":
      return v != null && splitTop(value.slice(1, -1)).some((one) => cmp(v, one) === 0);
    case "is":
      return value === "null" ? v == null : String(v) === value;
    case "cs": {
      const wanted = value.replace(/^\{|\}$/g, "").split(",");
      return Array.isArray(v) && wanted.every((w) => v.includes(w));
    }
    case "ilike":
      return (
        v != null && String(v).toLowerCase().includes(value.replace(/^%|%$/g, "").toLowerCase())
      );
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

/** The `or` of an embedded table: PostgREST takes its alias or its name (#81). */
const EMBED_OR: Record<string, string[]> = {
  "": ["or"],
  "event.": ["event.or", "events.or"],
  "event_occurrences.": ["event_occurrences.or"],
};

function matches(row: Row, params: URLSearchParams, prefix = ""): boolean {
  for (const [key, value] of params) {
    if (RESERVED.has(key)) continue;
    if (key === "or" || key.endsWith(".or")) {
      if (EMBED_OR[prefix].includes(key) && !term(row, `or${value}`)) return false;
      continue;
    }
    if (prefix ? !key.startsWith(prefix) : key.includes(".")) continue;
    if (!test(row, key.slice(prefix.length), value)) return false;
  }
  return true;
}

/** `a.asc,b.desc.nullslast`. Without a placement, nulls sort as the highest value. */
function sorted(rows: Row[], order: string | null): Row[] {
  const keys = (order ?? "")
    .split(",")
    .filter(Boolean)
    .map((key) => {
      const [column, dir, nulls = dir === "desc" ? "nullsfirst" : "nullslast"] = key.split(".");
      return { column, sign: dir === "desc" ? -1 : 1, nullSign: nulls === "nullsfirst" ? -1 : 1 };
    });
  return [...rows].sort((a, b) => {
    for (const { column, sign, nullSign } of keys) {
      const av = a[column];
      const bv = b[column];
      const order =
        av == null || bv == null
          ? nullSign * (Number(av == null) - Number(bv == null))
          : sign * cmp(av, String(bv));
      if (order !== 0) return order;
    }
    return 0;
  });
}

export function fakePostgrest() {
  const db = {
    events: [] as Row[],
    /** Each row names its event in `event_id`. */
    occurrences: [] as Row[],
    sent: [] as SentRequest[],
    client: createClient("https://stand-in.supabase.co", "anon-key", {
      global: { fetch: answer },
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };

  function rowsOf(table: string, params: URLSearchParams): Row[] {
    if (table === "events") {
      const embeds = (params.get("select") ?? "").includes("event_occurrences(");
      return (
        db.events
          .map((r): Row => {
            if (!embeds) return r;
            const own = db.occurrences
              .filter((o) => o.event_id === r.id && matches(o, params, "event_occurrences."))
              .map(({ date, start_time, end_time }) => ({ date, start_time, end_time }));
            return { ...r, event_occurrences: own };
          })
          // `event_occurrences=not.is.null` keeps the parents with an embedded row.
          .filter((r) => {
            const own = r.event_occurrences as Row[] | undefined;
            return matches({ ...r, event_occurrences: own?.length ? own : null }, params);
          })
      );
    }
    if (table === "event_occurrences") {
      return db.occurrences
        .map((o): Row => ({ ...o, event: db.events.find((e) => e.id === o.event_id)! }))
        .filter((o) => matches(o, params) && matches(o.event as Row, params, "event."));
    }
    throw new Error(`stand-in: unexpected table ${table}`);
  }

  async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const table = url.pathname.replace("/rest/v1/", "");
    const params = url.searchParams;
    const method = init?.method ?? "GET";
    db.sent.push({ method, table, params, prefer: new Headers(init?.headers).get("prefer") });

    const rows = sorted(rowsOf(table, params), params.get("order"));
    const total = rows.length;
    const offset = Number(params.get("offset") ?? 0);
    const limit = Math.min(params.has("limit") ? Number(params.get("limit")) : total, MAX_ROWS);
    const page = rows.slice(offset, offset + limit);
    return new Response(method === "HEAD" ? null : JSON.stringify(page), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Range": page.length
          ? `${offset}-${offset + page.length - 1}/${total}`
          : `*/${total}`,
      },
    });
  }

  return db;
}

/**
 * The requests as text, every parameter on its own line in the order it was
 * sent. Sorted: reads that run side by side reach `fetch` in no fixed order.
 */
export function transcript(sent: SentRequest[]): string {
  return sent
    .map(({ method, table, params, prefer }) =>
      [
        `${method} ${table}${prefer ? ` (${prefer})` : ""}`,
        ...[...params].map(([key, value]) => `  ${key}=${value}`),
      ].join("\n"),
    )
    .sort()
    .join("\n");
}
