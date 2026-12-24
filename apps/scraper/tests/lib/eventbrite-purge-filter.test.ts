/**
 * Which rows the Eventbrite ToS purge hard-DELETEs from `events`, and what it
 * reports. It runs against the shared PostgREST fake, so the rows left behind
 * show what it targets: Eventbrite rows whose event is over, and nothing else.
 */
import { DEFAULT_EVENT_DURATION_MS } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({ schema: { events: { children: { event_occurrences: "event_id" } } } });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { purgePastEventbriteEvents } from "../../src/lib/store/cleanup-eventbrite.js";

const NOW = "2026-12-22T04:00:00.000Z";

const row = (id: string, source: string, end_time: string | null) => ({
  id,
  source,
  end_time,
  status: "active",
});

const at = (now: string) => vi.setSystemTime(Date.parse(now));
const left = () => db.rows("events").map((r) => r.id);

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW), toFake: ["Date"] });
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("purgePastEventbriteEvents", () => {
  it("deletes only Eventbrite rows that ended before now", async () => {
    db.reset({
      events: [
        row("eb-ended", "eventbrite", "2026-12-21T12:00:00.000Z"),
        row("eb-ended-a-second-ago", "eventbrite", "2026-12-22T03:59:59.000Z"),
        row("eb-ends-now", "eventbrite", NOW),
        row("eb-upcoming", "eventbrite", "2026-12-23T12:00:00.000Z"),
        row("sistic-ended", "sistic", "2026-12-21T12:00:00.000Z"),
        row("luma-ended", "luma", "2025-01-01T00:00:00.000Z"),
      ],
    });

    const result = await purgePastEventbriteEvents();

    expect(result).toEqual({ deleted: 2, failures: [] });
    expect(left()).toEqual(["eb-ends-now", "eb-upcoming", "sistic-ended", "luma-ended"]);
  });

  it("deletes nothing when no Eventbrite row has ended", async () => {
    db.reset({
      events: [
        row("eb-upcoming", "eventbrite", "2026-12-23T12:00:00.000Z"),
        row("nlb-ended", "nlb", "2026-12-01T00:00:00.000Z"),
      ],
    });

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 0, failures: [] });
    expect(left()).toEqual(["eb-upcoming", "nlb-ended"]);
  });
});

// #182: an end at midnight is the last day of an event without a time, or the moment a
// party is over. The site keeps the first through that day (`isEventOver`).
describe("purgePastEventbriteEvents, an end at midnight", () => {
  const until = (id: string, start_time: string, end_time: string) => ({
    ...row(id, "eventbrite", new Date(`${end_time}+08:00`).toISOString()),
    start_time: new Date(`${start_time}+08:00`).toISOString(),
    is_recurring: false,
  });

  it("deletes the party of last night, and keeps what has its last day today", async () => {
    at("2026-12-21T19:30:00.000Z"); // 03:30 SGT on the 22nd
    const events = [
      until("eb-party", "2026-12-21T20:00", "2026-12-22T00:00"),
      until("eb-last-day-today", "2026-12-01T00:00", "2026-12-22T00:00"),
      until("eb-last-day-yesterday", "2026-12-01T00:00", "2026-12-21T00:00"),
      until("eb-until-1am", "2026-12-21T20:00", "2026-12-22T01:00"),
    ];
    db.reset({ events });

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 3, failures: [] });
    expect(left()).toEqual(["eb-last-day-today"]);

    at("2026-12-22T19:30:00.000Z");
    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 1, failures: [] });
  });

  it("keeps a party that is given a later end while the purge runs", async () => {
    at("2026-12-21T19:30:00.000Z");
    db.reset({ events: [until("eb-edited", "2026-12-21T20:00", "2026-12-22T00:00")] });
    let read = false;
    db.fault = ({ op }) => {
      if (op === "delete" && read) db.rows("events")[0].end_time = "2026-12-30T11:00:00+00:00";
      read ||= op === "select";
      return undefined;
    };

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 0, failures: [] });
    expect(left()).toEqual(["eb-edited"]);
  });
});

// #580: `end_time < now` never holds for a row without an end, so 28 such rows
// of April and May 2026 were still in the database in December.
describe("purgePastEventbriteEvents, rows without an end", () => {
  /** 03:30 SGT on 22 December, when the daily run gets to the purge. */
  const RUN = "2026-12-21T19:30:00.000Z";
  const endless = (id: string, start_time: string, more: Record<string, unknown> = {}) => ({
    ...row(id, "eventbrite", null),
    start_time,
    is_recurring: false,
    ...more,
  });
  const session = (
    event_id: string,
    date: string,
    start_time: string | null = null,
    end_time: string | null = null,
  ) => ({ id: `${event_id}-${date}`, event_id, date, start_time, end_time });

  beforeEach(() => at(RUN));

  it("deletes a row once the site calls it over, and keeps one still running or to come", async () => {
    const startedAgo = (ms: number) => new Date(Date.parse(RUN) - ms).toISOString();
    db.reset({
      events: [
        endless("eb-april", "2026-04-25T07:00:00+00:00"),
        endless("eb-just-over", startedAgo(DEFAULT_EVENT_DURATION_MS + 1000)),
        endless("eb-last-minute", startedAgo(DEFAULT_EVENT_DURATION_MS)),
        endless("eb-just-started", startedAgo(60_000)),
        endless("eb-tonight", "2026-12-22T11:00:00+00:00"),
        endless("sistic-april", "2026-04-25T07:00:00+00:00", { source: "sistic" }),
      ],
    });

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 2, failures: [] });
    expect(left()).toEqual(["eb-last-minute", "eb-just-started", "eb-tonight", "sistic-april"]);
  });

  it("deletes whatever the status, a row the owner confirmed by hand included, as with an end", async () => {
    const over = "2026-04-25T07:00:00+00:00";
    db.reset({
      events: [
        { ...row("eb-confirmed-ended", "eventbrite", over), review_status: "confirmed" },
        endless("eb-confirmed", over, { review_status: "confirmed" }),
        endless("eb-cancelled", over, { status: "cancelled" }),
        endless("eb-duplicate", over, { status: "duplicate" }),
        endless("eb-confirmed-to-come", "2026-12-24T11:00:00+00:00", {
          review_status: "confirmed",
        }),
      ],
    });

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 4, failures: [] });
    expect(left()).toEqual(["eb-confirmed-to-come"]);
  });

  // `isEventOver`: an SGT-midnight start is a day without a known time, such as
  // an exhibition's first one, and the site never calls that over.
  it("keeps a row that starts at SGT midnight", async () => {
    db.reset({ events: [endless("eb-no-clock", "2026-11-30T16:00:00+00:00")] });

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 0, failures: [] });
    expect(left()).toEqual(["eb-no-clock"]);
  });

  // The start of a series is one session of many. `is_recurring` does not say so
  // either: it is cleared on a row whose sessions the backstop wrote.
  it("keeps a series until its last session is over", async () => {
    const start = "2026-12-01T11:00:00+00:00";
    db.reset({
      events: [
        endless("eb-next-week", start, { is_recurring: true }),
        endless("eb-next-week-unflagged", start),
        endless("eb-later-today", start),
        endless("eb-finished", start, { is_recurring: true }),
        endless("eb-finished-unflagged", start),
      ],
      event_occurrences: [
        session("eb-next-week", "2026-12-01", "19:00:00", "21:00:00"),
        session("eb-next-week", "2026-12-29", "19:00:00", "21:00:00"),
        session("eb-next-week-unflagged", "2026-12-29"),
        session("eb-later-today", "2026-12-22", "19:00:00"),
        session("eb-finished", "2026-12-01", "19:00:00", "21:00:00"),
        session("eb-finished", "2026-12-21", "19:00:00", "21:00:00"),
        session("eb-finished-unflagged", "2026-12-21"),
      ],
    });

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 2, failures: [] });
    expect(left()).toEqual(["eb-next-week", "eb-next-week-unflagged", "eb-later-today"]);
  });

  it("keeps a series through a last session that runs past midnight", async () => {
    const start = "2026-12-14T14:00:00+00:00";
    const events = [endless("eb-until-4am", start), endless("eb-until-2am", start)];
    const event_occurrences = [
      session("eb-until-4am", "2026-12-21", "22:00:00", "04:00:00"),
      session("eb-until-2am", "2026-12-21", "22:00:00", "02:00:00"),
    ];
    db.reset({ events, event_occurrences });
    await purgePastEventbriteEvents();
    expect(left()).toEqual(["eb-until-4am"]);

    // No start of its own: the site shows it at the row's, 22:00.
    event_occurrences[0].start_time = null;
    db.reset({ events, event_occurrences });
    await purgePastEventbriteEvents();
    expect(left()).toEqual(["eb-until-4am"]);

    // 00:30 SGT: a session that began at 22:00 and has no end is still on.
    at("2026-12-21T16:30:00.000Z");
    db.reset({
      events: [endless("eb-no-session-end", start)],
      event_occurrences: [session("eb-no-session-end", "2026-12-21", "22:00:00")],
    });
    await purgePastEventbriteEvents();
    expect(left()).toEqual(["eb-no-session-end"]);
  });

  // 03:30: a camp that began yesterday at 15:00 and ends today at 10:00 is on.
  it("keeps a series through a last session that ends late the next morning", async () => {
    const start = "2026-12-13T07:00:00+00:00";
    db.reset({
      events: [endless("eb-camp", start), endless("eb-camp-over", start)],
      event_occurrences: [
        session("eb-camp", "2026-12-21", "15:00:00", "10:00:00"),
        session("eb-camp-over", "2026-12-20", "15:00:00", "10:00:00"),
      ],
    });
    await purgePastEventbriteEvents();
    expect(left()).toEqual(["eb-camp"]);
  });

  it("keeps a recurring row whose sessions are not stored, since nothing says when the last one is", async () => {
    db.reset({ events: [endless("eb-unknown", "2026-12-01T11:00:00Z", { is_recurring: true })] });

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 0, failures: [] });
    expect(left()).toEqual(["eb-unknown"]);
  });

  it("deletes and counts more rows than PostgREST answers with at once", async () => {
    const over = Array.from({ length: 1100 }, (_, i) =>
      endless(`eb-${String(i).padStart(4, "0")}`, "2026-04-25T07:00:00+00:00"),
    );
    db.reset({ events: [...over, endless("eb-tonight", "2026-12-22T11:00:00+00:00")] });

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 1100, failures: [] });
    expect(left()).toEqual(["eb-tonight"]);
  });

  it("keeps a row that is given an end while the purge runs", async () => {
    db.reset({ events: [endless("eb-edited", "2026-12-20T11:00:00+00:00")] });
    let read = false;
    db.fault = ({ op }) => {
      if (op === "delete" && read) db.rows("events")[0].end_time = "2026-12-30T11:00:00+00:00";
      read ||= op === "select";
      return undefined;
    };

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 0, failures: [] });
    expect(left()).toEqual(["eb-edited"]);
  });
});

describe("purgePastEventbriteEvents, when a start moves while it runs", () => {
  it("keeps a row that is moved to ten minutes ago", async () => {
    at("2026-12-21T19:30:00.000Z");
    db.reset({
      events: [{ ...row("eb-moved", "eventbrite", null), start_time: "2026-04-24T11:00:00+00:00" }],
    });
    let read = false;
    db.fault = ({ op }) => {
      if (op === "delete" && read) db.rows("events")[0].start_time = "2026-12-21T19:20:00+00:00";
      read ||= op === "select";
      return undefined;
    };

    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 0, failures: [] });
    expect(left()).toEqual(["eb-moved"]);
  });
});

describe("purgePastEventbriteEvents, when the database refuses", () => {
  const timeout = { error: { message: "canceling statement due to statement timeout" } };
  const ended = row("eb-ended", "eventbrite", "2026-12-21T12:00:00.000Z");
  const overWithoutEnd = {
    ...row("eb-no-end", "eventbrite", null),
    start_time: "2026-04-25T07:00:00Z",
  };

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.reset({ events: [ended, overWithoutEnd] });
  });

  // #116: the ToS §3.1 delete returned `{deleted: 0}` on error, so a purge
  // that deleted nothing because the database refused it read as clean.
  it("reports a failed delete instead of passing it off as nothing to delete", async () => {
    db.reset({ events: [ended] });
    db.fault = ({ op }) => (op === "delete" ? timeout : undefined);

    expect(await purgePastEventbriteEvents()).toEqual({
      deleted: null,
      failures: [{ step: "purge", error: timeout.error.message, count: 1 }],
    });
  });

  it("still deletes the rows without an end when the delete by end fails", async () => {
    let deletes = 0;
    db.fault = ({ op }) => (op === "delete" && ++deletes === 1 ? timeout : undefined);

    expect(await purgePastEventbriteEvents()).toEqual({
      deleted: 1,
      failures: [{ step: "purge", error: timeout.error.message, count: 1 }],
    });
    expect(left()).toEqual(["eb-ended"]);
  });

  it.each([
    ["read", "select"],
    ["delete", "delete"],
  ])("still deletes the ended rows when the %s of those without an end fails", async (_, op) => {
    let ofThisOp = op === "select" ? 1 : 0;
    db.fault = (r) => (r.op === op && ++ofThisOp === 2 ? timeout : undefined);

    const { deleted, failures } = await purgePastEventbriteEvents();

    expect(deleted).toBe(1);
    expect(failures).toEqual([
      { step: "purge", error: expect.stringContaining(timeout.error.message), count: 1 },
    ]);
    expect(failures[0].error).toContain("without an end");
    expect(left()).toEqual(["eb-no-end"]);
  });

  it("reports both errors, as one failed step, when both fail", async () => {
    db.fault = ({ op }) =>
      op === "delete" ? timeout : { error: { message: "permission denied for table events" } };

    const { deleted, failures } = await purgePastEventbriteEvents();

    expect(deleted).toBeNull();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ step: "purge", count: 2 });
    expect(failures[0].error).toContain(timeout.error.message);
    expect(failures[0].error).toContain("permission denied for table events");
  });
});
