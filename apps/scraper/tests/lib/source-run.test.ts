import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

/** What `defineSource` does with the events of a run, and in which order. */
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/wrap-up-record.js"));
vi.mock(
  "../../src/lib/occurrences/persist-occurrences.js",
  () => import("../helpers/wrap-up-record.js"),
);
vi.mock("../../src/lib/store/abandoned-rows.js", () => import("../helpers/wrap-up-record.js"));

import { type Collected, defineSource } from "../../src/lib/run/source-run.js";
import { UpsertEventsError } from "../../src/lib/store/upsert-error.js";
import { wrapUp } from "../helpers/wrap-up-record.js";

const event = (source_id: string, more: Partial<ScraperEvent> = {}): ScraperEvent => ({
  title: source_id,
  start_time: "2027-03-01T10:00:00+08:00",
  category: ["others"],
  is_free: false,
  is_sold_out: false,
  source: "zoo",
  source_id,
  ...more,
});
const daily = { is_recurring: true, _pendingOccurrences: [{ date: "2027-03-01" }] };

const zoo = (collected: Collected | null) =>
  defineSource({ source: "zoo", listing: "complete", collect: async () => collected });

beforeEach(() => {
  wrapUp.calls = [];
  wrapUp.upsertFails = false;
});

describe("the end of a run", () => {
  it("writes the events, then their sessions, then checks the listing, then what the source still has to do", async () => {
    const afterwards = async () => void wrapUp.calls.push("the source's own step");

    expect(await zoo({ events: [event("a", daily), event("b")], afterwards })()).toEqual({
      found: 2,
      created: 2,
      updated: 0,
    });

    expect(wrapUp.calls).toEqual([
      "upsertEvents: a, b",
      "persistPendingOccurrences of zoo: a (1 sessions)",
      "reportAbandonedRows of zoo: listed a, b; read all; not written none",
      "the source's own step",
    ]);
  });

  it("does nothing for a run without a result", async () => {
    expect(await zoo(null)()).toEqual({ found: 0, created: 0, updated: 0 });
    expect(wrapUp.calls).toEqual([]);
  });

  it("still checks the listing when none of its events is to be written", async () => {
    expect((await zoo({ events: [], unwritten: new Set(["a"]) })()).found).toBe(0);
    expect(wrapUp.calls).toEqual([
      "upsertEvents: none",
      "reportAbandonedRows of zoo: listed a; read all; not written a",
    ]);
  });

  it("does not check a listing that names only some of the events", async () => {
    const collect = async () => ({ events: [event("a")] });
    await defineSource({ source: "zoo", listing: "partial", collect })();
    expect(wrapUp.calls).toEqual(["upsertEvents: a"]);
  });

  it("passes on how much of the listing was read, and which listed ids it did not write", async () => {
    await zoo({
      events: [event("a")],
      unwritten: new Set(["b"]),
      coverage: { read: 1, total: 3, unit: "pages" },
    })();
    expect(wrapUp.calls.at(-1)).toBe(
      "reportAbandonedRows of zoo: listed a, b; read 1 of 3 pages; not written b",
    );
  });

  it("takes the listed ids and the count from a source that gives its own", async () => {
    const run = zoo({ events: [event("a")], listedIds: new Set(["a", "over"]), found: 0 });
    expect(await run()).toEqual({ found: 0, created: 1, updated: 0 });
    expect(wrapUp.calls.at(-1)).toBe(
      "reportAbandonedRows of zoo: listed a, over; read all; not written none",
    );
  });

  it("leaves the stored sessions alone that the source did not read", async () => {
    await zoo({
      events: [event("a", daily), event("b", { is_recurring: true })],
      keepSessionsOf: new Set(["b"]),
    })();
    expect(wrapUp.calls[1]).toBe("persistPendingOccurrences of zoo: a (1 sessions)");
  });
});

describe("a run that fails", () => {
  it("stops at a failed upsert, with the sessions of the written rows stored", async () => {
    wrapUp.upsertFails = true;
    const afterwards = vi.fn();

    const failure = await zoo({
      events: [event("a", daily), event("b", daily)],
      afterwards,
    })().catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(UpsertEventsError);
    expect(failure).toMatchObject({ eventsFound: 2, written: { created: 1, updated: 0 } });
    expect(wrapUp.calls).toEqual([
      "upsertEvents: a, b",
      "persistPendingOccurrences of zoo: a (1 sessions)",
    ]);
    expect(afterwards).not.toHaveBeenCalled();
  });

  it("writes nothing when an event has the key of another source", async () => {
    const run = zoo({ events: [event("a"), event("b", { source: "aquarium" })] });
    await expect(run()).rejects.toThrow("[zoo] collected an event of aquarium: b");
    expect(wrapUp.calls).toEqual([]);
  });
});
