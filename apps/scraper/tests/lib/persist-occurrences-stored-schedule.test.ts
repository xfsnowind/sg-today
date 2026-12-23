/**
 * #403: the occurrence backstop and `persistPendingOccurrences` must agree on
 * whether a recurring event still renders from its occurrences.
 *
 * The backstop returns early when the event already has stored occurrences, so
 * `_pendingOccurrences` stays empty. `persistPendingOccurrences` used to read
 * only that list and demote the event to `is_recurring = false`: the stored rows
 * stayed, but the site showed a plain range instead of one entry per day.
 *
 * Keeping the flag is right only while a stored day is today or later (SGT):
 * the site's occurrence query reads `date >= today`, and the ranged query skips
 * every `is_recurring = true` row, so a flagged event whose stored days have all
 * passed, or whose guard read failed, shows nowhere. Those are demoted as before.
 *
 * Runs the two steps in `upsertEvents` order against the shared PostgREST fake.
 * `fetch` throws and the key is blank, so no DeepSeek request can leave.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: { deepseek_date_cache: { unique: [["source", "raw_text_hash"]] } },
  });
});
vi.mock("../../src/lib/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertOccurrences: vi.fn(async (_id: string, rows: unknown[]) => ({ created: rows.length })),
}));
vi.stubGlobal(
  "fetch",
  vi.fn(async () => {
    throw new Error("no network in this test");
  }),
);
vi.stubEnv("DEEPSEEK_API_KEY", "");
afterAll(() => vi.unstubAllEnvs());

import { applyOccurrenceAutoFix } from "../../src/lib/inline-autofix.js";
import { persistPendingOccurrences } from "../../src/lib/persist-occurrences.js";
import { upsertOccurrences } from "../../src/lib/upsert.js";

const RAW = "Every Sat, 3 Jan - 28 Mar 2027, 2pm";

/** 01:00 SGT on 1 Feb is still 31 Jan in UTC, so a UTC "today" would be a day behind. */
const NOW = "2027-02-01T01:00:00+08:00";

/** Every Saturday of the run, 3 Jan to 28 Mar 2027. */
const SATURDAYS = Array.from({ length: 12 }, (_, i) => {
  const d = new Date(Date.UTC(2027, 0, 3 + 7 * i));
  return d.toISOString().slice(0, 10);
});

function saturdayClub(extra: Partial<ScraperEvent> = {}): ScraperEvent {
  return {
    title: "Saturday Club",
    start_time: "2027-01-03T06:00:00.000Z",
    end_time: "2027-03-28T08:00:00.000Z",
    category: ["community"],
    is_free: true,
    source: "luma",
    source_id: "L1",
    is_recurring: true,
    raw_date_text: RAW,
    ...extra,
  } as ScraperEvent;
}

function seed(storedDates: string[]): void {
  db.reset({
    events: [{ id: "uuid-1", source: "luma", source_id: "L1", is_recurring: true }],
    event_occurrences: storedDates.map((date, i) => ({
      id: `occ-${i}`,
      event_id: "uuid-1",
      date,
      start_time: "14:00",
    })),
  });
}

/** What `upsertEvents` does: the backstop before the write, the persist step after it. */
async function runPipeline(event: ScraperEvent): Promise<void> {
  await applyOccurrenceAutoFix(event, "luma");
  await persistPendingOccurrences("luma", [event]);
}

const storedFlag = () => db.rows("events").find((r) => r.source_id === "L1")?.is_recurring;

describe("#403: demote a recurring event only when no occurrence can render it", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.mocked(upsertOccurrences).mockClear();
    vi.mocked(fetch).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("keeps is_recurring when the backstop found a stored schedule with days still to come", async () => {
    seed(SATURDAYS);
    await runPipeline(saturdayClub());

    expect(db.rows("event_occurrences")).toHaveLength(12);
    expect(storedFlag()).toBe(true);
  });

  it("keeps is_recurring when the last stored day is today in SGT", async () => {
    seed(["2027-01-25", "2027-02-01"]);
    await runPipeline(saturdayClub());

    expect(storedFlag()).toBe(true);
  });

  // The backstop writes one day. Once that day passes, the site's occurrence
  // query (`date >= today`) no longer returns it and the ranged query skips
  // the flagged row: keeping the flag would hide the event for the rest of its run.
  it("demotes, as before, when every stored day has passed", async () => {
    seed(["2027-01-03"]);
    await runPipeline(saturdayClub());

    expect(storedFlag()).toBe(false);
    // The guard still skips the backstop for a stored schedule: nothing asked, nothing replaced.
    expect(fetch).not.toHaveBeenCalled();
    expect(upsertOccurrences).not.toHaveBeenCalled();
    expect(db.rows("event_occurrences")).toHaveLength(1);
  });

  it("counts days in SGT: a day that ended at SGT midnight has passed", async () => {
    seed(["2027-01-24", "2027-01-31"]);
    await runPipeline(saturdayClub());

    expect(storedFlag()).toBe(false);
  });

  it("still demotes when no occurrence is stored and none is pending", async () => {
    seed([]);
    await runPipeline(saturdayClub());

    expect(storedFlag()).toBe(false);
  });

  // A failed read says nothing about the stored days. The event may have none
  // (a new event, or one the backstop never filled), and a flagged event with
  // none is invisible, where a demoted one still shows as a range.
  it.each([
    ["parent read", "events"],
    ["occurrence read", "event_occurrences"],
  ])("demotes, as before, when the guard's %s fails", async (_label, table) => {
    seed(SATURDAYS);
    db.fault = (req) =>
      req.table === table && req.op === "select"
        ? { error: { message: "" }, status: 503 }
        : undefined;
    await runPipeline(saturdayClub());
    db.fault = undefined;

    expect(storedFlag()).toBe(false);
    expect(db.rows("event_occurrences")).toHaveLength(12);
  });

  // `upsertEvents` runs the backstop on the first object of each source_id but
  // hands every object to `afterWrite`.
  it("keeps is_recurring when a duplicate object of the same source_id was not looked at", async () => {
    seed(SATURDAYS);
    const first = saturdayClub();
    const duplicate = saturdayClub();
    await applyOccurrenceAutoFix(first, "luma");
    await persistPendingOccurrences("luma", [first, duplicate]);

    expect(storedFlag()).toBe(true);
  });

  it("writes pending occurrences and leaves is_recurring alone", async () => {
    seed([]);
    const pending = [{ date: "2027-02-06", start_time: "14:00", end_time: null }];
    await runPipeline(saturdayClub({ _pendingOccurrences: pending }));

    expect(upsertOccurrences).toHaveBeenCalledWith("uuid-1", pending);
    expect(storedFlag()).toBe(true);
  });
});
