/**
 * What only the live-music theme does: it keeps to music, it takes shows months
 * out whose tickets are news, and it has its own lifts and quota. theme-policy.ts
 * says where each one applies.
 *
 * Why the theme narrows its own category:
 *
 * `live-music` selects `categoryFilter: "music"`, and on the site that
 * category deliberately covers shows generally — comedy and theatre included
 * (owner's call, 2026-09-02; see the sportshub rule in lib/category/categorize.ts). So a
 * dinosaur show and a racing talk are correctly "music" there, and the
 * 2026-10-01 live-music posts carried both. The narrowing belongs to the theme,
 * not the category.
 *
 * SISTIC states each event's genre itself (detail API `primary_genre`), which
 * is a better signal than any title keyword: "DINO-A-LIVE" and "Racing Live"
 * are exactly the titles the category's tour/live hint was written to catch.
 */
import type { Event } from "@sg-today/types";
import { sgtMidnightMs } from "../lib/dates/sgt-time.js";
import { computeDateWindow } from "./theme-window.js";
import { THEMES } from "./types.js";

/** SISTIC primary genres that are shows but not music. Add a genre only after seeing it on a real event. */
export const NON_MUSIC_SISTIC_GENRES = new Set([
  "Family Entertainment", // dino2026 — DINO-A-LIVE dinosaur show
  "Experience", // mclaren1026 — McLaren Racing Live, an on-stage conversation
  "Comedy", // standupcomedy1026 — Stand-Up Comedy and Friends, 2026-10-08 batch
  "Family", // spellbound0127 — Suhani Shah, a mentalist, 2026-10-17 batch
  "Course, Training or Workshop", // lite_avocadopianoseedsnov2026 — kids' piano class, 2026-10-17 batch
  "Dance", // lite_chinchillastarjamvol2 — Chinchilla Star Jam, a breaking battle, 2026-10-17 batch
  "Film/Movies", // sons1226 — National Theatre Live All My Sons, a screening, 2026-10-23 batch
  "Lifestyle/Leisure", // chinatown2027 — a 1950s Chinatown guided tour, 10-ticket minimum, 2026-11-08 batch
  "Services", // btsdinner1226 — BTS THE CITY Dinner on Deck, a dockside buffet, 2026-11-15 batch
  "Leisure", // btscocktailparty1226 / btsridethewave1226 / btstallship1226 — BTS THE CITY experiences, 2026-11-15 batch
  "Seminar/Workshop", // sd0227 — Sauce Discovery Tour, a soy-sauce factory tour, 2026-12-20 batch
  "Theatre", // shesays0227 — Huayi 孃孃狂言, a play; nanyang0127 a variety gala, kiki1226 a children's drama, 2026-12-06 batch. Musicals are "Musical".
]);

/**
 * Stand-up from a source that states no genre (Eventbrite's "East Coast Comedy
 * Presents : Carmen Lynch", 2026-10-08 batch). Same arms as `clusterOf`'s
 * comedy cluster in phase-a.ts, plus 脱口秀.
 */
const COMEDY_TITLE = /comedy|stand-?up|improv|脱口秀/i;

/**
 * A genre-less stand-up whose title is just the comic's name (visitsg's "Des
 * Bishop Live in Singapore", 2026-10-17 batch). Tighter than the title arm:
 * a bare "comedy" in a gig's blurb ("a romantic comedy of a record") is not one.
 */
const COMEDY_DESCRIPTION = /stand-?up (?:comed|special|show|set)|\bcomedian\b|脱口秀/i;

/**
 * A genre-less talk or children's session (NLB's "[PCF Parent Seminars]
 * Peek-A-Boo, Let's Read and Play!", 2026-11-05 batch) that the category put
 * under music.
 */
const TALK_TITLE = /\bseminars?\b|storytime/i;

/**
 * A genre-less children's storytelling session (NLB's "Children Write | An
 * Interactive Sensory Storytelling Adventure: Grandfather Ali and the Magic
 * Fish", 2026-12-06 batch) that its sing-along put under music.
 */
const STORYTELLING_TITLE = /\bstorytelling\b/i;

/**
 * A library session for babies and their parents (NLB's "[Early READ Fiesta]
 * Old MacDonald's Farm: An Interactive Storytelling and Sing-Along", ages 0–2,
 * 2026-11-22 batch) that the sing-along put under music. Early READ is NLB's
 * 0–6 programme brand; the description arm catches one without the tag.
 */
const BABY_PROGRAMME_TITLE = /\bEarly READ\b/i;
const BABY_PROGRAMME_DESCRIPTION = /\bbabies and toddlers\b/i;

/**
 * A genre-less listing whose title says it is not a performance at all: Luma's
 * "Vibe Coders Jam Session: feat. Base44" (an AI coding night that "jam
 * session" put under music) and The Kallang's "Fan Swap Zone at Kallang Wave
 * Mall" (a fan-merch swap stall), 2026-11-15 batch. Whole words, so a "jazz
 * jam" or an act named "Swapnil" stays.
 */
const NOT_PERFORMANCE_TITLE =
  /\b(?:vibe[- ]?cod(?:ers?|ing)|coders?|coding|hackathon|fan swap|swap (?:zone|meet))\b/i;

/**
 * A genre-less social mixer (Meetup's "SGLightTheSparks social event: Double
 * the Prizes + BTS Concert Perk", icebreaker games at a food hall tagged music,
 * 2026-11-29 batch). Whole phrases, so a band named "Social Distortion" stays.
 */
const SOCIAL_EVENT_TITLE =
  /\bsocial (?:event|night|mixer|gathering)s?\b|\bspeed[- ]dating\b|\bnetworking (?:night|event|session)s?\b/i;

/**
 * A genre-less course, training or conference, what SISTIC files under "Course,
 * Training or Workshop" and "Seminar/Workshop" (Eventbrite's "6th GPF Executive
 * Prog on Global Ports Mgt", 2026-12-27 batch, #897). A "Piano Masterclass in
 * Concert" is a performance, and so is a jazz night with a "5-Course Dinner".
 * "Meeting" and "meetup" are not here: a fan meeting is a show, and Meetup calls
 * its jam nights that.
 */
const COURSE_TITLE =
  /(?<!\bof |\d-)\bcourses?\b(?! (?:dinner|lunch|brunch|meal|menu|tasting)\b)|\btrainings?\b|\bworkshops?\b|\bmasterclass(?:es)?\b(?! in concert)|\b(?:dance|music|singing|vocal|piano|guitar|trial) class(?:es)?\b|\bexecutive prog(?:ram(?:me)?s?)?\b|\b(?:conference|summit|symposium)s?\b/i;
const COURSE = "course or conference (title)";

/**
 * A random play dance (Sentosa's "K-POP Random Play Dance" at Glow Garden,
 * 2026-12-06 batch): a dance game to recorded tracks, not a gig.
 */
const RANDOM_DANCE_TITLE = /\brandom (?:play )?dance\b/i;

/**
 * The act a listing names: the title before its first ":" / " - " / "|",
 * letters and digits only. Too short a key is no evidence of the same act.
 */
function actKey(title: string): string | null {
  const key = title
    .split(/:| - |\|/)[0]
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  return key.length >= 6 ? key : null;
}

/** The alias in `https://www.sistic.com.sg/events/{alias}`, or null. */
export function sisticAlias(sourceUrl: string | null | undefined): string | null {
  if (!sourceUrl) return null;
  const m = /sistic\.com\.sg\/events\/([^/?#]+)/.exec(sourceUrl);
  return m ? m[1] : null;
}

export interface NonMusicVerdict<E> {
  kept: E[];
  dropped: Array<{ title: string; genre: string }>;
  /** Events kept because their genre could not be read — the caller prints them. */
  unknown: Array<{ title: string; reason: string }>;
}

export async function dropNonMusicShows<
  E extends {
    title: string;
    source: string | null;
    source_url: string | null;
    description?: string | null;
  },
>(events: E[], genreOf: (alias: string) => Promise<string | null>): Promise<NonMusicVerdict<E>> {
  const out: NonMusicVerdict<E> = { kept: [], dropped: [], unknown: [] };
  for (const e of events) {
    const alias = e.source === "sistic" ? sisticAlias(e.source_url) : null;
    if (!alias) {
      if (COMEDY_TITLE.test(e.title)) out.dropped.push({ title: e.title, genre: "comedy (title)" });
      else if (COMEDY_DESCRIPTION.test(e.description ?? ""))
        out.dropped.push({ title: e.title, genre: "comedy (description)" });
      else if (TALK_TITLE.test(e.title))
        out.dropped.push({ title: e.title, genre: "talk (title)" });
      else if (
        BABY_PROGRAMME_TITLE.test(e.title) ||
        BABY_PROGRAMME_DESCRIPTION.test(e.description ?? "")
      )
        out.dropped.push({ title: e.title, genre: "baby programme" });
      else if (STORYTELLING_TITLE.test(e.title))
        out.dropped.push({ title: e.title, genre: "storytelling (title)" });
      else if (NOT_PERFORMANCE_TITLE.test(e.title) || SOCIAL_EVENT_TITLE.test(e.title))
        out.dropped.push({ title: e.title, genre: "not a performance (title)" });
      else if (COURSE_TITLE.test(e.title)) out.dropped.push({ title: e.title, genre: COURSE });
      else if (RANDOM_DANCE_TITLE.test(e.title))
        out.dropped.push({ title: e.title, genre: "not a performance (random dance)" });
      else out.kept.push(e);
      continue;
    }
    let genre: string | null;
    try {
      genre = await genreOf(alias);
    } catch (err) {
      out.kept.push(e);
      out.unknown.push({
        title: e.title,
        reason: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    if (genre && NON_MUSIC_SISTIC_GENRES.has(genre)) out.dropped.push({ title: e.title, genre });
    else out.kept.push(e);
  }
  // A genre-less listing of an act SISTIC's genre dropped is the same show
  // (Esplanade's "Morgan Jay: Goofy Guy Tour", 2026-11-05 batch).
  const droppedActs = new Map<string, string>();
  for (const d of out.dropped) {
    if (d.genre === COURSE) continue; // a festival's workshop says nothing about its concerts
    const key = actKey(d.title);
    if (key && !droppedActs.has(key)) droppedActs.set(key, d.genre);
  }
  out.kept = out.kept.filter((e) => {
    const key = e.source === "sistic" ? null : actKey(e.title);
    const genre = key ? droppedActs.get(key) : undefined;
    if (genre === undefined) return true;
    out.dropped.push({ title: e.title, genre: `${genre} (same act)` });
    return false;
  });
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Tickets as the news
// ─────────────────────────────────────────────────────────────────────────────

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
 * Days from an event's ticket release to the post, null when either date is
 * missing or unreadable. Negative before the release: tickets nobody can buy
 * yet earn no lift, but they are news, because the reader can still be on time.
 */
function daysOnSale(event: Event, releaseDate: string | null): number | null {
  if (!releaseDate || !event.on_sale_at) return null;
  const days = (sgtMidnightMs(releaseDate) - Date.parse(event.on_sale_at)) / 86_400_000;
  return Number.isNaN(days) ? null : days;
}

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
 * `releaseDate` is the clock, never `Date.now()` — post output is committed,
 * so re-running a past release week must reproduce the same ranking.
 */
export function justOnSaleBonus(event: Event, releaseDate: string | null): number {
  const days = daysOnSale(event, releaseDate);
  return days !== null && days >= 0 && days <= JUST_ON_SALE_DAYS ? 2 : 0;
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
  const days = daysOnSale(event, releaseDate);
  return days !== null && days <= JUST_ON_SALE_DAYS;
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
export function liveMusicWindowPool(events: Event[], releaseDate: string): Event[] {
  const window = computeDateWindow(THEMES["live-music"], releaseDate);
  const startMs = Date.parse(window.start);
  const endMs = Date.parse(window.end);
  const releaseMs = sgtMidnightMs(releaseDate);

  return events.filter((e) => {
    const showMs = Date.parse(e.start_time);
    if (!Number.isFinite(showMs)) return false;
    if (showMs >= startMs && showMs < endMs) return true;
    // Ticket news only counts while the show is still ahead of the reader.
    return showMs >= releaseMs && isTicketNews(e, releaseDate);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// What ranks first
// ─────────────────────────────────────────────────────────────────────────────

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

export function liveMusicBonus(event: Event): number {
  const title = (event.title ?? "").toLowerCase();
  // Flat bonus — a title naming three of these is not three times the draw.
  return LIVE_MUSIC_KEYWORDS.some((k) => title.includes(k)) ? 2 : 0;
}

/**
 * Slots reserved for Sports Hub events on the `live-music` theme.
 *
 * 🚨 A QUOTA, NOT A SCORE BONUS, because scoring provably cannot do this job.
 * Measured over 222 future music events: sportshub already has the HIGHEST
 * mean score (7.1 vs sistic's 6.2) and yet held only 3 of the top 15 slots —
 * sistic brings 185 candidates to sportshub's 22 and wins on volume. And the
 * category cap in select.ts admits only 2 sportshub events in the first pass,
 * since 21 of its 22 carry `category[0] === "music"`.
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
