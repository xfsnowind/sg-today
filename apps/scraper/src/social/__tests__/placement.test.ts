import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePlacement } from "../placement.js";
import { calibrateFamily, measureTextExact } from "../text-metrics.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): string => readFileSync(join(HERE, "fixtures", name), "utf8");

const P02 = fixture("slide-p02-two-column.svg");
const SHORT_BODY = fixture("slide-short-body.svg");

// ─────────────────────────────────────────────────────────────────────────────
// Placement is recovered FROM the SVG, not registered by the renderer.
//
// The alternative was a `place()` call the renderer makes for each element. That
// only ever checks what the renderer remembered to register, and an element it
// forgot becomes invisible to every downstream check — which is the opposite of
// what a gate is for. The SVG is the artefact that ships, so it is the truth.
// ─────────────────────────────────────────────────────────────────────────────
describe("parsePlacement", () => {
  it("reads the canvas from the root element", async () => {
    const p = await parsePlacement(P02);
    expect(p.width).toBe(1080);
    expect(p.height).toBe(1440);
  });

  it("recovers every drawn element", async () => {
    const p = await parsePlacement(P02);
    const kinds = p.elements.reduce<Record<string, number>>((acc, e) => {
      acc[e.kind] = (acc[e.kind] ?? 0) + 1;
      return acc;
    }, {});
    // The shipped slide: 4 rects, 1 photo, 8 text rows.
    expect(kinds).toEqual({ rect: 4, image: 1, text: 8 });
  });

  it("marks the full-canvas rect as background, and nothing else", async () => {
    const p = await parsePlacement(P02);
    const bg = p.elements.filter((e) => e.isBackground);
    expect(bg).toHaveLength(1);
    expect(bg[0]).toMatchObject({ kind: "rect", x: 0, y: 0, w: 1080, h: 1440 });
  });

  it("keeps the baseline separately from the box top", async () => {
    const p = await parsePlacement(SHORT_BODY);
    const bullets = p.elements
      .filter((e) => e.kind === "text" && e.text?.startsWith("·"))
      .sort((a, b) => (a.baseline ?? 0) - (b.baseline ?? 0));
    expect(bullets).toHaveLength(3);
    // Baselines 1059 / 1101 / 1143 — a 42px stride on 30px type, exactly the
    // 1.40x floor. Deriving that from box tops instead reports 1.29x, because
    // the box top folds in the preceding row's font-size difference.
    expect(bullets.map((b) => b.baseline)).toEqual([1059, 1101, 1143]);
    expect(bullets[0].y).toBeCloseTo(1059 - 30 * 0.85, 5);
  });

  it("gives text a measured width, not an em estimate", async () => {
    const p = await parsePlacement(P02);
    const itzy = p.elements.find((e) => e.text === "ITZY");
    expect(itzy).toBeDefined();
    expect(itzy!.fontSize).toBe(104);
    // The claim this file is responsible for is that the box comes from
    // `measureTextExact` and not from an em ratio re-derived here, so it is
    // asserted against that function on the row's own stack. Both sides then
    // resolve the same face, on any font environment.
    //
    // WHY NOT "wider than the 0.55em estimate". That assertion read
    // `w > 0.55*4*104 = 228.8` and CI measured 228.791 — a 0.004% miss, but
    // the premise was wrong rather than unlucky. 0.55 is `LATIN_EM`, a
    // LOWERCASE average; where Georgia resolves, four caps measure 265px and
    // clear it comfortably, but a machine without Georgia falls through
    // `Georgia, 'Playfair Display', serif` to a generic serif whose caps sit
    // at 0.559em — 232.5px, 1.6% above the bound, i.e. the test passed on a
    // coincidence. The case-aware estimator a caller would actually use for
    // bold caps (`UPPER_EM` 0.72 + weightFactor) predicts 323px, ABOVE every
    // measured value, so "measured exceeds the estimate" is not an invariant
    // for caps at all and cannot be pinned by any fixed ratio.
    //
    // That the measurement beats the estimator is a claim about the
    // measurement library, and `text-metrics.test.ts` already proves it there
    // against `rasterInkWidth` ground truth ("beats the visualLen estimator
    // it replaces on Latin caps": old error >15%, new <3%) instead of against
    // a ratio whose sign flips with the resolved face.
    const stack = "Georgia, 'Playfair Display', serif";
    await calibrateFamily(stack, { weight: 900 });
    expect(itzy!.w).toBeCloseTo(measureTextExact("ITZY", 104, { family: stack, weight: 900 }), 5);
    // A real face is never as narrow as a zero-width or collapsed box, which
    // is the failure an exact-match assertion alone could not distinguish
    // from both sides being broken the same way.
    expect(itzy!.w).toBeGreaterThan(104);
  });

  it("resolves text-anchor into the box's left edge", async () => {
    const p = await parsePlacement(P02);
    // The footer CTA is the one centred row: x=540 with text-anchor="middle".
    const footer = p.elements.find((e) => e.text?.includes("sgtoday.sg"));
    expect(footer).toBeDefined();
    expect(footer!.x).toBeLessThan(540);
    expect(footer!.x + footer!.w).toBeGreaterThan(540);
    // Centred on the canvas, within a pixel.
    expect(footer!.x + footer!.w / 2).toBeCloseTo(540, 0);
  });

  it("flattens tspans into the parent row rather than dropping them", async () => {
    const p = await parsePlacement(P02);
    const footer = p.elements.find((e) => e.text?.includes("sgtoday.sg"));
    // `sgtoday.sg` lives in a tspan; the row also carries the verb and the index.
    expect(footer!.text).toContain("点击查看完整详情");
    expect(footer!.text).toContain("3/16");
  });

  // A `<tspan>` may carry its OWN font-size and weight, and the CTA every slide
  // ends with does exactly that: `<text font-size=35 weight=700>Visit
  // <tspan font-size=41 weight=900>sgtoday.sg</tspan> for more</text>`. Pricing
  // the flattened string at the PARENT's size under-reports the composed row by
  // 35px (478 vs 513 at 1080x1920) and, under `text-anchor="middle"`, puts the
  // box 17px off-centre each side. Axes B and C then measure a box that is not
  // the one being painted — the estimate-in-an-unmeasured-direction failure
  // this module exists to end.
  it("measures a tspan at its own font-size, not the parent's", async () => {
    const FONT = `'"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif'`;
    const one = (body: string): string =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920">` +
      `<text x="64" y="1800" font-family=${FONT} font-size="35" font-weight="700" fill="#241c10">` +
      body +
      `</text></svg>`;
    // The same glyphs, once with the URL promoted and once without.
    const promoted = await parsePlacement(
      one(`Visit <tspan font-size="41" font-weight="900">sgtoday.sg</tspan> for more`),
    );
    const flat = await parsePlacement(one(`Visit sgtoday.sg for more`));
    const w = (p: Awaited<ReturnType<typeof parsePlacement>>): number =>
      p.elements.find((e) => e.kind === "text")!.w;
    // A 6px-larger, heavier run cannot measure the same as the plain string.
    expect(w(promoted)).toBeGreaterThan(w(flat) + 20);
  });

  it("centres a mixed-size row on its composed width", async () => {
    const FONT = `'"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif'`;
    const p = await parsePlacement(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920">` +
        `<text x="540" y="1800" text-anchor="middle" font-family=${FONT} font-size="35" font-weight="700" fill="#241c10">` +
        `Visit <tspan font-size="41" font-weight="900">sgtoday.sg</tspan> for more` +
        `</text></svg>`,
    );
    const row = p.elements.find((e) => e.kind === "text")!;
    expect(row.x + row.w / 2).toBeCloseTo(540, 0);
  });

  it("keeps a plain row's width unchanged", async () => {
    // The tspan work must not move a row that has no tspan.
    const FONT = `'"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif'`;
    const p = await parsePlacement(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">` +
        `<text x="64" y="300" font-family=${FONT} font-size="96" font-weight="900">打造吸睛短视频</text></svg>`,
    );
    const row = p.elements.find((e) => e.kind === "text")!;
    expect(row.w).toBeGreaterThan(500);
    expect(row.w).toBeLessThan(800);
  });

  it("skips text elements with no visible content", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
      <text x="10" y="20" font-size="12"></text>
      <text x="10" y="40" font-size="12">   </text>
      <text x="10" y="60" font-size="12">real</text></svg>`;
    const p = await parsePlacement(svg);
    expect(p.elements.filter((e) => e.kind === "text")).toHaveLength(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Transforms.
//
// This pipeline's SVG is flat — no <g> nesting, no translate, no scale — with
// one exception: a handful of photo treatments rotate a strip or tilt a card.
// Those are geometry this parser does not compute, and pretending otherwise
// would put a wrong box into a collision test. Flag them instead so the caller
// can decide, which is the same reason `text-metrics` throws rather than
// guessing.
// ─────────────────────────────────────────────────────────────────────────────
describe("parsePlacement — transforms", () => {
  it("flags a rotated element as approximate", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <image x="100" y="100" width="400" height="300" transform="rotate(-3 300 250)" href="data:,"/>
      <image x="100" y="600" width="400" height="300" href="data:,"/></svg>`;
    const p = await parsePlacement(svg);
    const images = p.elements.filter((e) => e.kind === "image");
    expect(images.find((e) => e.y === 100)!.approximate).toBe(true);
    expect(images.find((e) => e.y === 600)!.approximate).toBe(false);
  });

  it("leaves untransformed elements exact", async () => {
    const p = await parsePlacement(P02);
    expect(p.elements.every((e) => e.approximate === false)).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Vertical text.
//
// `writing-mode="tb"` turns a row into a column, and measuring it as a row gets
// the box wrong in both axes. Found on rednote/tech event-4, where a vertical
// `短视频` at 40px was reported 120px wide and pushed the text envelope 44px
// PAST the canvas edge — which reads as a clipping defect that is not there.
// Two renderers in the batch set it.
// ─────────────────────────────────────────────────────────────────────────────
describe("parsePlacement — vertical text", () => {
  const vertical = (extra = ""): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <text x="984" y="620" font-size="40" font-family="Georgia, serif" writing-mode="tb"${extra}>短视频</text>
    </svg>`;

  it("gives a vertical run a column box, not a row box", async () => {
    const p = await parsePlacement(vertical());
    const t = p.elements.find((e) => e.kind === "text");
    expect(t).toBeDefined();
    // One glyph wide, three glyphs tall — the transpose of the row reading.
    expect(t!.w).toBeLessThan(60);
    expect(t!.h).toBeGreaterThan(100);
  });

  it("keeps the column inside the canvas it was actually drawn in", async () => {
    const p = await parsePlacement(vertical());
    const t = p.elements.find((e) => e.kind === "text");
    expect(t!.x + t!.w).toBeLessThanOrEqual(1080);
  });

  it("counts letter-spacing along the column, not across it", async () => {
    const plain = await parsePlacement(vertical());
    const spaced = await parsePlacement(vertical(' letter-spacing="10"'));
    const a = plain.elements.find((e) => e.kind === "text");
    const b = spaced.elements.find((e) => e.kind === "text");
    expect(b!.h - a!.h).toBeCloseTo(20, 0);
    expect(b!.w).toBeCloseTo(a!.w, 5);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// clip-path.
//
// A clip changes what is VISIBLE without changing the element's own box, so two
// nodes clipped to complementary regions overlap geometrically and not at all
// on screen. That is exactly how S06-crossing-type draws its signature — the
// same title twice at one baseline, clipped above and below the seam, in two
// colours, because one `<text>` cannot change colour mid-glyph. Without this
// the collision axis reports a 936x86px overlap of a title with itself.
//
// Same treatment as `transform`: flag it rather than compute it, and let the
// caller decide. Pretending to know the box is what puts a wrong number into a
// gate.
// ─────────────────────────────────────────────────────────────────────────────
describe("parsePlacement — clip-path", () => {
  const clipped = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <defs><clipPath id="top"><rect x="0" y="0" width="1080" height="600"/></clipPath></defs>
      <text x="64" y="590" font-size="100" font-family="Georgia, serif" clip-path="url(#top)">CROSSING</text>
      <text x="64" y="590" font-size="100" font-family="Georgia, serif">CROSSING</text>
    </svg>`;

  it("flags a clipped element as approximate", async () => {
    const p = await parsePlacement(clipped);
    const texts = p.elements.filter((e) => e.kind === "text");
    expect(texts).toHaveLength(2);
    expect(texts.filter((e) => e.approximate)).toHaveLength(1);
  });

  it("leaves the unclipped twin exact", async () => {
    const p = await parsePlacement(clipped);
    const exact = p.elements.filter((e) => e.kind === "text" && !e.approximate);
    expect(exact).toHaveLength(1);
  });
});

describe("parsePlacement — nothing inside <defs> is placed", () => {
  it("does not measure a clipPath's rect as content", async () => {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">` +
      `<rect x="0" y="0" width="1080" height="1440" fill="#fff"/>` +
      `<defs><clipPath id="c"><rect x="0" y="0" width="1080" height="864"/></clipPath></defs>` +
      `<text x="72" y="900" font-size="100" font-family='"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif' font-weight="900" fill="#000" clip-path="url(#c)">标题</text>` +
      `</svg>`;
    const p = await parsePlacement(svg);
    expect(p.elements.filter((e) => e.kind === "rect" && !e.isBackground)).toHaveLength(0);
    expect(p.elements.filter((e) => e.kind === "text")).toHaveLength(1);
  });
});
