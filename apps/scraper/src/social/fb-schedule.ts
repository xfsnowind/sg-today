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
import { SGT, fromISO, fromSGTWallClock, toUtcIso } from "../lib/sgt-time.js";

/** An "any time" slot (admin-approved groups) posts at this SGT time. */
const ANY_TIME = "09:00";
/**
 * A late post still goes up until Saturday 12pm SGT of its weekend, and never
 * gets less than GRACE_HOURS after its slot. Owner, 2026-11-04: the Mac is not
 * always on, so posts catch up when it comes back; after that the weekend has
 * started and the list is stale, so the post is missed. Owner, 2026-11-28:
 * moved from 10am to 12pm — the Mac opens at 10am (MAC_HOURS), so a post
 * missed on Friday had no Saturday window at all.
 *
 * A Monday or Tuesday post is a list of the whole week (owner, 2026-12-01):
 * it catches up until 12pm the next day, while most of the week is still
 * ahead.
 */
export const GRACE_HOURS = 3;
const CATCH_UP_UNTIL = { weekday: 6, time: "12:00" }; // Saturday
const WEEK_LIST_DAYS = new Set([1, 2]); // Monday, Tuesday
/** Posts go out at least this far apart, so a catch-up is not a burst. */
export const MIN_GAP_MINUTES = 15;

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

/**
 * Owner, 2026-11-28: the Mac is open 10am–6pm SGT, so every post goes up in
 * those hours. A group's `slot.time` stays its best time (when its members
 * read); a slot outside these hours moves to the nearest edge on the same day.
 * On 2026-11-23's week the 8–9am and 8–9pm slots all went up the next morning
 * at ~9.46am as catch-ups, when the Mac came back.
 */
export const MAC_HOURS = { from: "10:00", to: "18:00" } as const;
/**
 * The latest post time: an hour before the Mac closes leaves room for the
 * jitter (≤ 19 min), MIN_GAP_MINUTES between Friday's evening groups and a
 * held retry.
 */
const LATEST_POST = "17:00";

/** The SGT `HH:MM` a group posts at: its slot's start, moved into MAC_HOURS. */
export function postTime(slot: FbGroup["slot"]): string {
  const start = slotStart(slot.time);
  if (start < MAC_HOURS.from) return MAC_HOURS.from;
  if (start > LATEST_POST) return LATEST_POST;
  return start;
}

/** `17:00` → `5pm`, `10:30` → `10.30am`. */
function clock(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const h12 = h % 12 || 12;
  return `${h12}${m ? `.${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
}

/** The post time for a post's `- Post on:` line, naming the group's own slot when moved. */
export function postTimeLabel(slot: FbGroup["slot"]): string {
  const t = postTime(slot);
  if (t === slotStart(slot.time) && t !== ANY_TIME) return slot.time;
  return /^any time/i.test(slot.time)
    ? `${clock(t)} (${slot.time})`
    : `${clock(t)} (group's best: ${slot.time})`;
}

/** The UTC instant a group's post for `postDate` (SGT `YYYY-MM-DD`) goes up. */
export function publishAt(g: FbGroup, postDate: string): string {
  const d = fromSGTWallClock(`${postDate}T${postTime(g.slot)}`).plus({
    minutes: jitterMinutes(g.slug),
  });
  return d.toUTC().toISO({ suppressMilliseconds: true })!;
}

/** The last moment (UTC ISO) a post armed for `at` may still go up. */
export function catchUpUntil(at: string): string {
  const slot = fromISO(at).setZone(SGT);
  const day = WEEK_LIST_DAYS.has(slot.weekday)
    ? slot.plus({ days: 1 })
    : slot.plus({ days: (CATCH_UP_UNTIL.weekday - slot.weekday + 7) % 7 });
  const deadline = fromSGTWallClock(`${day.toISODate()}T${CATCH_UP_UNTIL.time}`);
  const floor = slot.plus({ hours: GRACE_HOURS });
  return toUtcIso(deadline > floor ? deadline : floor);
}

/** Whether the last post attempt (anything but a miss) was under MIN_GAP_MINUTES ago. */
export function tooSoon(results: Result[], now: Date): boolean {
  return results.some(
    (r) => r.status !== "missed" && now.getTime() - Date.parse(r.at) < MIN_GAP_MINUTES * 60e3,
  );
}

/**
 * How far past its slot a post is, for notifications. 2026-11-19/20: #10 went
 * up 21h44m late and nothing said so; a held post's notice has to read
 * differently on day 2 than at minute 10.
 */
export function lateness(at: string, now: Date): string {
  const m = Math.floor((now.getTime() - Date.parse(at)) / 60e3);
  if (m <= 0) return "not late yet";
  if (m < 60) return `${m} min late`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h late`;
  return `${Math.floor(h / 24)} d${h % 24 ? ` ${h % 24} h` : ""} late`;
}

/**
 * A post held (nothing sent, retried every 10-minute run) notifies at most
 * this often, so a dead browser is reported without a notice every run.
 */
export const HOLD_ALERT_EVERY_MINUTES = 60;

/** Whether a held post should notify again, given when it last did. */
export function holdAlertDue(lastAlertAt: string | undefined, now: Date): boolean {
  return !lastAlertAt || now.getTime() - Date.parse(lastAlertAt) >= HOLD_ALERT_EVERY_MINUTES * 60e3;
}

export type PostState = "waiting" | "due" | "missed" | "done" | "failed";

export function stateOf(a: Armed, r: Result | undefined, now: Date): PostState {
  if (r) return r.status === "failed" ? "failed" : r.status === "missed" ? "missed" : "done";
  const at = Date.parse(a.at);
  if (now.getTime() < at) return "waiting";
  return now.getTime() < Date.parse(catchUpUntil(a.at)) ? "due" : "missed";
}
