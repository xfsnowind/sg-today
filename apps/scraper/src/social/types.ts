export type Platform = "rednote" | "instagram";

export type ThemeKey =
  | "week-preview"
  | "tech"
  | "family"
  | "live-music"
  | "friday-night"
  | "weekend-essentials"
  | "weekend-guide"
  | "next-week";

export type ValueBias = "free" | "value" | "balanced";

/** The days a theme covers, counted from the publish date (`computeDateWindow`). */
export type DateFilter =
  | "today"
  | "tonight"
  | "week"
  | "weekend-lookahead"
  | "weekend"
  | "next-week";

export type CategoryFilter = "all" | "free" | "family" | "tech" | "music";

export interface ThemeConfig {
  /**
   * The theme's own key. Lets code holding only a ThemeConfig (e.g. queryEvents)
   * apply theme-scoped scoring without threading the key through separately.
   */
  key: ThemeKey;
  dateFilter: DateFilter;
  categoryFilter: CategoryFilter;
  rednoteTitleHint: string;
  instagramTitleHint: string;
  valueBias: ValueBias;
}

export const THEMES: Record<ThemeKey, ThemeConfig> = {
  "week-preview": {
    key: "week-preview",
    dateFilter: "week",
    categoryFilter: "all",
    rednoteTitleHint: "本周活动预览",
    instagramTitleHint: "This Week in SG",
    valueBias: "balanced",
  },
  family: {
    key: "family",
    // family posts ship on Wed in the marketing cadence; the audience is
    // parents planning the upcoming weekend. The window "weekend-lookahead"
    // covers [release, next Mon) so Wed→Sun-night events surface, but a Mon
    // release would also catch the full week including weekend. See
    // computeDateWindow for per-DoW behaviour.
    dateFilter: "weekend-lookahead",
    categoryFilter: "family",
    rednoteTitleHint: "亲子活动推荐",
    instagramTitleHint: "Family Events This Week",
    valueBias: "balanced",
  },
  // Fri 08:00 slot — what to do THIS evening, after work. `weekend` starts on
  // Saturday for a Friday release, so before this theme no post covered Friday
  // night. The window is the release day 17:00 to midnight (`tonight` in
  // computeDateWindow); `nightOutBonus` in theme-policy.ts lifts the actual
  // nights out above the evening library talks that share the slot.
  "friday-night": {
    key: "friday-night",
    dateFilter: "tonight",
    categoryFilter: "all",
    rednoteTitleHint: "周五晚去哪",
    instagramTitleHint: "Friday Night in SG",
    valueBias: "balanced",
  },
  "weekend-essentials": {
    key: "weekend-essentials",
    dateFilter: "weekend",
    // categoryFilter stays "all". valueBias "free" gives each free event a +1
    // score boost — intentionally small so paid picks at signature venues
    // regularly outscore generic free events. Free is nice-to-have, never
    // required. See docs/marketing/strategy/overview.md → "Free is a soft
    // signal".
    categoryFilter: "all",
    rednoteTitleHint: "周末必看",
    instagramTitleHint: "Weekend Essentials",
    valueBias: "free",
  },
  "weekend-guide": {
    key: "weekend-guide",
    dateFilter: "weekend",
    categoryFilter: "all",
    rednoteTitleHint: "周末活动攻略",
    instagramTitleHint: "Weekend Top Picks",
    valueBias: "value",
  },
  "next-week": {
    key: "next-week",
    dateFilter: "next-week",
    categoryFilter: "all",
    rednoteTitleHint: "下周值得期待",
    instagramTitleHint: "Next Week Preview",
    valueBias: "balanced",
  },
  // Tue slot. Category-filtered to `tech`, which is a much thinner pool than the
  // "all" themes — measured 14 usable events in the nearest week but only 5 in
  // each of the two weeks after. `eventFloor` gives it a lower slide floor
  // rather than padding the post with workshop filler.
  tech: {
    key: "tech",
    dateFilter: "week",
    categoryFilter: "tech",
    rednoteTitleHint: "本周科技活动",
    instagramTitleHint: "Tech This Week",
    valueBias: "balanced",
  },
  // Thu slot — concerts, parties and festivals. There is no such category, so
  // this filters on `music` (the closest) and leans on LIVE_MUSIC_KEYWORDS in
  // scoreEvent to lift the actual gigs above routine community-band listings.
  // valueBias "value" because a ticketed marquee show is the draw here.
  //
  // 🚨 `next-week`, not `weekend-lookahead`. That window is
  // `[release, next Monday)`, which COLLAPSES TO ONE DAY on a Sunday release —
  // and Sunday is when this theme publishes in the batch cadence, so the
  // narrowest possible pool was the normal case. Measured on 2026-09-06: the
  // old window yielded 18 events against a 17-event rednote target.
  //
  // The theme is also no longer "what plays next week" alone: `isTicketNews`
  // in live-music.ts admits events whose TICKETS are the story. Without that
  // second door the Sports Hub's arena shows are structurally unreachable — all 22 of
  // its future music events play between October and next April, so no scoring
  // change could ever lift them into a seven-day window.
  "live-music": {
    key: "live-music",
    dateFilter: "next-week",
    categoryFilter: "music",
    rednoteTitleHint: "本周演出现场",
    instagramTitleHint: "Live This Week",
    valueBias: "value",
  },
};

/**
 * Slide-count FLOOR per (theme, platform) — the number `social:image-lint`
 * fails below, i.e. "this post is too short to ship".
 *
 * The 12 / 9 default assumes an "all"-category pool that can always fill it.
 * `tech` cannot: its category is narrow enough that most weeks offer ~5 usable
 * events, so holding it to 12 would mean either repeating events or widening
 * into generic workshops. A shorter, honest tech post beats a padded one.
 *
 * This is NOT what Phase A aims for — see `eventTarget`.
 */
export function eventFloor(theme: ThemeKey, platform: Platform): number {
  if (theme === "tech") return 6;
  // One evening, not a weekend — see eventTarget for the measurement.
  if (theme === "friday-night") return platform === "rednote" ? 8 : 6;
  return platform === "rednote" ? 12 : 9;
}

/**
 * Slide-count TARGET per (theme, platform) — what Phase A tries to fill.
 *
 * Split from `eventFloor` on 2026-09-05 (owner's call) so a post can aim high
 * and still be valid short: Phase A asks for the target, `narrowCandidates`
 * takes as many as the pool supplies, and only a result under `eventFloor`
 * counts as a failure. Before the split one number did both jobs, so raising
 * the ask would have turned every thin week into a red lint.
 *
 * **These are EVENT counts; the shipped image count is one higher** because
 * every post carries a cover:
 *
 *   rednote   17 events + cover.jpg      = 18 images
 *   instagram 14 events + reel/00-cover  = 15 frames  (~29s reel)
 *
 * 18 is Xiaohongshu's hard per-note image cap, which is why rednote stops at
 * 17 rather than 18 — an 18th event slide would be a 19th image and the
 * composer rejects it. `types.test.ts` pins that arithmetic.
 *
 * `tech` deliberately does NOT expand. Its pool is the reason `eventFloor`
 * carries an exception at all, and a 17-wide target would only reach the
 * cluster-cap backfill and pad the post with generic workshop filler.
 */
export function eventTarget(theme: ThemeKey, platform: Platform): number {
  if (theme === "tech") return 6;
  // `friday-night` covers one evening. Measured for Fri 2026-10-16 a week out:
  // 25 events start after 17:00, 22 survive the availability check, and a
  // 17-wide ask filled picks 13-17 with "Individual Consultations" and a
  // palliative-care talk. 12 / 10 stops above that tail.
  if (theme === "friday-night") return platform === "rednote" ? 12 : 10;
  return platform === "rednote" ? 17 : 14;
}

// Publish-date order across one batch: Sun, then Mon, Tue, Wed, Thu, Fri, Fri of
// the week after. The batch runs Friday evening or at the weekend, so
// `next-week` (Sunday) goes out first. This order is also Phase A's selection
// order, which the read-after-write dedup and the cover de-collision both
// depend on. Friday carries two themes, in feed order: `friday-night` (08:00)
// then `weekend-essentials` (17:30), so each cover de-collides against the post
// a reader saw just before it.
// `weekend-guide` (Sat) is deliberately absent — ad-hoc only.
export const BATCH_THEMES: ThemeKey[] = [
  "next-week",
  "week-preview",
  "tech",
  "family",
  "live-music",
  "friday-night",
  "weekend-essentials",
];

export interface SelectedEvent {
  title: string;
  venue: string;
  /** Weekday + clock only ("Sat, 7:00 pm") — carries no date. */
  time: string;
  /** ISO start instant. Print the date from this when the window spans more than a week. */
  start_time: string;
  price: string;
  category: string[];
  source_url: string;
  image_url: string | null;
  is_free: boolean;
}

export interface GeneratedText {
  title: string;
  text: string;
  tags: string[];
  hook_style: string;
  highlight_event: string;
}

/**
 * The `post.json` written next to each rendered post.
 *
 * The fields below `images` are optional because the DEPRECATED `templates/`
 * path (see `generate.ts`) does not write them, while the bespoke P×S pipeline
 * the skills drive does. They were absent from this interface until 2026-09-19,
 * so the type described neither writer accurately.
 *
 * **What actually consumes this file.** `social:image-lint` reads `cover`,
 * `images`, `events[].source_url` and the slide count; `social:r2-push`/`-pull`
 * move it. Publishing does NOT: `/sg-today-social-publish` and
 * `/sg-today-ig-schedule` both read `caption.md` and refuse to run without it,
 * so `title` / `text` / `tags` here have no production consumer and are written
 * inconsistently across a batch. Treat `caption.md` as the caption's source of
 * truth and this file as the render manifest.
 */
export interface PostOutput {
  platform: Platform;
  theme: ThemeKey;
  generated_at: string;
  date_range: string;
  title: string;
  text: string;
  tags: string[];
  hook_style: string;
  highlight_event: string;
  images: string[];
  /** Cover image path, e.g. `cover.jpg` or `reel/00-cover.jpg`. */
  cover?: string;
  /** Cover template the signal-driven selector assigned, e.g. `C07-swiss-color-block`. */
  cover_template?: string;
  /**
   * RedNote: the title / body structure the caption actually used — a
   * `TITLE_STYLES` / `BODY_STYLES` key from `variety.ts`, normally the Phase A
   * plan's. `social:variety-lint` reads them.
   */
  title_style?: string;
  body_style?: string;
  events: Array<{
    title: string;
    venue: string;
    time: string;
    price: string;
    category: string[];
    source_url: string;
    image_file: string;
    has_original_image: boolean;
    /** Chinese venue name resolved in Phase A; used verbatim on rednote. */
    venue_zh?: string;
    /** Phase A's price verdict — `{kind: "free" | "paid" | "unknown", text}`. */
    price_fact?: { kind: "free" | "paid" | "unknown"; text: string };
    /** The `P0n` photo treatment this slide used. */
    photo_treatment?: string;
    /** The `S0m` style example this slide used. */
    style_example?: string;
    /** Key of a deleted `LAYOUTS` chassis, in old posts only. Null on the P×S path. */
    layout?: string | null;
    /**
     * The one template thumbnail (`P07-full-bleed-text`, `S05-mega-letter-frame`…)
     * a direct-design slide was composed from — `_shared/direct-design.md`. Set
     * instead of `photo_treatment` / `style_example`, which are the -fixed path's.
     */
    template?: string;
    palette_preset?: string;
    palette_brand?: string;
  }>;
}

export interface ImageDimensions {
  width: number;
  height: number;
}

export const PLATFORM_DIMENSIONS: Record<Platform, ImageDimensions> = {
  rednote: { width: 1080, height: 1440 },
  instagram: { width: 1080, height: 1350 },
};

export const BRAND_ORANGE = "#FF6B35";
export const BRAND_ORANGE_LIGHT = "#FF8F5C";
