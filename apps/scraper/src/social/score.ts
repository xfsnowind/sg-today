import { paidBesideFree, type Event } from "@sg-today/types";
import { policyOf } from "./theme-policy.js";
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
    // A free ticket beside the paid one does not make a show a smaller draw. The row keeps the
    // dearest price of such an event (#869).
    const price = paidBesideFree(event) ?? event.price_min;
    if (!event.is_free && price != null) {
      if (price >= 80) score += 3;
      else if (price >= 30) score += 2;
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

  // What only this theme rewards. A lift must not reach another theme's pool:
  // ticket news, say, is a story on the concert theme and noise elsewhere.
  for (const lift of policyOf(theme).lifts ?? []) score += lift(event, releaseDate);

  // Cross-post dedup penalty. Applied last so it competes with audience +
  // signature bonuses on equal footing. See JSDoc on scoreEvent.
  if (dedupUrls && event.source_url && dedupUrls.has(event.source_url)) {
    score -= 5;
  }

  return score;
}
