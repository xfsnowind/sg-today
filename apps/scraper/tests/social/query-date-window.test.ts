import { afterEach, describe, it, expect } from "vitest";
import {
  computeDateWindow,
  assertEventsAreFuture,
  dateRangeOf,
} from "../../src/social/theme-window.js";
import type { ThemeConfig } from "../../src/social/types.js";

// SGT date helpers — date strings are interpreted at SGT midnight (00:00+08:00)
// and Sunday-of-week is treated as the last day of the calendar week (so Mon
// is `daysSinceMon === 0`).
//
// Reference week for these cases (all dates in May 2026):
//   Mon 5-18  Tue 5-19  Wed 5-20  Thu 5-21  Fri 5-22  Sat 5-23  Sun 5-24
//
// `computeDateWindow` returns ISO strings so the caller can pass them
// straight into Supabase `.gte("start_time", ...)`.

const themeWeek: ThemeConfig = { dateFilter: "week", categoryFilter: "all" };
const themeWeekend: ThemeConfig = { dateFilter: "weekend", categoryFilter: "all" };
const themeNextWeek: ThemeConfig = { dateFilter: "next-week", categoryFilter: "all" };
const themeToday: ThemeConfig = { dateFilter: "today", categoryFilter: "all" };

// New York goes to summer time on Sunday 2026-03-08, inside this window. Days
// added in the host's zone moved both ends to 23:00 SGT of the day before.
describe("computeDateWindow on a host with summer time", () => {
  const hostZone = process.env.TZ;
  afterEach(() => {
    if (hostZone === undefined) delete process.env.TZ;
    else process.env.TZ = hostZone;
  });

  it("still starts and ends at SGT midnight", ({ skip }) => {
    process.env.TZ = "America/New_York";
    // A worker thread keeps the zone it started with. CI runs in forks.
    if (new Date(2026, 6, 1).getTimezoneOffset() !== 240) skip();
    expect(computeDateWindow(themeNextWeek, "2026-03-02")).toEqual({
      start: "2026-03-09T00:00:00.000+08:00",
      end: "2026-03-16T00:00:00.000+08:00",
    });
  });
});

it("computeDateWindow refuses a release date it cannot read", () => {
  // It used to answer "NaN-NaN-NaNT…", which went on into the database query.
  expect(() => computeDateWindow(themeWeek, "2026-13-01")).toThrow(RangeError);
});

describe("computeDateWindow — releaseDate as baseline (bug fix 2026-05-19)", () => {
  describe('"week" filter', () => {
    it("on Mon, returns [Mon, next-Mon) — full calendar week starting from release", () => {
      const w = computeDateWindow(themeWeek, "2026-05-18"); // Mon
      expect(w.start).toBe("2026-05-18T00:00:00.000+08:00");
      expect(w.end).toBe("2026-05-25T00:00:00.000+08:00");
    });

    it("on Tue, clamps start to Tue NOT Mon — was the original bug", () => {
      const w = computeDateWindow(themeWeek, "2026-05-19"); // Tue
      // Bug was: start = 2026-05-18 (Mon of this week). After fix: start = 2026-05-19.
      expect(w.start).toBe("2026-05-19T00:00:00.000+08:00");
      // End stays at next Monday (calendar-week ceiling).
      expect(w.end).toBe("2026-05-25T00:00:00.000+08:00");
    });

    it("on Wed, clamps start to Wed", () => {
      const w = computeDateWindow(themeWeek, "2026-05-20"); // Wed
      expect(w.start).toBe("2026-05-20T00:00:00.000+08:00");
      expect(w.end).toBe("2026-05-25T00:00:00.000+08:00");
    });

    it("on Sun (last day of week), returns [Sun, next-Mon) — 1-day window", () => {
      const w = computeDateWindow(themeWeek, "2026-05-24"); // Sun
      expect(w.start).toBe("2026-05-24T00:00:00.000+08:00");
      expect(w.end).toBe("2026-05-25T00:00:00.000+08:00");
    });
  });

  describe('"weekend" filter', () => {
    it("on Fri, returns [Sat, next-Mon) — upcoming weekend", () => {
      const w = computeDateWindow(themeWeekend, "2026-05-22"); // Fri
      expect(w.start).toBe("2026-05-23T00:00:00.000+08:00");
      expect(w.end).toBe("2026-05-25T00:00:00.000+08:00");
    });

    it("on Sat, returns [Sat, next-Mon) — release day itself counts", () => {
      const w = computeDateWindow(themeWeekend, "2026-05-23"); // Sat
      expect(w.start).toBe("2026-05-23T00:00:00.000+08:00");
      expect(w.end).toBe("2026-05-25T00:00:00.000+08:00");
    });

    it("on Sun, returns [Sun, Mon) — last day of weekend only", () => {
      const w = computeDateWindow(themeWeekend, "2026-05-24"); // Sun
      expect(w.start).toBe("2026-05-24T00:00:00.000+08:00");
      expect(w.end).toBe("2026-05-25T00:00:00.000+08:00");
    });

    it("on Mon, returns [Sat, next-Mon) — 5 days ahead", () => {
      const w = computeDateWindow(themeWeekend, "2026-05-18"); // Mon
      expect(w.start).toBe("2026-05-23T00:00:00.000+08:00");
      expect(w.end).toBe("2026-05-25T00:00:00.000+08:00");
    });
  });

  describe('"next-week" filter', () => {
    it("on Tue, returns [next-Mon, Mon-after) — always future-only", () => {
      const w = computeDateWindow(themeNextWeek, "2026-05-19"); // Tue
      expect(w.start).toBe("2026-05-25T00:00:00.000+08:00"); // next Mon
      expect(w.end).toBe("2026-06-01T00:00:00.000+08:00"); // Mon after
    });

    it("on Sun, returns [Mon-tomorrow, Mon-after) — last day of week", () => {
      const w = computeDateWindow(themeNextWeek, "2026-05-24"); // Sun
      expect(w.start).toBe("2026-05-25T00:00:00.000+08:00");
      expect(w.end).toBe("2026-06-01T00:00:00.000+08:00");
    });
  });

  describe('"today" / default filter', () => {
    it("returns [release, release+1) — exactly the release day", () => {
      const w = computeDateWindow(themeToday, "2026-05-19");
      expect(w.start).toBe("2026-05-19T00:00:00.000+08:00");
      expect(w.end).toBe("2026-05-20T00:00:00.000+08:00");
    });
  });

  describe("assertEventsAreFuture (hardcoded prep path safety)", () => {
    const future = [
      { start_time: "2026-05-20T10:00:00+08:00", title: "Wed event" },
      { start_time: "2026-05-24T15:00:00+08:00", title: "Sun event" },
    ];

    it("passes silently when all events are >= releaseDate", () => {
      expect(() => assertEventsAreFuture(future, "2026-05-20")).not.toThrow();
    });

    it("throws when ANY event is before releaseDate (2026-05-20 RN regression)", () => {
      const withTamilMon = [
        ...future,
        { start_time: "2026-05-18T19:00:00+08:00", title: "Tamil Storytelling Mon" },
      ];
      expect(() => assertEventsAreFuture(withTamilMon, "2026-05-20")).toThrow(
        /Tamil Storytelling Mon/,
      );
    });

    it("error message includes count + source label", () => {
      const past = [
        { start_time: "2026-05-15T10:00:00+08:00", title: "Past A" },
        { start_time: "2026-05-16T10:00:00+08:00", title: "Past B" },
      ];
      expect(() => assertEventsAreFuture(past, "2026-05-20", "test-prep")).toThrow(
        /\[test-prep\] 2 event\(s\)/,
      );
    });

    it("tolerates missing start_time silently (e.g. SelectedEvent shape without it)", () => {
      const partial = [{ title: "No date" }, { start_time: null, title: "Null date" }];
      expect(() => assertEventsAreFuture(partial, "2026-05-20")).not.toThrow();
    });

    it("accepts events exactly at releaseDate midnight", () => {
      const onDay = [{ start_time: "2026-05-20T00:00:00+08:00", title: "Wed midnight" }];
      expect(() => assertEventsAreFuture(onDay, "2026-05-20")).not.toThrow();
    });
  });

  describe("real-world regression — 2026-05-20 RN post", () => {
    it("week filter with releaseDate=2026-05-20 must NOT include Mon 5-18", () => {
      const w = computeDateWindow(themeWeek, "2026-05-20"); // Wed (post date)
      // Mon May 18 is BEFORE start — Supabase .gte(start_time, w.start) excludes it
      const monMay18 = "2026-05-18T19:00:00.000+08:00"; // Tamil Storytelling
      expect(monMay18 < w.start).toBe(true);
    });

    it("week filter with releaseDate=2026-05-20 still includes Wed 5-20 events", () => {
      const w = computeDateWindow(themeWeek, "2026-05-20"); // Wed
      const wedMay20 = "2026-05-20T16:00:00.000+08:00"; // Little Voices 4pm
      expect(wedMay20 >= w.start).toBe(true);
      expect(wedMay20 < w.end).toBe(true);
    });
  });
});

describe("dateRangeOf", () => {
  const ev = (start_time: string) => ({ start_time });

  it("spans the earliest to the latest start, in SGT, whatever the order", () => {
    expect(
      dateRangeOf([
        ev("2027-04-13T12:00:00+00:00"),
        ev("2026-10-07T11:00:00+00:00"),
        ev("2026-12-03T12:00:00+00:00"),
      ]),
    ).toBe("7 Oct — 13 Apr");
  });

  it("uses the SGT calendar day, not the UTC one", () => {
    // 2026-10-06T17:00Z is 1am on 7 Oct in Singapore.
    expect(dateRangeOf([ev("2026-10-06T17:00:00+00:00")])).toBe("7 Oct");
  });

  it("collapses a single day and is empty for no events", () => {
    expect(dateRangeOf([ev("2026-10-07T11:00:00+00:00"), ev("2026-10-07T13:00:00+00:00")])).toBe(
      "7 Oct",
    );
    expect(dateRangeOf([])).toBe("");
  });
});
