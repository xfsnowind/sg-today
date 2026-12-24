import { describe, it, expect } from "vitest";
import { DROPPED_FB_GROUPS, FB_GROUPS, postDate } from "../../src/social/fb-groups.js";
import { parseFbPost } from "../../src/social/fb-lint.js";
import {
  GAP_MARGIN_MINUTES,
  HOLD_ALERT_EVERY_MINUTES,
  MAC_HOURS,
  MIN_GAP_MINUTES,
  catchUpUntil,
  dueTarget,
  holdAlertDue,
  lateness,
  jitterMinutes,
  lastPostAt,
  lastPostedDate,
  postTime,
  postTimeLabel,
  publishAt,
  publishAtAfterGap,
  repostGapError,
  slotStart,
  stateOf,
  tooSoon,
  type Armed,
  type Outcome,
  type PastWeek,
} from "../../src/social/fb-schedule.js";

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
    expect(stateOf(a, undefined, t("2026-11-04T12:00:00Z")).kind).toBe("waiting");
    expect(stateOf(a, undefined, t("2026-11-04T12:07:00Z")).kind).toBe("due");
  });

  // Owner, 2026-11-04: the Mac is not always on. Until then a post more than
  // 3h late was missed; now it catches up when the Mac comes back, as long as
  // the weekend list is still useful.
  // Owner, 2026-11-28: moved from Saturday 10am to 12pm. The Mac opens at
  // 10am, so a post missed on Friday had no catch-up window at all.
  it("catches up a late post until Saturday 12pm SGT of its weekend, then misses it", () => {
    expect(stateOf(a, undefined, t("2026-11-04T15:08:00Z")).kind).toBe("due"); // Wed, +3h
    expect(stateOf(a, undefined, t("2026-11-06T15:00:00Z")).kind).toBe("due"); // Fri 11pm
    expect(stateOf(a, undefined, t("2026-11-07T02:00:00Z")).kind).toBe("due"); // Sat 10am
    expect(stateOf(a, undefined, t("2026-11-07T03:59:00Z")).kind).toBe("due"); // Sat 11.59am
    expect(stateOf(a, undefined, t("2026-11-07T04:00:00Z")).kind).toBe("expired"); // Sat 12pm
  });

  // Group 12's Saturday slot posts at 10.07am (postTime): the 3h floor, not
  // the noon deadline, decides.
  it("gives a Saturday-morning slot at least three hours", () => {
    const sat: Armed = { ...a, at: "2026-11-07T02:07:00Z" }; // Sat 10.07am SGT
    expect(catchUpUntil(sat.at)).toBe("2026-11-07T05:07:00.000Z");
    expect(stateOf(sat, undefined, t("2026-11-07T05:00:00Z")).kind).toBe("due");
    expect(stateOf(sat, undefined, t("2026-11-07T05:08:00Z")).kind).toBe("expired");
  });

  // Owner, 2026-12-01: a Monday or Tuesday post lists the whole week. A day
  // late it is still most of the week; by Thursday half of it has gone.
  it("catches up a Monday or Tuesday week list until 12pm SGT the next day", () => {
    expect(catchUpUntil("2026-12-07T02:07:00Z")).toBe("2026-12-08T04:00:00.000Z"); // Mon 10.07am
    expect(catchUpUntil("2026-12-08T02:05:00Z")).toBe("2026-12-09T04:00:00.000Z"); // Tue 10.05am
    const mon: Armed = { ...a, at: "2026-12-07T02:07:00Z" };
    expect(stateOf(mon, undefined, t("2026-12-08T02:00:00Z")).kind).toBe("due"); // Tue 10am
    expect(stateOf(mon, undefined, t("2026-12-08T04:00:00Z")).kind).toBe("expired"); // Tue 12pm
  });

  it("puts the deadline on the post's own weekend, not a later one", () => {
    expect(catchUpUntil("2026-11-04T12:07:00Z")).toBe("2026-11-07T04:00:00.000Z"); // Wed
    expect(catchUpUntil("2026-11-06T12:16:00Z")).toBe("2026-11-07T04:00:00.000Z"); // Fri 8.16pm
  });

  // A post never goes up twice: a recorded publish (or a failure that may
  // have posted) wins over the clock.
  it("never re-publishes a post that has a result recorded", () => {
    const now = t("2026-11-04T12:30:00Z");
    const outcomes: Outcome[] = [
      { status: "published", at: "x" },
      { status: "pending-approval", at: "x" },
      { status: "failed", at: "x", error: "e" },
      { status: "missed", at: "x", error: "e" },
    ];
    for (const outcome of outcomes)
      expect(stateOf(a, outcome, now)).toEqual({ kind: "settled", outcome });
  });

  // #109: a post whose group was dropped after arming is recorded skipped, so
  // --due moves on to the next post instead of reaching it again every run.
  it("reads a skipped post as settled, never due again", () => {
    const now = t("2026-11-04T12:30:00Z");
    const outcome: Outcome = { status: "skipped", at: "x", error: "dropped-group: X" };
    expect(stateOf(a, outcome, now)).toEqual({ kind: "settled", outcome });
  });

  it("says until when a due post may still go up", () => {
    const now = t("2026-11-04T12:30:00Z");
    expect(stateOf(a, undefined, now)).toEqual({ kind: "due", until: catchUpUntil(a.at) });
  });
});

describe("tooSoon", () => {
  const now = new Date("2026-11-06T02:00:00Z");
  const r = (status: Outcome["status"], minsAgo: number): Outcome => ({
    status,
    at: new Date(now.getTime() - minsAgo * 60e3).toISOString(),
    error: "x",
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

  // A time added by hand without its zone, or a clock set back since the last post.
  it("counts a result up to MIN_GAP_MINUTES in the future, and none beyond that", () => {
    expect(tooSoon([r("published", -14)], now)).toBe(true);
    expect(tooSoon([r("published", -15)], now)).toBe(false);
    expect(tooSoon([r("published", -8 * 60)], now)).toBe(false);
    expect(tooSoon([r("published", -8 * 60), r("published", 14)], now)).toBe(true);
  });

  it("does not count a missed post: nothing was sent", () => {
    expect(tooSoon([r("missed", 1)], now)).toBe(false);
  });

  // #109: skipping a dropped group's post sends nothing, so the next due post
  // goes up on the next run, not 15 minutes later.
  it("does not count a skipped post: nothing was sent", () => {
    expect(tooSoon([r("skipped", 1)], now)).toBe(false);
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

  // Read as "just now", it would silence that post for good.
  it("alerts when the last time cannot be read", () => {
    expect(holdAlertDue("soon", now)).toBe(true);
  });
});

// The All About network: "To post about it again … leave 10+ days". postDate
// counts the gap in dates from last week's `- Post on:` line, which is not
// when the post went up: on 2026-11-20 #1 was re-armed and went up 9.5 days
// after its previous submission (11 Nov, 10.04am SGT → 20 Nov, 10.13pm).
describe("repost gap at arm time", () => {
  const net = g("all-about-singapore-events");
  const file = "1-all-about-singapore-events.md";
  const week = (w: string, over: Partial<PastWeek> = {}): PastWeek => ({
    week: w,
    posts: [{ file, slug: net.slug, postOn: null }],
    schedule: { kind: "armed", armed: [] },
    outcomes: {},
    ...over,
  });

  it("takes when the group's last post went up from its recorded result", () => {
    const weeks = [
      week("2026-11-09", {
        outcomes: { [file]: { status: "pending-approval", at: "2026-11-11T02:04:17Z" } },
      }),
      week("2026-11-16", {
        schedule: { kind: "armed", armed: [{ file, at: "2026-11-20T13:26:29Z", sha: "x" }] },
        outcomes: { [file]: { status: "pending-approval", at: "2026-11-20T14:13:45Z" } },
      }),
    ];
    expect(lastPostAt(weeks, net, "2026-11-30")).toBe("2026-11-20T14:13:45Z");
    expect(lastPostAt(weeks, net, "2026-11-16")).toBe("2026-11-11T02:04:17Z");
  });

  // A miss sent nothing; a failure may have gone up, so it still counts.
  it("skips a missed or skipped post, and counts a failed one", () => {
    const weeks = [
      week("2026-11-09", {
        outcomes: { [file]: { status: "published", at: "2026-11-11T02:04:00Z" } },
      }),
      week("2026-11-16", {
        outcomes: { [file]: { status: "missed", at: "2026-11-21T04:00:00Z", error: "x" } },
      }),
    ];
    expect(lastPostAt(weeks, net, "2026-11-23")).toBe("2026-11-11T02:04:00Z");
    weeks[1].outcomes[file] = { status: "failed", at: "2026-11-20T02:10:00Z", error: "x" };
    expect(lastPostAt(weeks, net, "2026-11-23")).toBe("2026-11-20T02:10:00Z");
    // #109: a skipped post (its group dropped after arming) never went up either.
    weeks[1].outcomes[file] = { status: "skipped", at: "2026-11-20T02:10:00Z", error: "x" };
    expect(lastPostAt(weeks, net, "2026-11-23")).toBe("2026-11-11T02:04:00Z");
  });

  it("uses the armed time while the post has no result yet", () => {
    const weeks = [
      week("2026-11-30", {
        schedule: { kind: "armed", armed: [{ file, at: "2026-12-02T02:06:00Z", sha: "x" }] },
      }),
    ];
    expect(lastPostAt(weeks, net, "2026-12-07")).toBe("2026-12-02T02:06:00Z");
  });

  // 2026-10-19 and 2026-10-26 were posted by hand: no schedule, no results.
  it("falls back to the Post on date in a week posted by hand", () => {
    const weeks = [
      week("2026-10-26", {
        schedule: { kind: "none" },
        posts: [{ file, slug: net.slug, postOn: "2026-10-31" }],
      }),
    ];
    expect(lastPostAt(weeks, net, "2026-11-02")).toBe(publishAt(net, "2026-10-31"));
  });

  // In an armed week a post that was never armed never went up.
  it("ignores a post that was written but never armed in a scheduled week", () => {
    const other = { file: "13-singapore-events.md", at: "2026-11-19T02:06:00Z", sha: "x" };
    const weeks = [
      week("2026-11-16", {
        schedule: { kind: "armed", armed: [other] },
        posts: [{ file, slug: net.slug, postOn: "2026-11-21" }],
      }),
    ];
    expect(lastPostAt(weeks, net, "2026-11-23")).toBeUndefined();
  });

  it("refuses a post inside the gap and says when the group can post again", () => {
    const err = repostGapError(net, "2026-11-20T14:13:45Z", "2026-11-11T02:04:17Z");
    expect(err).toMatch(/^repost-gap: all-about-singapore-events/);
    expect(err).toContain("9.5 days");
    expect(err).toContain("not before Sat 21 Nov, 10.04am SGT");
    expect(repostGapError(net, "2026-12-02T02:06:00Z", "2026-11-20T14:13:45Z")).toBeNull();
  });

  it("passes a group with no gap rule, or with no earlier post", () => {
    expect(
      repostGapError(g("singapore-events"), "2026-11-20T14:13:45Z", "2026-11-19T02:04:17Z"),
    ).toBeNull();
    expect(repostGapError(net, "2026-11-20T14:13:45Z", undefined)).toBeNull();
  });

  // Week of 2026-12-07: #1's last post went up Wed 2 Dec 10.07am and #14's at
  // 2.21pm, so their Saturday slots (10.06am, 2.13pm) were minutes inside the
  // 10-day gap and both groups sat the weekend out.
  it("moves a post later on its own day when the gap ends after its slot", () => {
    const at = publishAtAfterGap(net, "2026-12-12", "2026-12-02T02:07:22.844Z");
    expect(publishAt(net, "2026-12-12")).toBe("2026-12-12T02:06:00Z");
    expect(at).toBe("2026-12-12T02:13:00Z"); // 10.13am SGT: the gap plus GAP_MARGIN_MINUTES
    expect(GAP_MARGIN_MINUTES).toBe(5);
    expect(repostGapError(net, at, "2026-12-02T02:07:22.844Z")).toBeNull();
    const arts = g("all-about-singapore-arts");
    expect(publishAtAfterGap(arts, "2026-12-12", "2026-12-02T06:21:08.905Z")).toBe(
      "2026-12-12T06:27:00Z",
    );
  });

  it("keeps the slot time when the gap ran out before it, or there is no gap", () => {
    expect(publishAtAfterGap(net, "2026-12-02", "2026-11-20T14:13:45Z")).toBe(
      publishAt(net, "2026-12-02"),
    );
    expect(publishAtAfterGap(net, "2026-12-02", undefined)).toBe(publishAt(net, "2026-12-02"));
    const noGap = g("singapore-events");
    expect(publishAtAfterGap(noGap, "2026-12-07", "2026-12-03T02:07:00Z")).toBe(
      publishAt(noGap, "2026-12-07"),
    );
  });

  // Moved past the Mac's hours or onto the next day it would post unseen or
  // on a date the post never named: keep the slot and let the arm refuse it.
  it("does not move a post out of the Mac's hours or off its day", () => {
    const late = "2026-12-02T09:41:00Z"; // + 10 days + margin = Sat 5.46pm SGT
    expect(publishAtAfterGap(net, "2026-12-12", late)).toBe(publishAt(net, "2026-12-12"));
    expect(repostGapError(net, publishAt(net, "2026-12-12"), late)).not.toBeNull();
    const nextDay = "2026-12-02T17:00:00Z"; // the gap ends Sun 13 Dec, 1.05am SGT
    expect(publishAtAfterGap(net, "2026-12-12", nextDay)).toBe(publishAt(net, "2026-12-12"));
  });
});

// The pool's post dates (`social:fb-pool`) read the gap from here, as --arm
// does. Until 2026-12-15 the pool read last week's `- Post on:` lines, so on
// the week of 14 Dec it skipped #14 for a gap from Sat 12 Dec — a post that
// was missed (the Mac was asleep) and never went up. Its last post was Wed
// 2 Dec, so Wed 16 Dec was free.
describe("lastPostedDate", () => {
  const arts = g("all-about-singapore-arts");
  const file = "14-all-about-singapore-arts.md";
  const weeks: PastWeek[] = [
    {
      week: "2026-11-30",
      posts: [{ file, slug: arts.slug, postOn: "2026-12-02" }],
      schedule: { kind: "armed", armed: [{ file, at: "2026-12-02T06:13:00Z", sha: "x" }] },
      outcomes: { [file]: { status: "pending-approval", at: "2026-12-02T06:21:08.905Z" } },
    },
    {
      week: "2026-12-07",
      posts: [{ file, slug: arts.slug, postOn: "2026-12-12" }],
      schedule: { kind: "armed", armed: [{ file, at: "2026-12-12T06:27:00Z", sha: "x" }] },
      outcomes: { [file]: { status: "missed", at: "2026-12-12T09:33:03.338Z", error: "x" } },
    },
  ];

  it("skips a missed post, so the group is not held back by a post that never went up", () => {
    expect(lastPostedDate(weeks, arts, "2026-12-14")).toBe("2026-12-02");
    expect(postDate(arts, "2026-12-18", lastPostedDate(weeks, arts, "2026-12-14"))).toBe(
      "2026-12-16",
    );
  });

  it("is the SGT date the post went up", () => {
    const late: PastWeek[] = [
      { ...weeks[0], outcomes: { [file]: { status: "published", at: "2026-12-02T16:30:00Z" } } },
    ];
    expect(lastPostedDate(late, arts, "2026-12-07")).toBe("2026-12-03");
  });

  it("is undefined when the group has never posted", () => {
    expect(lastPostedDate([], arts, "2026-12-14")).toBeUndefined();
  });
});

// #109: a group can move to DROPPED_FB_GROUPS (or out of FB_GROUPS) after its
// week was armed. --due read `post.group!.name` of undefined, crashed on that
// post every run and held back every post after it.
describe("dueTarget", () => {
  const now = new Date("2026-12-20T14:46:00Z");
  const post = (url: string) =>
    parseFbPost(`# x\n\n- Group: ${url}\n- Image: \`card.png\`\n\n---\n\nText\n`);

  it("sends a post whose group is still in FB_GROUPS to that group", () => {
    const events = g("all-about-singapore-events");
    expect(dueTarget(post(events.url), "2026-12-25", now)).toEqual({ group: events });
  });

  it("skips a post whose group was dropped, naming it and why", () => {
    const d = DROPPED_FB_GROUPS[0];
    expect(dueTarget(post(d.url), "2026-12-25", now)).toEqual({
      skipped: {
        status: "skipped",
        at: "2026-12-20T14:46:00.000Z",
        error: `dropped-group: ${d.name} (dropped ${d.dropped}: ${d.why})`,
      },
    });
  });

  // e.g. a group whose URL was edited in FB_GROUPS after the week was armed.
  it("skips a post whose group is in neither list, naming its URL", () => {
    const url = "https://www.facebook.com/groups/no-such-group/";
    expect(dueTarget(post(url), "2026-12-25", now)).toEqual({
      skipped: {
        status: "skipped",
        at: "2026-12-20T14:46:00.000Z",
        error: `unknown-group: ${url}`,
      },
    });
  });
});
