import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const upsertOccurrencesMock = vi.fn();
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertOccurrences: (...args: unknown[]) => upsertOccurrencesMock(...args),
}));

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { persistPendingOccurrences } from "../../src/lib/occurrences/persist-occurrences.js";

type TestEvent = { source_id?: string; _pendingOccurrences?: unknown[] };

beforeEach(() => {
  vi.clearAllMocks();
  db.reset();
});

describe("persistPendingOccurrences (round-3 H5)", () => {
  it("continues to later events after one upsertOccurrences throws", async () => {
    // A failing upsert (RPC + fallback both fail) must NOT abort the batch's
    // remaining events — the bug the round-1 fix only closed for sistic/gbtb.
    upsertOccurrencesMock
      .mockRejectedValueOnce(new Error("RPC + fallback both failed"))
      .mockResolvedValueOnce(undefined);
    db.reset({
      events: [
        { id: "row-1", source: "meetup", source_id: "a" },
        { id: "row-2", source: "meetup", source_id: "b" },
      ],
    });

    const events: TestEvent[] = [
      { source_id: "a", _pendingOccurrences: [{ date: "2026-01-01" }] },
      { source_id: "b", _pendingOccurrences: [{ date: "2026-01-02" }] },
    ];

    await expect(persistPendingOccurrences("meetup", events as never)).resolves.toBeUndefined();
    expect(upsertOccurrencesMock).toHaveBeenCalledTimes(2);
  });

  it("skips events with no pending occurrences or no source_id", async () => {
    db.reset({
      events: [
        { id: "row-0", source: "luma", source_id: "a" },
        { id: "row-1", source: "luma", source_id: "c" },
      ],
    });
    const events: TestEvent[] = [
      { source_id: "a", _pendingOccurrences: [] },
      { source_id: undefined, _pendingOccurrences: [{ date: "x" }] },
      { source_id: "c", _pendingOccurrences: [{ date: "y" }] },
    ];

    await persistPendingOccurrences("luma", events as never);

    expect(upsertOccurrencesMock).toHaveBeenCalledTimes(1);
    expect(upsertOccurrencesMock).toHaveBeenCalledWith("row-1", [{ date: "y" }]);
  });

  it("looks the event up by the given source string", async () => {
    // Another source has a row with the same id, and another row is natgallery's.
    db.reset({
      events: [
        { id: "row-other-source", source: "esplanade", source_id: "z" },
        { id: "row-other-event", source: "natgallery", source_id: "y" },
        { id: "row-1", source: "natgallery", source_id: "z" },
      ],
    });

    await persistPendingOccurrences("natgallery", [
      { source_id: "z", _pendingOccurrences: [{ date: "d" }] },
    ] as never);

    expect(upsertOccurrencesMock.mock.calls).toEqual([["row-1", [{ date: "d" }]]]);
  });

  it("does not call upsertOccurrences when the event row is not found", async () => {
    await persistPendingOccurrences("esplanade", [
      { source_id: "missing", _pendingOccurrences: [{ date: "d" }] },
    ] as never);

    expect(upsertOccurrencesMock).not.toHaveBeenCalled();
  });
});

/**
 * Recurring + zero occurrences = invisible on the site (2026-08-24).
 *
 * `getEvents` is a dual-path query: Query 1 selects `is_recurring = false`
 * rows, Query 2 renders recurring events FROM `event_occurrences`. So a row
 * carrying `is_recurring = true` with no occurrence rows appears in NEITHER
 * query — it is silently unreachable, even though it has a perfectly good
 * start_time/end_time.
 *
 * Measured on production 2026-08-24 (verified two independent ways — a full
 * paginated join over all 6,679 occurrence rows, and a per-row exact count for
 * each of the 355 active recurring events): 3 such rows, in sportshub, sistic
 * and esplanade. Confirmed against the live site — a search for "National
 * Stadium Experience" returns "_No events match this view right now._"
 *
 * Do NOT audit this with a client-side `.in(event_id, ...)` batch lookup:
 * PostgREST clamps every response at `db-max-rows` (1000), so a truncated
 * occurrence page makes events that DO have occurrences look like orphans. That
 * mistake produced a phantom count of 139 first time round.
 *
 * How they get there: `shouldGenerateOccurrences` sets the flag from the raw
 * text (e.g. a span > 14 days), but MATERIALISING the occurrences is a separate
 * step that can legitimately yield nothing — `parseOccurrenceText` fails on the
 * prose and the DeepSeek backstop declines (it correctly refuses to reduce
 * "Multiple dates" to a single day). Nothing then reconciles the flag with
 * reality.
 *
 * The guard: an event that ends the pipeline with no occurrences is demoted to
 * `is_recurring = false`, so Query 1 picks it up and it renders as an ordinary
 * ranged event. Demoting is strictly better than hiding — the date range is
 * real data, and losing the per-day breakdown is a lesser fault than the event
 * not existing.
 */
describe("persistPendingOccurrences — orphan recurring guard", () => {
  /** Persist these sportshub events over their stored rows, and return the rows left behind. */
  async function persist(...events: Record<string, unknown>[]) {
    db.rows("events").push(
      ...events.map((e) => ({
        id: `row-${String(e.source_id)}`,
        source: "sportshub",
        source_id: e.source_id,
        is_recurring: e.is_recurring,
      })),
    );
    await persistPendingOccurrences("sportshub", events as never);
    return db.rows("events");
  }
  const updates = () => db.requests.filter((r) => r.op === "update");

  it("demotes a recurring event that materialised no occurrences", async () => {
    const [row] = await persist({
      source_id: "national-stadium-experience",
      title: "National Stadium Experience",
      is_recurring: true,
      start_time: "2026-08-29T00:00:00+08:00",
      end_time: "2026-09-20T00:00:00+08:00",
      _pendingOccurrences: [],
    });

    // Must write is_recurring: false so Query 1 can surface it.
    expect(row.is_recurring).toBe(false);
  });

  it("leaves a recurring event with real occurrences alone", async () => {
    const [row] = await persist({
      source_id: "pickleball",
      title: "Pickleball Series",
      is_recurring: true,
      start_time: "2026-05-15T00:00:00+08:00",
      _pendingOccurrences: [{ date: "2026-05-15" }, { date: "2026-05-16" }],
    });

    expect(row.is_recurring).toBe(true);
    expect(updates()).toEqual([]);
  });

  it("does not touch non-recurring events", async () => {
    await persist({ source_id: "one-off", title: "Concert", is_recurring: false });

    expect(updates()).toEqual([]);
  });

  it("does not demote when the event has no usable start_time", async () => {
    // Demoting here would surface a row with no date to sort or render by;
    // leaving it flagged keeps it in the admin review path instead.
    const [row] = await persist({
      source_id: "no-date",
      title: "Mystery",
      is_recurring: true,
      start_time: null,
      _pendingOccurrences: [],
    });

    expect(row.is_recurring).toBe(true);
    expect(updates()).toEqual([]);
  });

  it("keeps going when the demotion UPDATE fails", async () => {
    // Telemetry/repair must never abort the rest of the batch.
    db.fault = (req) =>
      req.op === "update" && req.n === 1 ? { error: { message: "boom" } } : undefined;
    const orphan = (id: string) => ({
      source_id: id,
      title: id.toUpperCase(),
      is_recurring: true,
      start_time: "2026-08-29T00:00:00+08:00",
      _pendingOccurrences: [],
    });

    const [a, b] = await persist(orphan("a"), orphan("b"));

    expect(updates()).toHaveLength(2);
    expect([a.is_recurring, b.is_recurring]).toEqual([true, false]);
  });
});

// MAINT-1 (round-5): the helper's doc claims occurrence persistence "can't be
// forgotten again", but it WAS forgotten twice (gbtb/sistic kept hand-rolled
// copies through round-3, mandai had an un-isolated loop through round-4). Make
// that invariant enforceable instead of aspirational: no source file may call
// upsertOccurrences directly — every source must route through the fault-tolerant
// persistPendingOccurrences helper (which is the only sanctioned caller).
describe("occurrence persistence is centralized (MAINT-1 guard)", () => {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const sourcesDir = resolve(__dirname, "../../src/sources");

  it("no source file calls upsertOccurrences directly (must use persistPendingOccurrences)", () => {
    const offenders: string[] = [];
    for (const file of readdirSync(sourcesDir)) {
      if (!file.endsWith(".ts")) continue;
      const src = readFileSync(resolve(sourcesDir, file), "utf-8");
      if (/\bupsertOccurrences\s*\(/.test(src)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });
});
