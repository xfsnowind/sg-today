// The cover selector: its SIGNALS, from what Phase A has in hand, and the
// ranking of the cover templates those signals allow.
//
// The catalog's selector wants `nDistinct` / `nSimilar` (how many of the
// carousel's photos look alike), a marquee hero, low photo appeal and a count
// headline. Phase A has not downloaded a photo yet — it has each pick's
// source, image URL, title and cluster — so these are PROXIES, and named as
// such: posters from one source share one template (69 of one week's 167
// picks were NLB cards on a single CloudFront layout), key art from a
// ticketing or venue source does not. The agent may override the assignment
// with a reason; it may not skip it.
import type { Event } from "@sg-today/types";
import { clusterOf } from "./phase-a.js";
import type { CoverKey } from "./variety.js";

/** The catalog's signal-driven selector, in the order it is written. */
export interface CoverSignals {
  /** Visually distinct hero photos among the carousel's events. */
  nDistinct: number;
  /** Photos that look alike (same poster template, same source). */
  nSimilar: number;
  hasMarqueeHero: boolean;
  lowPhotoAppeal: boolean;
  /** The post leads with a count (`9 picks`, `12 free events`). */
  countHeadline: boolean;
}

/**
 * Every template the signals allow, best first: the catalog's rules in their
 * written order, then the rest in the catalog's own fallback order. Phase A
 * de-collides consecutive themes by walking down this list, so a theme whose
 * first choice is taken gets its NEXT-best, not an arbitrary one.
 */
export function rankCoverTemplates(s: CoverSignals): CoverKey[] {
  const out: CoverKey[] = [];
  const add = (t: CoverKey): void => {
    if (!out.includes(t)) out.push(t);
  };
  if (s.nDistinct <= 1) add("C03-duotone-type");
  if (s.hasMarqueeHero && s.nDistinct <= 3) add("C04-editorial-masthead");
  if (s.lowPhotoAppeal) add("C05-programme-listing");
  if (s.nDistinct >= 4 && s.nSimilar >= 3) add("C06-photo-grid-stacked");
  if (s.countHeadline) add("C07-swiss-color-block");
  if (s.nDistinct >= 6) add("C02-grid-overlay");
  add("C06-photo-grid-stacked");
  // Fallbacks a photo-poor post can still carry, then the photo-led ones.
  if (s.nDistinct <= 3) add("C05-programme-listing");
  if (s.nDistinct <= 3) add("C03-duotone-type");
  for (const t of [
    "C07-swiss-color-block",
    "C04-editorial-masthead",
    "C02-grid-overlay",
    "C05-programme-listing",
    "C03-duotone-type",
  ] as const) {
    if (t === "C04-editorial-masthead" && s.nDistinct === 0) continue;
    if (t === "C02-grid-overlay" && s.nDistinct < 4) continue;
    add(t);
  }
  return out;
}

/** Sources whose images are programme posters / cards on one house template. */
export const POSTER_SOURCES: ReadonlySet<string> = new Set([
  "nlb",
  "eventbrite",
  "meetup",
  "luma",
  "onepa",
  "activesg",
]);
/** Sources whose images are key art or venue photography — a hero can come from here. */
export const MARQUEE_SOURCES: ReadonlySet<string> = new Set([
  "sistic",
  "sportshub",
  "esplanade",
  "natgallery",
  "gbtb",
  "sentosa",
  "mandai",
  "visitsg",
]);
/** Clusters whose hero photo carries a cover on its own. */
const MARQUEE_CLUSTERS: ReadonlySet<string> = new Set([
  "music-live",
  "festival",
  "exhibition",
  "cinema",
]);
/** Themes whose post leads with a count (`16 场精选`, `9 picks`). */
const COUNT_THEMES: ReadonlySet<string> = new Set([
  "week-preview",
  "friday-night",
  "weekend-essentials",
  "next-week",
  "weekend-guide",
]);

export type CoverSignalEvent = Pick<Event, "title" | "source" | "image_url" | "category">;

export function coverSignalsFor(picks: readonly CoverSignalEvent[], theme: string): CoverSignals {
  const withPhoto = picks.filter((e) => typeof e.image_url === "string" && e.image_url.length > 0);
  const bySource = new Map<string, number>();
  for (const e of withPhoto) bySource.set(e.source, (bySource.get(e.source) ?? 0) + 1);
  // One poster source is ONE look however many cards it contributed; every
  // key-art photo is its own look.
  let nDistinct = 0;
  let nSimilar = 0;
  let posterCount = 0;
  for (const [source, n] of bySource) {
    if (POSTER_SOURCES.has(source)) {
      nDistinct += 1;
      nSimilar = Math.max(nSimilar, n);
      posterCount += n;
    } else {
      nDistinct += n;
    }
  }
  const hero = picks[0];
  const hasMarqueeHero =
    hero !== undefined &&
    typeof hero.image_url === "string" &&
    hero.image_url.length > 0 &&
    (MARQUEE_SOURCES.has(hero.source) || MARQUEE_CLUSTERS.has(clusterOf(hero as Event)));
  // Low appeal is "every photo would be a repeat or weak" (the catalog's C05
  // case): fewer than three photos, or posters dominating AND only a few
  // looks. Poster share alone sent five of six themes to the listing cover
  // in a week that had eight distinct looks.
  const posterShare = posterCount / Math.max(1, withPhoto.length);
  const lowPhotoAppeal = withPhoto.length < 3 || (posterShare >= 0.6 && nDistinct <= 3);
  const countHeadline = picks.length >= 8 && COUNT_THEMES.has(theme);
  return { nDistinct, nSimilar, hasMarqueeHero, lowPhotoAppeal, countHeadline };
}
