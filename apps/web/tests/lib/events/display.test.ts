import { describe, it, expect } from "vitest";
import type { DateView } from "@sg-today/types";
import { isAllDayEvent } from "@/lib/events/classify";
import { formatTime, isNew } from "@/lib/events/display";

describe("formatTime — a midnight placeholder shows the date, not 12:00 am", () => {
  // Maroon 5 rendered "Fri, 12 Feb · 12:00 am". The date is right and worth
  // showing; the time is not — upstream publishes no clock for these shows
  // (verified: the detail page has Date and Location panels, no icon-clock),
  // so SGT midnight is a placeholder meaning "unknown", and printing it as
  // 12:00 am states a start time nobody claimed.
  //
  // Last of the four symptoms tracing back to the fabricated 23:59 ends:
  // clearing them routed these rows out of the all-day branch, which
  // correctly restored the DATE and incorrectly exposed the placeholder.
  const show = (start_time: string) =>
    formatTime(
      { start_time, end_time: null, source: "sportshub", is_recurring: false },
      { locale: "en", now: new Date("2026-09-04T10:00:00+08:00") },
    );

  it("shows the date and omits the midnight time", () => {
    const out = show("2027-02-11T16:00:00+00:00");
    expect(out).toBeTruthy();
    expect(out).toMatch(/12 Feb/);
    expect(out).not.toMatch(/12:00\s*am/i);
    expect(out!.trim().endsWith("·")).toBe(false);
  });

  // On its own day too: without a time, the date is all the line has (#261).
  it.each([
    ["the day before", "2026-12-30T10:00:00+08:00"],
    ["its first day", "2026-12-31T15:00:00+08:00"],
    ["its second day", "2027-01-01T15:00:00+08:00"],
  ])("prints the first day of a two-day visitsg card on %s", (_, now) => {
    const card = {
      source: "visitsg",
      start_time: "2026-12-31T00:00:00+08:00",
      end_time: "2027-01-01T00:00:00+08:00",
      is_recurring: false,
    };
    const line = formatTime(card, { dateFilter: "today", locale: "en", now: new Date(now) });
    expect(line).toBe("Thu, 31 Dec");
  });

  it("still shows a real clock time", () => {
    const out = show("2026-11-25T12:00:00+00:00");
    expect(out).toMatch(/8:00\s*pm/i);
  });
});

// Both helpers decide what a card SAYS from "now". A prerendered page is
// rendered at build time and hydrated hours later, so a card must be able to
// pass the render clock (lib/render-clock.tsx) instead of each helper reading
// the wall clock — otherwise "8:00 pm" in the HTML becomes "Thu, 3 Dec · 8:00 pm"
// in the browser and React discards the server tree.
describe("formatTime / isNew — computed against the caller's clock", () => {
  // 20:00–22:00 SGT on Thu 3 Dec 2026.
  const EVENT = {
    start_time: "2026-12-03T12:00:00+00:00",
    end_time: "2026-12-03T14:00:00+00:00",
    source: "eventbrite",
    is_recurring: false,
  };
  const todayView = (now: Date) => formatTime(EVENT, { dateFilter: "today", locale: "en", now });

  it("drops the date cue for an event on the caller's day", () => {
    const sameDay = new Date("2026-12-03T02:00:00Z"); // 10:00 SGT, Thu
    expect(todayView(sameDay)).toBe("8:00 pm – 10:00 pm");
  });

  it("adds the date cue when the caller's day is another day", () => {
    const dayBefore = new Date("2026-12-02T02:00:00Z"); // 10:00 SGT, Wed
    expect(todayView(dayBefore)).toBe("Thu, 3 Dec · 8:00 pm – 10:00 pm");
  });

  it("isNew is measured from the caller's clock", () => {
    const created = "2026-12-03T00:00:00Z";
    expect(isNew(created, new Date("2026-12-03T11:59:00Z").getTime())).toBe(true);
    expect(isNew(created, new Date("2026-12-03T12:00:00Z").getTime())).toBe(false);
  });
});

/** What a card prints for a row in English at 14:00 SGT on Wednesday 15 April 2026. */
describe("formatTime — the line a card prints", () => {
  const cardTime = (
    row: { start_time: string; end_time?: string | null; source?: string; is_recurring?: boolean },
    { dateFilter, locale = "en" }: { dateFilter?: DateView; locale?: "en" | "zh" } = {},
  ) =>
    formatTime(
      { end_time: null, source: "eventbrite", is_recurring: false, ...row },
      { dateFilter, locale, now: new Date("2026-04-15T14:00:00+08:00") },
    );
  const at = (clock: string, day = "15") => `2026-04-${day}T${clock}:00+08:00`;

  it.each(["esplanade", "natgallery", "sistic"])(
    "nothing for an SGT-midnight row of %s, which runs all day",
    (source) => expect(cardTime({ start_time: at("00:00"), source })).toBeNull(),
  );

  // Midnight here means "time unknown", never 12 am and never "runs all day":
  // Jay Chou and Maroon 5 printed no date and no time on the live site until
  // sportshub left the group above (2026-09-04). visitsg left it with #261.
  it.each(["sportshub", "visitsg", "onepa"])(
    "the date alone for an SGT-midnight row of %s",
    (source) => expect(cardTime({ start_time: at("00:00"), source })).toBe("Wed, 15 Apr"),
  );

  it.each([
    ["no end", null],
    ["an SGT-midnight end, which is only a date", at("00:00", "16")],
    ["an end equal to the start", at("14:00")],
  ])("the start alone with %s", (_, end) =>
    expect(cardTime({ start_time: at("14:00"), end_time: end })).toBe("2:00 pm"),
  );

  it("the start and the end when both are known", () => {
    expect(cardTime({ start_time: at("14:00"), end_time: at("17:00") })).toBe("2:00 pm – 5:00 pm");
  });

  // UTC midnight is a real clock time.
  it("8:00 am for a UTC-midnight start", () => {
    expect(cardTime({ start_time: "2026-04-15T00:00:00Z" })).toBe("8:00 am");
  });

  it("the date too on another day, but not for a row that started days ago", () => {
    expect(cardTime({ start_time: at("14:00", "16") })).toBe("Thu, 16 Apr · 2:00 pm");
    expect(cardTime({ start_time: at("14:00", "10") })).toBe("2:00 pm");
  });

  // "range": a long-running event under the first day of a custom range needs
  // the same cue as under This Weekend (review F5).
  it.each<[DateView, string]>([
    ["today", "2:00 pm"],
    ["weekend", "Wed, 15 Apr · 2:00 pm"],
    ["week", "Wed, 15 Apr · 2:00 pm"],
    ["next-week", "Wed, 15 Apr · 2:00 pm"],
    ["range", "Wed, 15 Apr · 2:00 pm"],
  ])("under the %s filter, for a row of today: %s", (filter, line) =>
    expect(cardTime({ start_time: at("14:00") }, { dateFilter: filter })).toBe(line),
  );

  // Such a row sits under the first day of the view, which is not its start, so
  // a bare time would read as a start on that day.
  it.each(["weekend", "week", "next-week", "range"] as const)(
    "under the %s filter, for a row that started days ago: the date too",
    (filter) =>
      expect(cardTime({ start_time: at("14:00", "10") }, { dateFilter: filter })).toBe(
        "Fri, 10 Apr · 2:00 pm",
      ),
  );

  it("in Chinese: a 24-hour clock and Chinese day names", () => {
    expect(
      cardTime({ start_time: at("14:00", "16"), end_time: at("17:00", "16") }, { locale: "zh" }),
    ).toBe("4月16日周四 · 14:00 – 17:00");
  });

  // The card asks without the row's schedule or series window, so it prints the
  // hours of a row the sections put with the exhibitions.
  it("the opening hours of a daily gbtb attraction, which isAllDayEvent calls all-day", () => {
    const row = {
      source: "gbtb",
      start_time: at("09:00"),
      end_time: at("21:00"),
      is_recurring: true,
      schedule_pattern: { repeatFrequency: "P1D" },
      _parent_start_time: "2026-04-01T09:00:00+08:00",
      _parent_end_time: "2026-06-30T21:00:00+08:00",
    };
    expect(isAllDayEvent(row)).toBe(true);
    expect(cardTime(row)).toBe("9:00 am – 9:00 pm");
  });
});
