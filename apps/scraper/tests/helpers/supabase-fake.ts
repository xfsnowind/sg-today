/**
 * An in-memory PostgREST behind the supabase-js query builder, for tests that
 * mock `src/lib/store/supabase.js`. It stores rows and answers each request from
 * them, so a test asserts the rows left behind and the responses the code saw,
 * not the builder calls that produced them.
 *
 * It behaves like PostgREST over Postgres where tests have been fooled before:
 * - every response is clamped at `maxRows` (db-max-rows, 1000), and `count`
 *   comes back only when the request asks for it; a counted `range` that starts
 *   past the last row fails with 416 PGRST103;
 * - a multi-row insert or upsert writes NULL for a column another row has, over
 *   the default or the stored value (supabase-js sends `?columns=` for an
 *   array); an undefined field of a lone row is not sent, so its default fills;
 * - a timestamp without a zone compares as UTC, Supabase's session zone;
 * - with `unstableTies`, rows that tie on every ordered column come back in an
 *   order that flips per request, as Postgres keeps no order for them across
 *   OFFSET pages;
 * - a request runs when it is awaited, against the rows as they are then, so
 *   two reads started together both read before either writes;
 * - unique keys hold: a repeated key fails with 23505, an upsert whose
 *   `onConflict` names no unique key with 42P10, and an upsert whose rows repeat
 *   one key value with 21000. A failed write changes nothing;
 * - a row that the table's `refuses` turns down fails its whole request;
 * - a comparison with NULL matches nothing, as in SQL (`is` tests for NULL);
 * - a table named in the schema's `children` can be embedded in a select. A filter
 *   on `child.column` picks the child rows, and drops a parent left without any
 *   only under `child!inner(...)`, or by `child.not.is.null` in an `or()`;
 * - `fault` fails chosen requests. `{ error }` resolves `{ data: null, error }`,
 *   the way PostgREST reports a failed query. `{ fetchFailed }` resolves what
 *   postgrest-js makes of a fetch that throws (no network, DNS, abort):
 *   `status: 0`, `code: ""`, message `"TypeError: fetch failed"`. Without
 *   `throwOnError()`, which `src/` never calls, a query never rejects, so
 *   `{ reject }` is only for a test that pins a `catch` around the await
 *   (`throwOnError()`, or a mock that throws).
 *
 * `vi.mock` factories run before imports, so build it in `vi.hoisted`:
 *
 *   const db = await vi.hoisted(async () => {
 *     const { fakeSupabase } = await import("../helpers/supabase-fake.js");
 *     return fakeSupabase();
 *   });
 *   vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
 *
 * A builder method it does not implement is undefined, so a query that uses
 * one fails loudly instead of being answered unfiltered.
 */

type Row = Record<string, unknown>;

interface PostgrestError {
  message: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

type Operation = "select" | "insert" | "upsert" | "update" | "delete";

/** One request as the server received it. */
interface FakeRequest {
  /** 1-based, counted over every table. */
  n: number;
  table: string;
  op: Operation;
  /** The columns it ordered by, in order. */
  order: string[];
  /** The `range(from, to)` it asked for, if any. */
  range?: [number, number];
}

/**
 * What a faulted request does instead of running: answer PostgREST's error,
 * answer postgrest-js's `status: 0` for a fetch that threw, or reject.
 */
type Fault =
  | { error: PostgrestError; status?: number }
  | { fetchFailed: unknown }
  | { reject: unknown };

interface TableSchema {
  /** Unique keys besides `id`, each a list of columns. */
  unique?: string[][];
  /**
   * Column defaults, filled on INSERT only and only for a column the request
   * does not send (a NULL sent stays NULL), as Postgres fills them. `n` counts
   * the rows inserted into the table, failed inserts too, as a sequence does.
   */
  defaults?: (n: number) => Row;
  /**
   * Tables whose rows point at this one, each with the column that holds this one's
   * `id`. `events` has its `event_occurrences` without being told.
   */
  children?: Record<string, string>;
  /** Runs on every row an update (or an upsert's update) writes, like a BEFORE UPDATE trigger. */
  onUpdate?: (row: Row) => void;
  /**
   * Postgres's message for a value it cannot read into its column, such as 27:00
   * in a timestamptz, or undefined. One such row fails the whole request.
   */
  refuses?: (row: Row) => string | undefined;
}

interface FakeSupabaseOptions {
  schema?: Record<string, TableSchema>;
  /** PostgREST's db-max-rows. Default 1000. */
  maxRows?: number;
  /** Flip the order of fully tied rows on every request. */
  unstableTies?: boolean;
}

interface FakeResponse {
  data: unknown;
  error: PostgrestError | null;
  count: number | null;
  status: number;
  statusText: string;
}

interface RequestSpec {
  columns?: string;
  count?: string;
  head?: boolean;
  /** The rows as PostgREST receives them: see `sent`. */
  values?: Row[];
  patch?: Row;
  onConflict?: string;
  ignoreDuplicates?: boolean;
}

type Filter = (row: Row) => boolean;
type OrderBy = { column: string; ascending: boolean; nullsFirst: boolean };
/** One row to write: `target` is the stored row it replaces, absent for a new row. */
type Write = { target?: Row; row: Row };

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}/;
const ZONELESS = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

export function fakeSupabase(options: FakeSupabaseOptions = {}) {
  const schema = options.schema ?? {};
  const childrenOf = (table: string) =>
    schema[table]?.children ?? (table === "events" ? { event_occurrences: "event_id" } : {});
  const tables = new Map<string, Row[]>();
  const inserted = new Map<string, number>();

  function rows(table: string): Row[] {
    if (!tables.has(table)) tables.set(table, []);
    return tables.get(table)!;
  }

  const db = {
    client: { from },
    /** The table's live rows. Edit them to change the data behind the code's back. */
    rows,
    requests: [] as FakeRequest[],
    fault: undefined as ((request: FakeRequest) => Fault | undefined) | undefined,
    maxRows: options.maxRows ?? 1000,
    /** Replace every table with copies of `seed`'s rows. Clears `requests`, `fault`, `maxRows`. */
    reset(seed: Record<string, readonly object[]> = {}): void {
      tables.clear();
      inserted.clear();
      for (const [table, seeded] of Object.entries(seed)) {
        tables.set(
          table,
          seeded.map((r) => ({ ...r })),
        );
      }
      db.requests.length = 0;
      db.fault = undefined;
      db.maxRows = options.maxRows ?? 1000;
    },
  };

  function from(table: string) {
    return {
      select: (columns = "*", opts: { count?: string; head?: boolean } = {}) =>
        request(table, "select", { columns, ...opts }),
      insert: (values: Row | Row[], opts: { count?: string; defaultToNull?: boolean } = {}) =>
        request(table, "insert", { ...opts, values: sent(values, opts.defaultToNull) }),
      upsert: (
        values: Row | Row[],
        opts: {
          onConflict?: string;
          ignoreDuplicates?: boolean;
          count?: string;
          defaultToNull?: boolean;
        } = {},
      ) => request(table, "upsert", { ...opts, values: sent(values, opts.defaultToNull) }),
      update: (patch: Row, opts: { count?: string } = {}) =>
        request(table, "update", { patch, ...opts }),
      delete: (opts: { count?: string } = {}) => request(table, "delete", opts),
    };
  }

  function request(table: string, op: Operation, spec: RequestSpec) {
    const filters: Filter[] = [];
    const childFilters: Array<{ child: string; filter: Filter }> = [];
    const order: OrderBy[] = [];
    let range: [number, number] | undefined;
    let limit = Infinity;
    let columns = spec.columns;
    let single: "single" | "maybe" | undefined;

    const where = (filter: Filter) => (filters.push(filter), builder);
    const compared = (test: (c: number) => boolean) => (column: string, value: unknown) => {
      const [child, field] = column.split(".");
      if (field === undefined) {
        return where((r) => r[column] != null && test(compare(r[column], value)));
      }
      if (!(child in childrenOf(table))) {
        throw new Error(`fakeSupabase: "${child}" is not in the children of "${table}"`);
      }
      const filter: Filter = (r) => r[field] != null && test(compare(r[field], value));
      childFilters.push({ child, filter });
      return builder;
    };

    const builder = {
      eq: (column: string, value: unknown) =>
        where((r) => r[column] != null && r[column] === value),
      neq: (column: string, value: unknown) =>
        where((r) => r[column] != null && r[column] !== value),
      in: (column: string, values: unknown[]) =>
        where((r) => r[column] != null && values.includes(r[column])),
      is: (column: string, value: null | boolean) => where((r) => (r[column] ?? null) === value),
      contains: (column: string, values: unknown[]) =>
        where((r) => {
          const stored = r[column];
          return Array.isArray(stored) && values.every((v) => stored.includes(v));
        }),
      not: (column: string, operator: string, value: unknown) => {
        if (operator === "is") return where((r) => (r[column] ?? null) !== value);
        if (operator === "eq") return builder.neq(column, value);
        if (operator === "in") {
          // PostgREST's list literal: `("a","b")`, values optionally quoted.
          const listed = inList(String(value));
          return where((r) => r[column] != null && !listed.includes(String(r[column])));
        }
        throw new Error(`fakeSupabase: not("${column}", "${operator}") is not implemented`);
      },
      // PostgREST's logic tree: `a.lt.x,and(b.is.null,c.gte.y)`.
      or: (filters: string) => where(logicTree(filters, "or")),
      gt: compared((c) => c > 0),
      gte: compared((c) => c >= 0),
      lt: compared((c) => c < 0),
      lte: compared((c) => c <= 0),
      order: (column: string, opts: { ascending?: boolean; nullsFirst?: boolean } = {}) => {
        const ascending = opts.ascending ?? true;
        order.push({ column, ascending, nullsFirst: opts.nullsFirst ?? !ascending });
        return builder;
      },
      range: (from: number, to: number) => ((range = [from, to]), builder),
      limit: (n: number) => ((limit = n), builder),
      select: (returning = "*") => ((columns = returning), builder),
      single: () => ((single = "single"), builder),
      maybeSingle: () => ((single = "maybe"), builder),
      // A supabase-js builder is a thenable: the request goes out on `await`.
      // oxlint-disable-next-line no-thenable
      then<A = FakeResponse, B = never>(
        onFulfilled?: ((value: FakeResponse) => A | PromiseLike<A>) | null,
        onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
      ): Promise<A | B> {
        return send().then(onFulfilled, onRejected);
      },
    };

    function send(): Promise<FakeResponse> {
      const req: FakeRequest = {
        n: db.requests.length + 1,
        table,
        op,
        order: order.map((o) => o.column),
        ...(range ? { range } : {}),
      };
      db.requests.push(req);
      const fault = db.fault?.(req);
      if (fault && "reject" in fault) return Promise.reject(fault.reject);
      if (fault && "fetchFailed" in fault) return Promise.resolve(fetchFailure(fault.fetchFailed));
      if (fault) return Promise.resolve(failure(fault.error, fault.status ?? 500));
      return Promise.resolve(answer(req.n));
    }

    /** The rows with each embedded child table's rows, as PostgREST joins them. */
    function withChildren(parents: Row[]): Row[] {
      let joined = parents;
      for (const [child, key] of Object.entries(childrenOf(table))) {
        const embed = new RegExp(`(?:^|,)\\s*${child}(!inner)?\\(`).exec(columns ?? "");
        if (!embed) continue;
        const tests = childFilters.filter((f) => f.child === child);
        joined = joined.map((parent) => ({
          ...parent,
          [child]: rows(child).filter(
            (r) => r[key] === parent.id && tests.every(({ filter }) => filter(r)),
          ),
        }));
        if (embed[1]) joined = joined.filter((parent) => (parent[child] as Row[]).length > 0);
      }
      return joined;
    }

    function answer(n: number): FakeResponse {
      const all = rows(table);
      // Joined first: a filter can ask whether a parent has a matching child row.
      const joined = op === "select" ? withChildren(all) : all;
      const hits = joined.filter((r) => filters.every((f) => f(r)));
      if (op === "select") {
        const sorted = sortRows(hits, order, options.unstableTies && n % 2 === 0 ? -1 : 1);
        const from = range?.[0] ?? 0;
        if (spec.count && from > hits.length) return outOfRange(from, hits.length, spec.head);
        const asked = range ? range[1] - range[0] + 1 : limit;
        const page = sorted.slice(from, from + Math.min(asked, db.maxRows));
        return respond(page, hits.length, 200);
      }
      if (op === "delete") {
        const kept = all.filter((r) => !hits.includes(r));
        all.splice(0, all.length, ...kept);
        return respond(hits, hits.length, 200);
      }
      const writes =
        op === "update"
          ? hits.map((target) => ({ target, row: updatedRow(target, spec.patch ?? {}) }))
          : planInsert(op);
      if ("error" in writes) return failure(writes.error, writes.status);
      for (const { row } of writes) {
        const message = schema[table]?.refuses?.(row);
        if (message) return failure({ code: "22007", message }, 400);
      }
      const clash = commit(writes);
      if (clash) return failure(clash.error, clash.status);
      const written = writes.map((w) => w.row);
      return respond(written, written.length, op === "update" ? 200 : 201);
    }

    /** Like a serial column: it counts every row an insert tried, failed ones too. */
    function nextInsert(): number {
      const n = (inserted.get(table) ?? 0) + 1;
      inserted.set(table, n);
      return n;
    }

    function updatedRow(target: Row, patch: Row): Row {
      const row = { ...target, ...patch };
      schema[table]?.onUpdate?.(row);
      return row;
    }

    /** The rows an insert or upsert writes, or the error Postgres raises before writing any. */
    function planInsert(kind: Operation): Write[] | ReturnType<typeof conflict> {
      const all = rows(table);
      const target = kind === "upsert" ? columnsOf(spec.onConflict ?? "id") : undefined;
      if (target && !uniqueKeys(table).some((k) => sameColumns(k, target))) {
        return conflict(
          "42P10",
          "there is no unique or exclusion constraint matching the ON CONFLICT specification",
          400,
        );
      }
      const writes: Write[] = [];
      const batchKeys = new Set<string>();
      for (const value of spec.values ?? []) {
        const key = target && keyOf(value, target);
        if (key !== undefined && batchKeys.has(key)) {
          if (spec.ignoreDuplicates) continue;
          return conflict(
            "21000",
            "ON CONFLICT DO UPDATE command cannot affect row a second time",
            500,
          );
        }
        if (key !== undefined) batchKeys.add(key);
        const stored = key !== undefined ? all.find((r) => keyOf(r, target!) === key) : undefined;
        if (stored && spec.ignoreDuplicates) continue;
        if (stored) writes.push({ target: stored, row: updatedRow(stored, value) });
        else writes.push({ row: { ...schema[table]?.defaults?.(nextInsert()), ...value } });
      }
      return writes;
    }

    /** Apply `writes`, or nothing and the 23505 when one would repeat a unique key. */
    function commit(writes: Write[]): ReturnType<typeof conflict> | undefined {
      const all = rows(table);
      const replaced = new Set(writes.map((w) => w.target).filter(Boolean));
      const kept = all.filter((r) => !replaced.has(r));
      for (const key of uniqueKeys(table)) {
        const taken = new Set(kept.map((r) => keyOf(r, key)));
        for (const { row } of writes) {
          const k = keyOf(row, key);
          if (k === undefined) continue;
          if (taken.has(k)) {
            return conflict(
              "23505",
              `duplicate key value violates unique constraint "${table}_${key.join("_")}_key"`,
              409,
            );
          }
          taken.add(k);
        }
      }
      for (const { target, row } of writes) {
        if (target) Object.assign(target, row);
        else all.push(row);
      }
      return undefined;
    }

    function respond(out: Row[], affected: number, status: number): FakeResponse {
      const count = spec.count ? affected : null;
      if (spec.head || columns === undefined) {
        const bodyless = op === "select" ? 200 : op === "update" || op === "delete" ? 204 : 201;
        return { data: null, error: null, count, status: bodyless, statusText: "" };
      }
      const data = out.map(projection(columns));
      if (!single) return { data, error: null, count, status, statusText: "" };
      if (data.length === 1) return { data: data[0], error: null, count, status, statusText: "" };
      if (data.length === 0 && single === "maybe") {
        return { data: null, error: null, count, status, statusText: "" };
      }
      return failure(
        {
          code: "PGRST116",
          message: "JSON object requested, multiple (or no) rows returned",
          details: `The result contains ${data.length} rows`,
        },
        406,
      );
    }

    return builder;
  }

  /** The values of a PostgREST list literal such as `("a","b\\"c")` or `(1,2)`. */
  function inList(literal: string): string[] {
    const body = literal.trim().replace(/^\(/, "").replace(/\)$/, "");
    const values: string[] = [];
    for (const m of body.matchAll(/\s*(?:"((?:[^"\\]|\\.)*)"|([^,]*))\s*(?:,|$)/g)) {
      if (m.index === body.length) break;
      values.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : m[2].trim());
    }
    return values;
  }

  function uniqueKeys(table: string): string[][] {
    return [["id"], ...(schema[table]?.unique ?? [])];
  }

  db.reset();
  return db;
}

/**
 * A PostgREST `or=(...)` / `and=(...)` filter: comma-separated `orBranch`
 * conditions and nested `and(...)` / `or(...)` groups.
 */
function logicTree(expr: string, combine: "and" | "or"): Filter {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < expr.length; i++) {
    if (expr[i] === "(") depth++;
    else if (expr[i] === ")") depth--;
    else if (expr[i] === "," && depth === 0) {
      parts.push(expr.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(expr.slice(start));
  const filters = parts.map((part): Filter => {
    const group = /^(and|or)\((.*)\)$/.exec(part.trim());
    return group ? logicTree(group[2], group[1] as "and" | "or") : orBranch(part);
  });
  return combine === "or" ? (r) => filters.some((f) => f(r)) : (r) => filters.every((f) => f(r));
}

/**
 * The rows PostgREST receives. supabase-js sends an array with `?columns=` set
 * to every row's keys, and by default (`defaultToNull`) PostgREST writes NULL
 * for a column a row lacks. A lone object is sent as JSON, so an undefined
 * field is dropped and its default fills.
 */
function sent(values: Row | Row[], defaultToNull = true): Row[] {
  if (!defaultToNull) {
    throw new Error("fakeSupabase: defaultToNull: false (missing=default) is not implemented");
  }
  if (!Array.isArray(values)) {
    return [Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined))];
  }
  const columns = [...new Set(values.flatMap((v) => Object.keys(v)))];
  return values.map((v) => Object.fromEntries(columns.map((c) => [c, v[c] ?? null])));
}

function columnsOf(list: string): string[] {
  return list.split(",").map((c) => c.trim());
}

function sameColumns(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((c) => b.includes(c));
}

/** The row's value for a unique key, or undefined when a part is NULL: NULLs never clash. */
function keyOf(row: Row, key: string[]): string | undefined {
  const parts = key.map((c) => row[c]);
  return parts.some((p) => p == null) ? undefined : JSON.stringify(parts);
}

function conflict(code: string, message: string, status: number) {
  return { error: { code, message, details: null, hint: null } as PostgrestError, status };
}

function failure(error: PostgrestError, status: number): FakeResponse {
  return { data: null, error, count: null, status, statusText: "" };
}

/**
 * PostgREST's answer to a counted read whose offset is past the total. A HEAD
 * response has no body, so postgrest-js reports an empty message for it.
 */
function outOfRange(offset: number, total: number, head?: boolean): FakeResponse {
  if (head) return failure({ message: "" }, 416);
  return failure(
    {
      code: "PGRST103",
      message: "Requested range not satisfiable",
      details: `An offset of ${offset} was requested, but there are only ${total} rows.`,
      hint: null,
    },
    416,
  );
}

/**
 * What postgrest-js 2.x resolves when its fetch throws and `throwOnError()` is
 * off (`PostgrestBuilder.then`). Its extra hints for oversized URLs and headers
 * are left out.
 */
function fetchFailure(thrown: unknown): FakeResponse {
  type Thrown = { name?: string; message?: string; stack?: string; code?: string; cause?: Thrown };
  const e = thrown as Thrown | undefined;
  const cause = e?.cause;
  let details = e?.stack ?? "";
  if (cause) {
    details = `${e?.name ?? "FetchError"}: ${e?.message}`;
    details += `\n\nCaused by: ${cause.name ?? "Error"}: ${cause.message ?? ""}`;
    if (cause.code) details += ` (${cause.code})`;
    if (cause.stack) details += `\n${cause.stack}`;
  }
  const aborted = e?.name === "AbortError" || e?.code === "ABORT_ERR";
  const error = {
    message: `${e?.name ?? "FetchError"}: ${e?.message}`,
    details,
    hint: aborted ? "Request was aborted (timeout or manual cancellation)" : "",
    code: "",
  };
  return { data: null, error, count: null, status: 0, statusText: "" };
}

/**
 * One `column.operator.value` condition of an `or()` / `and()` filter, which
 * PostgREST reads as text and casts to the column's type. A NULL column matches
 * only `is.null`. `not.is.null` on an embedded child table asks for a matching
 * child row. Other `not.` conditions and `in.(...)` are not implemented.
 */
function orBranch(condition: string): Filter {
  const present = /^([A-Za-z_][A-Za-z0-9_]*)\.not\.is\.null$/.exec(condition.trim())?.[1];
  if (present) {
    return ({ [present]: v }) => (Array.isArray(v) ? v.length > 0 : v != null);
  }
  const match = /^([A-Za-z_][A-Za-z0-9_]*)\.(eq|neq|gt|gte|lt|lte|is)\.([^(),]*)$/.exec(
    condition.trim(),
  );
  if (!match) throw new Error(`fakeSupabase: or() branch "${condition}" is not implemented`);
  const [, column, operator, text] = match;
  if (operator === "is") {
    const value = ({ null: null, true: true, false: false } as Record<string, unknown>)[text];
    if (value === undefined) throw new Error(`fakeSupabase: or() branch "${condition}" is invalid`);
    return (r) => (r[column] ?? null) === value;
  }
  const test: Record<string, (c: number) => boolean> = {
    eq: (c) => c === 0,
    neq: (c) => c !== 0,
    gt: (c) => c > 0,
    gte: (c) => c >= 0,
    lt: (c) => c < 0,
    lte: (c) => c <= 0,
  };
  return (r) => {
    const stored = r[column];
    if (stored == null) return false;
    const value =
      typeof stored === "number"
        ? Number(text)
        : typeof stored === "boolean"
          ? text === "true"
          : text;
    return test[operator](compare(stored, value));
  };
}

/** A timestamp string as an instant; one without a zone is UTC, like Supabase's session. */
function instant(s: string): number {
  return Date.parse(ZONELESS.test(s) ? `${s.replace(" ", "T")}Z` : s);
}

/** Timestamps compare as instants, everything else with `<`. */
function compare(a: unknown, b: unknown): number {
  if (typeof a === "string" && typeof b === "string" && TIMESTAMP.test(a) && TIMESTAMP.test(b)) {
    const diff = instant(a) - instant(b);
    if (!Number.isNaN(diff)) return diff;
  }
  const x = a as string | number;
  const y = b as string | number;
  return x < y ? -1 : x > y ? 1 : 0;
}

function sortRows(rows: Row[], order: OrderBy[], tieDirection: 1 | -1): Row[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      for (const { column, ascending, nullsFirst } of order) {
        const x = a.row[column];
        const y = b.row[column];
        if (x == null || y == null) {
          if ((x == null) !== (y == null)) return (x == null) === nullsFirst ? -1 : 1;
          continue;
        }
        const c = compare(x, y);
        if (c !== 0) return ascending ? c : -c;
      }
      return (a.index - b.index) * tieDirection;
    })
    .map(({ row }) => row);
}

/**
 * Only the selected columns, as PostgREST returns them. A select it does not
 * parse (`*`, an embed, an alias) gets whole rows.
 */
function projection(columns: string): (row: Row) => Row {
  const list = columnsOf(columns);
  if (!list.every((c) => IDENTIFIER.test(c))) return (row) => ({ ...row });
  return (row) => Object.fromEntries(list.map((c) => [c, row[c] ?? null]));
}

/** Gives the client the `replace_event_occurrences` function of the migration of that name. */
export function addReplaceOccurrences(db: ReturnType<typeof fakeSupabase>): void {
  const replace = async (_: string, args: { p_event_id: string; p_rows: Row[] }) => {
    const sessions = () => db.client.from("event_occurrences");
    const removal = await sessions().delete().eq("event_id", args.p_event_id);
    if (removal.error) return removal;
    return sessions().insert(args.p_rows.map((row) => ({ ...row, event_id: args.p_event_id })));
  };
  Object.assign(db.client, { rpc: replace });
}
