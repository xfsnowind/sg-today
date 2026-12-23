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
import { lintFbPost, type FbPost } from "./fb-lint.js";
import { SGT, fromISO, fromSGTWallClock, toUtcIso } from "../lib/dates/sgt-time.js";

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

/**
 * What became of an armed post, as `_published.json` records it. `at` is when
 * it was recorded (UTC). `sending` is never in the file: `readWeekState` gives
 * it to a post that was clicked, at the time of the click, while no result is
 * there (#530). A `failed` post may be up all the same. `missed` and `skipped`
 * sent nothing: `skipped` is a post `--due` would not send because its group
 * was dropped after arming (#109), or because the same post was already sent
 * from another folder.
 */
export type Outcome =
  | { status: "sending"; at: string }
  | { status: "published" | "pending-approval"; at: string }
  | { status: "failed"; at: string; error: string }
  | { status: "missed"; at: string; error: string }
  | { status: "skipped"; at: string; error: string };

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

/** Whether an outcome may have put the post up: all but a miss or a skip. */
const sent = (o: Outcome) => o.status !== "missed" && o.status !== "skipped";

/**
 * Whether the last post attempt (anything that sent) was under MIN_GAP_MINUTES
 * ago. A time further ahead than that is a slip in a result added by hand, and
 * holds nothing: 10:55 SGT written as 10:55Z stopped every post for 8 hours.
 */
export function tooSoon(recent: Outcome[], now: Date): boolean {
  return recent.some(
    (o) => sent(o) && Math.abs(now.getTime() - Date.parse(o.at)) < MIN_GAP_MINUTES * 60e3,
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

/** Whether a held post should notify again, given when it last did. A time that cannot be read is never. */
export function holdAlertDue(lastAlertAt: string | undefined, now: Date): boolean {
  const since = now.getTime() - Date.parse(lastAlertAt ?? "");
  return !(since < HOLD_ALERT_EVERY_MINUTES * 60e3);
}

/** One earlier week folder, as the repost gap reads it. */
export interface PastWeek {
  /** The folder name: the week's Monday. */
  week: string;
  /** Its post files, the group each one is for, and its `- Post on:` date. */
  posts: { file: string; slug: string; postOn: string | null }[];
  /**
   * `_schedule.json`. A week without one was posted by hand (2026-10-19,
   * 10-26): kind `none`. A disarmed week keeps the file, so it is `armed` with
   * no posts.
   */
  schedule: { kind: "armed"; armed: Armed[] } | { kind: "none" };
  /** `_published.json`. */
  outcomes: Record<string, Outcome>;
}

/**
 * When the group's latest post before `beforeWeek` went up (UTC ISO): its
 * recorded result's time, else its armed time while it has no result yet,
 * else, in a week posted by hand, its `- Post on:` date at the group's post
 * time. A missed or skipped post sent nothing and is passed over; a failed
 * one may have gone up, so it counts. A post never armed in a scheduled week,
 * or disarmed before it went up, never went up.
 */
export function lastPostAt(weeks: PastWeek[], g: FbGroup, beforeWeek: string): string | undefined {
  const earlier = weeks
    .filter((w) => w.week < beforeWeek)
    .sort((a, b) => b.week.localeCompare(a.week));
  for (const w of earlier) {
    const post = w.posts.find((p) => p.slug === g.slug);
    if (!post) continue;
    const o = w.outcomes[post.file];
    if (o) {
      if (!sent(o)) continue;
      return o.at;
    }
    if (w.schedule.kind === "armed") {
      const a = w.schedule.armed.find((x) => x.file === post.file);
      if (a) return a.at;
    } else if (post.postOn) return publishAt(g, post.postOn);
  }
  return undefined;
}

/**
 * The SGT date of `lastPostAt`, for `postDate`'s gap in the pool. A missed
 * post is skipped there too: on the week of 2026-12-14 the pool read #14's
 * `- Post on: Sat 12 Dec` line and skipped the group, but that post was
 * missed and never went up.
 */
export function lastPostedDate(
  weeks: PastWeek[],
  g: FbGroup,
  beforeWeek: string,
): string | undefined {
  const at = lastPostAt(weeks, g, beforeWeek);
  return at ? fromISO(at).setZone(SGT).toISODate()! : undefined;
}

/** `Sat 21 Nov, 10.04am SGT`. */
function sgtLabel(iso: string): string {
  const d = fromISO(iso).setZone(SGT);
  return `${d.toFormat("ccc d LLL")}, ${clock(d.toFormat("HH:mm"))} SGT`;
}

/**
 * Why a group with a repost gap may not post at `at` (UTC ISO), or null.
 * The All About network's rule is "To post about it again … leave 10+ days",
 * counted here from when the last post went up (`lastPostAt`), not from the
 * date on last week's `- Post on:` line, which is what postDate reads. On
 * 2026-11-20 #1 was re-armed and went up 9.5 days after its previous post.
 */
export function repostGapError(g: FbGroup, at: string, last: string | undefined): string | null {
  if (!g.repostGapDays || !last) return null;
  const gap = Date.parse(at) - Date.parse(last);
  if (gap >= g.repostGapDays * 864e5) return null;
  const from = fromISO(last).plus({ days: g.repostGapDays }).toUTC().toISO()!;
  return (
    `repost-gap: ${g.slug} would go up ${(gap / 864e5).toFixed(1)} days after its last post ` +
    `(${sgtLabel(last)}); its rule needs ${g.repostGapDays}, so not before ${sgtLabel(from)}`
  );
}

/**
 * Minutes left after a repost gap runs out before a post moved by
 * `publishAtAfterGap` goes up: `last` is when our run recorded the post, and
 * Facebook's own timestamp on it can differ by a minute or so.
 */
export const GAP_MARGIN_MINUTES = 5;

/**
 * `publishAt`, moved later on the same day when the group's repost gap since
 * `last` ends after the slot. 2026-12-07's week: #1's last post went up Wed
 * 2 Dec 10.07am and #14's 2.21pm, so their Saturday slots (10.06am, 2.13pm)
 * fell minutes inside the 10-day gap and both groups sat the weekend out.
 * A post is never moved onto another day or past the Mac's hours (it would
 * go up unseen, or on a date its `- Post on:` line does not name): it keeps
 * its slot, and `repostGapError` refuses it at arm time as before.
 */
export function publishAtAfterGap(g: FbGroup, postDate: string, last: string | undefined): string {
  const at = publishAt(g, postDate);
  if (!g.repostGapDays || !last) return at;
  let earliest = fromISO(last).plus({ days: g.repostGapDays, minutes: GAP_MARGIN_MINUTES });
  if (earliest.second || earliest.millisecond)
    earliest = earliest.startOf("minute").plus({ minutes: 1 });
  if (earliest <= fromISO(at)) return at;
  const local = earliest.setZone(SGT);
  const close = fromSGTWallClock(`${postDate}T${MAC_HOURS.to}`).minus({
    minutes: MIN_GAP_MINUTES,
  });
  if (local.toISODate() !== postDate || local >= close) return at;
  return earliest.toUTC().toISO({ suppressMilliseconds: true })!;
}

/**
 * Where `--due` sends a due post: its group, or, when that group left
 * FB_GROUPS after the week was armed (#109), the `skipped` result to record,
 * with the lint's reason. A dropped group is never posted to, and the posts
 * after it still go up.
 */
export function dueTarget(
  post: FbPost,
  friday: string,
  now: Date,
): { group: FbGroup } | { skipped: Extract<Outcome, { status: "skipped" }> } {
  if (post.group) return { group: post.group };
  const [why] = lintFbPost(post, friday);
  return { skipped: { status: "skipped", at: now.toISOString(), error: why.message } };
}

/** Where an armed post stands. Worked out on every run, never stored. */
export type PostState =
  | { kind: "waiting" }
  /** Goes up on a run before `until`. */
  | { kind: "due"; until: string }
  /** Past its catch-up with no outcome yet: `--due` records the miss. */
  | { kind: "expired" }
  /** Post was clicked and no result is on record. Never sent again. */
  | { kind: "sending" }
  /** Has an outcome, so it is never sent again. */
  | { kind: "settled"; outcome: Outcome };

export function stateOf(a: Armed, o: Outcome | undefined, now: Date): PostState {
  if (o?.status === "sending") return { kind: "sending" };
  if (o) return { kind: "settled", outcome: o };
  if (now.getTime() < Date.parse(a.at)) return { kind: "waiting" };
  const until = catchUpUntil(a.at);
  return now.getTime() < Date.parse(until) ? { kind: "due", until } : { kind: "expired" };
}
