/**
 * Deterministic geometry checks for generated social slide images.
 *
 * WHY THIS EXISTS. Same disease as `caption-lint.ts`, one axis over. The
 * 2026-09-05 weekly batch ran THREE rounds of independent visual audit over 12
 * posts, and the audits kept getting the *computable* facts wrong while sounding
 * confident:
 *
 *   - Four covers shipped contiguous dead bands of 605 / 372 / 344 / 344px
 *     against a 240–320px ceiling, and were each recorded as "cover: clean" —
 *     the scans were skipping covers entirely. One auditor described the 605px
 *     cover's ghost glyphs as "genuine decoration, confirmed not empty".
 *   - A post scored a clean PASS with no must-fix still had a 344px band.
 *   - Two auditors returned contradictory figures for the same band, and a
 *     disputed 270px "band" turned out to be a photo's own stage backdrop.
 *
 * A single uniform scan over all 129 images settled every one of those in one
 * run. So the measurement belongs in code, not in a prompt: `maxFlatBand` is
 * the algorithm those audits were each re-inventing, and `lintPostImages` is the
 * rule set they were each re-deriving.
 *
 * WHAT IT WOULD HAVE CAUGHT. Run against every post on disk at the time it was
 * written: **42 posts, 18 FAIL — a 43% breach rate.** All 12 posts from the
 * reworked 2026-09-05 batch pass; 18 of the 30 earlier ones do not, so the gate
 * is neither vacuous nor over-strict — it separates reviewed output from
 * unreviewed. Among the shipped defects it finds: a 412px band on an IG cover,
 * a 406px band on a rednote slide from the batch two days prior, and eight
 * silent reels from before `social:reel` started gating its own audio bed.
 *
 * WHAT THIS DELIBERATELY DOES NOT CHECK. Font sizes — the Axis A type-size
 * table (CJK hero title ≥72px at this canvas, schedule ≥40px AND ≥60% of the
 * title) is invisible from the pixels alone. That sweep found ~68 slides
 * breaching the ratio and ~21 titles under the floor. On the direct-design
 * HTML path the browser measures every computed font size, so
 * `src/social/html-gates.ts` gates it there (error under 18px, advisory under
 * 22px). The title/schedule RATIO is still not computed anywhere: it would need
 * the renderers to record `title_px` / `sched_px` per event in `post.json`
 * (which already carries `photo_treatment` / `style_example`, or `template` on
 * the direct-design path, so there is precedent). Until they do, that axis
 * stays an auditor check — see `legacy/_shared/social-post-self-audit.md`
 * Axis A.
 *
 * This module is pure: measurements in, violation strings out. All IO —
 * sharp, ffprobe, globbing — lives in `scripts/social-image-lint.ts`.
 */

import { eventFloor, type ImageDimensions, type Platform, type ThemeKey } from "./types.js";

export interface SlideGeometry {
  width: number;
  height: number;
  /** Axis C ceiling: a contiguous flat band this long or longer is a failure. */
  bandCeiling: number;
}

/**
 * Canvas sizes for the SKILL-RENDERED pipeline: `social:render-html` draws at
 * them, `reel.ts` composes at them and this lint checks them.
 *
 * Deliberately not `PLATFORM_DIMENSIONS` from `types.ts`: that constant still
 * reads instagram 1080×1350 — the retired 4:5 carousel — because ~20 modules
 * under `src/social/layouts/` (the deprecated `generate:social` fallback the
 * skills forbid calling) depend on it. It is correct for that path and wrong
 * for this one, so this adds a constant rather than editing a load-bearing one.
 */
export const CANVAS: Record<Platform, ImageDimensions> = {
  rednote: { width: 1080, height: 1440 },
  instagram: { width: 1080, height: 1920 },
};

/** Axis C: "no band ≥ 1/6 of the canvas height". Derived, never hardcoded. */
const BAND_DIVISOR = 6;

export function geometryFor(platform: string): SlideGeometry | null {
  const c: ImageDimensions | undefined = CANVAS[platform as Platform];
  if (!c) return null;
  return { ...c, bandCeiling: Math.floor(c.height / BAND_DIVISOR) };
}

export interface RowStat {
  /** Mean luminance across the row. */
  mean: number;
  /** Standard deviation of luminance across the row. */
  sd: number;
}

export interface FlatBand {
  length: number;
  startRow: number;
  endRow: number;
  mean: number;
}

export interface FlatBandOptions {
  /** A row flatter than this counts as featureless. JPEG noise sits well below 2. */
  sdMax?: number;
  /**
   * How far a row's mean may drift from the run's first row before the run is
   * considered a different region. Without this, a photo's smooth gradient
   * merges with the chrome band beneath it and reports one huge false band.
   */
  meanDrift?: number;
  /**
   * Largest mean step the post-scan merge will cross to join two ADJACENT
   * featureless runs — a panel seam. Wider than `meanDrift` because it is
   * gated on both runs being dead (see `deadSd`), which a photo's own smooth
   * gradient is not.
   */
  seamDrift?: number;
  /**
   * Row sd at or below which a run counts as DEAD rather than merely smooth.
   * The seam merge only joins dead runs; a photo gradient sliding into chrome
   * carries more texture than this and stays separate.
   */
  deadSd?: number;
}

/**
 * Longest contiguous run of featureless rows.
 *
 * Returns the run's mean too, so a caller can distinguish blank chrome (a value
 * near the paper tone) from a photo's own smooth region without re-reading
 * pixels — the distinction two audits got wrong in opposite directions.
 */
export function maxFlatBand(rows: RowStat[], opts: FlatBandOptions = {}): FlatBand {
  // 10, not 2. JPEG encoding leaves a per-row noise floor of sd ≈ 8.2–8.7 on a
  // genuinely uniform fill, so the original 2 classified every real dead band
  // as textured and the gate passed it. See the regression test for the three
  // audit-confirmed misses and the 179-image sweep that fixed the value.
  const sdMax = opts.sdMax ?? 10;
  // Still 6, deliberately. The region test stays TIGHT because its whole job is
  // to stop a photo's own smooth gradient from merging with the chrome band
  // beneath it and reporting one huge false band — and 24 is wider than the gap
  // such a gradient crosses on its way in (a sky drifting 200 → 212 into chrome
  // at 215 became one 220-row band instead of the chrome's 100). The adjacent-
  // dead-panel case that 6 got wrong is fixed AFTER the scan instead, by the
  // seam merge below, on the evidence that actually separates the two.
  const meanDrift = opts.meanDrift ?? 6;
  // A panel seam's step, for the merge pass. Wider than `meanDrift` on purpose:
  // it may only join runs that are featureless end to end, which a photo
  // gradient is not. Swept over the 979 shipped slides in `output/social`: a
  // flat 24 reported 51 over-ceiling bands, this pass reports 44, and all 7 of
  // the difference are photo content — e.g. 2026-09-09/rednote/family/cover.jpg
  // had 604px claimed across rows whose sd runs 4.5–6.2 and whose mean wanders
  // 37→46, which is texture; the genuinely dead run in it is 198px. No slide
  // that fails under 24 and passes here was a real hole, and the 325px panel
  // seam the tight value used to miss is still reported at 325.
  const seamDrift = opts.seamDrift ?? 24;

  // Every maximal flat run, in order, so the merge pass can see neighbours.
  const runs: Array<{ start: number; end: number; mean: number; maxSd: number }> = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].sd > sdMax) {
      i += 1;
      continue;
    }
    const anchor = rows[i].mean;
    let j = i;
    let maxSd = 0;
    while (j < rows.length && rows[j].sd <= sdMax && Math.abs(rows[j].mean - anchor) < meanDrift) {
      maxSd = Math.max(maxSd, rows[j].sd);
      j += 1;
    }
    runs.push({ start: i, end: j - 1, mean: anchor, maxSd });
    i = j;
  }

  // Join runs that are ADJACENT (no textured row between them) and separated by
  // only a panel-seam step. This recovers the 325px hole on instagram/tech
  // reel/01.jpg — two featureless backplates at mean 238 and 227 — without
  // loosening the region test for photos, because a photo's gradient run never
  // qualifies: `deadSd` keeps the merge to runs with no texture at all.
  const deadSd = opts.deadSd ?? 5.5;
  let best: FlatBand = { length: 0, startRow: 0, endRow: -1, mean: 0 };
  let k = 0;
  while (k < runs.length) {
    let end = runs[k].end;
    let m = k;
    while (
      m + 1 < runs.length &&
      runs[m + 1].start === end + 1 &&
      runs[m].maxSd <= deadSd &&
      runs[m + 1].maxSd <= deadSd &&
      Math.abs(runs[m + 1].mean - runs[m].mean) < seamDrift
    ) {
      m += 1;
      end = runs[m].end;
    }
    const length = end - runs[k].start + 1;
    if (length > best.length) {
      best = { length, startRow: runs[k].start, endRow: end, mean: runs[k].mean };
    }
    k = m + 1;
  }
  return best;
}

export interface SlideMeasurement {
  /** Path relative to the post directory, e.g. `cover.jpg` or `reel/04.jpg`. */
  file: string;
  isCover: boolean;
  width: number;
  height: number;
  maxBandPx: number;
}

export interface ReelMeasurement {
  file: string;
  exists: boolean;
  width: number;
  height: number;
  /** `null` when the container carries no audio stream at all. */
  audioCodec: string | null;
}

export interface PostImageInput {
  platform: string;
  theme: string;
  /** Cover plus every event slide, in carousel order. */
  slides: SlideMeasurement[];
  /** Instagram only. `null` for rednote, which ships no reel. */
  reel: ReelMeasurement | null;
  /**
   * Top-level `cover.jpg` / `event-*.jpg` found in an instagram post directory.
   * Instagram is reel-first; those files mean a renderer wrote the retired 4:5
   * carousel shape, or a sub-agent leaked output into the wrong directory.
   */
  strayFiles: string[];
  /** `post.json`'s events array, for the count and source_url cross-checks. */
  events: { source_url?: string }[];
  /**
   * A repeat post's (src/social/repost.ts) `post.json` images point into its
   * source post's folder; the ones that do not resolve. Absent for ordinary posts.
   */
  missingFiles?: string[];
}

export function lintPostImages(input: PostImageInput): string[] {
  const errs: string[] = [];
  const geo = geometryFor(input.platform);
  if (!geo) return [`unknown platform "${input.platform}" — no canvas geometry defined`];

  const dims = (w: number, h: number) => `${w}×${h}`;

  for (const s of input.slides) {
    if (s.width !== geo.width || s.height !== geo.height) {
      errs.push(`${s.file}: ${dims(s.width, s.height)} — expected ${dims(geo.width, geo.height)}`);
    }
    // Axis C. The cover is included on purpose; skipping it is exactly how four
    // covers shipped 344-605px bands past three rounds of audit.
    if (s.maxBandPx >= geo.bandCeiling) {
      errs.push(
        `${s.file}: dead band ${s.maxBandPx}px ≥ ceiling ${geo.bandCeiling}px (1/${BAND_DIVISOR} of canvas)`,
      );
    }
  }

  for (const f of input.missingFiles ?? []) errs.push(`referenced image missing: ${f}`);

  const eventSlides = input.slides.filter((s) => !s.isCover);

  if (input.platform === "instagram") {
    if (input.strayFiles.length > 0) {
      errs.push(
        `stray top-level carousel file(s) in a reel-first post: ${input.strayFiles.join(", ")}`,
      );
    }
    const reel = input.reel;
    if (!reel || !reel.exists) {
      errs.push(`reel missing: ${reel?.file ?? "reel-{date}.mp4"} not found`);
    } else {
      if (reel.width !== geo.width || reel.height !== geo.height) {
        errs.push(
          `${reel.file}: ${dims(reel.width, reel.height)} — expected ${dims(geo.width, geo.height)}`,
        );
      }
      if (reel.audioCodec === null) {
        errs.push(`${reel.file}: no audio stream — silent reel (expected an aac bed)`);
      }
    }
  } else if (input.reel && input.reel.exists) {
    errs.push(`${input.reel.file}: rednote ships a carousel, not a reel — unexpected mp4`);
  }

  if (eventSlides.length !== input.events.length) {
    errs.push(
      `${eventSlides.length} event slide(s) but post.json lists ${input.events.length} event(s)`,
    );
  }

  input.events.forEach((e, i) => {
    if (!e.source_url) errs.push(`post.json event #${i + 1}: missing source_url`);
  });

  // Floor is per theme — `tech` is 6 on both platforms because its category
  // pool is genuinely thin. Auditors repeatedly raised a correct 6-slide tech
  // post as a shortfall, so this reads the real function rather than 12/9.
  const floor = eventFloor(input.theme as ThemeKey, input.platform as Platform);
  if (eventSlides.length < floor) {
    errs.push(`${eventSlides.length} event slide(s) < floor ${floor} for theme "${input.theme}"`);
  }

  return errs;
}
