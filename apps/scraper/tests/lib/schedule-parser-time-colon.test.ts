import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Offline: no Supabase client, no learned rules, no DeepSeek, fetch stubbed.
vi.hoisted(() => {
  vi.stubEnv("EVENTBRITE_API_KEY", "test-api-key");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
});
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null }) }) }),
      }),
    }),
  },
}));
vi.mock("../../src/lib/rules/rule-engine.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rules/rule-engine.js")>()),
  loadRules: vi.fn().mockResolvedValue([]),
  tryRules: vi.fn().mockReturnValue(null),
}));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn().mockResolvedValue(null),
  putCachedDeepSeekDate: vi.fn().mockResolvedValue(undefined),
  hashRawText: (s: string, t: string) => `${s}:${t}`,
  CACHE_TTL_DAYS: 30,
}));
vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  recordDateCall: vi.fn(),
  recordDateCacheHit: vi.fn(),
  recordPriceCall: vi.fn(),
  recordCategoryCall: vi.fn(),
  recordCallDetail: vi.fn(),
  CATEGORY_BATCH_SOURCE: "category-batch",
  getStats: vi.fn(),
  resetStats: vi.fn(),
}));
vi.mock("../../src/lib/occurrences/occurrence-classifier.js", () => ({
  shouldGenerateOccurrences: () => false,
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { parseTimeToHHMM } from "../../src/lib/dates/date-utils.js";
import {
  groupedSessionYear,
  parseGroupedDates,
  parseMultiSessionNotes,
  parseRecurringSchedule,
} from "../../src/lib/dates/schedule-parser.js";
import { extractDateTime, scheduleToISO } from "../../src/lib/dates/date-handler.js";
import { normalizeOverflowTime } from "../../src/lib/handlers/sistic-detail.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import { scrapeEventbrite } from "../../src/sources/eventbrite.js";

// #332: parseRecurringSchedule split a line at its FIRST colon to separate
// "days" from "time". With no "Day:" separator ahead of the time, that colon
// was the one inside the time ("4:15PM"): the day part ended in "4" and the
// time part started "15PM". parseTimeToHHMM read "15PM" as 27:00 and "30AM" as
// 30:00. nparks then wrote 23:00 (clampHHMM), sistic moved the session to
// 03:00 the next day (normalizeOverflowTime) and eventbrite threw RangeError.
const sgt = (wallClock: string) => new Date(`${wallClock}+08:00`);

describe("#332: a weekday line whose first colon is inside the time", () => {
  beforeEach(() => {
    // Tue 22 Dec 2026, noon SGT: the next Saturday is 26 Dec.
    vi.useFakeTimers({ now: sgt("2026-12-22T12:00:00"), toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("parseTimeToHHMM gives no hour past 23", () => {
    expect(parseTimeToHHMM("15PM")).toBe("15:00");
    expect(parseTimeToHHMM("30AM")).toBeNull();
    expect(parseTimeToHHMM("12PM")).toBe("12:00");
    expect(parseTimeToHHMM("12:30AM")).toBe("00:30");
  });

  // Control: with a "Day:" separator before the time the split lands right.
  it("'Saturdays: 4:15PM - 6PM' starts at 16:15", () => {
    const r = parseRecurringSchedule("<p>Saturdays: 4:15PM - 6PM</p>");
    expect(r).toEqual({ start: "16:15", end: "18:00", date: "2026-12-26", endDate: null });
  });

  it("'Saturdays, 4:15PM - 6PM' starts at 16:15", () => {
    const r = parseRecurringSchedule("<p>Saturdays, 4:15PM - 6PM</p>");
    expect(r).toEqual({ start: "16:15", end: "18:00", date: "2026-12-26", endDate: null });
  });

  it("'Saturdays, 07:00PM - 10:00PM' starts at 19:00, not 12:00", () => {
    const r = parseRecurringSchedule("<p>Saturdays, 07:00PM - 10:00PM</p>");
    expect(r).toEqual({ start: "19:00", end: "22:00", date: "2026-12-26", endDate: null });
  });

  it("nparks: 'Saturdays, 08:30AM - 10:30AM' is written at 08:30, not 23:00", async () => {
    const r = await extractDateTime("Saturdays, 08:30AM - 10:30AM", "nparks");
    expect(r?.start).toBe("08:30");
    expect(r?.end).toBe("10:30");
    // nparks writes scheduleToISO's start (nparks.ts:404-418).
    expect(scheduleToISO(r!)?.[0]).toBe("2026-12-26T08:30:00+08:00");
  });

  it("sistic: a 4:15PM session is not moved to 03:00 the next day", () => {
    // enrichWithDetailTimes (sistic.ts:851) hands result.start to normalizeOverflowTime.
    const r = parseRecurringSchedule("<p>Every Saturday 4:15PM - 6PM</p>");
    expect(normalizeOverflowTime(r!.date!, r!.start!)).toEqual({
      date: "2026-12-26",
      time: "16:15",
    });
  });
});

// SISTIC "Seascape" session notes, as tests/lib/occurrence-text-parser.test.ts:75
// carries them (audit 2026-04, Group B). The time was 27:00. The date was the
// weekly reading's next Saturday, 10 Jan, until #426.
describe("#332: SISTIC Seascape notes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("on Sat 10 Jan the next session is 24 Jan at 16:15, not 27:00", () => {
    vi.useFakeTimers({ now: sgt("2026-01-10T12:00:00"), toFake: ["Date"] });
    const notes =
      "<p>Sat, 24 Jan 2026 4:15PM - 6:45PM</p><p>Wed, 25 Feb 2026 10AM - 12.30PM</p><p>Thu, 26 Feb 2026 7PM - 9.30PM</p>";
    const r = parseMultiSessionNotes(notes, "Sat, 24 Jan - Thu, 26 Feb 2026");
    // The end is that of the last session, on 26 Feb.
    expect(r).toMatchObject({ start: "16:15", end: "21:30", date: "2026-01-24" });
  });
});

describe("#332: eventbrite description enrichment", () => {
  const SERIES = {
    id: "colon-1",
    name: "Saturday Morning Sketch Club",
    summary: "Weekly sketching in the park",
    start_date: "2026-12-05",
    start_time: "00:00",
    end_date: "2027-01-30",
    end_time: "00:00",
    is_free: false,
    image: { url: "https://img.evbuc.com/sketch.jpg" },
    ticket_availability: { is_sold_out: false },
  };
  const DESCRIPTION =
    "Saturdays, 10:30AM - 12:30PM at the Botanic Gardens. All materials provided.";

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: sgt("2026-12-22T12:00:00"), toFake: ["Date"] });
    mockFetch.mockImplementation(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        return {
          ok: true,
          json: async () => ({ events: { results: [SERIES], pagination: { continuation: null } } }),
        };
      }
      if (typeof url === "string" && url.includes("/events/colon-1")) {
        return { ok: true, json: async () => ({ description: { text: DESCRIPTION } }) };
      }
      return { ok: false, status: 404 };
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a 'Saturdays, 10:30AM' description does not abort the whole run", async () => {
    await expect(scrapeEventbrite()).resolves.toBeDefined();
    const stored = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]?.[0];
    expect(stored?.start_time).toBe("2026-12-26T02:30:00.000Z"); // Sat 26 Dec 10:30 SGT
  });
});

describe("#332 review: a day range joined by to, - or – before the time", () => {
  beforeEach(() => {
    // Wed 23 Dec 2026, noon SGT.
    vi.useFakeTimers({ now: sgt("2026-12-23T12:00:00"), toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // The days were always read right here, from the text ahead of the colon;
  // only the start was 30:00. The dot form ("Tue to Sun 10.30AM") goes to
  // another pattern and is not part of #332.
  it.each([
    "Tue to Sun 10:30AM - 6PM",
    "Tuesdays to Sundays 10:30AM - 6PM",
    "Tue - Sun 10:30AM - 6PM",
  ])("'%s' is today at 10:30, not 30:00", (line) => {
    const r = parseRecurringSchedule(`<p>${line}</p>`);
    expect(r).toEqual({ start: "10:30", end: "18:00", date: "2026-12-23", endDate: null });
  });

  it("'Mon - Fri 9:30AM - 6PM' is today, not Friday", () => {
    const r = parseRecurringSchedule("<p>Mon - Fri 9:30AM - 6PM</p>");
    expect(r).toEqual({ start: "09:30", end: "18:00", date: "2026-12-23", endDate: null });
  });
});

describe("#332 review: a colon that comes after a time", () => {
  beforeEach(() => {
    // Wed 23 Dec 2026, noon SGT.
    vi.useFakeTimers({ now: sgt("2026-12-23T12:00:00"), toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("'Mon - Fri 9:30AM - 6PM, Sat: 10AM - 2PM' gives a weekday its own 09:30 - 18:00", () => {
    const r = parseRecurringSchedule("<p>Mon - Fri 9:30AM - 6PM, Sat: 10AM - 2PM</p>");
    expect(r).toEqual({ start: "09:30", end: "18:00", date: "2026-12-23", endDate: null });
  });

  it.each([
    ["Every Saturday 10:00am - 12:00pm (Registration: 9:30am)", "10:00", "12:00"],
    ["Saturdays 7:30pm - 9:30pm, Doors open: 7pm", "19:30", "21:30"],
    ["Sat 8:00PM, Sun: 3PM", "20:00", null],
  ])("'%s' starts at %s, not at the time after the colon", (line, start, end) => {
    const r = parseRecurringSchedule(`<p>${line}</p>`);
    expect(r).toEqual({ start, end, date: "2026-12-26", endDate: null });
  });

  // Control: a colon outside a time still splits days from time.
  it("'Doors 7pm, Saturdays: 8pm' is Saturday 20:00", () => {
    const r = parseRecurringSchedule("<p>Doors 7pm, Saturdays: 8pm</p>");
    expect(r).toEqual({ start: "20:00", end: null, date: "2026-12-26", endDate: null });
  });
});

describe("#332 review: a 24-hour time with AM/PM", () => {
  // "13.30PM" was 25:30. As no time at all it took its session out of the notes.
  it.each([
    ["13.30PM", "13:30"],
    ["19:30pm", "19:30"],
    ["12.30PM", "12:30"],
  ])("parseTimeToHHMM reads '%s' as %s", (text, hhmm) => {
    expect(parseTimeToHHMM(text)).toBe(hhmm);
  });

  it("the 13.30PM session keeps its day", () => {
    vi.useFakeTimers({ now: sgt("2026-12-23T12:00:00"), toFake: ["Date"] });
    expect(
      parseMultiSessionNotes("<p>Sat, 26 Dec 2026: 13.30PM</p><p>Sat, 02 Jan 2027: 2PM</p>"),
    ).toMatchObject({ date: "2026-12-26", start: "13:30" });
    vi.useRealTimers();
  });
});

describe("#332 review: minutes past 59", () => {
  // Like an hour past 12 with AM/PM, minutes past 59 are no time: "9:75pm"
  // read as 21:75.
  it("parseTimeToHHMM reads '9:75pm' as no time, not 21:75", () => {
    expect(parseTimeToHHMM("9:75pm")).toBeNull();
    expect(parseTimeToHHMM("10.60am")).toBeNull();
    expect(parseTimeToHHMM("12:59pm")).toBe("12:59");
  });
});

describe("#332: a grouped-date line whose first colon is inside its time", () => {
  // parseGroupedDates splits each line at its first colon too. In a grouped
  // block ("27 Dec & 28 Dec: 3pm") the line "3 Jan 7:00pm" was cut inside its
  // time: "00pm" read as 12:00 and "15pm" as 27:00.
  const yearOf = groupedSessionYear(undefined, "2026-12-22");
  const sessions = (html: string) =>
    parseGroupedDates(html, yearOf).map(({ dateStr, start }) => ({ dateStr, start }));
  const grouped = "<p>27 Dec & 28 Dec: 3pm</p>";
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["3 Jan 7:00pm", "19:00"],
    ["3 Jan 4:15pm", "16:15"],
    ["3 Jan 7:00pm (Note: limited seats)", "19:00"],
    ["3 Jan 7:00pm: Gala night", "19:00"],
  ])("'%s' starts at %s, not 12:00, 27:00 or dropped", (line, start) => {
    expect(sessions(`${grouped}<p>${line}</p>`)).toEqual([
      { dateStr: "2026-12-27", start: "15:00" },
      { dateStr: "2026-12-28", start: "15:00" },
      { dateStr: "2027-01-03", start },
    ]);
  });

  // Controls: a separator colon still splits the line, and a date after the
  // time is not a session date.
  it("'30 Dec & 31 Dec: 7:30pm' is both days at 19:30", () => {
    expect(sessions("<p>30 Dec & 31 Dec: 7:30pm</p>")).toEqual([
      { dateStr: "2026-12-30", start: "19:30" },
      { dateStr: "2026-12-31", start: "19:30" },
    ]);
  });

  it("'10:30pm to 24 Dec' is no session on 24 Dec", () => {
    expect(sessions(`${grouped}<p>10:30pm to 24 Dec</p>`)).toEqual([
      { dateStr: "2026-12-27", start: "15:00" },
      { dateStr: "2026-12-28", start: "15:00" },
    ]);
  });

  it("parseMultiSessionNotes gives the 3 Jan session its 19:00, not 12:00", () => {
    vi.useFakeTimers({ now: sgt("2026-12-29T12:00:00"), toFake: ["Date"] });
    expect(parseMultiSessionNotes(`${grouped}<p>3 Jan 7:00pm</p>`)).toEqual({
      start: "19:00",
      end: null,
      date: "2027-01-03",
      endDate: "2027-01-03",
    });
  });
});

// The weekly and the grouped reading take days and dates from the same text as
// before #332; only the time of a line whose first colon is inside it changes.
// Earlier versions of the fix moved the dates of the lines below. Each date is
// the one the parser gave before the fix.
describe("#332: dates the fix leaves alone", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const at = (now: string) => vi.useFakeTimers({ now: sgt(now), toFake: ["Date"] });

  // Read right before, date and time. "12:00PM" cut at its colon is "00PM",
  // which happens to be noon.
  it.each([
    ["2026-12-25T12:00:00", "Tue - Thu & Sat 7pm", "2026-12-26", "19:00", null],
    ["2026-12-26T12:00:00", "Mon to Fri and Sun 10am - 5pm", "2026-12-27", "10:00", "17:00"],
    [
      "2026-12-22T12:00:00",
      "Mon - Sun: 10am - 10pm (closed on Tuesdays)",
      "2026-12-23",
      "10:00",
      "22:00",
    ],
    [
      "2026-12-23T12:00:00",
      "Thu - Sun, 3 Dec 2026 - 31 Jan 2027, 12:00PM - 8:00PM",
      "2026-12-24",
      "12:00",
      "20:00",
    ],
  ])("at %s '%s' is still %s %s - %s", (now, line, date, start, end) => {
    at(now);
    expect(parseMultiSessionNotes(`<p>${line}</p>`)).toEqual({ start, end, date, endDate: null });
  });

  // The date was right, the time was 30:00 or 42:00.
  it.each([
    ["2026-12-21T12:00:00", "Mon-Fri 9:30AM - 6PM", "2026-12-21", "09:30"],
    ["2026-12-22T12:00:00", "Tue-Sun 10:30AM - 6PM", "2026-12-22", "10:30"],
    ["2026-12-27T12:00:00", "Mon, Wed & Fri 7:30pm - 9pm", "2026-12-28", "19:30"],
    ["2026-12-21T12:00:00", "Mon/Wed/Fri 7:30pm", "2026-12-21", "19:30"],
    [
      "2026-12-21T12:00:00",
      "01 Jan 2026 - 31 Dec 2026, Mon-Fri 6:30pm-9:30pm",
      "2026-12-21",
      "18:30",
    ],
    [
      "2026-12-23T12:00:00",
      "Mon - Fri, 1 Dec 2026 - 30 Jan 2027, 9:30AM - 5PM",
      "2026-12-23",
      "09:30",
    ],
    ["2026-12-23T12:00:00", "Sat & Sun, 5 Dec - 31 Jan, 10:30AM - 6PM", "2026-12-26", "10:30"],
    ["2026-12-22T12:00:00", "Saturdays, 5 Dec - 30 Jan, 10:30am", "2026-12-26", "10:30"],
    ["2026-12-22T12:00:00", "Every Sat, 9 Jan onwards 10:30am", "2026-12-26", "10:30"],
  ])("at %s '%s' keeps its date %s and starts at %s", (now, line, date, start) => {
    at(now);
    expect(parseRecurringSchedule(`<p>${line}</p>`)).toMatchObject({ date, start });
  });

  it.each([
    "7:30pm every Friday (Doors: 7pm)",
    "Workshop runs 10:30am - 12:30pm, bring your friends! Registration: 10am",
  ])("'%s' is still no weekly schedule", (line) => {
    at("2026-12-22T12:00:00");
    expect(parseRecurringSchedule(`<p>${line}</p>`)).toBeNull();
  });

  it.each(["Booking closes 20 Jan, 5pm", "Tickets on sale from 30 Dec 10am"])(
    "a grouped block still skips '%s'",
    (line) => {
      at("2026-12-23T12:00:00");
      expect(parseMultiSessionNotes(`<p>27 Jan & 28 Jan: 7.30pm</p><p>${line}</p>`)).toMatchObject({
        date: "2027-01-27",
        start: "19:30",
      });
    },
  );
});

describe("#332: notes with dates keep the date they had", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Every line here was read with the right date before the fix, most of them
  // with the right time too, and an earlier version of the fix moved it.
  it.each([
    [
      "2027-01-20",
      "<p>Sat, 23 Jan 2027 7:30PM - 9:30PM</p><p>The museum is closed on Mondays</p>",
      "2027-01-23",
      "19:30",
    ],
    [
      "2027-01-20",
      "<p>Sat, 23 Jan 2027 4:15PM</p><p>Sun, 31 Jan 2027: 3PM</p>",
      "2027-01-23",
      "16:15",
    ],
    [
      "2027-01-20",
      "<p>Sat, 23 Jan 2027 4:15PM</p><p>Every Sunday 3:30PM</p>",
      "2027-01-23",
      "16:15",
    ],
    [
      "2026-07-22",
      "<p>Sat, 01 Aug 2026:10AM</p><p>Sun, 09 Aug 2026: 2PM</p>",
      "2026-08-01",
      "10:00",
    ],
    [
      "2026-12-23",
      "<p>Sat, 26 Dec 2026: 15PM</p><p>Sat, 02 Jan 2027: 2PM</p>",
      "2026-12-26",
      "15:00",
    ],
    [
      "2026-12-23",
      "<p>Sat, 5 Dec 2026 10AM - Sun, 31 Jan 2027 7PM</p><p>Closed on Mondays</p>",
      "2026-12-23",
      "10:00",
    ],
    [
      "2026-02-10",
      "<p>Mon, 5 Jan 2026 7pm - 9pm, then Mondays 7pm - 9pm</p>",
      "2026-02-16",
      "19:00",
    ],
    [
      "2026-02-10",
      "<p>Sat, 24 Jan 2026 10am - 6pm daily, closed on Mondays</p>",
      "2026-02-10",
      "10:00",
    ],
    [
      "2026-12-23",
      "<p>Sat, 02 Jan 2027 12:00PM</p><p>Sat, 26 Dec 2026 12:00PM</p>",
      "2026-12-26",
      "12:00",
    ],
    ["2026-12-23", "<p>27 Dec & 28 Dec: 1200pm</p>", "2026-12-27", "12:00"],
  ])("on %s '%s' is %s at %s", (today, notes, date, start) => {
    vi.useFakeTimers({ now: sgt(`${today}T12:00:00`), toFake: ["Date"] });
    expect(parseMultiSessionNotes(notes)).toMatchObject({ date, start });
  });

  // eventbrite asks the weekly reading first and holds the date to the API's:
  // a description left over from an earlier run must not bring its date along.
  it("the weekly reading of a dated line in the past gives no past date", () => {
    vi.useFakeTimers({ now: sgt("2027-01-20T12:00:00"), toFake: ["Date"] });
    expect(parseRecurringSchedule("<p>Sat, 28 Nov 2026 7:00PM - 9:00PM</p>")).toEqual({
      start: "19:00",
      end: "21:00",
      date: "2027-01-23",
      endDate: null,
    });
  });
});

describe("#332: a number and a colon before an hour", () => {
  beforeEach(() => {
    // Wed 23 Dec 2026, noon SGT.
    vi.useFakeTimers({ now: sgt("2026-12-23T12:00:00"), toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // "1:10am" is a time of its own or a number and "10am". Only 01 to 12 leave
  // that open.
  it.each([
    ["Saturdays, Session 1:09am - 11am", "09:00", "11:00"],
    ["Saturdays, Session #1:10am - 12pm", "10:00", "12:00"],
    ["Saturdays, Sessions 1 & 2:10am - 12pm", "10:00", "12:00"],
    ["Saturdays, Levels 1 to 2:10am - 12pm", "10:00", "12:00"],
    ["Saturdays, Junior 1:10am - 12pm", "10:00", "12:00"],
    ["Saturdays, Sunbirds 2:10am - 5pm", "10:00", "17:00"],
    ["Sat, Dec 26:10am - 5pm", "10:00", "17:00"],
    ["Sat, December 6:10am - 5pm", "10:00", "17:00"],
    ["Sat 26.12:10am - 5pm", "10:00", "17:00"],
    ["Sat 26:10am - 5pm", "10:00", "17:00"],
    ["Sat 19:10am - 5pm", "10:00", "17:00"],
    ["Saturdays, Session 1:10am - 12pm", "10:00", "12:00"],
    ["Every Sat, Session 2:12pm - 2pm", "12:00", "14:00"],
    ["Sat 26/12:10am - 5pm", "10:00", "17:00"],
  ])("'%s' has a label before the colon and starts at %s", (line, start, end) => {
    expect(parseRecurringSchedule(`<p>${line}</p>`)).toEqual({
      start,
      end,
      date: "2026-12-26",
      endDate: null,
    });
  });

  it.each([
    ["Saturdays, Session 1:15pm - 3pm", "13:15"],
    ["Saturdays 4:10PM - 6PM", "16:10"],
    ["Saturdays, 4:10PM - 6PM", "16:10"],
    ["Every Saturday from 7:10pm", "19:10"],
    ["Sat, 26 Dec 2026 7:12pm", "19:12"],
    ["Sat, 26 Dec 7:10pm", "19:10"],
    ["Sat, 26 December, 7:05pm", "19:05"],
    ["Saturdays - 7:10pm", "19:10"],
    ["Saturdays (7:10pm)", "19:10"],
    ["Saturdays at Studio A, 7:10pm", "19:10"],
    ["Saturdays 7:00pm", "19:00"],
  ])("'%s' has one time and starts at %s", (line, start) => {
    expect(parseRecurringSchedule(`<p>${line}</p>`)).toMatchObject({ start, date: "2026-12-26" });
  });
});

describe("#332: a range whose start has no colon", () => {
  beforeEach(() => {
    // Wed 23 Dec 2026, noon SGT.
    vi.useFakeTimers({ now: sgt("2026-12-23T12:00:00"), toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Read from the first colon, "30pm" became 42:00.
  it.each([
    ["Saturdays 10am - 12:30pm", "2026-12-26", "10:00", "12:30"],
    ["Saturdays 10am to 12:10pm", "2026-12-26", "10:00", "12:10"],
    ["Sat & Sun, 7pm - 9:30pm", "2026-12-26", "19:00", "21:30"],
    ["Mon - Fri 10am - 6:00pm", "2026-12-23", "10:00", "18:00"],
    ["Saturdays 9.45am – 11:15am", "2026-12-26", "09:45", "11:15"],
  ])("'%s' starts on %s at %s and ends at %s", (line, date, start, end) => {
    expect(parseRecurringSchedule(`<p>${line}</p>`)).toMatchObject({ date, start, end });
  });
});

// Reading a range from its start gave these lines a weekly time they did not
// have before, and with it the wrong date or the wrong start.
describe("#332 review: a second time that does not end a range with its own am or pm", () => {
  beforeEach(() => {
    // Wed 23 Dec 2026, noon SGT.
    vi.useFakeTimers({ now: sgt("2026-12-23T12:00:00"), toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["Sat, 16 Jan 2027, 10am - 12:00 noon", "2027-01-16", "10:00"],
    ["Sat, 16 Jan 2027 7pm - 9:30", "2027-01-16", "19:00"],
    ["Fri, 15 Jan 2027, 10pm - 12:00 midnight", "2027-01-15", "22:00"],
    ["Sat, 16 Jan 2027 10am - 12:30 p.m.", "2027-01-16", "10:00"],
  ])("'%s' keeps its date %s", (line, date, start) => {
    expect(parseMultiSessionNotes(`<p>${line}</p>`)).toMatchObject({ date, start });
  });

  it.each([
    ["Saturdays 10am - 5pm, 12:00 noon lunch break", "10:00"],
    ["Saturdays 10am, 2pm & 4:30", "10:00"],
    ["Saturdays, registration 11am, 12:00pm start", "12:00"],
    ["Saturdays, doors open 11am, 12:00pm", "12:00"],
  ])("'%s' starts at %s", (line, start) => {
    expect(parseRecurringSchedule(`<p>${line}</p>`)).toMatchObject({ date: "2026-12-26", start });
  });
});

describe("#332: a time with no separator", () => {
  it.each([
    ["730pm", "19:30"],
    ["1030am", "10:30"],
    ["1200pm", "12:00"],
    ["1130AM - 1pm", "11:30"],
    ["Sat, 01 Aug 2026:10AM", "10:00"],
  ])("parseTimeToHHMM reads '%s' as %s", (text, hhmm) => {
    expect(parseTimeToHHMM(text)).toBe(hhmm);
  });

  it("'Saturdays: 730pm' keeps its Saturday next to a Sunday line", () => {
    vi.useFakeTimers({ now: sgt("2026-12-23T12:00:00"), toFake: ["Date"] });
    expect(
      parseRecurringSchedule("<p>Saturdays: 730pm - 930pm</p><p>Sundays: 3pm - 5pm</p>"),
    ).toMatchObject({ date: "2026-12-26", start: "19:30" });
    vi.useRealTimers();
  });
});
