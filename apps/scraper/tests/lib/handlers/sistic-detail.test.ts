import type { ScraperEvent } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyDetailSchedule,
  detailDeepSeekText,
  detailOccurrences,
  parseDetailScheduleLocal,
  parseDetailTimeOnly,
} from "../../../src/lib/handlers/sistic-detail.js";

const NOW = Date.parse("2026-12-24T03:00:00+08:00");
/** Read by no parser of ours: "eve" and "mat" stand between the day and its time. */
const UNREAD = "<p>Shows: Thu &amp; Fri eve 8pm, Sat mat 2.30pm &amp; eve 8pm</p>";

// The parser of recurring notes gives the next session from now.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => vi.useRealTimers());

describe("parseDetailScheduleLocal", () => {
  const COOL_CATS = {
    event_date: "Thu, 04 Dec - Sat, 30 Jan 2027",
    event_date_notes: "<p>Every Fridays &amp; Saturdays : 9PM to 11.30PM</p>",
  };

  it("gives the next session of the notes", () => {
    expect(
      parseDetailScheduleLocal(COOL_CATS, {
        startDate: "Thu, 04 Dec 2025",
        endDate: "Sat, 30 Jan 2027",
      }),
    ).toMatchObject({ date: "2026-12-25", start: "21:00", end: "23:30" });
  });

  it("gives the times alone of a session outside the run", () => {
    expect(
      parseDetailScheduleLocal(COOL_CATS, {
        startDate: "Mon, 01 Jun 2026",
        endDate: "Tue, 30 Jun 2026",
      }),
    ).toMatchObject({ date: null, endDate: null, start: "21:00", end: "23:30" });
  });

  it("reads the days in event_date when the notes are no schedule, and takes the time from them", () => {
    expect(
      parseDetailScheduleLocal(
        { event_date: "Thu, 26 Nov - Sun, 29 Nov 2026", event_date_notes: "<p>7.30pm</p>" },
        {},
      ),
    ).toEqual({ date: "2026-11-26", endDate: "2026-11-29", start: "19:30", end: null });
  });

  it("leaves a schedule that it cannot read to DeepSeek, with days in event_date or not", () => {
    const detail = { event_date: "Thu, 26 Nov - Sun, 29 Nov 2026", event_date_notes: UNREAD };
    expect(parseDetailScheduleLocal(detail, {})).toBeNull();
  });
});

describe("detailDeepSeekText", () => {
  it("asks about the notes as text, under the date range", () => {
    expect(
      detailDeepSeekText({ event_date: "Thu, 7 Jan - Sat, 30 Jan 2027", event_date_notes: UNREAD }),
    ).toBe(
      "Event date range: Thu, 7 Jan - Sat, 30 Jan 2027\n" +
        "Schedule: Shows: Thu & Fri eve 8pm, Sat mat 2.30pm & eve 8pm",
    );
  });

  it.each([
    ["no notes", { event_date: "Thu, 7 Jan 2027" }],
    ["notes that are no schedule", { event_date: "Thu, 7 Jan 2027", event_date_notes: "7.30pm" }],
    [
      "a schedule without a date in either field",
      { event_date: "Daily", event_date_notes: UNREAD },
    ],
  ])("asks nothing about %s", (_, detail) => {
    expect(detailDeepSeekText(detail)).toBeNull();
  });
});

describe("parseDetailTimeOnly", () => {
  const noDate = { date: null, endDate: null };

  it("takes the time in event_date before the one in the notes", () => {
    expect(
      parseDetailTimeOnly({ event_date: "Sun, 5 Apr 2026, 2pm", event_date_notes: "8pm - 10pm" }),
    ).toEqual({ start: "14:00", end: null, ...noDate });
    expect(
      parseDetailTimeOnly({ event_date: "Daily", event_date_notes: "<p>8pm - 10pm</p>" }),
    ).toEqual({ start: "20:00", end: "22:00", ...noDate });
  });

  it("gives nothing without a time", () => {
    expect(parseDetailTimeOnly({ event_date: "Daily", event_date_notes: null })).toBeNull();
  });
});

const listed = (start_time: string, end_time: string | null, raw_date_text = ""): ScraperEvent => ({
  title: "A show",
  start_time,
  end_time,
  raw_date_text,
  category: ["theatre"],
  is_free: false,
  source: "sistic",
  source_id: "show",
});

describe("applyDetailSchedule", () => {
  const session = { date: "2026-12-25", endDate: null, start: "21:00", end: "23:30" };

  it.each([
    ["moves a run that is on to its next session", "2025-12-04", "2026-12-25T21:00:00+08:00"],
    ["keeps the first day of a run that is not on yet", "2027-01-07", "2027-01-07T21:00:00+08:00"],
  ])("%s", (_, day, start) => {
    const event = listed(`${day}T00:00:00.000Z`, "2027-01-30T00:00:00.000Z");
    applyDetailSchedule(event, session, NOW);
    expect(event).toMatchObject({ start_time: start, end_time: "2027-01-30T23:30:00+08:00" });
  });

  it("ends a night in the small hours on the morning after", () => {
    const event = listed("2027-01-07T00:00:00.000Z", null);
    applyDetailSchedule(event, { ...session, date: null, start: "22:00", end: "02:00" }, NOW);
    expect(event).toMatchObject({
      start_time: "2027-01-07T22:00:00+08:00",
      end_time: "2027-01-08T02:00:00+08:00",
    });
  });

  it("drops the end of a one-day row when only its start has a time", () => {
    const event = listed("2027-01-07T00:00:00.000Z", "2027-01-07T00:00:00.000Z");
    applyDetailSchedule(event, { ...session, date: null, end: null }, NOW);
    expect(event).toMatchObject({ start_time: "2027-01-07T21:00:00+08:00", end_time: null });
  });
});

describe("detailOccurrences", () => {
  const RUN = "Sat, 02 Jan - Sat, 16 Jan 2027";
  const run = listed("2027-01-02T00:00:00.000Z", "2027-01-16T00:00:00.000Z", RUN);
  const bounds = { startDate: "Sat, 02 Jan 2027", endDate: "Sat, 16 Jan 2027" };
  const nights = (detail: Parameters<typeof detailOccurrences>[1]) =>
    detailOccurrences(run, detail, bounds)?.map((o) => `${o.date} ${o.start_time}`);

  it("lists every week of a recurring show", () => {
    expect(nights({ event_date_notes: "<p>Every Saturday : 2PM - 3PM</p>" })).toEqual([
      "2027-01-02 14:00",
      "2027-01-09 14:00",
      "2027-01-16 14:00",
    ]);
  });

  it("is on the days of its date text, not on those of the row", () => {
    const row = listed("2027-01-09T14:00:00+08:00", "2027-01-30T15:00:00+08:00", RUN);
    const detail = { event_date_notes: "<p>Every Saturday : 2PM - 3PM</p>" };
    expect(detailOccurrences(row, detail, bounds)?.map((o) => o.date)).toEqual([
      "2027-01-02",
      "2027-01-09",
      "2027-01-16",
    ]);
  });

  // The date text of these names no day, so the run has the days of the row.
  it.each([
    [
      "to the day its last night starts, not the morning that night ends",
      ["2027-01-02T22:00:00+08:00", "2027-01-17T02:00:00+08:00"],
      ["02", "03", "09", "10", "16"],
    ],
    [
      "to the last day of the listing, which is written as 00:00 UTC",
      ["2027-01-02T22:00:00+08:00", "2027-01-17T00:00:00.000Z"],
      ["02", "03", "09", "10", "16", "17"],
    ],
    [
      "on one day when it has no end, the one it starts on in Singapore",
      ["2027-01-02T07:00:00+08:00", null],
      ["02"],
    ],
  ])("goes on %s", (_, [start, end], days) => {
    const row = listed(start!, end, "Every weekend");
    const detail = { event_date_notes: "<p>Every Saturday &amp; Sunday : 10PM - 2AM</p>" };
    expect(detailOccurrences(row, detail, {})).toEqual(
      days.map((d) => ({ date: `2027-01-${d}`, start_time: "22:00", end_time: "02:00" })),
    );
  });

  it("reads the shows of event_date when there are no notes", () => {
    expect(nights({ event_date: "Fri, 8 Jan - Sat 9 Jan 2027, 8pm" })).toEqual([
      "2027-01-08 20:00",
      "2027-01-09 20:00",
    ]);
  });

  it("has none for a page that names no show, or for no page", () => {
    expect(nights({ event_date_notes: "<p>Doors open one hour before.</p>" })).toBeUndefined();
    expect(nights(null)).toBeUndefined();
  });
});
