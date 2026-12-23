/**
 * #273: an event whose occurrences could not be written reaches the digest.
 *
 * persistPendingOccurrences reads each event's row id, then replaces its
 * occurrences. supabase-js does not throw on a failed query, it resolves
 * `{ data: null, error }`, and the helper read only `data`: a timed-out read
 * skipped the event with no log line and nothing in the digest, the same as a
 * row that is not there. A recurring event renders only from its occurrences,
 * so a new one stayed off the site and a scheduled one kept last run's dates.
 * A failed write only reached the run log, as "[object Object]".
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

const upsertOccurrences = vi.fn();
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertOccurrences: (...args: unknown[]) => upsertOccurrences(...args),
}));

import { persistPendingOccurrences } from "../../src/lib/occurrences/persist-occurrences.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { renderHealthDigest } from "./render-digest.js";

const TIMEOUT = "canceling statement due to statement timeout";

function recurring(sourceId: string): ScraperEvent {
  return {
    source: "meetup",
    source_id: sourceId,
    title: `Weekly run ${sourceId}`,
    is_recurring: true,
    _pendingOccurrences: [{ date: "2027-01-05" }],
  } as ScraperEvent;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  upsertOccurrences.mockResolvedValue({ created: 1 });
  resetStructureWarnings();
  db.reset({
    events: [
      { id: "row-1", source: "meetup", source_id: "ev-1" },
      { id: "row-2", source: "meetup", source_id: "ev-2" },
    ],
  });
});

describe("persistPendingOccurrences when the event-id read fails (#273)", () => {
  it.each([
    ["a PostgREST error", { error: { message: TIMEOUT } }, TIMEOUT],
    ["a 503", { error: { message: "Service Unavailable" }, status: 503 }, "Service Unavailable"],
    [
      "a fetch that threw",
      { fetchFailed: new TypeError("fetch failed") },
      "TypeError: fetch failed",
    ],
  ])(
    "records %s as a database step failure and goes on to the next event",
    async (_, fault, message) => {
      db.fault = (req) => (req.table === "events" && req.n === 1 ? fault : undefined);

      await persistPendingOccurrences("meetup", [recurring("ev-1"), recurring("ev-2")]);

      // ev-1's read failed, so nothing is written for it; ev-2 still gets its own.
      expect(upsertOccurrences.mock.calls).toEqual([["row-2", [{ date: "2027-01-05" }]]]);
      const [warning, ...rest] = drainStructureWarnings();
      expect(rest).toEqual([]);
      expect(warning).toMatchObject({
        source: "meetup",
        kind: "database",
        sample: message,
        count: 1,
      });
      // The run log names the event.
      expect(vi.mocked(console.warn).mock.calls.flat().join("\n")).toContain("ev-1");
    },
  );

  it("counts every event whose read failed on one line", async () => {
    db.fault = (req) => (req.table === "events" ? { error: { message: TIMEOUT } } : undefined);

    await persistPendingOccurrences("meetup", [recurring("ev-1"), recurring("ev-2")]);

    expect(upsertOccurrences).not.toHaveBeenCalled();
    const warnings = drainStructureWarnings();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ source: "meetup", kind: "database", count: 2 });
  });

  it("puts a database line in the digest that escalates the subject", async () => {
    db.fault = (req) => (req.table === "events" ? { error: { message: TIMEOUT } } : undefined);
    await persistPendingOccurrences("meetup", [recurring("ev-1")]);

    const { subject, text } = await renderHealthDigest({
      structureWarnings: drainStructureWarnings(),
    });

    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("Health:   ⛔ database step failed: meetup");
    expect(text).toContain(`Saw "${TIMEOUT}".`);
    expect(text).toContain("Database step failed (the page parsed fine");
    expect(text).not.toContain("Parser structure changed");
  });

  it("records nothing for a row that is not there", async () => {
    await persistPendingOccurrences("meetup", [recurring("ev-9")]);

    expect(upsertOccurrences).not.toHaveBeenCalled();
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("records nothing when the read and the write succeed", async () => {
    await persistPendingOccurrences("meetup", [recurring("ev-1")]);

    expect(upsertOccurrences.mock.calls).toEqual([["row-1", [{ date: "2027-01-05" }]]]);
    expect(drainStructureWarnings()).toEqual([]);
  });
});

describe("persistPendingOccurrences when the occurrence write fails", () => {
  // upsertOccurrences throws the `error` supabase-js resolved: a plain object,
  // not an Error, when both the RPC and the fallback insert fail.
  it("records it as a database step failure with the error's message", async () => {
    upsertOccurrences
      .mockRejectedValueOnce({ message: TIMEOUT, code: "57014" })
      .mockResolvedValueOnce({ created: 1 });

    await persistPendingOccurrences("meetup", [recurring("ev-1"), recurring("ev-2")]);

    expect(upsertOccurrences).toHaveBeenCalledTimes(2);
    const [warning, ...rest] = drainStructureWarnings();
    expect(rest).toEqual([]);
    expect(warning).toMatchObject({ source: "meetup", kind: "database", sample: TIMEOUT });
  });
});
