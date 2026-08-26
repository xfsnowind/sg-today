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
  type ScheduledPost,
} from "../../../../workers/ig-publisher/src/schedule.js";

const NOW = 1_800_000_000_000;
const post = (over: Partial<ScheduledPost> = {}): ScheduledPost => ({
  id: "2026-09-01/family",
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
    expect(nextDue([post({ publishAt: NOW - 1 })], NOW)?.id).toBe("2026-09-01/family");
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

  it("ignores overdue posts — those are for nextDue, not a future alarm", () => {
    expect(nextAlarmAt([post({ publishAt: NOW - 1 })], NOW)).toBeNull();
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
});

describe("validatePost", () => {
  it("accepts a well-formed post", () => {
    expect(validatePost(post(), NOW)).toEqual([]);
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
