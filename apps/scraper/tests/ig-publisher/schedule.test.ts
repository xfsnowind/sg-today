/**
 * Scheduling logic for the IG auto-publisher.
 *
 * NOTE ON POLICY: this worker publishes WITHOUT a human in the loop, which
 * deliberately departs from `sg-today-social-publish`'s "never auto-publish"
 * rule. Owner's decision (2026-08-26). The guards below are what make that
 * defensible — validation before accepting, a staleness cut-off so a delayed
 * alarm cannot post days late, and an attempt ceiling.
 */
import { describe, expect, it } from "vitest";
import {
  nextDue,
  nextAlarmAt,
  validatePost,
  isStale,
  MAX_ATTEMPTS,
  STALE_AFTER_MS,
  matchesSlot,
  type ScheduledPost,
} from "../../../../workers/ig-publisher/src/schedule.js";
import { publishAtFor } from "../../../../workers/ig-publisher/src/slots.js";

// Fixed "current time" for these tests: Tue 2026-09-01 00:00 UTC. Pinned rather
// than Date.now() so the suite cannot start failing tomorrow — but kept near the
// real date so the fixtures below read as plausible, not as some far-future year.
const NOW = 1_788_220_800_000;
// Wed 2026-09-02 08:00 SGT — a real `family` slot just after NOW, so the base
// fixture satisfies both the future check and the slot cross-check, and each only
// fires when a test deliberately breaks it.
const FAMILY_SLOT = publishAtFor("family", "2026-09-02")!;
const post = (over: Partial<ScheduledPost> = {}): ScheduledPost => ({
  id: "2026-09-02/family",
  publishAt: NOW + 1000,
  videoUrl: "https://cdn.sgtoday.sg/x/reel.mp4",
  caption: "hi",
  theme: "family",
  state: "pending",
  attempts: 0,
  ...over,
});

describe("nextDue", () => {
  it("returns a post whose time has come", () => {
    expect(nextDue([post({ publishAt: NOW - 1 })], NOW)?.id).toBe("2026-09-02/family");
  });

  it("ignores future posts", () => {
    expect(nextDue([post({ publishAt: NOW + 60_000 })], NOW)).toBeNull();
  });

  it("ignores anything already published or failed", () => {
    const done = [
      post({ id: "a", publishAt: NOW - 1, state: "published" }),
      post({ id: "b", publishAt: NOW - 1, state: "failed" }),
    ];
    expect(nextDue(done, NOW)).toBeNull();
  });

  it("drains a backlog oldest-first", () => {
    const posts = [
      post({ id: "late", publishAt: NOW - 10 }),
      post({ id: "earliest", publishAt: NOW - 1000 }),
    ];
    expect(nextDue(posts, NOW)?.id).toBe("earliest");
  });
});

describe("nextAlarmAt", () => {
  it("picks the soonest future post", () => {
    const posts = [
      post({ id: "b", publishAt: NOW + 5000 }),
      post({ id: "a", publishAt: NOW + 100 }),
    ];
    expect(nextAlarmAt(posts, NOW)).toBe(NOW + 100);
  });

  it("returns null when nothing is pending", () => {
    expect(nextAlarmAt([post({ state: "published" })], NOW)).toBeNull();
  });

  it("arms immediately for an overdue pending post rather than stranding it", () => {
    // Regression, 2026-08-31: week-preview's container was still IN_PROGRESS
    // when the 60s poll ran out, so alarm() put it back to `pending` for a
    // retry. But this function only considered publishAt > now, so the retry
    // alarm was never set — the next alarm went to Tuesday's post and Monday's
    // sat pending until isStale abandoned it. attempts stopped at 1 of 6.
    expect(nextAlarmAt([post({ publishAt: NOW - 1 })], NOW)).toBe(NOW);
  });

  it("prefers an overdue post over a future one, so a backlog drains first", () => {
    const posts = [
      post({ id: "future", publishAt: NOW + 5000 }),
      post({ id: "late", publishAt: NOW - 60_000 }),
    ];
    expect(nextAlarmAt(posts, NOW)).toBe(NOW);
  });

  it("still ignores an overdue post that is no longer pending", () => {
    expect(nextAlarmAt([post({ publishAt: NOW - 1, state: "failed" })], NOW)).toBeNull();
    expect(nextAlarmAt([post({ publishAt: NOW - 1, state: "published" })], NOW)).toBeNull();
  });
});

describe("isStale", () => {
  it("accepts a post firing on time", () => {
    expect(isStale(post({ publishAt: NOW }), NOW + 60_000)).toBe(false);
  });

  it("rejects one firing long after its slot", () => {
    // A worker outage must not cause Friday's post to go out on Sunday.
    expect(isStale(post({ publishAt: NOW }), NOW + STALE_AFTER_MS + 1)).toBe(true);
  });

  it("is 20h — wide enough to recover a same-day miss, inside the container's 24h life", () => {
    // Raised from 6h on 2026-08-31. The old value was tuned as if the CONTENT
    // went stale, but a "what's on this week" carousel does not expire in a few
    // hours; what actually expires is the Graph container (24h). 6h also sat
    // dangerously close to the observed GitHub Actions trigger drift (median
    // 84min, several 3-9h days), so a late alarm could abandon a good post.
    expect(STALE_AFTER_MS).toBe(20 * 60 * 60 * 1000);
  });

  it("still recovers a post found hours late", () => {
    // The 2026-08-31 incident was noticed 2.3h after the slot. Under the old 6h
    // ceiling, finding it 4h later would have been too late.
    expect(isStale(post({ publishAt: NOW }), NOW + 10 * 3600_000)).toBe(false);
  });

  it("still refuses to publish a post a full day late", () => {
    // The guard must keep its point: Monday's post never goes out on Tuesday.
    expect(isStale(post({ publishAt: NOW }), NOW + 24 * 3600_000)).toBe(true);
  });
});

describe("validatePost", () => {
  it("accepts a well-formed post", () => {
    expect(validatePost(post({ publishAt: FAMILY_SLOT }), NOW)).toEqual([]);
  });

  it("rejects a past publishAt", () => {
    expect(validatePost(post({ publishAt: NOW - 1 }), NOW)).toContain("publishAt is in the past");
  });

  it("rejects a non-https url", () => {
    expect(validatePost(post({ videoUrl: "http://cdn.sgtoday.sg/x.mp4" }), NOW).join()).toMatch(
      /https/,
    );
  });

  it("rejects an unreachable host — Meta fetches the URL server-side", () => {
    const errs = validatePost(post({ videoUrl: "https://localhost/x.mp4" }), NOW);
    expect(errs.join()).toMatch(/publicly reachable/);
  });

  it("collects every problem at once rather than stopping at the first", () => {
    const errs = validatePost({ id: "", caption: " " }, NOW);
    expect(errs.length).toBeGreaterThan(2);
  });

  it("caps attempts at the alarm retry budget", () => {
    expect(MAX_ATTEMPTS).toBe(6);
  });
});

/**
 * Cross-checking a post against its theme's fixed slot.
 *
 * The four slots are fixed (Mon/Wed 08:00, Fri/Sun 17:30 SGT), so a `publishAt`
 * that does not land on its theme's slot means someone hand-computed the epoch
 * and got it wrong — which otherwise schedules fine and just posts at the wrong
 * time. Cheap to check, and the alternative is finding out from the feed.
 */
describe("slot cross-check", () => {
  it("accepts a publishAt that matches the theme's slot", () => {
    // Mon 2026-08-31 08:00 SGT
    const at = publishAtFor("week-preview", "2026-08-31")!;
    expect(matchesSlot({ theme: "week-preview", publishAt: at })).toBe(true);
  });

  it("rejects an hour-off timestamp — the classic manual-conversion slip", () => {
    const at = publishAtFor("week-preview", "2026-08-31")! + 3_600_000;
    expect(matchesSlot({ theme: "week-preview", publishAt: at })).toBe(false);
  });

  it("rejects the right hour with the wrong minute", () => {
    const at = publishAtFor("weekend-essentials", "2026-10-16")! - 30 * 60_000; // Fri 17:00, not 17:30
    expect(matchesSlot({ theme: "weekend-essentials", publishAt: at })).toBe(false);
  });

  it("rejects a right-time-wrong-day timestamp", () => {
    // Wednesday's 08:00 is a valid instant, but not for week-preview.
    const at = publishAtFor("family", "2026-09-02")!;
    expect(matchesSlot({ theme: "week-preview", publishAt: at })).toBe(false);
  });

  // The two Friday themes share a weekday, so a swapped slot passes the
  // weekday check and would post the evening guide at 17:30, too late to plan.
  it("accepts friday-night at Fri 08:00 and rejects it at the weekend-essentials time", () => {
    const morning = publishAtFor("friday-night", "2026-10-16")!;
    const evening = publishAtFor("weekend-essentials", "2026-10-16")!;
    expect(matchesSlot({ theme: "friday-night", publishAt: morning })).toBe(true);
    expect(matchesSlot({ theme: "friday-night", publishAt: evening })).toBe(false);
    expect(matchesSlot({ theme: "weekend-essentials", publishAt: morning })).toBe(false);
  });

  it("accepts the Saturday 09:00 repeat of weekend-essentials", () => {
    const at = publishAtFor("weekend-essentials", "2026-10-10")!;
    expect(matchesSlot({ theme: "weekend-essentials", publishAt: at })).toBe(true);
  });

  it("rejects Saturday at the Friday time — each repeat has its own time", () => {
    // Sat 2026-10-10 17:30 SGT = 09:30 UTC: right theme, right day, wrong hour.
    const at = Date.UTC(2026, 9, 10, 9, 30);
    expect(matchesSlot({ theme: "weekend-essentials", publishAt: at })).toBe(false);
  });

  it("names every allowed slot when a repeat-theme post misses them all", () => {
    const at = Date.UTC(2026, 9, 10, 9, 30);
    const errs = validatePost(
      {
        id: "2026-10-10/weekend-essentials",
        publishAt: at,
        videoUrl: "https://cdn.sgtoday.sg/x.mp4",
        caption: "c",
        theme: "weekend-essentials",
      },
      Date.UTC(2026, 9, 1),
    );
    expect(errs.join(" ")).toMatch(/Fri 17:30 SGT or Sat 09:00 SGT/);
  });

  it("passes themes with no fixed slot rather than blocking them", () => {
    // weekend-guide is ad-hoc only; refusing it would break manual scheduling.
    expect(matchesSlot({ theme: "weekend-guide", publishAt: Date.now() })).toBe(true);
  });
});
