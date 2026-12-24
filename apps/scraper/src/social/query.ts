import type { Event } from "@sg-today/types";
import { isAdultOnly, isFamilyOfficeEvent } from "./family.js";
import type { SelectedEvent, ThemeConfig, ThemeKey } from "./types.js";
import { THEMES } from "./types.js";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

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

/**
 * How recently a concert's tickets must have gone on sale to count as news.
 *
 * Mirrors `JUST_ON_SALE_DAYS` in `apps/web/lib/concert-badge.ts` — the badge a
 * reader sees on the site and the lift a post gets should agree on what "just
 * on sale" means. It is duplicated rather than imported because the scraper
 * cannot reach into apps/web; if you change one, change both.
 */
const JUST_ON_SALE_DAYS = 30;

/**
 * Lift for a concert whose tickets went on sale in the last
 * `JUST_ON_SALE_DAYS` — the one piece of genuinely fresh news a weekly post
 * can carry.
 *
 * Deliberately a SOFT +2, capped there on purpose. The cross-post dedup
 * penalty is -5 and its JSDoc already notes it sits at the edge of being
 * outvoted; anything above +2 would let a marquee concert repeat every week
 * for a month after its tickets dropped, which is precisely what the dedup
 * penalty exists to prevent. There is deliberately NO filter on `on_sale_at`:
 * 26 of sportshub's future music events have it null, and excluding those
 * would drop every stadium headliner from the pool.
 *
 * `nowIso` is the RELEASE DATE, not `Date.now()` — post output is committed,
 * so re-running a past release week must reproduce the same ranking.
 */
function justOnSaleBonus(event: Event, nowIso: string | null): number {
  if (!nowIso) return 0;
  const onSale = event.on_sale_at;
  if (!onSale) return 0; // no observation is neutral, never a penalty
  const releasedMs = Date.parse(onSale);
  const nowMs = Date.parse(`${nowIso}T00:00:00+08:00`);
  if (Number.isNaN(releasedMs) || Number.isNaN(nowMs)) return 0;
  const sinceRelease = (nowMs - releasedMs) / 86_400_000;
  // A negative value means the release is still in the FUTURE — tickets are
  // not on sale yet, so there is no news. Guarding this is the same trap
  // concert-badge.ts documents.
  if (sinceRelease < 0) return 0;
  return sinceRelease <= JUST_ON_SALE_DAYS ? 2 : 0;
}

/**
 * Whether an event's TICKETS are the news, independent of when it plays.
 *
 * 🚨 THE SECOND DOOR INTO THE `live-music` POOL, and the only reason the arena
 * headliners are reachable at all. Measured: all 22 of the Sports Hub's future
 * music events play between October and next April, so a seven-day
 * "what's on next week" window can never contain one — and no scoring change
 * lifts an event that is not in the pool. Stray Kids, YOASOBI and NCT 127 are
 * eligible because their tickets moved, not because they play soon.
 *
 * Deliberately NOT a widened date window: stretching the window to next April
 * would drag in every listing between here and there and drown the theme.
 *
 * `null` is NOT news. It means no release time was ever read — true of 26
 * sportshub music events before #61 — and admitting nulls would pull the whole
 * back catalogue into every post.
 *
 * Shares `JUST_ON_SALE_DAYS` with `justOnSaleBonus` and with the site's badge,
 * so "just on sale" means one thing across the card, the filter and the post.
 */
export function isTicketNews(event: Event, releaseDate: string | null): boolean {
  if (!releaseDate) return false;
  const onSale = event.on_sale_at;
  if (!onSale) return false;
  const releasedMs = Date.parse(onSale);
  const nowMs = Date.parse(`${releaseDate}T00:00:00+08:00`);
  if (Number.isNaN(releasedMs) || Number.isNaN(nowMs)) return false;
  const sinceRelease = (nowMs - releasedMs) / 86_400_000;
  // Negative = the sale has not opened yet, which is the most actionable state
  // there is: a deadline the reader can still meet.
  if (sinceRelease < 0) return true;
  return sinceRelease <= JUST_ON_SALE_DAYS;
}

/**
 * The `live-music` candidate pool: next week's shows PLUS this week's ticket
 * news.
 *
 * 🚨 TWO DOORS, and the second one is why the theme changed at all. The date
 * window alone cannot reach the arena headliners — all 22 of the Sports Hub's
 * future music events play between October and next April, so a seven-day
 * window structurally excludes every one of them and no scoring change can
 * rescue an event that is not in the pool.
 *
 * Door 1: the show plays inside the window (`start_time` in `[start, end)`).
 * Door 2: the TICKETS are the news (`isTicketNews`) AND the show has not
 *         already played.
 *
 * That second condition on door 2 is load-bearing: tickets that moved last
 * week for a concert that happened yesterday are not something a reader can
 * act on, and admitting them would also violate `assertEventsAreFuture`.
 *
 * Applied in memory rather than as a second SQL predicate because the two
 * doors are an OR over different columns, and PostgREST's `.or()` across
 * `start_time` and `on_sale_at` ranges is far harder to read than this.
 */
export function liveMusicPool(
  events: Event[],
  releaseDate: string,
  window?: { start: string; end: string },
): Event[] {
  const w = window ?? computeDateWindow(THEMES["live-music"], releaseDate);
  const startMs = Date.parse(w.start);
  const endMs = Date.parse(w.end);
  const releaseMs = Date.parse(`${releaseDate}T00:00:00+08:00`);

  return events.filter((e) => {
    const showMs = Date.parse(e.start_time);
    if (!Number.isFinite(showMs)) return false;
    if (showMs >= startMs && showMs < endMs) return true;
    // Ticket news only counts while the show is still ahead of the reader.
    return showMs >= releaseMs && isTicketNews(e, releaseDate);
  });
}

/**
 * Slots reserved for Sports Hub events on the `live-music` theme.
 *
 * 🚨 A QUOTA, NOT A SCORE BONUS, because scoring provably cannot do this job.
 * Measured over 222 future music events: sportshub already has the HIGHEST
 * mean score (7.1 vs sistic's 6.2) and yet held only 3 of the top 15 slots —
 * sistic brings 185 candidates to sportshub's 22 and wins on volume. And the
 * category cap below admits only 2 sportshub events in the first pass, since
 * 21 of its 22 carry `category[0] === "music"`.
 *
 * 🚨 A CEILING, NOT AN EXEMPTION. 22 candidates into a 17-slot rednote post
 * would be nearly the whole thing — including `[POSTPONED] Post Malone` and
 * `Fan Swap Zone at Kallang Wave Mall`, which is a merch meetup rather than a
 * concert. Half the post keeps the priority meaningful without letting one
 * source define it.
 *
 * Never a FLOOR: when the Sports Hub has fewer than this to offer, the unused
 * slots go straight back to the general pool rather than shipping short.
 */
export const SPORTSHUB_QUOTA = 8;

/** The source whose events get the reserved slots. */
const PRIORITY_SOURCE = "sportshub";

function chineseFriendlyBonus(event: Event): number {
  const title = event.title ?? "";
  if (CJK_RE.test(title)) return 2;
  const lower = title.toLowerCase();
  if (CN_FRIENDLY_KEYWORDS.some((k) => lower.includes(k))) return 2;
  return 0;
}

export type ValueBias = "free" | "value" | "balanced";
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

export function selectEvents(
  events: Event[],
  maxEvents: number,
  bias: ValueBias = "free",
  audience: Audience = "general",
  dedupUrls: Set<string> | null = null,
  theme: ThemeKey | null = null,
  releaseDate: string | null = null,
): Event[] {
  const active = events.filter((e) => !e.is_sold_out && e.status === "active" && e.image_url);
  const scored = active.map((e) => ({
    event: e,
    score: scoreEvent(e, bias, audience, dedupUrls, theme, releaseDate),
  }));
  scored.sort((a, b) => b.score - a.score);

  const selected: Event[] = [];
  const categoryCounts = new Map<string, number>();

  // Sports Hub reservation — `live-music` only, for the reasons on
  // SPORTSHUB_QUOTA. Runs BEFORE the category cap because that cap is what
  // actually blocked these events: 21 of the 22 share one `category[0]`, so
  // the general pass admits two of them and drops the rest.
  //
  // Scoped to this theme exactly as the keyword and just-on-sale lifts are —
  // Sports Hub priority is a claim about concerts, and leaking it into
  // `family` or `weekend-essentials` would reorder pools where it means
  // nothing.
  const reservedIds = new Set<string>();
  if (theme === "live-music") {
    for (const { event } of scored) {
      if (reservedIds.size >= SPORTSHUB_QUOTA) break;
      if (selected.length >= maxEvents) break;
      if (event.source !== PRIORITY_SOURCE) continue;
      reservedIds.add(event.id);
      selected.push(event);
      // Counted so the general pass below sees the real category totals and
      // does not then add two MORE music events on top of the reservation.
      const cat = event.category[0] ?? "others";
      categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
    }
  }

  for (const { event } of scored) {
    if (selected.length >= maxEvents) break;
    if (reservedIds.has(event.id)) continue;
    // The ceiling applies to EVERY pass, not just the reservation. The general
    // pass admits by category, so 2 more sportshub events slipped in on top of
    // the 8 reserved before this check existed.
    if (
      theme === "live-music" &&
      event.source === PRIORITY_SOURCE &&
      selected.filter((e) => e.source === PRIORITY_SOURCE).length >= SPORTSHUB_QUOTA
    ) {
      continue;
    }
    const cat = event.category[0] ?? "others";
    const count = categoryCounts.get(cat) ?? 0;
    // The reservation already pushed this category's count past the cap, so
    // compare against the cap PLUS what was reserved — otherwise a themed post
    // would reserve 8 music events and then admit zero others.
    const reservedInCat = selected.filter(
      (e) => reservedIds.has(e.id) && (e.category[0] ?? "others") === cat,
    ).length;
    if (count - reservedInCat >= 2) continue;
    categoryCounts.set(cat, count + 1);
    selected.push(event);
  }

  // If category diversity limited us, fill remaining slots ignoring diversity.
  //
  // 🚨 The quota is enforced HERE TOO. This backfill ignores the category cap
  // by design, and without a source check it also ignored the reservation
  // ceiling: a 17-slot post reserved 8 sportshub events and then backfilled
  // the other 9 with sportshub as well, delivering 17 — an exemption by the
  // back door, which is exactly what the ceiling exists to prevent.
  if (selected.length < maxEvents) {
    const selectedIds = new Set(selected.map((e) => e.id));
    let prioritySelected = selected.filter((e) => e.source === PRIORITY_SOURCE).length;
    for (const { event } of scored) {
      if (selected.length >= maxEvents) break;
      if (selectedIds.has(event.id)) continue;
      if (
        theme === "live-music" &&
        event.source === PRIORITY_SOURCE &&
        prioritySelected >= SPORTSHUB_QUOTA
      ) {
        continue;
      }
      if (event.source === PRIORITY_SOURCE) prioritySelected += 1;
      selected.push(event);
    }
  }

  return selected;
}

export function formatEventTime(isoTime: string): string {
  const d = new Date(isoTime);
  const day = d.toLocaleDateString("en-SG", { weekday: "short", timeZone: "Asia/Singapore" });
  const time = d.toLocaleTimeString("en-SG", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Singapore",
  });
  return `${day}, ${time}`;
}

/**
 * Prefix for a non-SGD amount. A bare "$" reads as SGD to a Singapore
 * audience: the 2026-10-06 tech posts printed "$9–$53" for an Eventbrite
 * event priced in USD. SGD and a missing currency keep the bare "$".
 */
const CURRENCY_PREFIX: Record<string, string> = { USD: "US$", AUD: "A$" };
export function currencyPrefix(currency: string | null | undefined): string {
  const code = (currency ?? "").trim().toUpperCase();
  if (code === "" || code === "SGD") return "$";
  return CURRENCY_PREFIX[code] ?? `${code} `;
}

export function formatEventPrice(
  isFree: boolean,
  priceMin: number | null,
  priceMax: number | null,
  currency?: string | null,
): string {
  const $ = currencyPrefix(currency);
  // "$52.2" read as a typo on the 2026-10-07 family posts; cents get two digits.
  const amt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
  if (isFree || (priceMin == null && priceMax == null)) return "Free";
  if (priceMin != null && priceMax != null && priceMin !== priceMax) {
    return `${$}${amt(priceMin)}–${$}${amt(priceMax)}`;
  }
  if (priceMin != null) return `${$}${amt(priceMin)}`;
  return "Free";
}

// Source-aware venue extraction from event.description.
// Many scrapers don't populate venues table (events.venue_id is NULL) but
// some encode the venue inside `description` in a recognisable shape. This
// is social-only — we don't propagate back to the DB.
//
// Rules (all conservative — return null on doubt, falls back to "Singapore"):
//   - sistic: description is a short address-like line (≤ 100 chars), used as-is
//   - sportshub: description ends with " (Venue Name)" — capture the parens
//   - onepa: description ends with " (Venue CC)" — same shape as sportshub
//   - nlb: description starts with "📍 Venue Name —"
//   - eventbrite / esplanade / natgallery / gbtb: description is prose; skip
export function extractVenueFromDescription(
  source: string | null | undefined,
  description: string | null | undefined,
): string | null {
  if (!description) return null;
  const desc = description.trim();
  if (!desc) return null;

  if (source === "sistic") {
    // Heuristic: a single short line (no period-ending sentence) → it's a place.
    const firstLine = desc.split(/\r?\n/)[0]!.trim();
    if (firstLine.length > 0 && firstLine.length <= 120 && !/[.!?]\s/.test(firstLine)) {
      return firstLine;
    }
    return null;
  }

  if (source === "sportshub" || source === "onepa") {
    // Last "(...)" near the end of the description.
    const m = desc.match(/\(([^()]{3,80})\)\s*$/);
    if (m) return m[1]!.trim();
    return null;
  }

  if (source === "nlb") {
    // "📍 Venue Name — rest of description"
    const m = desc.match(/^📍\s*([^—\-\n]{3,120})\s*[—\-]/u);
    if (m) return m[1]!.trim();
    return null;
  }

  return null;
}

// Placeholder strings the scrapers occasionally write into events.venue
// when the upstream source had no real value. Treat them the same as a
// missing venue so layouts render the slide cleanly instead of stamping
// "@ N/A" / "@ TBD" onto the page.
const VENUE_PLACEHOLDERS = new Set(["n/a", "tbd", "tba", "tbc", "unknown", "none", "-", "—"]);

function cleanVenue(v: string | null | undefined): string {
  if (!v) return "";
  const trimmed = v.trim();
  if (!trimmed) return "";
  if (VENUE_PLACEHOLDERS.has(trimmed.toLowerCase())) return "";
  return trimmed;
}

export function toSelectedEvent(event: Event): SelectedEvent {
  const venueFromTable = event.venue?.name ?? null;
  const venueFromDescription = venueFromTable
    ? null
    : extractVenueFromDescription(event.source, event.description);
  return {
    title: event.title,
    // Empty string when no venue can be extracted (or the scraped value is
    // a placeholder like "N/A" / "TBD"). Was "Singapore", which every
    // layout rendered as a generic "@ Singapore" stamp underneath events
    // that already had Singapore everywhere on the slide. Layouts skip
    // the venue render when this is empty.
    venue: cleanVenue(venueFromTable) || cleanVenue(venueFromDescription) || "",
    time: formatEventTime(event.start_time),
    start_time: event.start_time,
    price: formatEventPrice(event.is_free, event.price_min, event.price_max, event.currency),
    category: event.category,
    source_url: event.source_url ?? "",
    image_url: event.image_url,
    is_free: event.is_free,
  };
}

/**
 * Throw if any of `events` has `start_time < releaseDate` (SGT midnight).
 *
 * `releaseDate` is a `YYYY-MM-DD` string interpreted at SGT midnight — the
 * post's publish date, typically the parent directory under `output/social/`.
 *
 * Use this when your prep script picks events by hand (hardcoded list, custom
 * ranking, manual reroll) instead of going through `queryEvents`. The version
 * inside `queryEvents` only guards the SQL path — a hardcoded list bypasses
 * it entirely and historically that's how the 2026-05-20 Tamil-Storytelling
 * incident slipped past the SKILL's "future-events-only" rule.
 *
 * Pass any object with `start_time?: string` and `title?: string`; the helper
 * compares parsed instants (Date.parse), so DB rows encoded as `+00:00` and a
 * release date encoded as SGT midnight compare correctly. Previously this used
 * lexicographic string compare and false-flagged Sat-midnight SGT events that
 * Supabase returns as the prior calendar day in UTC (e.g. SGT 2026-06-06 00:00
 * → DB `2026-06-05T16:00:00+00:00`).
 *
 * @throws Error with detail (count + first 3 violations) if any event is past.
 */
export function assertEventsAreFuture(
  events: Array<{ start_time?: string | null; title?: string | null }>,
  releaseDate: string,
  source = "assertEventsAreFuture",
): void {
  const releaseMs = Date.parse(`${releaseDate}T00:00:00+08:00`);
  const violations = events.filter((e) => {
    if (typeof e.start_time !== "string") return false;
    const ms = Date.parse(e.start_time);
    return Number.isFinite(ms) && ms < releaseMs;
  });
  if (violations.length === 0) return;
  const sample = violations
    .slice(0, 3)
    .map((e) => `  - ${e.start_time}  "${(e.title ?? "").slice(0, 60)}"`)
    .join("\n");
  throw new Error(
    `[${source}] ${violations.length} event(s) have start_time < release ${releaseDate}.\n` +
      `First 3 violations:\n${sample}\n` +
      `Either drop those events, swap them for future occurrences (recurring series next session), ` +
      `or pass an earlier releaseDate if you really intend to ship past events.`,
  );
}

/** Format a Date as a SGT-anchored ISO string like `2026-05-19T00:00:00.000+08:00`. */
function toSgtIso(d: Date): string {
  // d is built from `${YYYY-MM-DD}T00:00:00+08:00` so its UTC repr is 16:00 prior-day.
  // Manually construct the SGT-flavoured ISO so the suffix stays `+08:00` (Supabase
  // tolerates it; tests assert against it).
  const sgtMs = d.getTime() + 8 * 60 * 60 * 1000;
  const sgt = new Date(sgtMs);
  const yyyy = sgt.getUTCFullYear();
  const mm = String(sgt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(sgt.getUTCDate()).padStart(2, "0");
  const hh = String(sgt.getUTCHours()).padStart(2, "0");
  const mi = String(sgt.getUTCMinutes()).padStart(2, "0");
  const ss = String(sgt.getUTCSeconds()).padStart(2, "0");
  const ms = String(sgt.getUTCMilliseconds()).padStart(3, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}.${ms}+08:00`;
}

/**
 * Build a dedup set of `source_url`s from posts already shipped in the same
 * release window (release date itself and the 6 calendar days before it).
 *
 * Why: the marketing cadence publishes 5 themes across Mon/Wed/Fri/Sat/Sun.
 * Without memory, week-preview (Mon) and family (Wed) and weekend-guide (Fri)
 * all rank against the same event pool and pick the same marquee shows. The
 * scoring penalty (-5 in `scoreEvent`) lets the next theme bypass already-
 * featured events unless the marquee is so strong it outscores even with the
 * penalty.
 *
 * The release-date directory itself is **included** in the window. This is
 * defence-in-depth: weekly-batch (since the publish-date-per-theme rewrite)
 * writes each theme to its OWN publish-date directory (Mon/Wed/Fri/Sat/Sun),
 * so cross-theme dedup is read from the 6 prior days, not the release day
 * itself. But if a future caller writes two themes under the same date —
 * e.g. a hotfix that re-renders one theme alongside an existing same-day
 * post — the same-day scan catches it. Cost: one extra readdir per call,
 * usually finding zero files.
 *
 * Reads `apps/scraper/output/social/{YYYY-MM-DD}/{platform}/*\/post.json` for
 * every date in the window, harvesting events[].source_url. The function is
 * tolerant — missing files, malformed JSON, unreadable dirs all return empty
 * rather than throwing. We never want dedup-discovery to break a generator
 * run.
 *
 * Scope notes:
 * - Per-platform: rednote post.json doesn't suppress instagram and vice versa
 *   — the audiences don't see each other.
 * - 7-day window (today + 6 prior): chosen because the marketing cadence is
 *   weekly. ISO-week boundary would be more correct but adds DoW math; rolling
 *   7 is simpler and the failure mode (Sun post sees Mon-Sat of same calendar
 *   week) is the desired behaviour anyway.
 */
export function loadRecentSelectedUrls(
  releaseDate: string,
  platform: "rednote" | "instagram",
  outputBase?: string,
): Set<string> {
  const urls = new Set<string>();
  const base = outputBase ?? join(__dirname, "..", "..", "output", "social");
  if (!existsSync(base)) return urls;

  // Anchor at noon SGT (04:00 UTC) so the UTC date matches the SGT calendar
  // date and `getUTCDate()` walks the right day. Anchoring at 00:00 SGT means
  // the UTC repr is 16:00 prior-day, which breaks the offset arithmetic on
  // UTC-based hosts (the case in CI / GitHub Actions / vitest under Linux).
  const releaseDay = new Date(`${releaseDate}T12:00:00+08:00`);
  for (let offset = 0; offset <= 6; offset++) {
    const d = new Date(releaseDay);
    d.setUTCDate(d.getUTCDate() - offset);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const dateDir = `${yyyy}-${mm}-${dd}`;
    const platformDir = join(base, dateDir, platform);
    if (!existsSync(platformDir)) continue;

    let themes: string[];
    try {
      themes = readdirSync(platformDir);
    } catch {
      continue;
    }
    for (const theme of themes) {
      const postPath = join(platformDir, theme, "post.json");
      if (!existsSync(postPath)) continue;
      try {
        const raw = readFileSync(postPath, "utf8");
        const post = JSON.parse(raw) as { events?: Array<{ source_url?: string }> };
        for (const ev of post.events ?? []) {
          if (ev.source_url) urls.add(ev.source_url);
        }
      } catch {
        // Malformed post.json — skip, don't fail the generator.
      }
    }
  }
  return urls;
}

/**
 * `source_url`s from the SAME theme's previous post, 7-13 days back.
 *
 * The cadence is weekly, so a theme's previous post is exactly 7 days before
 * its next one — one day past `loadRecentSelectedUrls`' window. That never
 * mattered for themes whose events sit inside a 7-day window (last week's
 * picks are already over), but live-music admits shows months ahead, and the
 * 2026-10-08 posts repeated 8 of 17 picks from 2026-10-01. Up to 13 days back
 * so a slipped cadence still finds it. Same tolerance as loadRecentSelectedUrls.
 */
export function loadPreviousThemeUrls(
  releaseDate: string,
  platform: "rednote" | "instagram",
  theme: string,
  outputBase?: string,
): Set<string> {
  const urls = new Set<string>();
  const base = outputBase ?? join(__dirname, "..", "..", "output", "social");
  const releaseDay = new Date(`${releaseDate}T12:00:00+08:00`);
  for (let offset = 7; offset <= 13; offset++) {
    const d = new Date(releaseDay);
    d.setUTCDate(d.getUTCDate() - offset);
    const dateDir = d.toISOString().slice(0, 10);
    const postPath = join(base, dateDir, platform, theme, "post.json");
    if (!existsSync(postPath)) continue;
    try {
      const post = JSON.parse(readFileSync(postPath, "utf8")) as {
        events?: Array<{ source_url?: string }>;
      };
      for (const ev of post.events ?? []) {
        if (ev.source_url) urls.add(ev.source_url);
      }
    } catch {
      // Malformed post.json — skip, don't fail the generator.
    }
  }
  return urls;
}

/**
 * "7 Oct — 13 Apr": the SGT calendar days of the earliest and latest start.
 *
 * Call it on the events a post actually SHOWS. queryEvents returns up to 3x
 * the target so the filters and cluster cap can narrow it; a range computed on
 * that pool started at a candidate narrowCandidates then dropped (the
 * 2026-10-01 live-music posts said "6 Oct" and "5 Oct" for a first show on 7 Oct).
 */
export function dateRangeOf(events: ReadonlyArray<{ start_time: string }>): string {
  if (events.length === 0) return "";
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString("en-SG", {
      day: "numeric",
      month: "short",
      timeZone: "Asia/Singapore",
    });
  const sorted = [...events].sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  const first = fmt(sorted[0]!.start_time);
  const last = fmt(sorted[sorted.length - 1]!.start_time);
  return first === last ? first : `${first} — ${last}`;
}

/**
 * Compute the SGT-anchored `[start, end)` window for a theme's date filter,
 * relative to a release date (post publish date, NOT today).
 *
 * Bug history (2026-05-20):
 *   The previous `week` branch returned `[Monday-of-week, next-Monday)` even
 *   when today/release was Tuesday — so the post for 2026-05-20 (Wed) ended
 *   up shipping a Mon May 18 event (Tamil Storytelling) that had already
 *   happened. Fix: clamp `start` to `>= release date`. Same risk existed in
 *   `weekend`/`next-week` paths in theory; the clamp here is universal.
 *
 * `releaseDate` is a `YYYY-MM-DD` string interpreted at SGT midnight. This is
 * the date the post will be published — typically the parent directory name
 * (`apps/scraper/output/social/{releaseDate}/`).
 */
export function computeDateWindow(
  theme: ThemeConfig,
  releaseDate: string,
): { start: string; end: string } {
  const sod = new Date(`${releaseDate}T00:00:00+08:00`);
  const sgtDow = new Date(`${releaseDate}T12:00:00+08:00`).getUTCDay();

  let start: Date;
  let end: Date;

  switch (theme.dateFilter) {
    case "weekend": {
      if (sgtDow === 0) {
        // Sunday — only today
        start = new Date(sod);
        end = new Date(sod);
        end.setDate(end.getDate() + 1);
      } else if (sgtDow === 6) {
        // Saturday — Sat + Sun
        start = new Date(sod);
        end = new Date(sod);
        end.setDate(end.getDate() + 2);
      } else {
        // Weekday — upcoming Sat-Sun
        const daysToSat = 6 - sgtDow;
        start = new Date(sod);
        start.setDate(start.getDate() + daysToSat);
        end = new Date(start);
        end.setDate(end.getDate() + 2);
      }
      break;
    }
    case "week": {
      const daysSinceMon = (sgtDow - 1 + 7) % 7;
      const monOfWeek = new Date(sod);
      monOfWeek.setDate(monOfWeek.getDate() - daysSinceMon);
      // Clamp start to the release date — never look at days before the post
      // ships. Without this, a Tue release returned a Mon start and surfaced
      // past events. End stays at next-Monday so the carousel can still cover
      // the rest of the calendar week.
      start = sod.getTime() > monOfWeek.getTime() ? new Date(sod) : monOfWeek;
      end = new Date(monOfWeek);
      end.setDate(end.getDate() + 7);
      break;
    }
    case "tonight": {
      // [release 17:00, release+1 00:00) — the `friday-night` evening.
      //
      // 🚨 The end is midnight, NOT the small hours. A date-only listing is
      // stored at SGT 00:00, so reaching into the next morning admits the
      // next day's all-day events as "tonight": measured 2026-10-09, 18 future
      // events sat exactly on midnight against 3 genuinely starting
      // 00:01-05:59 (Sentosa's Saturday K-POP Random Play Dance came first).
      // Fixed-ms offset, not setHours: setHours works in the HOST zone, and a
      // DST host would shift 17:00 SGT by an hour on a transition day.
      start = new Date(sod.getTime() + 17 * 3_600_000);
      end = new Date(sod);
      end.setDate(end.getDate() + 1);
      break;
    }
    case "next-week": {
      const daysSinceMon = (sgtDow - 1 + 7) % 7;
      const thisMon = new Date(sod);
      thisMon.setDate(thisMon.getDate() - daysSinceMon);
      start = new Date(thisMon);
      start.setDate(start.getDate() + 7);
      end = new Date(start);
      end.setDate(end.getDate() + 7);
      break;
    }
    case "weekend-lookahead": {
      // [release, next Monday) — gives 3-7 days of lookahead depending on DoW.
      // Used by `family` (publishes Wed in the marketing cadence). On Sat/Sun
      // this is equivalent to "weekend"; on Mon-Fri it stretches forward to
      // cover the upcoming weekend without including past Mon-Tue days. The
      // window collapses to 1 day on Sun release (next Mon = tomorrow).
      start = new Date(sod);
      // daysToNextMon: how many days from release date to the upcoming Monday.
      // Mon → 7, Tue → 6, …, Sat → 2, Sun → 1.
      const daysToNextMon = sgtDow === 0 ? 1 : 8 - sgtDow;
      end = new Date(sod);
      end.setDate(end.getDate() + daysToNextMon);
      break;
    }
    default: {
      start = new Date(sod);
      end = new Date(sod);
      end.setDate(end.getDate() + 1);
    }
  }

  return { start: toSgtIso(start), end: toSgtIso(end) };
}

/** PostgREST answers with at most this many rows. */
const PAGE_SIZE = 1000;

export async function queryEvents(
  theme: ThemeConfig,
  maxEvents: number,
  audience: Audience = "general",
  options: {
    enrichImages?: boolean;
    releaseDate?: string;
    platform?: "rednote" | "instagram";
    dedupUrls?: Set<string> | null;
  } = {},
): Promise<{ events: Event[]; dateRange: string }> {
  const { enrichImages = true } = options;
  // Lazy import to avoid top-level Supabase init (env vars needed at runtime, not test time)
  const { supabase } = await import("../lib/supabase.js");

  // Date filter: use the post's release date (parent dir name like 2026-05-20)
  // as the baseline, NOT today. Falls back to SIMULATE_DATE env override,
  // then to today's SGT date. Bug history at `computeDateWindow`.
  const releaseDate =
    options.releaseDate ??
    process.env.SIMULATE_DATE ??
    new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });

  const { start, end } = computeDateWindow(theme, releaseDate);

  // 🚨 `live-music` widens the SQL bound and narrows again in memory.
  //
  // The theme admits two kinds of event — playing next week, or its tickets
  // are this week's news — and the second kind plays months out (Stray Kids
  // 2027-03, YOASOBI 2027-02). Filtering on the seven-day window in SQL would
  // discard them before `liveMusicPool` ever saw them, so the bound here is
  // only "not in the past" and `liveMusicPool` applies the real rule below.
  //
  // Every other theme keeps the exact window predicate it had.
  const page = (offset: number) => {
    // Query events directly from Supabase (scraper doesn't have supabase-client package)
    let q = supabase
      .from("events")
      .select("*, venue:venues(*)", { count: "exact" })
      .eq("status", "active")
      .gte("start_time", start);
    if (theme.key !== "live-music") q = q.lt("start_time", end);
    if (theme.categoryFilter === "free") {
      q = q.or("is_free.eq.true,and(price_min.is.null,price_max.is.null)");
    } else if (theme.categoryFilter !== "all") {
      q = q.contains("category", [theme.categoryFilter]);
    }
    return q
      .order("start_time")
      .order("id")
      .range(offset, offset + PAGE_SIZE - 1);
  };

  // Defence-in-depth: even after the SQL filter, assert NO returned event has
  // start_time before the release date. Catches future regressions where the
  // window math drifts again (cf. 2026-05-20 Tamil Storytelling incident).
  // The check runs once below, after the Supabase fetch resolves.

  // Read to the end: a limit cuts by start time, so it costs a busy week its Sunday (#548).
  const rows: Event[] = [];
  for (;;) {
    const { data, error, count } = await page(rows.length);
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...(data as Event[]));
    if (rows.length >= (count ?? 0)) break;
  }

  // Defence-in-depth (Fix #3, 2026-05-19): catches future window-math drift.
  // Same helper is exported below for hardcoded prep scripts to call directly
  // when they bypass queryEvents (Fix #5).
  assertEventsAreFuture(rows, releaseDate, `queryEvents (window [${start}, ${end}))`);

  // Cross-post dedup: if the caller didn't say anything (`dedupUrls` absent
  // from options entirely) and `platform` is set, auto-scan the 6 prior days
  // of post.json files for events the same platform already shipped this
  // release week. The -5 penalty in scoreEvent lets a strong marquee still
  // win; weak repeats drop in favour of fresh picks.
  //
  // Caller can pass `dedupUrls: null` to explicitly disable, or pass a Set
  // to override (used by tests + future batch loops that need cross-theme
  // memory inside a single process).
  let dedupUrls: Set<string> | null;
  if ("dedupUrls" in options) {
    dedupUrls = options.dedupUrls ?? null;
  } else if (options.platform) {
    dedupUrls = loadRecentSelectedUrls(releaseDate, options.platform);
    if (theme.key === "live-music") {
      for (const u of loadPreviousThemeUrls(releaseDate, options.platform, theme.key)) {
        dedupUrls.add(u);
      }
    }
  } else {
    dedupUrls = null;
  }

  // Apply the two-door rule before scoring, so the quota and the category cap
  // both operate on the real candidate set.
  const pool =
    theme.key === "live-music"
      ? liveMusicPool(rows, releaseDate, { start, end })
      : theme.key === "family"
        ? rows.filter((e) => !isAdultOnly(e) && !isFamilyOfficeEvent(e))
        : rows;

  const selected = selectEvents(
    pool,
    maxEvents,
    theme.valueBias ?? "free",
    audience,
    dedupUrls,
    theme.key ?? null,
    releaseDate,
  );

  // Compute date range string from the events. `selected` was re-ranked by
  // score in selectEvents(), so it is NOT in chronological order — earlier
  // code used `selected[0]` and `selected[last]` as range endpoints and
  // produced reversed ranges like "23 May — 21 May" when the top-scored
  // event happened to fall later than the last-ranked one. Compute the
  // chronological min/max from actual timestamps instead.
  const dateRange = dateRangeOf(selected);

  // Enrich each selected event's image_url by fetching the source detail page
  // and pulling the higher-resolution hero (sistic / eventbrite). On any
  // failure we keep the original image_url. Skipped via { enrichImages: false }
  // for unit tests that must not hit the network.
  if (enrichImages && selected.length > 0) {
    const { resolveBestImage } = await import("./image-enricher.js");
    const enriched = await Promise.all(
      selected.map((e) => resolveBestImage(e.source, e.source_url, e.image_url)),
    );
    selected.forEach((e, i) => {
      const url = enriched[i];
      if (url) e.image_url = url;
    });
  }

  return { events: selected, dateRange };
}
