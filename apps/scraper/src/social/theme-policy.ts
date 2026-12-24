/**
 * What each theme does that the others do not: the rows it reads, the points it
 * adds, the events it turns away. A theme with no entry follows the common
 * rules only.
 *
 * A theme's days, category and price bias are in `THEMES` and its slide counts in
 * `eventFloor` and `eventTarget` (types.ts). When it goes out, and which events
 * have started by then, is in phase-a.ts.
 */
import type { Event } from "@sg-today/types";
import type { AvailabilityOpts } from "./availability.js";
import { isAdultOnly, isFamilyOfficeEvent } from "./family.js";
import {
  justOnSaleBonus,
  liveMusicBonus,
  liveMusicWindowPool,
  SPORTSHUB_QUOTA,
} from "./live-music.js";
import type { ThemeKey } from "./types.js";

export interface ThemePolicy {
  /** Reads past the end of the theme's days. `pool` then has to say which of those rows count. */
  readsPastWindow?: true;
  /** The rows the theme can take, chosen before any is scored. */
  pool?: (rows: Event[], releaseDate: string) => Event[];
  /** Points on top of the common score (score.ts). */
  lifts?: ReadonlyArray<(event: Event, releaseDate: string | null) => number>;
  /** Places kept for one source ahead of the category cap, and the most it may take. */
  quota?: { source: string; max: number };
  /** The theme's own post of last week counts as recent too (post-history.ts). */
  avoidsLastEdition?: true;
  /** Drops the shows SISTIC does not call music (live-music-io.ts). */
  musicOnly?: true;
  /** Whose age or audience can rule an event out (availability.ts). */
  readers?: AvailabilityOpts["readers"];
}

/**
 * Titles that mark a night out rather than an evening listing. The `friday-night`
 * theme's window is one evening across every category, so after-work library
 * talks and career consultations compete with gigs and comedy on image + price
 * alone — measured for 2026-10-16, "Storytime at Choa Chu Kang Library" ranked
 * fourth with no lift.
 *
 * Whole words only: "bar" must not match barbecue, "live" must not match
 * delivery. The same SOFT flat +2 as `liveMusicBonus`, for the same reason — a
 * strong untitled pick must still win on its other signals.
 */
const NIGHT_OUT_RE =
  /\b(party|parties|live|gig|gigs|concert|comedy|stand-?up|drinks?|bar|bars|cocktails?|jazz|dj|rave|night|festival)\b/i;

function nightOutBonus(event: Event): number {
  return NIGHT_OUT_RE.test(event.title ?? "") ? 2 : 0;
}

const THEME_POLICY: Partial<Record<ThemeKey, ThemePolicy>> = {
  "live-music": {
    readsPastWindow: true,
    pool: liveMusicWindowPool,
    lifts: [liveMusicBonus, justOnSaleBonus],
    quota: { source: "sportshub", max: SPORTSHUB_QUOTA },
    avoidsLastEdition: true,
    musicOnly: true,
  },
  family: {
    pool: (rows) => rows.filter((e) => !isAdultOnly(e) && !isFamilyOfficeEvent(e)),
    readers: "families",
  },
  "friday-night": {
    lifts: [nightOutBonus],
    readers: "adults",
  },
};

export function policyOf(theme: ThemeKey | null): ThemePolicy {
  return (theme && THEME_POLICY[theme]) ?? {};
}
