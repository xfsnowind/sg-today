// P07-full-bleed-text × S01-cover-classic
//
// P07: elements FILL the canvas with no margin breathing — the photo bleeds to
// at least two edges and the type sits on top of it in high-contrast blocks.
// Visual saturation is the point (满版型构图).
// S01: the densest typographic system in the catalog — a left tag-pill rail, a
// right vertical CJK mark, and a bottom bracket slogan.
//
// Used 10 times in one week. **Which edges the photo bleeds is decided by the
// source aspect**: a wide banner bleeds left/right/top and leaves a bottom
// block for type, while a square or tall source bleeds right and leaves a left
// column. That is the one structural fork a full-bleed treatment can offer, and
// without it this combo would be a single chassis.
import { escapeXml, wrapByWidth, lineGap } from "../render-harness.js";
import { measureTextExact, fitFontSizeExact } from "../text-metrics.js";
import { pickReadableFill, MIN_CONTRAST_LARGE, MIN_CONTRAST_CTA_URL } from "../contrast.js";
import { HERO_TITLE_MIN_PX, schedulePxFor } from "../render-kit.js";
import { FONT_ZH, FONT_ZH_SERIF } from "../layouts/types.js";
import type { Combo, SlideData } from "./types.js";

/** Above this source aspect the photo bleeds the top; below it, the right. */
const WIDE_ASPECT = 1.35;
const PAD = 56;

function render(d: SlideData): string {
  // P07 IS the bleed — "elements fill the canvas, the photo bleeds to at least
  // two edges". With no photo there is nothing to bleed and the treatment does
  // not exist, so refuse rather than emit a slide with a photo-shaped hole in
  // it (748px of nothing, which `lintSlide` rejects). The skill names
  // `P14-encircled × S05` and `P10-centered × S13` for image-unusable events;
  // route there instead.
  if (d.photo === null) {
    throw new Error(
      "P07-full-bleed-text requires a photo — it is a bleed treatment. " +
        "For an image-unusable event use P10-centered|S13-industrial-top-text.",
    );
  }
  const { w: W, h: H } = d.canvas;
  const p = d.palette;
  const cand = [p.ink, p.brand, p.accent, p.paper];
  const titleOpts = { family: FONT_ZH_SERIF, weight: 900 };
  const aspect = d.photo === null ? WIDE_ASPECT : d.photo.w / d.photo.h;
  const wide = aspect >= WIDE_ASPECT;

  // The photo covers its band edge-to-edge — this is the one treatment where
  // `slice` is the instruction rather than a violation, because P07 requires
  // the bleed. The band is proportioned so the crop stays shallow.
  const band = wide
    ? { x: 0, y: 0, w: W, h: Math.round(H * 0.56) }
    : { x: Math.round(W * 0.42), y: 0, w: Math.round(W * 0.58), h: H };
  const typeZone = wide
    ? { x: PAD, y: band.h + PAD, w: W - PAD * 2, h: H - band.h - PAD * 2 }
    : { x: PAD, y: PAD, w: band.x - PAD * 2, h: H - PAD * 2 };

  const titleFs = fitFontSizeExact(
    d.titleZh,
    typeZone.w,
    wide ? 116 : 92,
    HERO_TITLE_MIN_PX,
    titleOpts,
  );
  const titleLines = wrapByWidth(d.titleZh, titleFs, typeZone.w, titleOpts);

  // The type zone's HEIGHT is fixed by the photo band, but its CONTENT height is
  // not — a two-bullet event fills far less of it than a three-bullet one. So
  // centre the block vertically instead of starting it at the top: pinning the
  // top and letting the footer sit at a constant `H - PAD` tore open a 261px
  // full-width band on a short event, which `lintSlide` rejected against the
  // H/6 ceiling. This is the same defect the rubric warns about for
  // bottom-pinned clusters, arrived at from the other direction.
  const blockH =
    titleFs * 0.84 +
    lineGap(titleFs, 1.4) * (titleLines.length - 1) +
    lineGap(schedulePxFor(titleFs), 1.5) +
    lineGap(28, 1.7) +
    lineGap(24, 1.9) +
    24 * 1.8;
  let y = typeZone.y + Math.max(0, (typeZone.h - blockH) / 2) + titleFs * 0.84;
  const titleRows: number[] = [];
  for (let i = 0; i < titleLines.length; i += 1) {
    titleRows.push(y);
    if (i < titleLines.length - 1) y += lineGap(titleFs, 1.4);
  }

  const schedFs = schedulePxFor(titleFs);
  y += lineGap(schedFs, 1.5);
  const schedY = y;
  const metaFs = 28;
  y += lineGap(metaFs, 1.7);
  const metaY = y;

  // S01's tag-pill rail — one pill per bullet, widths measured not guessed.
  const pillFs = 24;
  const pills = d.bullets.slice(0, 3);
  let px = typeZone.x;
  const pillBoxes = pills.map((t) => {
    const w = measureTextExact(t, pillFs, { family: FONT_ZH, weight: 700 }) + 34;
    const box = { x: px, w };
    px += w + 14;
    return box;
  });
  const pillY = y + lineGap(pillFs, 1.9);

  const onPhoto = pickReadableFill(p.paper, p.ink, cand, MIN_CONTRAST_LARGE);
  const onType = pickReadableFill(p.ink, p.paper, cand, MIN_CONTRAST_LARGE);

  const parts: string[] = [`<rect x="0" y="0" width="${W}" height="${H}" fill="${p.paper}"/>`];
  if (d.photo !== null) {
    parts.push(
      `<image x="${band.x}" y="${band.y}" width="${band.w}" height="${band.h}" href="${d.photo.href}" preserveAspectRatio="xMidYMid slice"/>`,
      // the high-contrast block P07 requires so type on the bleed still reads
      `<rect x="${band.x}" y="${band.y + band.h - 96}" width="${band.w}" height="96" fill="${p.ink}" opacity="0.55"/>`,
    );
  }
  parts.push(
    `<text x="${band.x + 28}" y="${band.y + band.h - 36}" font-size="26" font-family='${FONT_ZH}' font-weight="900" letter-spacing="6" fill="${onPhoto}">${escapeXml(`${d.kicker} · ${d.index}/${d.total}`)}</text>`,
  );
  titleLines.forEach((line, i) => {
    parts.push(
      `<text x="${typeZone.x}" y="${titleRows[i].toFixed(1)}" font-size="${titleFs}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${onType}">${escapeXml(line)}</text>`,
    );
  });
  parts.push(
    `<text x="${typeZone.x}" y="${schedY.toFixed(1)}" font-size="${schedFs}" font-family='${FONT_ZH}' font-weight="800" fill="${onType}">${escapeXml(d.schedule)}</text>`,
    `<text x="${typeZone.x}" y="${metaY.toFixed(1)}" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="700" fill="${pickReadableFill(p.ink, p.paper, cand, 4.5)}">${escapeXml(`${d.venue} · ${d.price}`)}</text>`,
  );
  pills.forEach((t, i) => {
    parts.push(
      `<rect x="${pillBoxes[i].x}" y="${(pillY - pillFs).toFixed(1)}" width="${pillBoxes[i].w.toFixed(1)}" height="${Math.round(pillFs * 1.8)}" rx="${Math.round(pillFs)}" fill="none" stroke="${p.ink}" stroke-opacity="0.45" stroke-width="2"/>`,
      `<text x="${(pillBoxes[i].x + pillBoxes[i].w / 2).toFixed(1)}" y="${(pillY + pillFs * 0.28).toFixed(1)}" text-anchor="middle" font-size="${pillFs}" font-family='${FONT_ZH}' font-weight="700" fill="${pickReadableFill(p.ink, p.paper, cand, 4.5)}">${escapeXml(t.slice(0, 12))}</text>`,
    );
  });
  const footFs = 30;
  parts.push(
    `<text x="${typeZone.x}" y="${Math.min(H - PAD + 4, pillY + lineGap(footFs, 2.1)).toFixed(1)}" font-size="${footFs}" font-family='${FONT_ZH}' font-weight="700" fill="${pickReadableFill(p.ink, p.paper, cand, 4.5)}">${escapeXml("〔 详情请访问 ")}<tspan font-size="${footFs + 6}" font-weight="900" fill="${pickReadableFill(p.accent, p.paper, cand, MIN_CONTRAST_CTA_URL)}">sgtoday.sg</tspan>${escapeXml(" 〕")}</text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

export const p07s01: Combo = {
  slug: "P07-full-bleed-text|S01-cover-classic",
  stacks: [
    { family: FONT_ZH_SERIF, weight: 900 },
    { family: FONT_ZH, weight: 700 },
    { family: FONT_ZH, weight: 800 },
    { family: FONT_ZH, weight: 900 },
  ],
  render,
};
