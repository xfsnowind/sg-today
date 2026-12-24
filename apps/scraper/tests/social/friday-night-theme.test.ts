import { describe, it, expect } from "vitest";
import { scoreEvent } from "../../src/social/score.js";
import { computeDateWindow } from "../../src/social/theme-window.js";
import { coverSignalsFor } from "../../src/social/cover-signals.js";
import { THEMES } from "../../src/social/types.js";
import type { Event } from "@sg-today/types";

// `friday-night` publishes Friday 08:00 and sells THAT evening: after work,
// before the weekend-essentials post (Fri 17:30) moves the reader on to
// Saturday and Sunday. The `weekend` window starts on Saturday for a Friday
// release, so before this theme no post ever covered Friday evening.

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "1",
    title: "Test Event",
    description: null,
    start_time: "2026-10-16T19:30:00+08:00",
    end_time: null,
    category: ["arts"],
    price_min: null,
    price_max: null,
    is_free: true,
    is_sold_out: false,
    image_url: null,
    source: "test",
    source_id: "t1",
    source_url: "https://example.com",
    status: "active",
    venue: { id: "v1", name: "Test Venue" },
    ...overrides,
  } as Event;
}

describe("friday-night — the tonight window", () => {
  it("covers the release day from 17:00 to midnight", () => {
    const w = computeDateWindow(THEMES["friday-night"], "2026-10-16"); // Fri
    expect(w.start).toBe("2026-10-16T17:00:00.000+08:00");
    expect(w.end).toBe("2026-10-17T00:00:00.000+08:00");
  });

  // 🚨 The end is Saturday 00:00, NOT the small hours. A date-only listing is
  // stored at SGT midnight, so a window reaching into Saturday morning admits
  // Saturday's all-day events as "Friday night": measured 2026-10-09, 18 future
  // events sat exactly on 00:00 against 3 genuinely starting 00:01–05:59, and
  // Sentosa's Saturday "K-POP Random Play Dance" was the first one through.
  it("stops before a Saturday date-only listing stored at 00:00", () => {
    const w = computeDateWindow(THEMES["friday-night"], "2026-10-16");
    const saturdayDateOnly = Date.parse("2026-10-17T00:00:00+08:00");
    expect(saturdayDateOnly).toBeGreaterThanOrEqual(Date.parse(w.end));
  });

  it("leaves out Friday daytime — the post sells the evening", () => {
    const w = computeDateWindow(THEMES["friday-night"], "2026-10-16");
    expect(Date.parse("2026-10-16T14:00:00+08:00")).toBeLessThan(Date.parse(w.start));
  });

  it("anchors on the release day itself across a month boundary", () => {
    const w = computeDateWindow(THEMES["friday-night"], "2026-10-30");
    expect(w.start).toBe("2026-10-30T17:00:00.000+08:00");
    expect(w.end).toBe("2026-10-31T00:00:00.000+08:00");
  });
});

describe("scoreEvent — friday-night night-out lift", () => {
  const plain = makeEvent({ title: "Individual Consultations" });

  it("lifts a night-out title above an otherwise identical event", () => {
    for (const title of [
      "Friday Dinner & Drinks | Expats Social",
      "Abhishek Upmanyu Live Singapore",
      "Stand-up Comedy Night",
      "Jazz at the Rooftop Bar",
      "Anime Music Pop Concert",
      "Neon Party: DJ Set",
    ]) {
      expect(
        scoreEvent(makeEvent({ title }), "balanced", "general", null, "friday-night"),
        title,
      ).toBeGreaterThan(scoreEvent(plain, "balanced", "general", null, "friday-night"));
    }
  });

  // Word boundaries, not substrings: "bar" must not match barbecue or Barbie.
  it("does not fire on a keyword buried inside another word", () => {
    for (const title of ["Barbecue Basics Workshop", "Embark on a Career Talk", "Delivery Tips"]) {
      expect(
        scoreEvent(makeEvent({ title }), "balanced", "general", null, "friday-night"),
        title,
      ).toBe(scoreEvent(plain, "balanced", "general", null, "friday-night"));
    }
  });

  it("is a flat +2 however many keywords a title names", () => {
    const one = makeEvent({ title: "Comedy Night" });
    const many = makeEvent({ title: "Live Jazz Party Night with Drinks" });
    expect(scoreEvent(one, "balanced", "general", null, "friday-night")).toBe(
      scoreEvent(many, "balanced", "general", null, "friday-night"),
    );
    expect(scoreEvent(one, "balanced", "general", null, "friday-night")).toBe(
      scoreEvent(plain, "balanced", "general", null, "friday-night") + 2,
    );
  });

  it("applies ONLY to the friday-night theme", () => {
    const night = makeEvent({ title: "Stand-up Comedy Night" });
    for (const theme of [null, "weekend-essentials", "week-preview", "family"] as const) {
      expect(scoreEvent(night, "balanced", "general", null, theme), String(theme)).toBe(
        scoreEvent(plain, "balanced", "general", null, theme),
      );
    }
  });
});

describe("friday-night cover", () => {
  it("leads with a count, like the other all-category roundups", () => {
    const eight = Array.from({ length: 8 }, (_, i) =>
      makeEvent({ id: String(i), image_url: `https://img/${i}.jpg`, source: `s${i}` }),
    );
    expect(coverSignalsFor(eight, "friday-night").countHeadline).toBe(true);
  });
});
