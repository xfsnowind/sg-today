// The cover selector's SIGNALS, from what Phase A has in hand.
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
import type { CoverSignals } from "./ps/covers.js";
import { clusterOf } from "./phase-a.js";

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
