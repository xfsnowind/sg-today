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
  extractDaysFromText,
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

// Review of #338: with the colon inside the time no longer a separator, a
// line with a day range and no "Day:" separator is read by the day-and-time
// pattern (dtP), so the range has to survive there.
describe("#332 review: a day range that wraps the whole week", () => {
  beforeEach(() => {
    // Wed 23 Dec 2026, noon SGT.
    vi.useFakeTimers({ now: sgt("2026-12-23T12:00:00"), toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // The range loop stopped before its first day when the range ends on the
  // day before it starts, so "Monday to Sunday" was no day at all, and the
  // line kept only the "Sunday" that dtP matched (next Sunday, 27 Dec).
  it("'Monday to Sunday' is every day, not no day", () => {
    expect(extractDaysFromText("Monday to Sunday")).toEqual([1, 2, 3, 4, 5, 6, 0]);
    expect(extractDaysFromText("Sat - Fri")).toEqual([6, 0, 1, 2, 3, 4, 5]);
  });

  it("'Every Monday to Sunday, 7am to 7.30am' is today, not next Sunday", () => {
    const r = parseRecurringSchedule("<p>Every Monday to Sunday, 7am to 7.30am</p>");
    expect(r).toEqual({ start: "07:00", end: "07:30", date: "2026-12-23", endDate: null });
  });

  it("'Monday to Sunday: 10am - 6pm' is today, not null", () => {
    const r = parseRecurringSchedule("<p>Monday to Sunday: 10am - 6pm</p>");
    expect(r).toEqual({ start: "10:00", end: "18:00", date: "2026-12-23", endDate: null });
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

  // dtP joined day names with "and" or "&" only, so it matched "Sun 10:30AM -
  // 6PM" alone and dated the line next Sunday, 27 Dec. The dot form always
  // went there; before #332 the colon form split inside "10:30" and kept the
  // right days with a start of 30:00.
  it.each([
    "Tue to Sun 10:30AM - 6PM",
    "Tue to Sun 10.30AM - 6PM",
    "Tuesdays to Sundays 10:30AM - 6PM",
    "Tue - Sun 10:30AM - 6PM",
    "Tue – Sun 10.30AM - 6PM",
  ])("'%s' is open today, not only next Sunday", (line) => {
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

  // The split took every day before the colon and gave it the time after the
  // colon, so days named before an earlier time got the later time.
  it.each(["Mon - Fri 9:30AM - 6PM, Sat: 10AM - 2PM", "Mon - Fri 9.30AM - 6PM, Sat: 10AM - 2PM"])(
    "'%s' gives a weekday its own 09:30 - 18:00, not Saturday's 10:00 - 14:00",
    (line) => {
      const r = parseRecurringSchedule(`<p>${line}</p>`);
      expect(r).toEqual({ start: "09:30", end: "18:00", date: "2026-12-23", endDate: null });
    },
  );

  it.each([
    ["Every Saturday 10:00am - 12:00pm (Registration: 9:30am)", "10:00", "12:00"],
    ["Saturdays 7:30pm - 9:30pm, Doors open: 7pm", "19:30", "21:30"],
    ["Sat 8:00PM, Sun: 3PM", "20:00", null],
  ])("'%s' starts at %s, not at the time after the colon", (line, start, end) => {
    const r = parseRecurringSchedule(`<p>${line}</p>`);
    expect(r).toEqual({ start, end, date: "2026-12-26", endDate: null });
  });

  // The day after the colon keeps the colon's time. On Saturday the old split
  // had only Mon - Fri (the range dropped "Sat") and dated the line Monday.
  it("on Saturday, 'Mon - Fri 9:30AM - 6PM, Sat: 10AM - 2PM' is today 10:00 - 14:00", () => {
    vi.setSystemTime(sgt("2026-12-26T09:00:00"));
    const r = parseRecurringSchedule("<p>Mon - Fri 9:30AM - 6PM, Sat: 10AM - 2PM</p>");
    expect(r).toEqual({ start: "10:00", end: "14:00", date: "2026-12-26", endDate: null });
  });

  // Controls: the colon's day gets the colon's time, as before.
  it("on Sunday, 'Sat 8:00PM, Sun: 3PM' is today 15:00", () => {
    vi.setSystemTime(sgt("2026-12-27T09:00:00"));
    const r = parseRecurringSchedule("<p>Sat 8:00PM, Sun: 3PM</p>");
    expect(r).toEqual({ start: "15:00", end: null, date: "2026-12-27", endDate: null });
  });

  it("'Doors 7pm, Saturdays: 8pm' is Saturday 20:00", () => {
    const r = parseRecurringSchedule("<p>Doors 7pm, Saturdays: 8pm</p>");
    expect(r).toEqual({ start: "20:00", end: null, date: "2026-12-26", endDate: null });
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
  // parseGroupedDates split each line at its FIRST colon too. In a grouped
  // block ("27 Dec & 28 Dec: 3pm") a line with no separator ("3 Jan 7:00pm")
  // was cut inside its time: "00pm" read as 12:00, "15pm" as 27:00 (and as no
  // time once an hour past 12 is no time, dropping the session).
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
    ["3 Jan 7.30pm", "19:30"],
    ["3 Jan 7pm", "19:00"],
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
