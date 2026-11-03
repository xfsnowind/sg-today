import { describe, it, expect } from "vitest";
import { FB_GROUPS } from "../fb-groups.js";
import { jitterMinutes, publishAt, slotStart, stateOf, type Armed } from "../fb-schedule.js";

const g = (slug: string) => FB_GROUPS.find((x) => x.slug === slug)!;

describe("slotStart", () => {
  it("reads the start of a slot range as 24h SGT", () => {
    expect(slotStart("8–9am")).toBe("08:00");
    expect(slotStart("8–9pm")).toBe("20:00");
    expect(slotStart("12–1pm")).toBe("12:00");
    expect(slotStart("7–8pm")).toBe("19:00");
    expect(slotStart("11.30am–12pm")).toBe("11:30");
  });

  // Groups 2 and 9 post "any time" because an admin approves each post.
  it("posts an any-time slot at 9am", () => {
    expect(slotStart("any time (admin approval)")).toBe("09:00");
  });
});

describe("publishAt", () => {
  it("is the post date at the slot's start in SGT, plus the group's jitter, in UTC", () => {
    const k = g("kidlander-fun-for-kids"); // Wed 8–9pm
    const j = jitterMinutes(k.slug);
    expect(j).toBeGreaterThanOrEqual(0);
    expect(j).toBeLessThan(20);
    expect(publishAt(k, "2026-11-04")).toBe(
      new Date(Date.UTC(2026, 10, 4, 12, j)).toISOString().replace(".000Z", "Z"),
    );
  });

  // Eleven posts on the hour, every week, from one Page reads as a bot.
  it("gives groups different minutes, and the same group the same minute every week", () => {
    const mins = new Set(FB_GROUPS.map((x) => jitterMinutes(x.slug)));
    expect(mins.size).toBeGreaterThan(4);
    expect(jitterMinutes("punggol-coast")).toBe(jitterMinutes("punggol-coast"));
  });
});

describe("stateOf", () => {
  const a: Armed = {
    file: "6-kidlander-fun-for-kids.md",
    at: "2026-11-04T12:07:00Z",
    sha: "abc",
  };
  const t = (iso: string) => new Date(iso);

  it("waits before the slot, is due inside the grace window, missed after it", () => {
    expect(stateOf(a, undefined, t("2026-11-04T12:00:00Z"))).toBe("waiting");
    expect(stateOf(a, undefined, t("2026-11-04T12:07:00Z"))).toBe("due");
    expect(stateOf(a, undefined, t("2026-11-04T14:59:00Z"))).toBe("due");
    expect(stateOf(a, undefined, t("2026-11-04T15:08:00Z"))).toBe("missed");
  });

  // A post never goes up twice: a recorded publish (or a failure that may
  // have posted) wins over the clock.
  it("never re-publishes a post that has a result recorded", () => {
    const now = t("2026-11-04T12:30:00Z");
    expect(stateOf(a, { status: "published", at: "x" }, now)).toBe("done");
    expect(stateOf(a, { status: "pending-approval", at: "x" }, now)).toBe("done");
    expect(stateOf(a, { status: "failed", at: "x", error: "e" }, now)).toBe("failed");
  });
});
