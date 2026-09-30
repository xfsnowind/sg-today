// The slide PLAN a Phase B agent writes, and how it becomes `SlideData`.
//
// The split follows the user's principle for this pipeline: what is reusable
// is written down once, what varies is decided at render time. The library
// (`ps/`) is the reusable half — 29 functions drawing 210 pairings, gated on
// both canvases. This file is the seam: the agent decides the VARIABLE half
// per slide (which pairing, the Chinese title, the schedule string, the venue,
// the price, up to three editorial bullets) and writes it as `_slides.json`
// next to the post; `scripts/social-render-ps.ts` turns it into slides. The
// agent never writes SVG, and never rasterises.
import type { SlideData } from "../ps/slide-data.js";
import { TREATMENTS, STYLES } from "./ps/index.js";
import { COVERS, type CoverData, type CoverListing } from "../ps/covers.js";
import type { Platform } from "../types.js";

export interface PlanSlide {
  /** The event's title EXACTLY as `_persist.json` carries it — it is the join key to `raw/event-N.jpg`. */
  title: string;
  /** `P..|S..` catalog slugs, e.g. `P01-flat|S03-quiet-grid`. */
  combo: string;
  /** Headline in the post's language (Chinese on rednote; on instagram the English title). */
  titleZh: string;
  /** English title, always. */
  titleLatin: string;
  /** e.g. `周五 · 19:00` / `Fri · 7:00 pm`. */
  schedule: string;
  /** `venue_zh` verbatim on rednote, `venue` on instagram; the placeholder when unknown. */
  venue: string;
  /** `price_fact.text`, or the placeholder for `unknown`. */
  price: string;
  /** Up to three editorial hooks from the event's own fields. */
  bullets?: string[];
  /**
   * The photo is a poster / event card with its own burned-in title. Defaults
   * from the event's source (NLB, Eventbrite, Meetup, Luma…) when omitted;
   * set it explicitly when a key-art source ships a text-heavy card, or a
   * poster source a clean photo.
   */
  poster?: boolean;
}

/** The cover's variable half — the template and the copy; photos come from the slides. */
export interface PlanCover {
  /** `C02-grid-overlay` … `C07-swiss-color-block`; Phase A's `cover_template`. */
  template: string;
  titleL1: string;
  titleL2: string;
  /** The carousel's window as the cover says it, e.g. `周六 24 日 — 周日 27 日 · 9 月 2026`. */
  dateRange: string;
  /** Category words for the tag row / pills, 3–5. */
  tags: string[];
  /** After the count: `精选` / `picks`. */
  countWord: string;
  /** Issue mark, e.g. `№ 39`; a stable per-post value. */
  issue: string;
  /** 1-based slide indexes whose photos the cover uses, hero first. Default: carousel order. */
  photoOrder?: number[];
  /** C05's rows, 3–5, chronological. */
  listings?: CoverListing[];
}

export interface SlidePlan {
  platform: Platform;
  /** Theme label in the post's language, e.g. `亲子周末` / `next week`. */
  kicker: string;
  slides: PlanSlide[];
  cover?: PlanCover;
}

const MAX_BULLETS = 3;
const MAX_BULLET_CHARS = 30;

/** Parse and validate a plan; every problem is named, none is guessed around. */
export function parsePlan(json: string): SlidePlan {
  const raw = JSON.parse(json) as Partial<SlidePlan>;
  const problems: string[] = [];
  if (raw.platform !== "rednote" && raw.platform !== "instagram")
    problems.push(`platform must be rednote or instagram, got ${JSON.stringify(raw.platform)}`);
  if (typeof raw.kicker !== "string" || raw.kicker.trim() === "")
    problems.push("kicker is required (the theme label in the post's language)");
  if (!Array.isArray(raw.slides) || raw.slides.length === 0)
    problems.push("slides must be a non-empty array");
  for (const [i, s] of (Array.isArray(raw.slides) ? raw.slides : []).entries()) {
    const at = `slides[${i}]`;
    for (const k of [
      "title",
      "combo",
      "titleZh",
      "titleLatin",
      "schedule",
      "venue",
      "price",
    ] as const) {
      if (typeof s[k] !== "string" || s[k].trim() === "") problems.push(`${at}.${k} is required`);
    }
    if (typeof s.combo === "string") {
      const [p, st] = s.combo.split("|");
      if (TREATMENTS[p] === undefined)
        problems.push(`${at}.combo: unknown photo treatment ${JSON.stringify(p)}`);
      if (STYLES[st] === undefined)
        problems.push(`${at}.combo: unknown style example ${JSON.stringify(st)}`);
    }
    if (s.poster !== undefined && typeof s.poster !== "boolean")
      problems.push(`${at}.poster must be true or false`);
    if (s.bullets !== undefined) {
      if (!Array.isArray(s.bullets) || s.bullets.some((b) => typeof b !== "string"))
        problems.push(`${at}.bullets must be an array of strings`);
      else {
        if (s.bullets.length > MAX_BULLETS)
          problems.push(`${at}.bullets: at most ${MAX_BULLETS}, got ${s.bullets.length}`);
        for (const b of s.bullets)
          if ([...b].length > MAX_BULLET_CHARS)
            problems.push(`${at}.bullets: "${b}" is over ${MAX_BULLET_CHARS} characters`);
      }
    }
  }
  const c = raw.cover;
  if (c !== undefined && (c === null || typeof c !== "object" || Array.isArray(c))) {
    // A bare `!== undefined` let `cover: null` through to `COVERS[c.template]`,
    // which threw a raw TypeError instead of the named error this function
    // promises. Name the shape and stop; the per-field checks below would all
    // read through the same bad value.
    problems.push(`cover must be an object, got ${JSON.stringify(c)}`);
  } else if (c !== undefined) {
    if (COVERS[c.template] === undefined)
      problems.push(
        `cover.template: unknown cover template ${JSON.stringify(c.template)} — one of ${Object.keys(COVERS).join(", ")}`,
      );
    for (const k of ["titleL1", "titleL2", "dateRange", "countWord", "issue"] as const) {
      if (typeof c[k] !== "string" || c[k].trim() === "") problems.push(`cover.${k} is required`);
    }
    if (!Array.isArray(c.tags) || c.tags.length === 0)
      problems.push("cover.tags must be a non-empty array");
    if (
      c.template === "C05-programme-listing" &&
      (!Array.isArray(c.listings) || c.listings.length < 3 || c.listings.length > 5)
    ) {
      problems.push("cover.listings: C05 needs 3–5 rows of {day, title, venue}");
    }
    if (c.photoOrder !== undefined && !Array.isArray(c.photoOrder)) {
      // A number here reached the `for…of` and threw "not iterable".
      problems.push(
        `cover.photoOrder must be an array of slide indexes, got ${JSON.stringify(c.photoOrder)}`,
      );
    } else if (Array.isArray(c.photoOrder) && Array.isArray(raw.slides)) {
      for (const n of c.photoOrder)
        if (!Number.isInteger(n) || n < 1 || n > raw.slides.length)
          problems.push(`cover.photoOrder: ${n} is not a slide index (1–${raw.slides.length})`);
    }
  }
  if (problems.length > 0) throw new Error(`_slides.json: ${problems.join("; ")}`);
  return raw as SlidePlan;
}

/** Where the cover is written, relative to the post directory. */
export function coverFileFor(platform: Platform): string {
  return platform === "instagram" ? "reel/00-cover.jpg" : "cover.jpg";
}

/** The plan's cover plus the photos it uses (hero first) and the palette, as the library's input. */
export function coverDataFor(
  plan: SlidePlan,
  cover: PlanCover,
  photos: Array<{ href: string; w: number; h: number }>,
  palette: { paper: string; ink: string; brand: string; accent: string },
): CoverData {
  return {
    locale: plan.platform === "rednote" ? "zh" : "en",
    canvas: canvasFor(plan.platform),
    kicker: plan.kicker,
    titleL1: cover.titleL1,
    titleL2: cover.titleL2,
    count: plan.slides.length,
    countWord: cover.countWord,
    dateRange: cover.dateRange,
    tags: cover.tags,
    issue: cover.issue,
    photos,
    listings: cover.listings ?? [],
    palette,
  };
}

/** Canvas by platform: rednote's 3:4 carousel, instagram's 9:16 reel frame. */
export function canvasFor(platform: Platform): { w: number; h: number } {
  return platform === "instagram" ? { w: 1080, h: 1920 } : { w: 1080, h: 1440 };
}

/** Where slide N (1-based) is written, relative to the post directory. */
export function slideFileFor(platform: Platform, index: number): string {
  return platform === "instagram"
    ? `reel/${String(index).padStart(2, "0")}.jpg`
    : `event-${index}.jpg`;
}

/** One plan slide plus its photo and palette, as the library's input. */
export function slideDataFor(
  plan: SlidePlan,
  slide: PlanSlide,
  index: number,
  photo: { href: string; w: number; h: number } | null,
  palette: { paper: string; ink: string; brand: string; accent: string },
): SlideData {
  return {
    index,
    total: plan.slides.length,
    locale: plan.platform === "rednote" ? "zh" : "en",
    titleZh: slide.titleZh,
    titleLatin: slide.titleLatin,
    kicker: plan.kicker,
    schedule: slide.schedule,
    venue: slide.venue,
    price: slide.price,
    bullets: (slide.bullets ?? []).slice(0, MAX_BULLETS),
    poster: slide.poster === true,
    photo,
    palette,
    canvas: canvasFor(plan.platform),
  };
}
