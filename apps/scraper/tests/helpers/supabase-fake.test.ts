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
  it("matches no NULL in a comparison, as SQL does; is() and not('is') test for it", async () => {
    const db = eventsDb();
    const ids = async (q: PromiseLike<{ data: unknown }>) =>
      ((await q).data as { id: string }[]).map((r) => r.id);
    const events = () => db.client.from("events").select("id");

    expect(await ids(events().neq("review_status", "needs_review"))).toEqual([]);
    expect(await ids(events().is("review_status", null))).toEqual(["a", "c"]);
    expect(await ids(events().not("review_status", "is", null))).toEqual(["b"]);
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
});
