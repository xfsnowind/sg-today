import { slotsFor, THEME_SLOTS } from "./slots.js";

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
  /** When alarm() wrote `publishing`, epoch ms. Absent on posts stored before #106's fix. */
  publishingSince?: number;
  containerId?: string;
  mediaId?: string;
  error?: string;
}

/** Hard ceiling on attempts, matching the alarm retry budget. */
export const MAX_ATTEMPTS = 6;

/**
 * How late a post may still publish before it is abandoned.
 *
 * Raised 6h → 20h on 2026-08-31. The original value was tuned as if the CONTENT
 * went stale, but these carousels list "what's on this week" — a few hours late
 * costs nothing. What genuinely expires is the Graph container (24h), so 20h
 * keeps a 4h margin and still guarantees the real invariant: Monday's post never
 * goes out on Tuesday, because the next slot arrives first.
 *
 * 6h was also uncomfortably close to observed infrastructure drift (GitHub
 * Actions trigger delay ran a median of 84min with several 3-9h days), which
 * would have abandoned a perfectly good post for being noticed late. The
 * 2026-08-31 miss was found 2.3h in; under 6h, spotting it after lunch would
 * have been too late.
 */
export const STALE_AFTER_MS = 20 * 60 * 60 * 1000;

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
  const pending = posts.filter((p) => p.state === "pending").map((p) => p.publishAt);
  if (pending.length === 0) return null;

  // An OVERDUE pending post must arm the alarm for `now`, not be skipped.
  // Skipping it is how 2026-08-31/week-preview was lost: its container was
  // still IN_PROGRESS when the 60s poll expired, alarm() correctly returned it
  // to `pending` for a retry, and then no alarm was ever set for it — the next
  // alarm belonged to Tuesday's post, so Monday's sat at attempts=1 of 6 until
  // isStale abandoned it. nextDue() already knows how to pick it up; it just
  // needs the runtime to call alarm() again.
  const overdue = pending.filter((t) => t <= now);
  if (overdue.length > 0) return now;

  return pending.filter((t) => t > now).sort((a, b) => a - b)[0] ?? null;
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
  // A theme with a fixed slot must land on it — see matchesSlot.
  if (p.theme && typeof p.publishAt === "number" && !matchesSlot(p)) {
    const slots = slotsFor(p.theme);
    if (slots.length) {
      const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      const allowed = slots
        .map(
          (s) =>
            `${days[s.weekday]} ${String(s.hour).padStart(2, "0")}:${String(s.minute).padStart(2, "0")} SGT`,
        )
        .join(" or ");
      errs.push(
        `publishAt does not match the ${p.theme} slot (${allowed}) — use publishAtFor() rather than converting by hand`,
      );
    }
  }
  if (!p.videoUrl) errs.push("videoUrl is required");
  else if (!/^https:\/\//.test(p.videoUrl)) errs.push("videoUrl must be https");
  // Meta fetches this URL itself, so a localhost or private host can never work.
  else if (/localhost|127\.0\.0\.1|:\/\/10\.|:\/\/192\.168\./.test(p.videoUrl)) {
    errs.push("videoUrl must be publicly reachable — Meta fetches it server-side");
  }
  return errs;
}

/**
 * Whether a post's `publishAt` actually lands on its theme's fixed slot.
 *
 * The four cadence slots are fixed, so a mismatch means the epoch was computed
 * by hand and got it wrong — an off-by-an-hour still schedules successfully and
 * simply posts at the wrong time. Themes with no fixed slot (weekend-guide is
 * ad-hoc) pass, since refusing them would block legitimate manual scheduling.
 */
export function matchesSlot(p: { theme?: string; publishAt?: number }): boolean {
  if (!p.theme || typeof p.publishAt !== "number") return true;
  const slots = slotsFor(p.theme);
  if (slots.length === 0) return true;

  // Compare in SGT wall-clock, which is what the slots are expressed in. A
  // theme with a repeat slot (weekend-essentials, Sat 09:00) may land on any.
  const sgt = new Date(p.publishAt + 8 * 3_600_000);
  return slots.some(
    (slot) =>
      sgt.getUTCDay() === slot.weekday &&
      sgt.getUTCHours() === slot.hour &&
      sgt.getUTCMinutes() === slot.minute,
  );
}

/** Exported for callers that want to show the expected slot in an error. */
export { THEME_SLOTS };
