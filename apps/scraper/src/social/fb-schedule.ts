/**
 * When each Facebook group post goes up, and whether it still should.
 *
 * Owner, 2026-11-03: the posts are published by our own schedule — a
 * `social:fb-publish -- --arm` after review writes the week's `_schedule.json`,
 * and a launchd job runs `--due` every 10 minutes, posting through the
 * web-access CDP proxy into the owner's logged-in Chrome. This file is the
 * clock; the browser flow lives in `scripts/social-fb-publish.ts`.
 */
import type { FbGroup } from "./fb-groups.js";
import { fromSGTWallClock } from "../lib/sgt-time.js";

/** An "any time" slot (admin-approved groups) posts at this SGT time. */
const ANY_TIME = "09:00";
/** A post more than this late is missed, not posted: its list may be stale. */
export const GRACE_HOURS = 3;

/** One armed post in `_schedule.json`. */
export interface Armed {
  file: string;
  /** UTC instant to publish at. */
  at: string;
  /** sha256 of the post file when armed: an edit after arming needs a re-arm. */
  sha: string;
}

/** One result in `_published.json`. */
export interface Result {
  status: "published" | "pending-approval" | "failed" | "missed";
  /** When the result was recorded (UTC). */
  at: string;
  error?: string;
}

/** `8–9pm` → `20:00`, `11.30am–12pm` → `11:30`; any other text → 09:00. */
export function slotStart(time: string): string {
  const m = /^(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm)?\s*[–-]\s*\d{1,2}(?:[.:]\d{2})?\s*(am|pm)/i.exec(
    time.trim(),
  );
  if (!m) return ANY_TIME;
  const own = m[3]?.toLowerCase();
  let h = Number(m[1]);
  if (own) h = (h % 12) + (own === "pm" ? 12 : 0);
  // A start without its own am/pm takes the end's, except "12–1pm": noon.
  else if (h !== 12) h += m[4].toLowerCase() === "pm" ? 12 : 0;
  return `${String(h).padStart(2, "0")}:${m[2] ?? "00"}`;
}

/** 0–19 minutes after the slot, fixed per group, so posts don't all land on the hour. */
export function jitterMinutes(slug: string): number {
  let h = 0;
  for (const c of slug) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 20;
}

/** The UTC instant a group's post for `postDate` (SGT `YYYY-MM-DD`) goes up. */
export function publishAt(g: FbGroup, postDate: string): string {
  const d = fromSGTWallClock(`${postDate}T${slotStart(g.slot.time)}`).plus({
    minutes: jitterMinutes(g.slug),
  });
  return d.toUTC().toISO({ suppressMilliseconds: true })!;
}

export type PostState = "waiting" | "due" | "missed" | "done" | "failed";

export function stateOf(a: Armed, r: Result | undefined, now: Date): PostState {
  if (r) return r.status === "failed" ? "failed" : r.status === "missed" ? "missed" : "done";
  const at = Date.parse(a.at);
  if (now.getTime() < at) return "waiting";
  return now.getTime() < at + GRACE_HOURS * 3600e3 ? "due" : "missed";
}
