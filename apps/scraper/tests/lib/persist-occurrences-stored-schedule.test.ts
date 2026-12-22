/**
 * #403: the occurrence backstop and `persistPendingOccurrences` must agree on
 * whether a recurring event has occurrences.
 *
 * The backstop returns early when the event already has stored occurrences, so
 * `_pendingOccurrences` stays empty. `persistPendingOccurrences` used to read
 * only that list and demote the event to `is_recurring = false`: the stored rows
 * stayed, but the site showed a plain range instead of one entry per day. A
 * failed guard read (#373) ended the same way.
 *
 * Runs the two steps in `upsertEvents` order against the shared PostgREST fake.
 * `fetch` throws and the key is blank, so no DeepSeek request can leave.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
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

function seed(storedOccurrences: number): void {
  db.reset({
    events: [{ id: "uuid-1", source: "luma", source_id: "L1", is_recurring: true }],
    event_occurrences: Array.from({ length: storedOccurrences }, (_, i) => ({
      id: `occ-${i}`,
      event_id: "uuid-1",
    })),
  });
}

/** What `upsertEvents` does: the backstop before the write, the persist step after it. */
async function runPipeline(event: ScraperEvent): Promise<void> {
  await applyOccurrenceAutoFix(event, "luma");
  await persistPendingOccurrences("luma", [event]);
}

const storedFlag = () => db.rows("events").find((r) => r.source_id === "L1")?.is_recurring;

describe("#403: demote a recurring event only when it has no occurrences, stored or pending", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.mocked(upsertOccurrences).mockClear();
  });

  it("keeps is_recurring when the backstop found a stored schedule", async () => {
    seed(12);
    await runPipeline(saturdayClub());

    expect(db.rows("event_occurrences")).toHaveLength(12);
    expect(storedFlag()).toBe(true);
  });

  it("still demotes when no occurrence is stored and none is pending", async () => {
    seed(0);
    await runPipeline(saturdayClub());

    expect(storedFlag()).toBe(false);
  });

  it.each([
    ["parent read", "events"],
    ["occurrence count", "event_occurrences"],
  ])("keeps is_recurring when the guard's %s fails", async (_label, table) => {
    seed(12);
    db.fault = (req) =>
      req.table === table && req.op === "select"
        ? { error: { message: "" }, status: 503 }
        : undefined;
    await runPipeline(saturdayClub());
    db.fault = undefined;

    expect(storedFlag()).toBe(true);
    expect(db.rows("event_occurrences")).toHaveLength(12);
  });

  it("writes pending occurrences and leaves is_recurring alone", async () => {
    seed(0);
    const pending = [{ date: "2027-01-03", start_time: "14:00", end_time: null }];
    await runPipeline(saturdayClub({ _pendingOccurrences: pending }));

    expect(upsertOccurrences).toHaveBeenCalledWith("uuid-1", pending);
    expect(storedFlag()).toBe(true);
  });
});
