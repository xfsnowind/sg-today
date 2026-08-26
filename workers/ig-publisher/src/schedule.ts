/**
 * Pure scheduling logic — kept out of the Durable Object so it is testable
 * without a Workers runtime.
 */

export interface ScheduledPost {
  /** `{date}/{theme}`, e.g. `2026-09-01/family`. Unique per post. */
  id: string;
  /** Publish moment, epoch ms (UTC). */
  publishAt: number;
  /** Public URL Meta will fetch. Must be reachable anonymously. */
  videoUrl: string;
  caption: string;
  theme: string;
  state: "pending" | "publishing" | "published" | "failed";
  attempts: number;
  containerId?: string;
  mediaId?: string;
  error?: string;
}

/** Hard ceiling on attempts, matching the alarm retry budget. */
export const MAX_ATTEMPTS = 6;

/**
 * A container expires 24h after creation, so a post whose alarm fires far later
 * than planned (worker outage, a schedule set in the past) must not silently
 * publish stale content days late.
 */
export const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

export function isStale(post: ScheduledPost, now: number): boolean {
  return now - post.publishAt > STALE_AFTER_MS;
}

/** Next post due, or null. Earliest first so a backlog drains in order. */
export function nextDue(posts: ScheduledPost[], now: number): ScheduledPost | null {
  const due = posts
    .filter((p) => p.state === "pending" && p.publishAt <= now)
    .sort((a, b) => a.publishAt - b.publishAt);
  return due[0] ?? null;
}

/** Earliest future publishAt, for setting the next alarm. */
export function nextAlarmAt(posts: ScheduledPost[], now: number): number | null {
  const future = posts
    .filter((p) => p.state === "pending")
    .map((p) => p.publishAt)
    .filter((t) => t > now)
    .sort((a, b) => a - b);
  return future[0] ?? null;
}

/**
 * Validate before accepting a schedule. Rejecting early beats discovering at
 * publish time that a URL 404s, because by then the alarm has already fired and
 * the post is late.
 */
export function validatePost(p: Partial<ScheduledPost>, now: number): string[] {
  const errs: string[] = [];
  if (!p.id) errs.push("id is required");
  if (!p.theme) errs.push("theme is required");
  if (!p.caption?.trim()) errs.push("caption is required");
  if (typeof p.publishAt !== "number" || Number.isNaN(p.publishAt)) {
    errs.push("publishAt must be an epoch-ms number");
  } else if (p.publishAt < now) {
    errs.push("publishAt is in the past");
  }
  if (!p.videoUrl) errs.push("videoUrl is required");
  else if (!/^https:\/\//.test(p.videoUrl)) errs.push("videoUrl must be https");
  // Meta fetches this URL itself, so a localhost or private host can never work.
  else if (/localhost|127\.0\.0\.1|:\/\/10\.|:\/\/192\.168\./.test(p.videoUrl)) {
    errs.push("videoUrl must be publicly reachable — Meta fetches it server-side");
  }
  return errs;
}
