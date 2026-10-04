import { describe, it, expect } from "vitest";
import {
  geometryFor,
  maxFlatBand,
  lintPostImages,
  type PostImageInput,
  type SlideMeasurement,
} from "../image-lint.js";

// ─────────────────────────────────────────────────────────────────────────────
// geometryFor — the skill-rendered pipeline's own sizes.
//
// Deliberately NOT reusing PLATFORM_DIMENSIONS from types.ts: that constant
// still says instagram 1080×1350 (the retired 4:5 carousel) because ~20 files
// under src/social/layouts/ — the deprecated `generate:social` fallback the
// skills forbid — depend on it. Correct there, wrong here.
// ─────────────────────────────────────────────────────────────────────────────
describe("geometryFor", () => {
  it("gives rednote the 1080×1440 carousel", () => {
    expect(geometryFor("rednote")).toMatchObject({ width: 1080, height: 1440 });
  });

  it("gives instagram the 1080×1920 reel, not the retired 1350 carousel", () => {
    expect(geometryFor("instagram")).toMatchObject({ width: 1080, height: 1920 });
  });

  // The ceiling is 1/6 of canvas height, per Axis C. Deriving it (rather than
  // hardcoding 240/320) means a future canvas change can't silently leave the
  // threshold behind.
  it("derives the axis-C band ceiling as 1/6 of canvas height", () => {
    expect(geometryFor("rednote")?.bandCeiling).toBe(240);
    expect(geometryFor("instagram")?.bandCeiling).toBe(320);
  });

  it("returns null for an unknown platform rather than guessing", () => {
    expect(geometryFor("facebook")).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// maxFlatBand — the measurement that four separate audits got wrong.
// ─────────────────────────────────────────────────────────────────────────────
describe("maxFlatBand", () => {
  const flat = (n: number, mean = 240) => Array.from({ length: n }, () => ({ mean, sd: 0.2 }));
  const textured = (n: number, mean = 120) => Array.from({ length: n }, () => ({ mean, sd: 40 }));

  it("finds the longest contiguous flat run", () => {
    const rows = [...textured(100), ...flat(300), ...textured(50), ...flat(80)];
    const band = maxFlatBand(rows);
    expect(band.length).toBe(300);
    expect(band.startRow).toBe(100);
    expect(band.endRow).toBe(399);
  });

  it("reports zero for a fully textured image", () => {
    expect(maxFlatBand(textured(1440)).length).toBe(0);
  });

  // A textured row between two flat runs means they are two bands, not one.
  it("does not merge flat runs separated by content", () => {
    const rows = [...flat(200), ...textured(5), ...flat(200)];
    expect(maxFlatBand(rows).length).toBe(200);
  });

  // This is the false-positive guard: a photo's own smooth gradient is flat
  // per-row but drifts in mean. Merging across the drift once produced a
  // reported 270px "dead band" that was actually a stage backdrop.
  it("does not merge flat rows whose mean drifts across a boundary", () => {
    const rows = [...flat(150, 240), ...flat(150, 30)];
    expect(maxFlatBand(rows).length).toBe(150);
  });

  // REGRESSION (2026-09-19). meanDrift shipped at 6, which is narrower than the
  // tone gap between two ADJACENT DEAD PANELS, so one hole got reported as two
  // sub-ceiling ones and the gate passed it.
  //
  // Measured on instagram/tech reel/01.jpg: rows 522-588 are a flat backplate at
  // mean 238 (sd ≈ 0) and rows 589-846 a marginally darker flat backplate at
  // mean 227 (sd ≈ 5) — every row featureless, total drift 13.1, max
  // ADJACENT-row delta 4.99. One 325px dead band to any human eye. At
  // meanDrift 6 the run split at 589 and the gate reported 258px, under the
  // 320px ceiling; an independent auditor measured the real 325px and was right.
  //
  // The guard it protects is a genuine REGION change, which is a step of ~210
  // (see the drift test below), so 6 gave it no headroom at all.
  it("merges two adjacent dead panels whose tones differ only slightly", () => {
    const panelA = Array.from({ length: 67 }, () => ({ mean: 238, sd: 0.2 }));
    const panelB = Array.from({ length: 258 }, () => ({ mean: 227, sd: 5 }));
    const rows = [...textured(100), ...panelA, ...panelB, ...textured(100)];
    expect(maxFlatBand(rows).length).toBe(325);
  });

  // The OTHER side of that regression. Raising meanDrift to 24 merged the two
  // dead panels, but 24 is also wider than the gap a photo's own smooth
  // gradient crosses on its way into the chrome beneath it — which is the false
  // positive the option was introduced to prevent ("a photo's smooth gradient
  // merges with the chrome band beneath it and reports one huge false band").
  // So the region test stays TIGHT and adjacent sub-ceiling flat runs are
  // merged afterwards instead, on the evidence that separates the two cases:
  // a panel seam is a small step between two FEATURELESS runs, while a photo
  // sliding into chrome crosses rows that still carry texture.
  it("does not merge a photo's smooth gradient into the chrome beneath it", () => {
    // A smooth sky drifting 200 → 212 over 120 rows, then chrome at 215.
    const sky = Array.from({ length: 120 }, (_, i) => ({ mean: 200 + i * 0.1, sd: 6 }));
    const chrome = Array.from({ length: 100 }, () => ({ mean: 215, sd: 3 }));
    const band = maxFlatBand([...textured(60), ...sky, ...chrome, ...textured(60)]);
    // The chrome band alone, not the 220-row union with the sky.
    expect(band.length).toBe(100);
  });

  it("still merges the two dead panels the 325px regression is about", () => {
    // Pinned again here so a future change cannot fix one side by losing the
    // other: both of these must hold at the same time.
    const panelA = Array.from({ length: 67 }, () => ({ mean: 238, sd: 0.2 }));
    const panelB = Array.from({ length: 258 }, () => ({ mean: 227, sd: 5 }));
    expect(maxFlatBand([...textured(100), ...panelA, ...panelB, ...textured(100)]).length).toBe(
      325,
    );
  });

  // The mean travels with the result so a caller can tell chrome-blank
  // (near-paper) from photo-smooth (anything else) without re-reading pixels.
  it("reports the band's mean luminance", () => {
    expect(maxFlatBand([...textured(10), ...flat(50, 241)]).mean).toBeCloseTo(241, 0);
  });

  // REGRESSION (2026-09-13). sdMax shipped at 2, which is below the noise floor
  // JPEG encoding leaves on a genuinely uniform fill. Measured on the weekly
  // batch: a flat chrome area reads sd ≈ 8.2–8.7 per row, not ≈ 0, so every one
  // of those bands scored as textured and the gate returned PASS.
  //
  // Three independent audits measured bands the gate had cleared — rednote
  // week-preview event-5 at ~280px (gate said 50), rednote family event-7 at
  // ~590px (gate said 204) and event-14 at ~590px (gate said 171). A sweep over
  // all 179 images of the batch flipped 11 of them (6%) from PASS to FAIL once
  // sdMax cleared the noise floor, and the previously-clean 168 stayed clean —
  // so the miss was the threshold, not the algorithm.
  it("treats a JPEG-noisy uniform fill as flat, not textured", () => {
    const jpegFlat = (n: number, mean = 240) =>
      Array.from({ length: n }, () => ({ mean, sd: 8.6 }));
    expect(maxFlatBand([...textured(100), ...jpegFlat(300)]).length).toBe(300);
  });

  // The guard on the other side: raising sdMax must not swallow real content.
  // Body copy and photo detail measure far above the noise floor.
  it("still reports zero for rows carrying actual content", () => {
    const lowContrastText = Array.from({ length: 400 }, () => ({ mean: 200, sd: 22 }));
    expect(maxFlatBand(lowContrastText).length).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// lintPostImages
// ─────────────────────────────────────────────────────────────────────────────
const slide = (over: Partial<SlideMeasurement> = {}): SlideMeasurement => ({
  file: "event-1.jpg",
  isCover: false,
  width: 1080,
  height: 1440,
  maxBandPx: 100,
  ...over,
});

function rnPost(over: Partial<PostImageInput> = {}): PostImageInput {
  return {
    platform: "rednote",
    theme: "family",
    slides: [
      slide({ file: "cover.jpg", isCover: true }),
      ...Array.from({ length: 12 }, (_, i) => slide({ file: `event-${i + 1}.jpg` })),
    ],
    reel: null,
    strayFiles: [],
    events: Array.from({ length: 12 }, () => ({ source_url: "https://example.test/e" })),
    ...over,
  };
}

function igPost(over: Partial<PostImageInput> = {}): PostImageInput {
  return {
    platform: "instagram",
    theme: "family",
    slides: [
      slide({ file: "reel/00-cover.jpg", isCover: true, height: 1920 }),
      ...Array.from({ length: 9 }, (_, i) => slide({ file: `reel/0${i + 1}.jpg`, height: 1920 })),
    ],
    reel: {
      file: "reel-2026-09-09.mp4",
      exists: true,
      width: 1080,
      height: 1920,
      audioCodec: "aac",
    },
    strayFiles: [],
    events: Array.from({ length: 9 }, () => ({ source_url: "https://example.test/e" })),
    ...over,
  };
}

describe("lintPostImages", () => {
  it("passes a clean rednote carousel", () => {
    expect(lintPostImages(rnPost())).toEqual([]);
  });

  it("passes a clean instagram reel", () => {
    expect(lintPostImages(igPost())).toEqual([]);
  });

  // A Saturday repeat references the Friday post's event images instead of
  // copying them (src/social/repost.ts). A reference that does not resolve is a
  // broken carousel, not a shorter one.
  it("flags a referenced image that does not exist", () => {
    const missing = "../../../2026-10-09/rednote/weekend-essentials/event-3.jpg";
    const errs = lintPostImages(rnPost({ missingFiles: [missing] }));
    expect(errs.join("\n")).toMatch(/referenced image missing: .*2026-10-09.*event-3\.jpg/);
  });

  it("passes a repeat whose event slides are referenced from another folder", () => {
    const ref = (n: number) => `../../../2026-10-09/rednote/weekend-essentials/event-${n}.jpg`;
    expect(
      lintPostImages(
        rnPost({
          slides: [
            slide({ file: "cover.jpg", isCover: true }),
            ...Array.from({ length: 12 }, (_, i) => slide({ file: ref(i + 1) })),
          ],
          missingFiles: [],
        }),
      ),
    ).toEqual([]);
  });

  it("flags a slide rendered at the wrong size, naming actual and expected", () => {
    const errs = lintPostImages(rnPost({ slides: [slide({ width: 1080, height: 1350 })] }));
    expect(errs.join("\n")).toMatch(/event-1\.jpg.*1080×1350.*1080×1440/);
  });

  // The regression that matters most: four covers shipped 605/372/344/344px
  // bands while audits recorded "cover: clean" because their scans skipped
  // covers entirely.
  it("checks the COVER's dead band, not just event slides", () => {
    const errs = lintPostImages(
      rnPost({
        slides: [
          slide({ file: "cover.jpg", isCover: true, maxBandPx: 605 }),
          slide({ file: "event-1.jpg", maxBandPx: 90 }),
        ],
      }),
    );
    expect(errs.join("\n")).toMatch(/cover\.jpg.*605px/);
  });

  it("flags a band at or over the ceiling and passes one just under", () => {
    expect(lintPostImages(rnPost({ slides: [slide({ maxBandPx: 240 })] })).join()).toMatch(/240px/);
    expect(
      lintPostImages(rnPost({ slides: [slide({ maxBandPx: 239 })] })).some((e) =>
        e.includes("dead band"),
      ),
    ).toBe(false);
  });

  it("applies the taller instagram ceiling, so 300px passes on a reel slide", () => {
    const errs = lintPostImages(
      igPost({ slides: [slide({ file: "reel/01.jpg", height: 1920, maxBandPx: 300 })] }),
    );
    expect(errs.some((e) => e.includes("dead band"))).toBe(false);
  });

  it("flags stray top-level carousel files left in an instagram post", () => {
    const errs = lintPostImages(igPost({ strayFiles: ["cover.jpg", "event-1.jpg"] }));
    expect(errs.join("\n")).toMatch(/stray/i);
  });

  it("flags a missing reel mp4 on instagram", () => {
    const errs = lintPostImages(
      igPost({
        reel: { file: "reel-x.mp4", exists: false, width: 0, height: 0, audioCodec: null },
      }),
    );
    // Assert the facts, not the word order: the message must name the file and
    // say it is absent.
    const joined = errs.join("\n");
    expect(joined).toMatch(/reel-x\.mp4/);
    expect(joined).toMatch(/missing|not found/i);
  });

  // social:reel already gates this at compose time; re-checking here catches a
  // reel that was later overwritten or hand-copied.
  it("flags a silent reel", () => {
    const errs = lintPostImages(
      igPost({
        reel: { file: "r.mp4", exists: true, width: 1080, height: 1920, audioCodec: null },
      }),
    );
    expect(errs.join("\n")).toMatch(/audio/i);
  });

  it("flags a reel at the wrong size", () => {
    const errs = lintPostImages(
      igPost({
        reel: { file: "r.mp4", exists: true, width: 1080, height: 1350, audioCodec: "aac" },
      }),
    );
    expect(errs.join("\n")).toMatch(/r\.mp4.*1080×1350/);
  });

  it("flags a rednote post that has a reel it should not have", () => {
    const errs = lintPostImages(
      rnPost({
        reel: { file: "r.mp4", exists: true, width: 1080, height: 1920, audioCodec: "aac" },
      }),
    );
    expect(errs.join("\n")).toMatch(/rednote/i);
  });

  it("flags an event-count / post.json mismatch", () => {
    const errs = lintPostImages(
      rnPost({ events: Array.from({ length: 11 }, () => ({ source_url: "u" })) }),
    );
    expect(errs.join("\n")).toMatch(/12 event slide.*11 event/);
  });

  it("flags an event missing source_url", () => {
    const events: { source_url?: string }[] = Array.from({ length: 12 }, () => ({
      source_url: "u",
    }));
    events[4] = {};
    expect(lintPostImages(rnPost({ events })).join("\n")).toMatch(/#5.*source_url/);
  });

  it("flags a post under its theme's event floor", () => {
    const errs = lintPostImages(
      rnPost({
        slides: [
          slide({ file: "cover.jpg", isCover: true }),
          ...Array.from({ length: 8 }, (_, i) => slide({ file: `event-${i + 1}.jpg` })),
        ],
        events: Array.from({ length: 8 }, () => ({ source_url: "u" })),
      }),
    );
    expect(errs.join("\n")).toMatch(/8 event slide.*floor 12/);
  });

  // Regression: `tech` is 6 on both platforms because its category pool is
  // genuinely thin. A 6-slide tech post is correct output — auditors kept
  // raising it as a shortfall.
  it("does NOT flag a 6-slide tech post, whose floor is 6", () => {
    const errs = lintPostImages(
      rnPost({
        theme: "tech",
        slides: [
          slide({ file: "cover.jpg", isCover: true }),
          ...Array.from({ length: 6 }, (_, i) => slide({ file: `event-${i + 1}.jpg` })),
        ],
        events: Array.from({ length: 6 }, () => ({ source_url: "u" })),
      }),
    );
    expect(errs).toEqual([]);
  });

  it("reports every violation at once rather than stopping at the first", () => {
    const errs = lintPostImages(
      rnPost({
        slides: [
          slide({ file: "cover.jpg", isCover: true, maxBandPx: 400 }),
          slide({ file: "event-1.jpg", height: 1350 }),
        ],
      }),
    );
    expect(errs.length).toBeGreaterThanOrEqual(3);
  });
});
