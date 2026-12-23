import { describe, it, expect } from "vitest";
import { getSingaporeHour } from "@/lib/event-utils";
import { isSectionEnded, getRangeStartDateKey } from "@/components/time-section";

describe("isSectionEnded", () => {
  it("returns true for today when section end hour is past current hour", () => {
    expect(isSectionEnded("today", 12, 14)).toBe(true);
  });

  it("returns false for today when section end hour is after current hour", () => {
    expect(isSectionEnded("today", 18, 14)).toBe(false);
  });

  it("returns false for tomorrow even when section end hour is past current hour", () => {
    expect(isSectionEnded("tomorrow", 12, 14)).toBe(false);
  });

  it("returns false for weekend even when section end hour is past current hour", () => {
    expect(isSectionEnded("weekend", 10, 14)).toBe(false);
  });

  it("returns false for week filter", () => {
    expect(isSectionEnded("week", 10, 14)).toBe(false);
  });

  it("returns true for today when section end hour equals current hour", () => {
    expect(isSectionEnded("today", 14, 14)).toBe(true);
  });
});

describe("getSingaporeHour", () => {
  it("midnight UTC returns 8 (8am SGT)", () => {
    expect(getSingaporeHour("2026-04-15T00:00:00Z")).toBe(8);
  });

  it("noon UTC returns 20 (8pm SGT)", () => {
    expect(getSingaporeHour("2026-04-15T12:00:00Z")).toBe(20);
  });

  it("2am UTC returns 10 (10am SGT)", () => {
    expect(getSingaporeHour("2026-04-15T02:00:00Z")).toBe(10);
  });

  it("16:00 UTC returns 0 (midnight SGT, next day)", () => {
    expect(getSingaporeHour("2026-04-15T16:00:00Z")).toBe(0);
  });

  it("SGT timezone string 14:00+08:00 returns 14", () => {
    expect(getSingaporeHour("2026-04-15T14:00:00+08:00")).toBe(14);
  });
});

describe("getRangeStartDateKey", () => {
  it("returns null for non-multi-day filters", () => {
    const wed = new Date("2026-04-22T10:00:00+08:00");
    expect(getRangeStartDateKey("today", wed)).toBeNull();
    expect(getRangeStartDateKey("tomorrow", wed)).toBeNull();
    expect(getRangeStartDateKey("past", wed)).toBeNull();
  });

  it("weekend on Wednesday returns this coming Saturday", () => {
    const wed = new Date("2026-04-22T10:00:00+08:00"); // Wed Apr 22
    expect(getRangeStartDateKey("weekend", wed)).toBe("2026-04-25"); // Sat Apr 25
  });

  it("weekend on Tuesday returns this coming Saturday", () => {
    const tue = new Date("2026-04-28T10:00:00+08:00"); // Tue Apr 28
    expect(getRangeStartDateKey("weekend", tue)).toBe("2026-05-02"); // Sat May 2
  });

  it("weekend on Saturday returns Saturday (today)", () => {
    const sat = new Date("2026-05-02T10:00:00+08:00");
    expect(getRangeStartDateKey("weekend", sat)).toBe("2026-05-02");
  });

  it("weekend on Sunday returns Sunday (today)", () => {
    const sun = new Date("2026-05-03T10:00:00+08:00");
    expect(getRangeStartDateKey("weekend", sun)).toBe("2026-05-03");
  });

  it("week on Wednesday returns today (clamped past Monday)", () => {
    // Range start clamps to max(today, Monday) so events whose start_time is
    // earlier in the week don't generate a "Monday" section on Wed/Thu/Fri —
    // those days are already past from the user's perspective. Long-running
    // events that started before today get folded under today's bucket
    // instead. (Past behaviour was "always Monday" which surfaced a Monday
    // section on Friday when multi-day events fell back to range start.)
    const wed = new Date("2026-04-22T10:00:00+08:00"); // Wed Apr 22
    expect(getRangeStartDateKey("week", wed)).toBe("2026-04-22");
  });

  it("week on Friday returns today (Friday)", () => {
    // Regression: previously returned Mon Apr 20 which let multi-day events
    // with start_time before this Monday show up under a Monday section even
    // though Mon-Thu are already past.
    const fri = new Date("2026-04-24T14:00:00+08:00"); // Fri Apr 24
    expect(getRangeStartDateKey("week", fri)).toBe("2026-04-24");
  });

  it("week on Monday returns Monday (today === range start)", () => {
    const mon = new Date("2026-04-20T10:00:00+08:00"); // Mon Apr 20
    expect(getRangeStartDateKey("week", mon)).toBe("2026-04-20");
  });

  it("week on Sunday returns this Monday (today is the week's Sun = end)", () => {
    // dow=0 → daysSinceMon=(0-1+7)%7=6 → thisMon=today-6=Mon. today=Sunday is
    // chronologically AFTER Monday, so the clamp picks today (Sunday). The
    // user looking at "This Week" on Sunday wants only Sunday to show.
    const sun = new Date("2026-04-26T10:00:00+08:00"); // Sun Apr 26
    expect(getRangeStartDateKey("week", sun)).toBe("2026-04-26");
  });

  it("next-week on Wednesday returns next Monday", () => {
    const wed = new Date("2026-04-22T10:00:00+08:00"); // Wed Apr 22
    expect(getRangeStartDateKey("next-week", wed)).toBe("2026-04-27"); // Mon Apr 27
  });

  it("next-week starts on Monday while the visitor's own zone moves its clocks forward (#542)", () => {
    const origTZ = process.env.TZ;
    process.env.TZ = "America/New_York"; // summer time starts on Sun 2027-03-14
    try {
      for (const day of ["2027-03-08", "2027-03-10", "2027-03-14"])
        expect(getRangeStartDateKey("next-week", new Date(`${day}T12:00:00+08:00`))).toBe(
          "2027-03-15",
        );
    } finally {
      if (origTZ === undefined) delete process.env.TZ;
      else process.env.TZ = origTZ;
    }
  });

  it("takes the weekday from Singapore, where Monday has begun while UTC is on Sunday", () => {
    const mon = new Date("2026-12-28T00:30:00+08:00");
    expect(getRangeStartDateKey("weekend", mon)).toBe("2027-01-02"); // Sat Jan 2
    expect(getRangeStartDateKey("next-week", mon)).toBe("2027-01-04"); // Mon Jan 4
  });
});
