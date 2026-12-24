import { describe, it, expect } from "vitest";
import type { DateView } from "@sg-today/types";
import {
  ALL_DAY_SOURCES,
  NO_TIME_SOURCES,
  isSGTMidnight,
  isAllDayEvent,
  formatTime,
  isNew,
} from "@/lib/event-utils";

describe("NO_TIME_SOURCES", () => {
  it("contains all expected sources", () => {
    const expected = [
      "esplanade",
      "natgallery",
      "sportshub",
      "visitsg",
      "mandai",
      "sentosa",
      "heritage-museum",
    ];
    for (const source of expected) {
      expect(NO_TIME_SOURCES.has(source)).toBe(true);
    }
  });

  it("contains heritage-museum (ongoing exhibitions, no start time) but not heritage-fest (real dated sessions)", () => {
    expect(NO_TIME_SOURCES.has("heritage-museum")).toBe(true);
    expect(NO_TIME_SOURCES.has("heritage-fest")).toBe(false);
  });

  it("has exactly 7 sources", () => {
    expect(NO_TIME_SOURCES.size).toBe(7);
  });

  it("contains sentosa (JSS startDate/endDate is an unreliable feature-window, not the real session time)", () => {
    // 2026-06-17: the APIM endpoint went 500/null, so the scraper fell back to
    // the page __JSS_STATE__. Cross-checking JSS startDate against the detail
    // prose showed the structured field never matches the real session: K-POP's
    // JSS says 10:00Z (=18:00 SGT) but the prose says 8:30pm; Coastes says
    // 02:00Z (=10:00 SGT) but the flyer says 10:30am; Street Entertainment is a
    // multi-month 1 Apr→27 Jun operating window, not a time. Like STB's
    // feature-window trap — treat sentosa as a no-time / all-day source.
    expect(NO_TIME_SOURCES.has("sentosa")).toBe(true);
  });

  it("does not contain onepa (carousel API gives real hours, multi-day rows are courses not exhibitions)", () => {
    // 2026-06-05: OnePA list API distribution shows 94% of upcoming rows have
    // span < 2 days and start hours are concrete (e.g. 09:00 yoga, 18:00
    // basketball training). The few multi-day rows are course/league enrolment
    // windows, not all-day attractions — keep them in time-of-day buckets.
    expect(NO_TIME_SOURCES.has("onepa")).toBe(false);
  });

  it("does not contain unknown sources", () => {
    expect(NO_TIME_SOURCES.has("eventbrite")).toBe(false);
    expect(NO_TIME_SOURCES.has("sistic")).toBe(false);
    expect(NO_TIME_SOURCES.has("meetup")).toBe(false);
    expect(NO_TIME_SOURCES.has("")).toBe(false);
  });
});

describe("isSGTMidnight", () => {
  describe("returns true for SGT midnight", () => {
    it("explicit +08:00 offset at 00:00 (NatGallery placeholder shape)", () => {
      // 2025-04-02T00:00:00.000+08:00 — the exact shape NatGallery JSON-LD uses
      expect(isSGTMidnight("2025-04-02T00:00:00.000+08:00")).toBe(true);
    });

    it("16:00 UTC = 00:00 SGT next day", () => {
      expect(isSGTMidnight("2026-04-12T16:00:00Z")).toBe(true);
    });

    it("date-only string (parsed as UTC midnight = 08:00 SGT) is NOT SGT midnight", () => {
      // 2026-04-13 = 2026-04-13T00:00:00Z = 2026-04-13T08:00:00 SGT
      expect(isSGTMidnight("2026-04-13")).toBe(false);
    });
  });

  describe("returns false for non-midnight SGT", () => {
    it("UTC midnight is 08:00 SGT", () => {
      expect(isSGTMidnight("2026-04-13T00:00:00Z")).toBe(false);
    });

    it("noon UTC is 20:00 SGT", () => {
      expect(isSGTMidnight("2026-04-13T12:00:00Z")).toBe(false);
    });

    it("01:00 SGT", () => {
      expect(isSGTMidnight("2026-04-13T01:00:00+08:00")).toBe(false);
    });

    it("23:59 SGT", () => {
      expect(isSGTMidnight("2026-04-13T23:59:00+08:00")).toBe(false);
    });

    it("11:33 SGT (OUTBOUND placeholder shape)", () => {
      expect(isSGTMidnight("2025-05-26T11:33:00.000+08:00")).toBe(false);
    });

    it("00:01 SGT (one minute past midnight)", () => {
      expect(isSGTMidnight("2026-04-13T00:01:00+08:00")).toBe(false);
    });
  });

  describe("equivalent representations of the same SGT instant", () => {
    it("0000 SGT == 1600 UTC previous day == 1100 EST same day", () => {
      // All three represent 2026-04-13T00:00 SGT
      expect(isSGTMidnight("2026-04-13T00:00:00+08:00")).toBe(true);
      expect(isSGTMidnight("2026-04-12T16:00:00Z")).toBe(true);
      expect(isSGTMidnight("2026-04-12T11:00:00-05:00")).toBe(true);
    });
  });

  describe("edge cases", () => {
    it("returns false for null/undefined/empty", () => {
      expect(isSGTMidnight(null)).toBe(false);
      expect(isSGTMidnight(undefined)).toBe(false);
      expect(isSGTMidnight("")).toBe(false);
    });

    it("returns false for malformed strings", () => {
      expect(isSGTMidnight("not-a-date")).toBe(false);
    });

    it("non-zero seconds at SGT midnight is NOT midnight (we require :00:00)", () => {
      expect(isSGTMidnight("2026-04-13T00:00:30+08:00")).toBe(false);
    });

    it("year boundary SGT midnight", () => {
      expect(isSGTMidnight("2026-01-01T00:00:00+08:00")).toBe(true);
    });

    it("leap-year SGT midnight", () => {
      expect(isSGTMidnight("2024-02-29T00:00:00+08:00")).toBe(true);
    });
  });
});

describe("isAllDayEvent", () => {
  // GBTB daily long-runners (Botero / David Hockney / Disney Garden of
  // Wonder) — open every day for months with real opening hours. They are
  // exhibitions, not time-bucket events, but gbtb can't join
  // NO_TIME_SOURCES wholesale: it also lists genuinely timed one-offs
  // (concerts) and evening-only shows (Borealis).
  describe("gbtb daily long-runners", () => {
    const boteroOccurrence = {
      // getEvents expands recurring rows per-day: start/end are the DAY's
      // session, the series window lives in _parent_*.
      start_time: "2026-07-11T10:00:00+08:00",
      end_time: "2026-07-11T19:00:00+08:00",
      source: "gbtb",
      is_recurring: true,
      schedule_pattern: { repeatFrequency: "P1D" as const },
      _parent_start_time: "2026-04-26T10:00:00+08:00",
      _parent_end_time: "2026-08-31T19:00:00+08:00",
    };

    it("treats a P1D multi-month gbtb run as an exhibition", () => {
      expect(isAllDayEvent(boteroOccurrence)).toBe(true);
    });

    it("treats a pattern-less recurring multi-month gbtb run as an exhibition (flower shows)", () => {
      // Date-range-only prose ("Mon, 8 Jun 2026 - Sun, 14 Mar 2027") yields
      // no schedule_pattern; gbtb generates daily occurrences for these, so
      // the absence of a weekly byDay means "open every day".
      expect(isAllDayEvent({ ...boteroOccurrence, schedule_pattern: null })).toBe(true);
    });

    it("keeps gbtb weekly evening shows (Borealis) in their time bucket", () => {
      expect(
        isAllDayEvent({
          ...boteroOccurrence,
          start_time: "2026-07-11T20:00:00+08:00",
          end_time: "2026-07-11T20:30:00+08:00",
          schedule_pattern: { repeatFrequency: "P1W" },
        }),
      ).toBe(false);
    });

    it("keeps gbtb one-off timed events (concerts) in their time bucket", () => {
      expect(
        isAllDayEvent({
          start_time: "2026-05-27T15:00:00+08:00",
          end_time: "2026-05-27T16:30:00+08:00",
          source: "gbtb",
          is_recurring: false,
          schedule_pattern: null,
        }),
      ).toBe(false);
    });

    it("requires a multi-day window — a short P1D run stays in the grid", () => {
      expect(
        isAllDayEvent({
          ...boteroOccurrence,
          _parent_start_time: "2026-07-11T10:00:00+08:00",
          _parent_end_time: "2026-07-12T19:00:00+08:00",
        }),
      ).toBe(false);
    });
  });

  it("returns true for SGT midnight start from a NO_TIME_SOURCES source", () => {
    expect(
      isAllDayEvent({
        start_time: "2026-04-15T00:00:00+08:00",
        end_time: null,
        source: "natgallery",
      }),
    ).toBe(true);
  });

  it("returns true for NO_TIME_SOURCES event with null end_time + placeholder morning hour", () => {
    // NatGallery JSON-LD stamps 08:00 SGT as a placeholder for "open during museum hours"
    expect(
      isAllDayEvent({
        start_time: "2025-07-18T08:00:00+08:00",
        end_time: null,
        source: "natgallery",
      }),
    ).toBe(true);
  });

  it("returns false for sistic recurring show at 20:00 SGT with null end_time (Les Misérables shape)", () => {
    // Recurring SISTIC tour: occurrence rows have real start_time but parent end_time
    // SGT-converts to midnight, which `extractSGTTime` strips to null. The 20:00
    // start hour proves it's a real show, not a placeholder — keep it in evening bucket.
    expect(
      isAllDayEvent({
        start_time: "2026-04-30T20:00:00+08:00",
        end_time: null,
        source: "sistic",
        is_recurring: true,
      }),
    ).toBe(false);
  });

  it("returns false for sportshub stadium concert at 20:00 SGT with null end_time", () => {
    // SportsHub Kallang concerts (e.g. MY CHEMICAL ROMANCE) start at 8pm; same null
    // end_time pattern. Must stay in After Dark bucket.
    expect(
      isAllDayEvent({
        start_time: "2026-11-11T20:00:00+08:00",
        end_time: null,
        source: "sportshub",
      }),
    ).toBe(false);
  });

  it("returns false for a morning session of a series with null end_time", () => {
    // A placeholder hour stands on the row of an exhibition. A series has the
    // clock of each session.
    expect(
      isAllDayEvent({
        start_time: "2027-03-05T09:30:00+08:00",
        end_time: null,
        source: "sistic",
        is_recurring: true,
      }),
    ).toBe(false);
  });

  it("returns true for esplanade morning placeholder at 09:00 SGT with null end_time", () => {
    // Esplanade occasionally stamps 9am as a placeholder; below threshold = still all-day.
    expect(
      isAllDayEvent({
        start_time: "2026-05-10T09:00:00+08:00",
        end_time: null,
        source: "esplanade",
      }),
    ).toBe(true);
  });

  it("returns true for visitsg multi-day exhibition stamped at 08:00 SGT (Tchang/Peacock pattern)", () => {
    expect(
      isAllDayEvent({
        start_time: "2025-10-31T00:00:00Z", // 08:00 SGT
        end_time: "2026-08-30T00:00:00Z",
        source: "visitsg",
      }),
    ).toBe(true);
  });

  it("returns true for sportshub 3-day championship at 08:00 SGT", () => {
    expect(
      isAllDayEvent({
        start_time: "2026-05-01T00:00:00Z",
        end_time: "2026-05-04T00:00:00Z",
        source: "sportshub",
      }),
    ).toBe(true);
  });

  it("returns false for natgallery same-day workshop at 11:00 (real time)", () => {
    expect(
      isAllDayEvent({
        start_time: "2026-03-21T11:00:00+08:00",
        end_time: "2026-03-21T13:00:00+08:00",
        source: "natgallery",
      }),
    ).toBe(false);
  });

  it("returns false for recurring natgallery guided tour even with multi-day span", () => {
    // is_recurring=true means occurrence rows carry real times; don't strip the time
    expect(
      isAllDayEvent({
        start_time: "2026-04-30T15:30:00+08:00",
        end_time: "2027-04-25T15:30:00+08:00",
        source: "natgallery",
        is_recurring: true,
      }),
    ).toBe(false);
  });

  it("returns false for sources outside NO_TIME_SOURCES (eventbrite, meetup)", () => {
    expect(
      isAllDayEvent({
        start_time: "2026-04-15T00:00:00+08:00",
        end_time: null,
        source: "eventbrite",
      }),
    ).toBe(false);
  });

  it("returns false for sportshub single-day SGT-midnight concert (G.E.M. shape)", () => {
    // sportshub listing cards sometimes carry only a date (no time), so the
    // scraper falls back to SGT midnight. A single-day midnight sportshub
    // row is enrichment-failure, not a real all-day attraction — keep it
    // out of /exhibitions so the user sees it in the time bucket where the
    // page's "Ended" badge / lifecycle will surface the broken time later.
    // Multi-day sportshub (Dragon Boat, tournaments) still flows through
    // the multi-day-span branch below and stays as an exhibition.
    expect(
      isAllDayEvent({
        start_time: "2026-05-23T16:00:00+00:00", // SGT 24 May 00:00
        end_time: "2026-05-23T16:00:00+00:00", // same instant — span 0
        source: "sportshub",
        is_recurring: false,
      }),
    ).toBe(false);
  });

  it("returns true for sistic SGT-midnight events (legacy convention)", () => {
    expect(
      isAllDayEvent({
        start_time: "2026-04-15T00:00:00+08:00",
        end_time: null,
        source: "sistic",
      }),
    ).toBe(true);
  });

  it("returns false for same-day NO_TIME_SOURCES event with concrete times (1-day span)", () => {
    // Span < 2 days, end_time present, not SGT midnight → has real times
    expect(
      isAllDayEvent({
        start_time: "2026-04-29T18:30:00+08:00",
        end_time: "2026-04-29T19:30:00+08:00",
        source: "onepa",
      }),
    ).toBe(false);
  });

  it("returns false for multi-day OnePA course (training academy / weekly class)", () => {
    // OnePA TE Football Academy: April → June enrolment window with daily 8am
    // training. Before 2026-06-05, multi-day OnePA rows were swept into
    // /exhibitions; they're courses, not attractions — show them in time-of-day
    // buckets so visitors see the concrete start hour.
    expect(
      isAllDayEvent({
        start_time: "2026-04-04T08:00:00+08:00",
        end_time: "2026-06-06T09:30:00+08:00",
        source: "onepa",
      }),
    ).toBe(false);
  });

  it("returns false for OnePA event with morning placeholder hour + null end_time", () => {
    // Even when end_time is null + start hour is below the placeholder
    // threshold, OnePA rows should not be classified as all-day exhibitions.
    expect(
      isAllDayEvent({
        start_time: "2026-06-10T09:00:00+08:00",
        end_time: null,
        source: "onepa",
      }),
    ).toBe(false);
  });
});

describe("isAllDayEvent — a sportshub concert at SGT midnight is not all-day", () => {
  // Reported from the live site: Jay Chou and Maroon 5 showed NO date and NO
  // time at all, while every neighbouring card showed "Wed, 25 Nov · 8:00 pm".
  //
  // Both sit at SGT midnight because upstream publishes no time for them
  // (verified 2026-09-04: the Maroon 5 detail page has a Date and a Location
  // panel and no `icon-clock` at all). Midnight there means "time unknown",
  // NOT "runs all day" — and `getEventTimeDisplay` returns null for an all-day
  // event, so the DATE disappeared with the time. The date is known and useful.
  //
  // This shape only became common when the fabricated 23:59 end times were
  // cleared: `end_time: null` at SGT midnight is exactly the branch the
  // existing comment routes to "exhibition".
  const base = {
    source: "sportshub",
    is_recurring: false,
    schedule_pattern: null,
  };

  it("single-day concert at SGT midnight with no end_time", () => {
    expect(
      isAllDayEvent({
        ...base,
        start_time: "2027-02-11T16:00:00+00:00", // 2027-02-12 00:00 SGT
        end_time: null,
      }),
    ).toBe(false);
  });

  it("still treats a genuine multi-day sportshub run as all-day", () => {
    // PGL Major / Tennis Open: midnight start AND a multi-day span.
    expect(
      isAllDayEvent({
        ...base,
        start_time: "2026-12-09T16:00:00+00:00",
        end_time: "2026-12-12T16:00:00+00:00",
      }),
    ).toBe(true);
  });

  it("leaves other no-time sources untouched", () => {
    // sistic midnight rows keep their existing treatment — this narrows the
    // change to sportshub only.
    expect(
      isAllDayEvent({
        ...base,
        source: "sistic",
        start_time: "2027-02-11T16:00:00+00:00",
        end_time: null,
      }),
    ).toBe(true);
  });
});

describe("ALL_DAY_SOURCES", () => {
  // /exhibitions reads only these sources from the database, so a row from
  // any other source must never be all-day, whatever its shape.
  const allDayShapes = [
    // multi-day exhibition at SGT midnight
    { start_time: "2026-04-24T16:00:00Z", end_time: "2026-05-31T16:00:00Z" },
    // permanent display with no end
    { start_time: "2026-04-24T16:00:00Z", end_time: null },
    // daily multi-month recurring run
    {
      start_time: "2026-07-11T10:00:00+08:00",
      end_time: "2026-07-11T19:00:00+08:00",
      is_recurring: true,
      schedule_pattern: null,
      _parent_start_time: "2026-04-26T10:00:00+08:00",
      _parent_end_time: "2026-08-31T19:00:00+08:00",
    },
  ];

  it("holds every source a shape can be all-day for", () => {
    for (const source of ["natgallery", "sistic", "gbtb", "mandai"]) {
      expect(ALL_DAY_SOURCES).toContain(source);
      expect(allDayShapes.some((shape) => isAllDayEvent({ ...shape, source }))).toBe(true);
    }
  });

  it("is the whole set: no other source is ever all-day", () => {
    for (const source of ["onepa", "meetup", "nlb", "luma", "eventbrite", "nparks", "new-source"]) {
      expect(ALL_DAY_SOURCES).not.toContain(source);
      for (const shape of allDayShapes) {
        expect(isAllDayEvent({ ...shape, source })).toBe(false);
      }
    }
  });
});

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

  it.each(["esplanade", "natgallery", "visitsg", "sistic"])(
    "nothing for an SGT-midnight row of %s, which runs all day",
    (source) => expect(cardTime({ start_time: at("00:00"), source })).toBeNull(),
  );

  // Midnight here means "time unknown", never 12 am and never "runs all day":
  // Jay Chou and Maroon 5 printed no date and no time on the live site until
  // sportshub left the group above (2026-09-04).
  it.each(["sportshub", "onepa"])("the date alone for an SGT-midnight row of %s", (source) =>
    expect(cardTime({ start_time: at("00:00"), source })).toBe("Wed, 15 Apr"),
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
