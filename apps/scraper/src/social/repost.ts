/**
 * Repeat posts: a batch theme that goes out a SECOND time, as its own post.
 *
 * Owner's call 2026-10-03: the Friday weekend-essentials post repeats on
 * Saturday 09:00 SGT on Instagram and RedNote. The repeat lives in its own
 * publish-date folder (`{saturday}/{platform}/weekend-essentials/`) so every
 * downstream tool — lints, R2 sync, `social:reel`, the IG queue id
 * `{date}/{theme}`, the RedNote publish skill — works on it unchanged.
 *
 * Same event slides, NEW cover and NEW caption: RedNote may treat a second
 * identical note from one account as duplicate content (both carry 原创声明),
 * and a fresh cover + caption also reads as new on IG. Selection is NOT re-run —
 * the repeat carries Friday's audited events, minus any that have already
 * started by the Saturday slot (`pastEvents`, for the designer to drop).
 *
 * The IG worker's REPEAT_SLOTS (workers/ig-publisher/src/slots.ts) must agree;
 * repost.test.ts pins that.
 */
import type { Platform, ThemeKey } from "./types.js";

export interface Repost {
  theme: ThemeKey;
  /** Calendar days after the theme's own publish date. */
  dayOffset: number;
  /** SGT wall-clock time of the repeat. */
  hour: number;
  minute: number;
  platforms: Platform[];
}

export const REPOSTS: Repost[] = [
  {
    theme: "weekend-essentials",
    dayOffset: 1,
    hour: 9,
    minute: 0,
    platforms: ["rednote", "instagram"],
  },
];

export function repostFor(theme: string): Repost | undefined {
  return REPOSTS.find((r) => r.theme === theme);
}

/** The repeat's publish date (YYYY-MM-DD, SGT calendar) for a theme published on `date`. */
export function repostDate(date: string, r: Repost): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + r.dayOffset)).toISOString().slice(0, 10);
}

/** Epoch ms of the repeat's slot. SGT is fixed UTC+8 (no DST), as in slots.ts. */
export function repostInstant(date: string, r: Repost): number {
  const [y, m, d] = repostDate(date, r).split("-").map(Number);
  return Date.UTC(y, m - 1, d, r.hour - 8, r.minute);
}

/** Files that belong to the Friday post's cover, caption or build output — never copied. */
function isOwnedBySource(path: string): boolean {
  return (
    path === "caption.md" ||
    path === "post.json" || // rewritten, not copied
    path === "_render.json" || // describes the Friday render; the repeat renders its own cover
    path === "cover.jpg" ||
    path === "reel/00-cover.jpg" ||
    /^slides\/(00-)?cover\.html$/.test(path) ||
    /^reel-.*\.mp4$/.test(path) // social:reel rebuilds it under the repeat's date
  );
}

interface PostEvent {
  title: string;
  start_time?: string;
  [k: string]: unknown;
}

export interface RepostPlan {
  /** Paths relative to the post directory, to copy unchanged. */
  copy: string[];
  /** The repeat's post.json: same events/images, caption fields cleared for the designer. */
  post: Record<string, unknown>;
  /** Events that start before the repeat's slot — their slides must be dropped. */
  pastEvents: PostEvent[];
}

export function planRepost(
  platform: Platform,
  files: string[],
  post: Record<string, unknown> & { theme: string; events?: PostEvent[] },
  sourceDate: string,
  slotInstant: number,
): RepostPlan {
  const copy = files.filter((f) => !isOwnedBySource(f));
  const events = post.events ?? [];
  const pastEvents = events.filter((e) => e.start_time && Date.parse(e.start_time) < slotInstant);
  const { hook_style: _hook, ...rest } = post;
  return {
    copy,
    post: {
      ...rest,
      generated_at: new Date().toISOString(),
      repost_of: `${sourceDate}/${platform}/${post.theme}`,
      // Cleared until the repeat's designer writes its own cover and caption;
      // caption-lint and the auditor both fail an empty title/text.
      _repost_pending: true,
      title: "",
      text: "",
      tags: [],
      cover_template: null,
    },
    pastEvents,
  };
}
