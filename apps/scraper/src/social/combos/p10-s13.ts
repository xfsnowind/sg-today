// P10-centered × S13-industrial-top-text
//
// P10 decides where the photo sits: contain-fit inside a CENTRED frame no wider
// or taller than 70% of the canvas, with equal margins above and below carrying
// the title (top) and meta (bottom).
//
// S13 decides the look: an oversize CJK headline owning the top half on a pale
// tinted ground, a letter-spaced bilingual second line under it, and a cool
// civic palette. Used 11 times in one week — the most-used combination in the
// batch.
//
// **Where the data moves the geometry** (the property that keeps this from
// being a chassis): the photo frame comes from the source's own aspect via
// `containRect`, so a 2.00 banner and a 1.00 square get different frames AND
// different remaining space; the headline's line count sets where the bilingual
// line starts, which sets where the frame starts; and the bullet count sets the
// lower band's height. Nothing below the kicker sits at a constant y.
import { escapeXml, wrapByWidth, containRect, lineGap } from "../render-harness.js";
import { fitFontSizeExact } from "../text-metrics.js";
import { pickReadableFill, MIN_CONTRAST_LARGE, MIN_CONTRAST_CTA_URL } from "../contrast.js";
import { HERO_TITLE_MIN_PX, schedulePxFor } from "../render-kit.js";
import { FONT_ZH, FONT_ZH_SERIF } from "../layouts/types.js";
import type { Combo, SlideData } from "./types.js";

const MARGIN = 80;
/** P10's rule: the centred frame may not exceed 70% of either canvas axis. */
const FRAME_MAX = 0.7;

function render(d: SlideData): string {
  const { w: W, h: H } = d.canvas;
  const usable = W - MARGIN * 2;
  const p = d.palette;
  const cand = [p.ink, p.brand, p.accent, p.paper];
  const titleOpts = { family: FONT_ZH_SERIF, weight: 900 };
  const metaOpts = { family: FONT_ZH, weight: 700 };

  const inkOn = (bg: string, min = MIN_CONTRAST_LARGE): string =>
    pickReadableFill(p.ink, bg, cand, min);
  const brandOn = (bg: string, min = MIN_CONTRAST_LARGE): string =>
    pickReadableFill(p.brand, bg, cand, min);

  // ── S13's oversize headline owns the top. Its line count is data, so
  //    everything after it floats. ────────────────────────────────────────────
  let y = MARGIN + 34;
  const kickerFs = 26;
  const kicker = `${d.kicker} · ${d.index}/${d.total}`;
  const kickerY = y;
  y += lineGap(kickerFs, 1.6);

  const titleFs = fitFontSizeExact(d.titleZh, usable, 120, HERO_TITLE_MIN_PX, titleOpts);
  const titleLines = wrapByWidth(d.titleZh, titleFs, usable, titleOpts);
  const titleBaselines: number[] = [];
  y += titleFs * 0.82;
  for (let i = 0; i < titleLines.length; i += 1) {
    titleBaselines.push(y);
    if (i < titleLines.length - 1) y += lineGap(titleFs, 1.42);
  }
  y += titleFs * 0.5;

  // S13's letter-spaced bilingual second line.
  const subFs = Math.max(22, Math.round(titleFs * 0.26));
  const subSpacing = 6;
  // 22, not 18: `lintSlide` fails anything under its 20px readability floor,
  // and this line is the one most likely to be driven down by a long Latin title.
  const subFit = fitFontSizeExact(d.titleLatin.toUpperCase(), usable, subFs, 22, {
    ...metaOpts,
    letterSpacing: subSpacing,
  });
  const subLines = wrapByWidth(d.titleLatin.toUpperCase(), subFit, usable, {
    ...metaOpts,
    letterSpacing: subSpacing,
  });
  const subBaselines: number[] = [];
  y += subFit;
  for (let i = 0; i < subLines.length; i += 1) {
    subBaselines.push(y);
    if (i < subLines.length - 1) y += lineGap(subFit, 1.5);
  }

  // ── The lower band is sized by its own content, so the frame gets whatever
  //    is left — this is what makes a 6-bullet slide differ structurally from
  //    a 2-bullet one. ─────────────────────────────────────────────────────────
  const schedFs = schedulePxFor(titleFs);
  const metaFs = 30;
  const bulletFs = 28;
  const footerFs = 30;
  // Derive the band from the height its own content needs, INCLUDING the
  // schedule's first line and the footer's stride. An earlier version reserved
  // `lineGap` for every following row but not `schedFs` itself, and the
  // accumulated error pushed the last bullet 265x21px into the footer — caught
  // by `lintSlide` as an axis-B overlap plus a 0.47x leading.
  const bandContentH =
    schedFs +
    lineGap(schedFs, 1.35) +
    lineGap(metaFs, 1.5) +
    lineGap(bulletFs) * d.bullets.length +
    lineGap(footerFs);
  const bandTop = H - MARGIN - bandContentH;

  // ── P10: centred frame, capped at 70%, derived from the source aspect. ────
  const bandGapTop = y + 56;
  const availH = Math.max(120, bandTop - 40 - bandGapTop);
  const frameBox = {
    x: MARGIN,
    y: bandGapTop,
    w: Math.min(usable, W * FRAME_MAX),
    h: Math.min(availH, H * FRAME_MAX),
  };
  frameBox.x = (W - frameBox.w) / 2;
  const photo = d.photo === null ? null : containRect(frameBox, { w: d.photo.w, h: d.photo.h });

  // ── Draw ─────────────────────────────────────────────────────────────────
  const parts: string[] = [
    `<rect x="0" y="0" width="${W}" height="${H}" fill="${p.paper}"/>`,
    // S13's pale tint over the headline half, its depth set by where the
    // headline actually ended.
    `<rect x="0" y="0" width="${W}" height="${Math.round(bandGapTop - 24)}" fill="${p.brand}" opacity="0.10"/>`,
    `<text x="${MARGIN}" y="${kickerY}" font-size="${kickerFs}" font-family='${FONT_ZH}' font-weight="900" letter-spacing="5" fill="${brandOn(p.paper)}">${escapeXml(kicker)}</text>`,
  ];
  titleLines.forEach((line, i) => {
    parts.push(
      `<text x="${MARGIN}" y="${titleBaselines[i]}" font-size="${titleFs}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${inkOn(p.paper)}">${escapeXml(line)}</text>`,
    );
  });
  subLines.forEach((line, i) => {
    parts.push(
      `<text x="${MARGIN}" y="${subBaselines[i]}" font-size="${subFit}" font-family='${FONT_ZH}' font-weight="700" letter-spacing="${subSpacing}" fill="${brandOn(p.paper, 4.5)}">${escapeXml(line)}</text>`,
    );
  });
  if (photo !== null) {
    parts.push(
      `<rect x="${(photo.x - 10).toFixed(1)}" y="${(photo.y - 10).toFixed(1)}" width="${(photo.w + 20).toFixed(1)}" height="${(photo.h + 20).toFixed(1)}" fill="${p.paper}" stroke="${p.ink}" stroke-opacity="0.12" stroke-width="2"/>`,
      `<image x="${photo.x.toFixed(1)}" y="${photo.y.toFixed(1)}" width="${photo.w.toFixed(1)}" height="${photo.h.toFixed(1)}" href="${d.photo?.href}" preserveAspectRatio="xMidYMid meet"/>`,
    );
  } else {
    // This combo is one of the two the skill names for image-unusable events,
    // so it has to stand without a photo rather than leave the frame's area
    // blank — 613px of nothing, which `lintSlide` correctly rejects. S13's
    // register is typographic anyway, so the panel carries an oversize index
    // and the kicker instead.
    const panelFs = Math.round(frameBox.h * 0.42);
    parts.push(
      `<rect x="${frameBox.x.toFixed(1)}" y="${frameBox.y.toFixed(1)}" width="${frameBox.w.toFixed(1)}" height="${frameBox.h.toFixed(1)}" fill="${p.brand}" opacity="0.14"/>`,
      `<text x="${(frameBox.x + frameBox.w / 2).toFixed(1)}" y="${(frameBox.y + frameBox.h * 0.58).toFixed(1)}" text-anchor="middle" font-size="${panelFs}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${brandOn(p.paper, 3)}" opacity="0.55">${escapeXml(String(d.index).padStart(2, "0"))}</text>`,
      `<text x="${(frameBox.x + frameBox.w / 2).toFixed(1)}" y="${(frameBox.y + frameBox.h * 0.58 + panelFs * 0.55).toFixed(1)}" text-anchor="middle" font-size="30" font-family='${FONT_ZH}' font-weight="700" letter-spacing="8" fill="${inkOn(p.paper, 4.5)}">${escapeXml(d.kicker)}</text>`,
    );
  }

  // Lower band, floated off its own height.
  let by = bandTop + schedFs;
  parts.push(
    `<text x="${MARGIN}" y="${by}" font-size="${schedFs}" font-family='${FONT_ZH}' font-weight="800" fill="${inkOn(p.paper)}">${escapeXml(d.schedule)}</text>`,
  );
  by += lineGap(schedFs, 1.35);
  parts.push(
    `<text x="${MARGIN}" y="${by}" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${inkOn(p.paper, 4.5)}">${escapeXml(`${d.venue} · ${d.price}`)}</text>`,
  );
  by += lineGap(metaFs, 1.5);
  for (const b of d.bullets) {
    parts.push(
      `<text x="${MARGIN}" y="${by}" font-size="${bulletFs}" font-family='${FONT_ZH}' font-weight="600" fill="${inkOn(p.paper, 4.5)}">${escapeXml(`· ${b}`)}</text>`,
    );
    by += lineGap(bulletFs);
  }

  const verb = "详情请访问 ";
  const verbFill = inkOn(p.paper, 4.5);
  const urlFill = pickReadableFill(p.accent, p.paper, cand, MIN_CONTRAST_CTA_URL);
  // Follows the content rather than the canvas edge, so a short body cannot
  // tear a band open above it and a long one cannot run underneath it.
  const footerY = by + footerFs * 0.2;
  parts.push(
    `<text x="${MARGIN}" y="${footerY}" font-size="${footerFs}" font-family='${FONT_ZH}' font-weight="700" fill="${verbFill}">${escapeXml(verb)}<tspan font-size="${footerFs + 6}" font-weight="900" fill="${urlFill}">sgtoday.sg</tspan></text>`,
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

export const p10s13: Combo = {
  slug: "P10-centered|S13-industrial-top-text",
  stacks: [
    { family: FONT_ZH_SERIF, weight: 900 },
    { family: FONT_ZH, weight: 700 },
    { family: FONT_ZH, weight: 800 },
    { family: FONT_ZH, weight: 600 },
  ],
  render,
};
