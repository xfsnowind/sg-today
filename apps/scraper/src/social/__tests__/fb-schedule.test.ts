import { describe, it, expect } from "vitest";
import { FB_GROUPS } from "../fb-groups.js";
import {
  HOLD_ALERT_EVERY_MINUTES,
  MAC_HOURS,
  MIN_GAP_MINUTES,
  catchUpUntil,
  holdAlertDue,
  lateness,
  jitterMinutes,
  postTime,
  postTimeLabel,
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

// Owner, 2026-11-28: the Mac is open 10am–6pm SGT, so every post goes up in
// those hours. On 2026-11-23's week the 8–9pm and 8–9am slots all went up the
// next morning at ~9.46am, when the Mac came back, as catch-ups.
describe("postTime", () => {
  it("keeps a slot that starts inside the Mac's hours", () => {
    expect(postTime({ day: "fri", time: "12–1pm" })).toBe("12:00");
    expect(postTime({ day: "fri", time: "11.30am–12pm" })).toBe("11:30");
  });

  it("moves a morning slot to 10am, the Mac's opening, on the same day", () => {
    expect(postTime({ day: "wed", time: "8–9am" })).toBe("10:00");
    expect(postTime({ day: "thu", time: "any time (admin approval)" })).toBe("10:00");
  });

  // 17:00 leaves the jitter (≤ 19 min), MIN_GAP_MINUTES between Friday's
  // evening groups and a held retry before the Mac closes at 18:00.
  it("moves an evening slot to 5pm, an hour before the Mac closes, on the same day", () => {
    expect(postTime({ day: "thu", time: "8–9pm" })).toBe("17:00");
    expect(postTime({ day: "fri", time: "7–8pm" })).toBe("17:00");
    expect(postTime({ day: "fri", time: "5.30–6.30pm" })).toBe("17:00");
  });
});

describe("postTimeLabel", () => {
  it("is the slot when it is kept, and the moved time plus the group's own slot when not", () => {
    expect(postTimeLabel({ day: "fri", time: "12–1pm" })).toBe("12–1pm");
    expect(postTimeLabel({ day: "wed", time: "8–9am" })).toBe("10am (group's best: 8–9am)");
    expect(postTimeLabel({ day: "thu", time: "8–9pm" })).toBe("5pm (group's best: 8–9pm)");
    expect(postTimeLabel({ day: "thu", time: "any time (admin approval)" })).toBe(
      "10am (any time (admin approval))",
    );
  });
});

describe("publishAt", () => {
  it("is the post date at the post time in SGT, plus the group's jitter, in UTC", () => {
    const k = g("great-activities-for-kids"); // Thu 8–9pm → 5pm
    const j = jitterMinutes(k.slug);
    expect(j).toBeGreaterThanOrEqual(0);
    expect(j).toBeLessThan(20);
    expect(publishAt(k, "2026-11-05")).toBe(
      new Date(Date.UTC(2026, 10, 5, 9, j)).toISOString().replace(".000Z", "Z"),
    );
  });

  it("puts every group's post inside the Mac's hours, 10am–6pm SGT", () => {
    expect(MAC_HOURS).toEqual({ from: "10:00", to: "18:00" });
    for (const x of FB_GROUPS) {
      const sgt = new Date(Date.parse(publishAt(x, "2026-12-02")) + 8 * 3600e3);
      const minutes = sgt.getUTCHours() * 60 + sgt.getUTCMinutes();
      expect(minutes, x.slug).toBeGreaterThanOrEqual(10 * 60);
      expect(minutes, x.slug).toBeLessThan(18 * 60 - MIN_GAP_MINUTES);
    }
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
  // Owner, 2026-11-28: moved from Saturday 10am to 12pm. The Mac opens at
  // 10am, so a post missed on Friday had no catch-up window at all.
  it("catches up a late post until Saturday 12pm SGT of its weekend, then misses it", () => {
    expect(stateOf(a, undefined, t("2026-11-04T15:08:00Z"))).toBe("due"); // Wed, +3h
    expect(stateOf(a, undefined, t("2026-11-06T15:00:00Z"))).toBe("due"); // Fri 11pm
    expect(stateOf(a, undefined, t("2026-11-07T02:00:00Z"))).toBe("due"); // Sat 10am
    expect(stateOf(a, undefined, t("2026-11-07T03:59:00Z"))).toBe("due"); // Sat 11.59am
    expect(stateOf(a, undefined, t("2026-11-07T04:00:00Z"))).toBe("missed"); // Sat 12pm
  });

  // Group 12's Saturday slot posts at 10.07am (postTime): the 3h floor, not
  // the noon deadline, decides.
  it("gives a Saturday-morning slot at least three hours", () => {
    const sat: Armed = { ...a, at: "2026-11-07T02:07:00Z" }; // Sat 10.07am SGT
    expect(catchUpUntil(sat.at)).toBe("2026-11-07T05:07:00.000Z");
    expect(stateOf(sat, undefined, t("2026-11-07T05:00:00Z"))).toBe("due");
    expect(stateOf(sat, undefined, t("2026-11-07T05:08:00Z"))).toBe("missed");
  });

  // Owner, 2026-12-01: a Monday or Tuesday post lists the whole week. A day
  // late it is still most of the week; by Thursday half of it has gone.
  it("catches up a Monday or Tuesday week list until 12pm SGT the next day", () => {
    expect(catchUpUntil("2026-12-07T02:07:00Z")).toBe("2026-12-08T04:00:00.000Z"); // Mon 10.07am
    expect(catchUpUntil("2026-12-08T02:05:00Z")).toBe("2026-12-09T04:00:00.000Z"); // Tue 10.05am
    const mon: Armed = { ...a, at: "2026-12-07T02:07:00Z" };
    expect(stateOf(mon, undefined, t("2026-12-08T02:00:00Z"))).toBe("due"); // Tue 10am
    expect(stateOf(mon, undefined, t("2026-12-08T04:00:00Z"))).toBe("missed"); // Tue 12pm
  });

  it("puts the deadline on the post's own weekend, not a later one", () => {
    expect(catchUpUntil("2026-11-04T12:07:00Z")).toBe("2026-11-07T04:00:00.000Z"); // Wed
    expect(catchUpUntil("2026-11-06T12:16:00Z")).toBe("2026-11-07T04:00:00.000Z"); // Fri 8.16pm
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
