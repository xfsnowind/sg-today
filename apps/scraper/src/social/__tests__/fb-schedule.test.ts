import { describe, it, expect } from "vitest";
import { FB_GROUPS } from "../fb-groups.js";
import {
  HOLD_ALERT_EVERY_MINUTES,
  MIN_GAP_MINUTES,
  catchUpUntil,
  holdAlertDue,
  lateness,
  jitterMinutes,
  publishAt,
  slotStart,
  stateOf,
  tooSoon,
  type Armed,
  type Result,
} from "../fb-schedule.js";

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

  it("waits before the slot and is due from it", () => {
    expect(stateOf(a, undefined, t("2026-11-04T12:00:00Z"))).toBe("waiting");
    expect(stateOf(a, undefined, t("2026-11-04T12:07:00Z"))).toBe("due");
  });

  // Owner, 2026-11-04: the Mac is not always on. Until then a post more than
  // 3h late was missed; now it catches up when the Mac comes back, as long as
  // the weekend list is still useful.
  it("catches up a late post until Saturday 10am SGT of its weekend, then misses it", () => {
    expect(stateOf(a, undefined, t("2026-11-04T15:08:00Z"))).toBe("due"); // Wed, +3h
    expect(stateOf(a, undefined, t("2026-11-06T15:00:00Z"))).toBe("due"); // Fri 11pm
    expect(stateOf(a, undefined, t("2026-11-07T01:59:00Z"))).toBe("due"); // Sat 9.59am
    expect(stateOf(a, undefined, t("2026-11-07T02:00:00Z"))).toBe("missed"); // Sat 10am
  });

  it("gives a Saturday-morning slot at least three hours", () => {
    const sat: Armed = { ...a, at: "2026-11-07T00:07:00Z" }; // Sat 8.07am SGT
    expect(catchUpUntil(sat.at)).toBe("2026-11-07T03:07:00.000Z");
    expect(stateOf(sat, undefined, t("2026-11-07T03:00:00Z"))).toBe("due");
    expect(stateOf(sat, undefined, t("2026-11-07T03:08:00Z"))).toBe("missed");
  });

  it("puts the deadline on the post's own weekend, not a later one", () => {
    expect(catchUpUntil("2026-11-04T12:07:00Z")).toBe("2026-11-07T02:00:00.000Z"); // Wed
    expect(catchUpUntil("2026-11-06T12:16:00Z")).toBe("2026-11-07T02:00:00.000Z"); // Fri 8.16pm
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

describe("tooSoon", () => {
  const now = new Date("2026-11-06T02:00:00Z");
  const r = (status: Result["status"], minsAgo: number): Result => ({
    status,
    at: new Date(now.getTime() - minsAgo * 60e3).toISOString(),
  });

  // When the Mac wakes with five posts overdue, they go out MIN_GAP_MINUTES
  // apart, not one every 10-minute run.
  it("holds the next post until MIN_GAP_MINUTES after the last attempt", () => {
    expect(MIN_GAP_MINUTES).toBe(15);
    expect(tooSoon([], now)).toBe(false);
    expect(tooSoon([r("published", 14)], now)).toBe(true);
    expect(tooSoon([r("failed", 5)], now)).toBe(true);
    expect(tooSoon([r("published", 60), r("pending-approval", 16)], now)).toBe(false);
  });

  it("does not count a missed post: nothing was sent", () => {
    expect(tooSoon([r("missed", 1)], now)).toBe(false);
  });
});

describe("lateness", () => {
  const at = "2026-11-19T04:01:00Z"; // #10, Thu 12:01pm SGT

  // 2026-11-19/20: #10 went up 21h44m after its slot, and #6 sat failed for a
  // day, with no notification saying either was late.
  it("says how far past its slot a post is, so a hold reads as day 1 vs day 2", () => {
    expect(lateness(at, new Date("2026-11-19T04:31:00Z"))).toBe("30 min late");
    expect(lateness(at, new Date("2026-11-19T07:05:00Z"))).toBe("3 h late");
    expect(lateness(at, new Date("2026-11-20T01:45:00Z"))).toBe("21 h late");
    expect(lateness(at, new Date("2026-11-21T06:01:00Z"))).toBe("2 d 2 h late");
  });

  it("does not call a post late before its slot", () => {
    expect(lateness(at, new Date("2026-11-19T04:00:00Z"))).toBe("not late yet");
  });
});

describe("holdAlertDue", () => {
  const now = new Date("2026-11-20T02:00:00Z");
  const ago = (m: number) => new Date(now.getTime() - m * 60e3).toISOString();

  // A post held because Chrome is unreachable is retried every 10-minute run;
  // it must say so, but not with a notification every 10 minutes.
  it("alerts on the first hold, then at most every HOLD_ALERT_EVERY_MINUTES", () => {
    expect(HOLD_ALERT_EVERY_MINUTES).toBe(60);
    expect(holdAlertDue(undefined, now)).toBe(true);
    expect(holdAlertDue(ago(10), now)).toBe(false);
    expect(holdAlertDue(ago(59), now)).toBe(false);
    expect(holdAlertDue(ago(60), now)).toBe(true);
  });
});
