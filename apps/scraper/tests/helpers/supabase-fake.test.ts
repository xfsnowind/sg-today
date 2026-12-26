/**
 * The shared PostgREST fake answers the way supabase-js over PostgREST does for
 * the parts the moved tests do not reach: writes, unique keys, filters that
 * meet NULL, and single-row reads. A test built on it trusts these answers.
 */
import { describe, expect, it } from "vitest";
import { fakeSupabase } from "./supabase-fake.js";

const EVENTS = [
  { id: "a", source: "sistic", source_id: "1", status: "active", review_status: null },
  { id: "b", source: "sistic", source_id: "2", status: "active", review_status: "needs_review" },
  { id: "c", source: "luma", source_id: "1", status: "cancelled", review_status: null },
];

function eventsDb() {
  let clock = 0;
  const db = fakeSupabase({
    schema: {
      events: {
        unique: [["source", "source_id"]],
        defaults: (n) => ({ id: `new-${n}`, created_at: "2026-12-22T00:00:00Z" }),
        onUpdate: (row) => void (row.updated_at = `tick-${++clock}`),
      },
    },
  });
  db.reset({ events: EVENTS });
  return db;
}

describe("fakeSupabase writes", () => {
  it("upserts on a unique key: updates stored rows in place, inserts new ones with defaults", async () => {
    const db = eventsDb();
    const { error, status } = await db.client.from("events").upsert(
      [
        { source: "sistic", source_id: "1", status: "postponed" },
        { source: "nlb", source_id: "9", status: "active" },
      ],
      { onConflict: "source_id, source" },
    );

    expect({ error, status }).toEqual({ error: null, status: 201 });
    expect(db.rows("events")).toEqual([
      { ...EVENTS[0], status: "postponed", updated_at: "tick-1" },
      EVENTS[1],
      EVENTS[2],
      {
        id: "new-1",
        created_at: "2026-12-22T00:00:00Z",
        source: "nlb",
        source_id: "9",
        status: "active",
      },
    ]);
  });

  it("writes none of a request's rows when Postgres cannot read a value of one", async () => {
    const db = fakeSupabase({
      schema: { runs: { refuses: (r) => (r.at === "27:00" ? "out of range" : undefined) } },
    });
    const { error, status } = await db.client
      .from("runs")
      .insert([{ at: "19:00" }, { at: "27:00" }]);

    expect(status).toBe(400);
    expect(error).toEqual({ code: "22007", message: "out of range" });
    expect(db.rows("runs")).toEqual([]);
  });

  it("refuses an upsert on no unique key (42P10) or with a key value twice (21000)", async () => {
    const db = eventsDb();
    const noKey = await db.client
      .from("events")
      .upsert({ source_id: "1" }, { onConflict: "source_id" });
    const twice = await db.client.from("events").upsert(
      [
        { source: "nlb", source_id: "9", status: "active" },
        { source: "nlb", source_id: "9", status: "cancelled" },
      ],
      { onConflict: "source,source_id" },
    );

    expect([noKey.error?.code, twice.error?.code]).toEqual(["42P10", "21000"]);
    expect(db.rows("events")).toEqual(EVENTS);
  });

  it("skips stored keys under ignoreDuplicates", async () => {
    const db = eventsDb();
    await db.client.from("events").upsert(
      { source: "luma", source_id: "1", status: "active" },
      {
        onConflict: "source,source_id",
        ignoreDuplicates: true,
      },
    );

    expect(db.rows("events")).toEqual(EVENTS);
  });

  it("fails a whole insert with 23505 when one row repeats a key", async () => {
    const db = eventsDb();
    const { error } = await db.client.from("events").insert([
      { source: "nlb", source_id: "9" },
      { source: "luma", source_id: "1" },
    ]);

    expect(error).toMatchObject({ code: "23505" });
    expect(db.rows("events")).toEqual(EVENTS);
  });

  it("writes NULL for a column another row of the batch has, over defaults and stored values", async () => {
    // supabase-js sends an array with `?columns=` set to every row's keys, so
    // PostgREST fills a row's missing column with NULL, not its default.
    const db = eventsDb();
    await db.client.from("events").upsert(
      [
        { source: "nlb", source_id: "9", created_at: "2026-12-01T00:00:00Z", status: "active" },
        { source: "sistic", source_id: "1" },
        { source: "nlb", source_id: "10" },
      ],
      { onConflict: "source,source_id" },
    );

    expect(db.rows("events")[0]).toMatchObject({ id: "a", created_at: null, status: null });
    expect(db.rows("events")[4]).toEqual({
      id: "new-2",
      source: "nlb",
      source_id: "10",
      created_at: null,
      status: null,
    });
  });

  it("drops an undefined field of a single row, so its default still fills", async () => {
    // A lone object goes out as JSON with no `?columns=`: an undefined key is not sent.
    const db = eventsDb();
    await db.client.from("events").insert({ source: "nlb", source_id: "9", created_at: undefined });

    expect(db.rows("events")[3]).toEqual({
      id: "new-1",
      source: "nlb",
      source_id: "9",
      created_at: "2026-12-22T00:00:00Z",
    });
  });

  it("updates only the filtered rows, runs the trigger, returns them when asked", async () => {
    const db = eventsDb();
    const { data } = await db.client
      .from("events")
      .update({ status: "cancelled" })
      .in("id", ["a", "b"])
      .eq("source", "sistic")
      .select("id, status, updated_at");

    expect(data).toEqual([
      { id: "a", status: "cancelled", updated_at: "tick-1" },
      { id: "b", status: "cancelled", updated_at: "tick-2" },
    ]);
    expect(db.rows("events")[2]).toEqual(EVENTS[2]);
  });

  it("deletes only the filtered rows and counts them when asked", async () => {
    const db = eventsDb();
    const { count } = await db.client
      .from("events")
      .delete({ count: "exact" })
      .eq("source", "sistic");

    expect(count).toBe(2);
    expect(db.rows("events")).toEqual([EVENTS[2]]);
  });
});

describe("fakeSupabase reads", () => {
  it("answers an or() logic tree with nested and(), comparing timestamps and NULLs as SQL", async () => {
    const db = fakeSupabase();
    db.reset({
      events: [
        { id: "ended", end_time: "2026-12-01T00:00:00Z", start_time: "2026-11-01T00:00:00Z" },
        { id: "running", end_time: "2027-01-01T00:00:00Z", start_time: "2026-11-01T00:00:00Z" },
        { id: "open-past", end_time: null, start_time: "2026-11-01T00:00:00Z" },
        { id: "open-future", end_time: null, start_time: "2027-02-01T00:00:00Z" },
      ],
    });
    const now = "2026-12-22T14:00:00.000Z";
    const { data } = await db.client
      .from("events")
      .select("id")
      .or(`end_time.gte.${now},and(end_time.is.null,start_time.gte.${now})`);
    expect(data).toEqual([{ id: "running" }, { id: "open-future" }]);
  });

  it("excludes the listed values under not('in'), quoted or not, and never matches NULL", async () => {
    const db = eventsDb();
    db.rows("events").push({ id: "d", source: "sistic", source_id: null, status: "active" });
    const { data } = await db.client
      .from("events")
      .select("id")
      .not("source_id", "in", '("2","x,y")');
    expect(data).toEqual([{ id: "a" }, { id: "c" }]);
    const unquoted = await db.client.from("events").select("id").not("source_id", "in", "(1)");
    expect(unquoted.data).toEqual([{ id: "b" }]);
  });

  it("matches no NULL in a comparison, as SQL does; is() and not('is') test for it", async () => {
    const db = eventsDb();
    const ids = async (q: PromiseLike<{ data: unknown }>) =>
      ((await q).data as { id: string }[]).map((r) => r.id);
    const events = () => db.client.from("events").select("id");

    expect(await ids(events().neq("review_status", "needs_review"))).toEqual([]);
    expect(await ids(events().is("review_status", null))).toEqual(["a", "c"]);
    expect(await ids(events().not("review_status", "is", null))).toEqual(["b"]);
  });

  it("keeps a row when any or() branch matches, a NULL only for is.null, and ANDs it with the other filters", async () => {
    const db = fakeSupabase();
    db.reset({
      events: [
        { id: "never", asked_at: null, seats: 0, sold_out: false },
        { id: "stale", asked_at: "2026-11-01T00:00:00Z", seats: 5, sold_out: false },
        { id: "fresh", asked_at: "2026-12-20T00:00:00Z", seats: 5, sold_out: true },
      ],
    });
    const ids = async (q: PromiseLike<{ data: unknown }>) =>
      ((await q).data as { id: string }[]).map((r) => r.id);
    const events = () => db.client.from("events").select("id");

    expect(await ids(events().or("asked_at.is.null,asked_at.lt.2026-11-21T19:00:00.000Z"))).toEqual(
      ["never", "stale"],
    );
    expect(await ids(events().or("asked_at.gte.2026-12-20T08:00:00+08:00"))).toEqual(["fresh"]);
    expect(await ids(events().or("seats.gt.0,sold_out.eq.true").eq("seats", 5))).toEqual([
      "stale",
      "fresh",
    ]);
    expect(await ids(events().or("seats.eq.0,asked_at.neq.2026-11-01T00:00:00Z"))).toEqual([
      "never",
      "fresh",
    ]);
    // Nested and() is answered (the logic-tree case above); in.() still throws.
    expect(() => events().or("seats.in.(0,5)")).toThrow(/not implemented/);
  });

  it("orders NULLs last ascending and first descending", async () => {
    const db = eventsDb();
    const order = async (ascending: boolean) =>
      (
        (await db.client.from("events").select("id").order("review_status", { ascending }))
          .data as { id: string }[]
      ).map((r) => r.id);

    expect(await order(true)).toEqual(["b", "a", "c"]);
    expect(await order(false)).toEqual(["a", "c", "b"]);
  });

  it("answers single() with one row, maybeSingle() with null for none, PGRST116 for more", async () => {
    const db = eventsDb();
    const one = await db.client.from("events").select("id").eq("id", "a").single();
    const none = await db.client.from("events").select("id").eq("id", "z").maybeSingle();
    const many = await db.client.from("events").select("id").eq("source", "sistic").maybeSingle();

    expect(one).toMatchObject({ data: { id: "a" }, error: null });
    expect(none).toMatchObject({ data: null, error: null });
    expect(many).toMatchObject({ data: null, error: { code: "PGRST116" }, status: 406 });
  });

  it("clamps a limit to maxRows and counts every match", async () => {
    const db = eventsDb();
    db.maxRows = 2;
    const { data, count } = await db.client
      .from("events")
      .select("id", { count: "exact" })
      .limit(10);

    expect({ data, count }).toEqual({ data: [{ id: "a" }, { id: "b" }], count: 3 });
  });

  it("refuses a counted range that starts past the last row with 416 PGRST103", async () => {
    const db = eventsDb();
    const page = (from: number, count?: "exact") =>
      db.client
        .from("events")
        .select("id", count ? { count } : {})
        .range(from, from + 9);

    expect(await page(3, "exact")).toMatchObject({ data: [], error: null, count: 3 });
    expect(await page(4)).toMatchObject({ data: [], error: null });
    expect(await page(4, "exact")).toEqual({
      data: null,
      error: {
        code: "PGRST103",
        message: "Requested range not satisfiable",
        details: "An offset of 4 was requested, but there are only 3 rows.",
        hint: null,
      },
      count: null,
      status: 416,
      statusText: "",
    });
  });

  it("compares a timestamp without a zone as UTC, as Postgres does in a UTC session", async () => {
    const tz = process.env.TZ;
    process.env.TZ = "Asia/Singapore";
    try {
      const db = fakeSupabase();
      db.reset({ runs: [{ id: 1, started_at: "2026-12-20T03:00:00Z" }] });
      const at = (bound: string) =>
        db.client.from("runs").select("id").gte("started_at", bound).lte("started_at", bound);

      expect((await at("2026-12-20T03:00:00")).data).toEqual([{ id: 1 }]);
      expect((await at("2026-12-20 03:00:00")).data).toEqual([{ id: 1 }]);
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });
});

describe("fakeSupabase embeds", () => {
  const db = fakeSupabase({
    schema: { events: { children: { event_occurrences: "event_id" } } },
  });
  const LATER = { id: "o2", event_id: "a", date: "2026-09-05" };
  const read = async (columns: string) => {
    db.reset({
      events: [{ id: "a" }, { id: "b" }, { id: "c" }],
      event_occurrences: [
        { id: "o1", event_id: "a", date: "2026-08-29" },
        LATER,
        { id: "o3", event_id: "b", date: "2026-08-29" },
      ],
    });
    const { data } = await db.client
      .from("events")
      .select(columns)
      .gte("event_occurrences.date", "2026-09-03");
    return data;
  };

  it("drops a parent with no matching child under !inner", async () => {
    expect(await read("id, event_occurrences!inner(id)")).toEqual([
      { id: "a", event_occurrences: [LATER] },
    ]);
  });

  it("keeps every parent without !inner, whatever the child filter matches", async () => {
    expect(await read("id, event_occurrences(id)")).toEqual([
      { id: "a", event_occurrences: [LATER] },
      { id: "b", event_occurrences: [] },
      { id: "c", event_occurrences: [] },
    ]);
  });

  // `getConcerts` and the abandoned-row check ask for it this way.
  it("keeps a parent for a matching child, or for another or() branch", async () => {
    await read("id");
    const { data } = await db.client
      .from("events")
      .select("id, event_occurrences(id)")
      .or("id.eq.c,event_occurrences.not.is.null")
      .gte("event_occurrences.date", "2026-09-03");
    expect(data).toEqual([
      { id: "a", event_occurrences: [LATER] },
      { id: "c", event_occurrences: [] },
    ]);
  });
});

describe("fakeSupabase faults", () => {
  it("answers fetchFailed the way postgrest-js reports a fetch that throws", async () => {
    const db = fakeSupabase();
    const cause = Object.assign(new Error("getaddrinfo ENOTFOUND x.supabase.co"), {
      code: "ENOTFOUND",
    });
    db.fault = () => ({ fetchFailed: new TypeError("fetch failed", { cause }) });

    const res = await db.client.from("events").select("id");

    expect(res).toMatchObject({
      data: null,
      count: null,
      status: 0,
      statusText: "",
      error: { message: "TypeError: fetch failed", code: "", hint: "" },
    });
    expect(res.error?.details).toMatch(
      /^TypeError: fetch failed\n\nCaused by: Error: getaddrinfo ENOTFOUND x\.supabase\.co \(ENOTFOUND\)\n/,
    );
  });

  it("rejects under reject, as only throwOnError() or a throwing mock would", async () => {
    const db = fakeSupabase();
    db.fault = () => ({ reject: new Error("boom") });

    await expect(db.client.from("events").select("id")).rejects.toThrow("boom");
  });
});
