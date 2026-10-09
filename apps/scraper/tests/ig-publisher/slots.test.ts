/**
 * The publish timetable, as code.
 *
 * Owner's slots (2026-08-26), all Asia/Singapore:
 *   week-preview        Monday    08:00
 *   tech                Tuesday   08:00
 *   family              Wednesday 08:00
 *   live-music          Thursday  08:00
 *   friday-night        Friday    08:00   (added 2026-10-09)
 *   weekend-essentials  Friday    17:30
 *   next-week           Sunday    17:30
 *
 * These live here rather than in the skill's prose because the worker needs
 * `publishAt` in epoch MILLISECONDS UTC, and hand-converting SGT to epoch is
 * exactly the kind of arithmetic that goes wrong quietly — an off-by-one-hour
 * mistake still schedules successfully and just posts at the wrong time.
 *
 * Singapore has no DST and has been fixed at UTC+8 since 1982, so a constant
 * offset is correct here. Codifying that assumption is the point: if SGT ever
 * gained DST this would need Luxon, and a reader should see that decision rather
 * than infer it.
 */
import { describe, expect, it } from "vitest";
import {
  slotFor,
  slotsFor,
  publishAtFor,
  THEME_SLOTS,
  REPEAT_SLOTS,
} from "../../../../workers/ig-publisher/src/slots.js";

describe("THEME_SLOTS", () => {
  it("covers all seven cadence themes", () => {
    expect(Object.keys(THEME_SLOTS).sort()).toEqual([
      "family",
      "friday-night",
      "live-music",
      "next-week",
      "tech",
      "week-preview",
      "weekend-essentials",
    ]);
  });

  it("matches the owner's chosen times", () => {
    expect(slotFor("week-preview")).toEqual({ weekday: 1, hour: 8, minute: 0 });
    expect(slotFor("tech")).toEqual({ weekday: 2, hour: 8, minute: 0 });
    expect(slotFor("family")).toEqual({ weekday: 3, hour: 8, minute: 0 });
    expect(slotFor("live-music")).toEqual({ weekday: 4, hour: 8, minute: 0 });
    expect(slotFor("friday-night")).toEqual({ weekday: 5, hour: 8, minute: 0 });
    expect(slotFor("weekend-essentials")).toEqual({ weekday: 5, hour: 17, minute: 30 });
    expect(slotFor("next-week")).toEqual({ weekday: 0, hour: 17, minute: 30 });
  });

  // Two themes now share Friday. The weekday alone no longer identifies the
  // post, so the slot is resolved from the theme AND the date.
  it("gives the two Friday themes different instants on the same date", () => {
    expect(new Date(publishAtFor("friday-night", "2026-10-16")!).toISOString()).toBe(
      "2026-10-16T00:00:00.000Z",
    );
    expect(new Date(publishAtFor("weekend-essentials", "2026-10-16")!).toISOString()).toBe(
      "2026-10-16T09:30:00.000Z",
    );
  });

  it("does not repeat friday-night on Saturday", () => {
    expect(slotsFor("friday-night")).toEqual([{ weekday: 5, hour: 8, minute: 0 }]);
    expect(publishAtFor("friday-night", "2026-10-17")).toBeNull();
  });

  it("returns null for an unknown theme rather than guessing", () => {
    expect(slotFor("weekend-guide")).toBeNull();
  });
});

describe("publishAtFor", () => {
  it("converts an 08:00 SGT slot to the right UTC instant", () => {
    // 2026-09-07 is a Monday. 08:00 SGT = 00:00 UTC the same day.
    const at = publishAtFor("week-preview", "2026-09-07");
    expect(new Date(at!).toISOString()).toBe("2026-09-07T00:00:00.000Z");
  });

  it("converts a 17:30 SGT slot, which lands earlier the same UTC day", () => {
    // 2026-09-11 is a Friday. 17:30 SGT = 09:30 UTC.
    const at = publishAtFor("weekend-essentials", "2026-09-11");
    expect(new Date(at!).toISOString()).toBe("2026-09-11T09:30:00.000Z");
  });

  it("rejects a date whose weekday does not match the theme's slot", () => {
    // Catching this here beats posting Wednesday's reel on a Thursday. The
    // batch names directories by publish date, so a wrong date is plausible.
    expect(publishAtFor("family", "2026-09-07")).toBeNull(); // Monday, not Wednesday
  });

  it("returns null on a malformed date instead of an Invalid Date", () => {
    expect(publishAtFor("family", "not-a-date")).toBeNull();
    expect(publishAtFor("family", "2026-13-40")).toBeNull();
  });

  it("schedules the Tuesday tech slot at 08:00 SGT", () => {
    // 2026-09-08 is a Tuesday. 08:00 SGT = 00:00 UTC the same day.
    const at = publishAtFor("tech", "2026-09-08");
    expect(new Date(at!).toISOString()).toBe("2026-09-08T00:00:00.000Z");
  });

  it("schedules the Thursday live-music slot at 08:00 SGT", () => {
    // 2026-09-10 is a Thursday.
    const at = publishAtFor("live-music", "2026-09-10");
    expect(new Date(at!).toISOString()).toBe("2026-09-10T00:00:00.000Z");
  });

  it("enforces the weekday for the new themes too", () => {
    expect(publishAtFor("tech", "2026-09-10")).toBeNull(); // Thu, not Tue
    expect(publishAtFor("live-music", "2026-09-08")).toBeNull(); // Tue, not Thu
  });

  it("produces an integer, since the API takes epoch ms", () => {
    const at = publishAtFor("next-week", "2026-09-13")!; // Sunday
    expect(Number.isInteger(at)).toBe(true);
  });
});

// Owner's call 2026-10-03: the Friday weekend-essentials post goes out again on
// Saturday 09:00 SGT, as its own post (new cover + caption, same event slides)
// from the Saturday publish-date folder.
describe("repeat slots", () => {
  it("repeats only weekend-essentials, on Saturday 09:00", () => {
    expect(REPEAT_SLOTS).toEqual({ "weekend-essentials": [{ weekday: 6, hour: 9, minute: 0 }] });
  });

  it("slotsFor lists the primary slot first, then the repeats", () => {
    expect(slotsFor("weekend-essentials")).toEqual([
      { weekday: 5, hour: 17, minute: 30 },
      { weekday: 6, hour: 9, minute: 0 },
    ]);
    expect(slotsFor("family")).toEqual([{ weekday: 3, hour: 8, minute: 0 }]);
    expect(slotsFor("weekend-guide")).toEqual([]);
  });

  it("slotFor still returns the primary slot", () => {
    expect(slotFor("weekend-essentials")).toEqual({ weekday: 5, hour: 17, minute: 30 });
  });

  it("publishAtFor picks the slot whose weekday matches the date", () => {
    // 2026-10-09 is a Friday, 2026-10-10 a Saturday.
    expect(new Date(publishAtFor("weekend-essentials", "2026-10-09")!).toISOString()).toBe(
      "2026-10-09T09:30:00.000Z",
    );
    expect(new Date(publishAtFor("weekend-essentials", "2026-10-10")!).toISOString()).toBe(
      "2026-10-10T01:00:00.000Z",
    );
  });

  it("still rejects a weekday that has no slot for the theme", () => {
    expect(publishAtFor("weekend-essentials", "2026-10-11")).toBeNull(); // Sunday
    expect(publishAtFor("family", "2026-10-10")).toBeNull(); // Saturday, family has no repeat
  });
});
