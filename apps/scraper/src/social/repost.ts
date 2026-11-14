/**
 * Repeat posts: a batch theme that goes out a SECOND time, as its own post.
 *
 * Owner's call 2026-10-03: the Friday weekend-essentials post repeats on
 * Saturday 09:00 SGT — on Instagram only since 2026-10-18 (see REPOSTS). The repeat lives in its own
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
 * The event images are NOT copied (owner, 2026-10-03): the repeat's post.json
 * `images` point into the source post's folder (`../../../{friday}/…`), and
 * `repostFrames` resolves them for `social:reel` and image-lint. Only when an
 * event has already started does the repeat fall back to copying ("copy"
 * mode): dropping a slide changes every other slide's printed "NN / TOTAL", so
 * those slides must be re-rendered, which a reference cannot do.
 *
 * The IG worker's REPEAT_SLOTS (workers/ig-publisher/src/slots.ts) must agree;
 * repost.test.ts pins that.
 */
import { resolve } from "node:path";
import type { Platform, ThemeKey } from "./types.js";
import { SLOT_LEAD_MS } from "./phase-a.js";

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
    // RedNote dropped 2026-10-18 (owner's call): Xiaohongshu's permanent account
    // warning named the 10-17 repeat — "仅对素材做少量修改就发布…核心内容并未改变".
    // A new cover + caption over Friday's 17 event images is exactly that. The
    // owner kept RedNote's Saturday slot instead of its Friday one: RedNote
    // weekend-essentials now publishes ONCE, Sat 09:00, as an ordinary post
    // (PLATFORM_DAY_OFFSET in phase-a.ts) — so there is nothing to repeat.
    // Never add "rednote" back here; repost.test.ts pins it out.
    platforms: ["instagram"],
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

/** Small data files the repeat's designer and auditor read — copied in either mode. */
const DATA_FILES = new Set(["_persist.json", "_facts.json", "selection.json"]);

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
  /**
   * "reference": images stay in the source folder and post.json points at them.
   * "copy": an event already started, so slides must be re-rendered — copy them.
   */
  mode: "reference" | "copy";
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
  /**
   * Events the operator names as gone by the slot although they start after
   * it (e.g. registration closes at 8am — 2026-10-17 batch). Dropped exactly
   * like one that already started.
   */
  opts: { drop?: (e: PostEvent) => boolean } = {},
): RepostPlan {
  const events = post.events ?? [];
  // An event the slot check cannot read must stop the repeat. RedNote's
  // post.json carried no start_time from 10-03 to 10-17, so every RN repeat
  // passed this check blind — callers fill it from _persist.json first
  // (withStartTimes).
  const blind = events.filter((e) => !e.start_time || !Number.isFinite(Date.parse(e.start_time)));
  if (blind.length) {
    throw new Error(
      `planRepost ${platform}: no start_time on ${blind.map((e) => `"${e.title}"`).join(", ")} — cannot check the repeat slot`,
    );
  }
  const pastEvents = events.filter(
    // SLOT_LEAD_MS: a reader needs an hour from the 09:00 post to get there.
    (e) =>
      (e.start_time && Date.parse(e.start_time) < slotInstant + SLOT_LEAD_MS) || opts.drop?.(e),
  );
  const mode = pastEvents.length > 0 ? "copy" : "reference";
  const copy =
    mode === "copy"
      ? files.filter((f) => !isOwnedBySource(f))
      : files.filter((f) => DATA_FILES.has(f));
  // From {repeat date}/{platform}/{theme}/ back up to output/social/.
  const src = `../../../${sourceDate}/${platform}/${post.theme}`;
  const images = (post.images as string[] | undefined) ?? [];
  const { hook_style: _hook, ...rest } = post;
  return {
    mode,
    copy,
    post: {
      ...rest,
      images: mode === "copy" ? images : images.map((img) => `${src}/${img}`),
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

/**
 * Fill each event's missing `start_time` from the post's `_persist.json`
 * events, matched by source_url without its query string. An event that has
 * one keeps it.
 */
export function withStartTimes<E extends PostEvent>(events: E[], persisted: PostEvent[]): E[] {
  const key = (u: unknown) => String(u ?? "").split("?")[0];
  const byUrl = new Map(persisted.map((p) => [key(p.source_url), p.start_time]));
  return events.map((e) =>
    e.start_time ? e : { ...e, start_time: byUrl.get(key(e.source_url)) ?? e.start_time },
  );
}

/**
 * A post's event images as absolute paths, resolved against its own folder.
 * A repeat's entries point into the source post's folder; an ordinary post's
 * are local. `social:reel` and image-lint read the frames from here so neither
 * needs a copy of them.
 */
export function repostFrames(postDir: string, post: { images?: string[] }): string[] {
  return (post.images ?? []).map((img) => resolve(postDir, img));
}
