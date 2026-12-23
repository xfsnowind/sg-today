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
import { beforeEach, describe, expect, it, vi } from "vitest";

const maybeSingle = vi.fn();
const update = vi.fn();
const eqUpdate = vi.fn();
const from = vi.fn();

vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: { from: (...a: unknown[]) => from(...a) },
}));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertOccurrences: vi.fn().mockResolvedValue(undefined),
}));

function wireSupabase() {
  eqUpdate.mockResolvedValue({ error: null });
  update.mockReturnValue({ eq: eqUpdate });
  from.mockReturnValue({
    select: () => ({ eq: () => ({ eq: () => ({ maybeSingle }) }) }),
    update,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  wireSupabase();
  maybeSingle.mockResolvedValue({ data: { id: "evt-1" }, error: null });
});

describe("persistPendingOccurrences — orphan recurring guard", () => {
  it("demotes a recurring event that materialised no occurrences", async () => {
    const { persistPendingOccurrences } =
      await import("../../src/lib/occurrences/persist-occurrences.js");
    await persistPendingOccurrences("sportshub", [
      {
        source_id: "national-stadium-experience",
        title: "National Stadium Experience",
        is_recurring: true,
        start_time: "2026-08-29T00:00:00+08:00",
        end_time: "2026-09-20T00:00:00+08:00",
        _pendingOccurrences: [],
      } as never,
    ]);

    // Must write is_recurring: false so Query 1 can surface it.
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ is_recurring: false }));
  });

  it("leaves a recurring event with real occurrences alone", async () => {
    const { persistPendingOccurrences } =
      await import("../../src/lib/occurrences/persist-occurrences.js");
    await persistPendingOccurrences("sportshub", [
      {
        source_id: "pickleball",
        title: "Pickleball Series",
        is_recurring: true,
        start_time: "2026-05-15T00:00:00+08:00",
        _pendingOccurrences: [{ date: "2026-05-15" }, { date: "2026-05-16" }],
      } as never,
    ]);

    expect(update).not.toHaveBeenCalled();
  });

  it("does not touch non-recurring events", async () => {
    const { persistPendingOccurrences } =
      await import("../../src/lib/occurrences/persist-occurrences.js");
    await persistPendingOccurrences("sportshub", [
      { source_id: "one-off", title: "Concert", is_recurring: false } as never,
    ]);
    expect(update).not.toHaveBeenCalled();
  });

  it("does not demote when the event has no usable start_time", async () => {
    // Demoting here would surface a row with no date to sort or render by;
    // leaving it flagged keeps it in the admin review path instead.
    const { persistPendingOccurrences } =
      await import("../../src/lib/occurrences/persist-occurrences.js");
    await persistPendingOccurrences("sportshub", [
      {
        source_id: "no-date",
        title: "Mystery",
        is_recurring: true,
        start_time: null,
        _pendingOccurrences: [],
      } as never,
    ]);
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps going when the demotion UPDATE fails", async () => {
    // Telemetry/repair must never abort the rest of the batch.
    eqUpdate.mockResolvedValueOnce({ error: { message: "boom" } });
    const { persistPendingOccurrences } =
      await import("../../src/lib/occurrences/persist-occurrences.js");
    await expect(
      persistPendingOccurrences("sportshub", [
        {
          source_id: "a",
          title: "A",
          is_recurring: true,
          start_time: "2026-08-29T00:00:00+08:00",
          _pendingOccurrences: [],
        } as never,
        {
          source_id: "b",
          title: "B",
          is_recurring: true,
          start_time: "2026-08-29T00:00:00+08:00",
          _pendingOccurrences: [],
        } as never,
      ]),
    ).resolves.toBeUndefined();
    expect(update).toHaveBeenCalledTimes(2);
  });
});
