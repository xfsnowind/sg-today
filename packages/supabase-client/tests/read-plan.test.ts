import type { IsoDay } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planEventRead, type EventFilters } from "../src/read-plan";

/**
 * What each view reads and drops, one row per combination of filters. The
 * requests that come of it are recorded in `event-reads.test.ts`.
 */

const at = (sgt: string) => new Date(`${sgt}+08:00`);
const midnight = (day: string) => at(`${day}T00:00:00`).toISOString();
const range = (from?: string, to?: string) => ({
  from: from as IsoDay | undefined,
  to: to as IsoDay | undefined,
});

const WEDNESDAY = at("2026-06-03T10:00:00");

describe("planEventRead, what is read and dropped", () => {
  const june = range("2026-06-06", "2026-06-07");

  it.each<[EventFilters, string, string, string | null, string]>([
    // filters, window, one-off events, sessions, rows that are over
    [{}, "today", "page", "rows", "keep"],
    [{ date: "today" }, "today", "page", "rows", "keep"],
    [{ date: "tomorrow" }, "span", "page", "rows", "drop"],
    [{ date: "weekend" }, "span", "page", "rows", "drop"],
    [{ date: "week" }, "span", "page", "rows", "drop"],
    [{ date: "next-week" }, "span", "page", "rows", "drop"],
    [{ date: "past" }, "archive", "page", null, "only"],
    [june, "span", "page", "rows", "drop"],
    // A range wins over the preset: today does not keep what is over then, and
    // the past is not the archive.
    [{ ...june, date: "today" }, "span", "page", "rows", "drop"],
    [{ ...june, date: "past" }, "span", "page", "rows", "drop"],
    // A search keeps what is over in every view but the archive.
    [{ date: "week", search: "jazz" }, "span", "page", "rows", "keep"],
    [{ ...june, search: "jazz" }, "span", "page", "rows", "keep"],
    [{ date: "past", search: "jazz" }, "archive", "page", null, "only"],
    [{ date: "week", search: "(*)" }, "span", "page", "rows", "drop"],
    // The whole window, but never the whole archive.
    [{ date: "week", fetchAll: true }, "span", "toEnd", "rows", "drop"],
    [{ date: "past", fetchAll: true }, "archive", "page", null, "only"],
    // A later page.
    [{ date: "week", offset: 30 }, "span", "page", "count", "drop"],
    [{ date: "week", offset: 30, fetchAll: true }, "span", "toEnd", "count", "drop"],
    [{ date: "past", offset: 30 }, "archive", "page", null, "only"],
    // The sessions are left out of a part only, not of a view.
    [{ date: "week", withSessions: false }, "span", "page", "rows", "drop"],
    // A part of a view.
    [{ date: "week", part: "starting" }, "span", "page", "rows", "drop"],
    [{ date: "week", part: "starting", offset: 30 }, "span", "page", null, "drop"],
    [{ date: "week", part: "starting", withSessions: false }, "span", "page", null, "drop"],
    [{ date: "week", part: "running" }, "span", "page", null, "drop"],
    [{ date: "week", part: "over" }, "span", "none", null, "drop"],
    [{ date: "today", part: "over" }, "today", "page", null, "keep"],
    [{ date: "week", part: "over", search: "jazz" }, "span", "page", null, "keep"],
  ])("%j", (filters, window, oneOffs, sessions, ended) => {
    const plan = planEventRead(filters, WEDNESDAY);
    expect({
      window: plan.window.kind,
      part: plan.window.part,
      oneOffs: plan.oneOffs,
      sessions: plan.sessions?.read ?? null,
      ended: plan.ended,
    }).toEqual({ window, part: filters.part ?? null, oneOffs, sessions, ended });
  });

  it("the filters of both reads", () => {
    const source = ["natgallery", "gbtb"];
    const filters: EventFilters = { category: "music", source, search: "a), (b* c", offset: 5 };
    expect(planEventRead(filters, WEDNESDAY)).toMatchObject({
      now: WEDNESDAY,
      category: "music",
      source,
      search: "title.ilike.%a b c%,description.ilike.%a b c%",
      offset: 5,
      limit: 30,
    });
    expect(planEventRead({ category: "all" }, WEDNESDAY)).toMatchObject({
      category: null,
      source: null,
      search: null,
    });
  });
});

// The browser computes a window too. In New York 8 March 2026 has 23 hours, and a
// window that ends there lost its last hour (STAB-1, F4).
describe.each(["Asia/Singapore", "America/New_York"])("planEventRead, the days, in %s", (zone) => {
  beforeEach(() => {
    vi.stubEnv("TZ", zone);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each<[string, string, EventFilters, string, string]>([
    // now, view, first day, the day after the last
    ["Sun", "2026-04-19T10:00:00", { date: "today" }, "2026-04-19", "2026-04-20"],
    ["Sun", "2026-04-19T10:00:00", { date: "tomorrow" }, "2026-04-20", "2026-04-21"],
    ["Wed", "2026-04-22T10:00:00", { date: "weekend" }, "2026-04-25", "2026-04-27"],
    ["Sat", "2026-04-18T10:00:00", { date: "weekend" }, "2026-04-18", "2026-04-20"],
    ["Sun", "2026-04-19T10:00:00", { date: "weekend" }, "2026-04-19", "2026-04-20"],
    ["Mon", "2026-04-20T10:00:00", { date: "week" }, "2026-04-20", "2026-04-27"],
    ["Wed", "2026-04-22T10:00:00", { date: "week" }, "2026-04-20", "2026-04-27"],
    ["Sun", "2026-04-26T10:00:00", { date: "week" }, "2026-04-20", "2026-04-27"],
    ["Sun", "2026-03-08T10:00:00", { date: "week" }, "2026-03-02", "2026-03-09"],
    ["Wed", "2026-04-22T10:00:00", { date: "next-week" }, "2026-04-27", "2026-05-04"],
    ["Sat", "2026-04-18T10:00:00", { date: "next-week" }, "2026-04-20", "2026-04-27"],
    ["Sun", "2026-04-19T10:00:00", { date: "next-week" }, "2026-04-20", "2026-04-27"],
    // The last day of a range counts.
    ["Wed", "2026-04-22T10:00:00", range("2026-07-18", "2026-07-24"), "2026-07-18", "2026-07-25"],
    ["Mon", "2026-03-02T10:00:00", range("2026-03-05", "2026-03-08"), "2026-03-05", "2026-03-09"],
    // Without an end, 31 days: what the picker's "Next 30 days" covers (F3).
    ["Wed", "2026-04-22T10:00:00", range("2026-07-18"), "2026-07-18", "2026-08-18"],
    ["Wed", "2026-04-22T10:00:00", range(undefined, "2026-07-24"), "2026-04-22", "2026-07-25"],
    // A preset beside a range does not count.
    [
      "Wed",
      "2026-04-22T10:00:00",
      { ...range("2026-04-25"), date: "week" },
      "2026-04-25",
      "2026-05-26",
    ],
    // Not a range: another format, days that do not exist, an end before its start.
    ["Wed", "2026-04-22T10:00:00", range("18/07/2026"), "2026-04-22", "2026-04-23"],
    ["Wed", "2026-04-22T10:00:00", range("2026-13-01", "2026-02-30"), "2026-04-22", "2026-04-23"],
    ["Wed", "2026-04-22T10:00:00", range("2026-07-20", "2026-07-10"), "2026-04-22", "2026-04-23"],
    // The day of Singapore, not of UTC.
    ["Mon", "2026-06-08T00:01:00", { date: "today" }, "2026-06-08", "2026-06-09"],
    ["Mon", "2026-06-08T00:01:00", { date: "week" }, "2026-06-08", "2026-06-15"],
  ])("%s %s %j", (_weekday, now, filters, from, before) => {
    const { window, sessions } = planEventRead(filters, at(now));
    expect(window).toMatchObject({ start: midnight(from), end: midnight(before) });
    expect(sessions).toEqual({ read: "rows", from, before });
  });

  it("the archive is everything before today", () => {
    expect(planEventRead({ date: "past" }, WEDNESDAY).window).toEqual({
      kind: "archive",
      start: null,
      end: midnight("2026-06-03"),
      part: null,
    });
  });
});
