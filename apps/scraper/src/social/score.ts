import type { Event } from "@sg-today/types";
import { justOnSaleBonus } from "./live-music.js";
import type { ThemeKey, ValueBias } from "./types.js";

const WELL_KNOWN_VENUES = new Set([
  "esplanade",
  "gardens by the bay",
  "national gallery",
  "artscience museum",
  "singapore zoo",
  "mandai",
  "sentosa",
  "national museum",
  "sports hub",
  "victoria theatre",
  "sands expo",
  "marina bay sands",
]);

// Signals that an event is likely to appeal to Chinese-speaking visitors
// (Xiaohongshu / mainland tourism audience). Conservative — false positives are
// fine because the base score already filters for image + venue quality.
const CN_FRIENDLY_KEYWORDS = [
  // K-pop / J-pop artists frequently tagged on Xiaohongshu
  "ive",
  "bts",
  "blackpink",
  "twice",
  "seventeen",
  "nct ",
  "exo",
  "newjeans",
  "itzy",
  "aespa",
  "stray kids",
  "riize",
  "zerobaseone",
  "le sserafim",
  "(g)i-dle",
  // Generic K-pop / world-tour markers
  "k-pop",
  "kpop",
  "world tour",
  // Chinese cultural keywords
  "penjing",
  "calligraphy",
  "tea ceremony",
  "chinese opera",
  "lion dance",
  "dim sum",
  "mooncake",
];
const CJK_RE = /[一-鿿㐀-䶿]/;

/**
 * Titles that mark a real gig rather than a routine listing in the `music`
 * category. The Thursday `live-music` theme is sold as "concert / party /
 * festival" but no such category exists, so these lift the actual shows above
 * the community-band and music-appreciation entries that share the category.
 *
 * Deliberately a SOFT +2, not a filter: a marquee show with no keyword in its
 * title (an artist name alone is common) must still be able to win on image +
 * venue + price signals.
 */
const LIVE_MUSIC_KEYWORDS = [
  "festival",
  "fest ",
  "concert",
  "party",
  "live",
  "gig",
  "tour",
  "night",
] as const;

function liveMusicBonus(event: Event): number {
  const title = (event.title ?? "").toLowerCase();
  // Flat bonus — a title naming three of these is not three times the draw.
  return LIVE_MUSIC_KEYWORDS.some((k) => title.includes(k)) ? 2 : 0;
}

/**
 * Titles that mark a night out rather than an evening listing. The `friday-night`
 * theme's window is one evening across every category, so after-work library
 * talks and career consultations compete with gigs and comedy on image + price
 * alone — measured for 2026-10-16, "Storytime at Choa Chu Kang Library" ranked
 * fourth with no lift.
 *
 * Whole words only: "bar" must not match barbecue, "live" must not match
 * delivery. Same SOFT flat +2 as `liveMusicBonus`, for the same reason — a
 * strong untitled pick must still win on its other signals.
 */
const NIGHT_OUT_RE =
  /\b(party|parties|live|gig|gigs|concert|comedy|stand-?up|drinks?|bar|bars|cocktails?|jazz|dj|rave|night|festival)\b/i;

function nightOutBonus(event: Event): number {
  return NIGHT_OUT_RE.test(event.title ?? "") ? 2 : 0;
}

function chineseFriendlyBonus(event: Event): number {
  const title = event.title ?? "";
  if (CJK_RE.test(title)) return 2;
  const lower = title.toLowerCase();
  if (CN_FRIENDLY_KEYWORDS.some((k) => lower.includes(k))) return 2;
  return 0;
}

export type Audience = "general" | "cn";

/**
 * Score an event for social-post selection.
 *
 * `dedupUrls` is the cross-post dedup set: events whose `source_url` is in
 * this set were already featured by another post in the same release week,
 * so this score gets a -5 penalty. The penalty is soft — a strong marquee
 * pick (image=+3, free=+1, signature=+1, cn-bonus=+2) can still survive
 * the deduction and re-appear if no other event in this theme's pool tops
 * it. The fix is intentional: we'd rather repeat a marquee than ship a
 * second-rate event just to avoid overlap.
 */
export function scoreEvent(
  event: Event,
  bias: ValueBias = "free",
  audience: Audience = "general",
  dedupUrls: Set<string> | null = null,
  theme: ThemeKey | null = null,
  /**
   * Release date (`YYYY-MM-DD`, SGT midnight) used as the clock for
   * ticket-release recency. Omitted → no just-on-sale boost, so every
   * pre-existing caller scores exactly as before.
   */
  releaseDate: string | null = null,
): number {
  let score = 0;
  if (event.image_url) score += 3;

  const venueLower = event.venue?.name?.toLowerCase() ?? "";
  const signature = !!venueLower && [...WELL_KNOWN_VENUES].some((v) => venueLower.includes(v));

  // Free events are a SOFT signal across every bias — never a hard filter, and
  // never a target count. The bias controls the relative weight only.
  //   "free"     — free is a mild lead signal (+1). The boost is intentionally
  //                small so paid marquee picks at signature venues regularly
  //                outscore generic free events. Used by `weekend-essentials`.
  //   "balanced" — free is a tie-breaker (+1). Paid + free events compete fairly.
  //   "value"    — free is weakly de-prioritised vs. paid marquee events,
  //                but never excluded.
  if (bias === "free") {
    if (event.is_free) score += 1;
    if (signature) score += 1;
  } else if (bias === "value") {
    if (event.is_free) score += 0;
    if (!event.is_free && event.price_min != null) {
      if (event.price_min >= 80) score += 3;
      else if (event.price_min >= 30) score += 2;
      else score += 1;
    }
    if (signature) score += 3;
  } else {
    // balanced
    if (event.is_free) score += 1;
    if (signature) score += 1;
  }

  // Audience bonus is orthogonal to bias — it stacks on whatever the base
  // value bias produced. "cn" boosts events that read as marquee picks for
  // Xiaohongshu / mainland tourism viewers.
  if (audience === "cn") score += chineseFriendlyBonus(event);

  // Theme-specific keyword lift. Scoped to `live-music` so it cannot reorder
  // any other theme's pool — every other theme passes theme=null or its own key.
  // The just-on-sale lift is scoped the same way: ticket-release recency is
  // only the story on the concert theme, and leaking it elsewhere would
  // reorder pools where it means nothing.
  if (theme === "live-music") {
    score += liveMusicBonus(event);
    score += justOnSaleBonus(event, releaseDate);
  }
  if (theme === "friday-night") score += nightOutBonus(event);

  // Cross-post dedup penalty. Applied last so it competes with audience +
  // signature bonuses on equal footing. See JSDoc on scoreEvent.
  if (dedupUrls && event.source_url && dedupUrls.has(event.source_url)) {
    score -= 5;
  }

  return score;
}
