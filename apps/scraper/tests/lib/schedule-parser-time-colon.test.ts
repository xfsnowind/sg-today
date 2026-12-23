import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Offline: no Supabase client, no learned rules, no DeepSeek, fetch stubbed.
vi.hoisted(() => {
  vi.stubEnv("EVENTBRITE_API_KEY", "test-api-key");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
});
vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ single: () => Promise.resolve({ data: null }) }) }),
      }),
    }),
  },
}));
vi.mock("../../src/lib/rule-engine.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/rule-engine.js")>()),
  loadRules: vi.fn().mockResolvedValue([]),
  tryRules: vi.fn().mockReturnValue(null),
}));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn().mockResolvedValue(null),
  putCachedDeepSeekDate: vi.fn().mockResolvedValue(undefined),
  hashRawText: (s: string, t: string) => `${s}:${t}`,
  CACHE_TTL_DAYS: 30,
}));
vi.mock("../../src/lib/deepseek-stats.js", () => ({
  recordDateCall: vi.fn(),
  recordDateCacheHit: vi.fn(),
  recordPriceCall: vi.fn(),
  recordCategoryCall: vi.fn(),
  recordCallDetail: vi.fn(),
  CATEGORY_BATCH_SOURCE: "category-batch",
  getStats: vi.fn(),
  resetStats: vi.fn(),
}));
vi.mock("../../src/lib/occurrence-classifier.js", () => ({
  shouldGenerateOccurrences: () => false,
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { parseTimeToHHMM } from "../../src/lib/date-utils.js";
import {
  groupedSessionYear,
  parseGroupedDates,
  parseMultiSessionNotes,
  parseRecurringSchedule,
} from "../../src/lib/schedule-parser.js";
import { extractDateTime, scheduleToISO } from "../../src/lib/date-handler.js";
import { normalizeOverflowTime } from "../../src/sources/sistic.js";
import { upsertEvents } from "../../src/lib/upsert.js";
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

  it("parseTimeToHHMM reads an hour past 12 with AM/PM as no time, not 27:00 or 30:00", () => {
    expect(parseTimeToHHMM("15PM")).toBeNull();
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
// carries them (audit 2026-04, Group B). One dated line per session, no ":"
// after the year, so they take the explicit-date reading, as
// "Fri, 10 Apr 2026 11AM - 12.30PM" does. The colon split read "Sat" as
// "every Saturday" and "15PM" as the start.
describe("#332: SISTIC Seascape notes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("on Sat 10 Jan the next session is Sat 24 Jan 16:15, not today at 27:00", () => {
    vi.useFakeTimers({ now: sgt("2026-01-10T12:00:00"), toFake: ["Date"] });
    const notes =
      "<p>Sat, 24 Jan 2026 4:15PM - 6:45PM</p><p>Wed, 25 Feb 2026 10AM - 12.30PM</p><p>Thu, 26 Feb 2026 7PM - 9.30PM</p><p>Wed, 18 Mar 2026 10AM - 12.30PM</p><p>Thu, 26 Mar 2026 7PM - 9.30PM</p><p>Thu, 02 Apr 2026 7PM - 9.30PM</p><p>Sat, 18 Apr 2026 4:15PM - 6:45PM</p><p>Sun, 26 Apr 2026 2.30PM - 5PM</p><p>Fri, 01 May 2026 2PM - 4.30PM</p>";
    const r = parseMultiSessionNotes(notes, "Sat, 24 Jan - Fri, 01 May 2026");
    expect(r).toEqual({ start: "16:15", end: "18:45", date: "2026-01-24", endDate: "2026-05-01" });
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

describe("#332: notes that are dated line by line", () => {
  beforeEach(() => {
    // Wed 20 Jan 2027, noon SGT.
    vi.useFakeTimers({ now: sgt("2027-01-20T12:00:00"), toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("'closed on Mondays' beside a dated session does not make it a daily schedule from today", () => {
    expect(
      parseMultiSessionNotes(
        "<p>Sat, 23 Jan 2027 7:30PM - 9:30PM</p><p>The museum is closed on Mondays</p>",
      ),
    ).toMatchObject({ date: "2027-01-23", start: "19:30", end: "21:30" });
  });

  // With any other line that has a time, the weekly reading stays: its next
  // Saturday is this session, at the written time.
  it.each(["Sun, 31 Jan 2027: 3PM", "Every Sunday 3:30PM"])(
    "'Sat, 23 Jan 2027 4:15PM' next to '%s' stays on 23 Jan",
    (other) => {
      expect(parseMultiSessionNotes(`<p>Sat, 23 Jan 2027 4:15PM</p><p>${other}</p>`)).toMatchObject(
        { date: "2027-01-23", start: "16:15" },
      );
    },
  );

  // eventbrite asks the weekly reading first and holds the date to the API's:
  // a description left over from an earlier run must not bring its date along.
  it("the weekly reading of a dated line in the past gives no past date", () => {
    expect(parseRecurringSchedule("<p>Sat, 28 Nov 2026 7:00PM - 9:00PM</p>")).toEqual({
      start: "19:00",
      end: "21:00",
      date: "2027-01-23",
      endDate: null,
    });
  });
});
