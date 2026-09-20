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
import type { SlideData } from "./ps/slide-data.js";
import { TREATMENTS, STYLES } from "./ps/index.js";
import type { Platform } from "./types.js";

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
}

export interface SlidePlan {
  platform: Platform;
  /** Theme label in the post's language, e.g. `亲子周末` / `next week`. */
  kicker: string;
  slides: PlanSlide[];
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
  if (problems.length > 0) throw new Error(`_slides.json: ${problems.join("; ")}`);
  return raw as SlidePlan;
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
    photo,
    palette,
    canvas: canvasFor(plan.platform),
  };
}
