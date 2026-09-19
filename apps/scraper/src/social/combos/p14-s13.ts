// P14-encircled × S13-industrial-top-text — 5 uses in one week.
//
// P14 wraps the type around a small centred medallion, which is where the
// catalog routes events whose image is weak or unusable. S13 supplies the cool
// civic register. The photo is contain-fit INSIDE the circle, so a non-square
// source letterboxes within the medallion instead of being cropped to it.
import { escapeXml, wrapByWidth, lineGap } from "../render-harness.js";
import { fitFontSizeExact } from "../text-metrics.js";
import { pickReadableFill, MIN_CONTRAST_LARGE, MIN_CONTRAST_CTA_URL } from "../contrast.js";
import { HERO_TITLE_MIN_PX, schedulePxFor } from "../render-kit.js";
import { FONT_ZH, FONT_ZH_SERIF } from "../layouts/types.js";
import { p14Encircled } from "./photo-treatments.js";
import type { Combo, SlideData } from "./types.js";

const M = 88;

function render(d: SlideData): string {
  const { w: W, h: H } = d.canvas;
  const usable = W - M * 2;
  const p = d.palette;
  const cand = [p.ink, p.brand, p.accent, p.paper];
  const on = (c: string, bg: string, min = MIN_CONTRAST_LARGE): string =>
    pickReadableFill(c, bg, cand, min);
  const tOpts = { family: FONT_ZH_SERIF, weight: 900 };

  const clip = `c${d.index}`;

  const titleFs = fitFontSizeExact(d.titleZh, usable, 96, HERO_TITLE_MIN_PX, tOpts);
  const lines = wrapByWidth(d.titleZh, titleFs, usable, tOpts);
  let y = 118 + titleFs * 0.8;
  const rows: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    rows.push(y);
    if (i < lines.length - 1) y += lineGap(titleFs, 1.34);
  }
  const subFs = Math.max(22, Math.round(titleFs * 0.24));
  y += lineGap(subFs, 1.9);
  const subY = y;

  const schedFs = schedulePxFor(titleFs);
  const metaFs = 28;
  const footFs = 28;
  const lowerH =
    schedFs + lineGap(schedFs, 1.4) + lineGap(metaFs) * (1 + d.bullets.length) + lineGap(footFs);
  const lowerTop = H - M - lowerH;

  // The medallion sits midway between the headline and the lower block rather
  // than at a fixed 46% of the canvas. Pinned, it left 321-327px of nothing
  // between the circle and a short lower block — and the whole point of P14 is
  // that the type wraps the circle, which it cannot do if the circle is
  // somewhere else.
  const bandTop = subY + subFs + 48;
  const { circle, photo } = p14Encircled(
    d.canvas,
    d.photo === null ? { w: 1, h: 1 } : { w: d.photo.w, h: d.photo.h },
  );
  const cy = Math.round((bandTop + lowerTop) / 2);
  const shift = cy - circle.cy;
  circle.cy = cy;
  photo.y += shift;

  let by = lowerTop + schedFs;

  const parts = [
    `<rect x="0" y="0" width="${W}" height="${H}" fill="${p.paper}"/>`,
    `<rect x="0" y="0" width="${W}" height="${Math.round(subY + subFs)}" fill="${p.brand}" opacity="0.12"/>`,
  ];
  lines.forEach((l, i) =>
    parts.push(
      `<text x="${W / 2}" y="${rows[i].toFixed(1)}" text-anchor="middle" font-size="${titleFs}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${on(p.ink, p.paper)}">${escapeXml(l)}</text>`,
    ),
  );
  parts.push(
    `<text x="${W / 2}" y="${subY.toFixed(1)}" text-anchor="middle" font-size="${subFs}" font-family='${FONT_ZH}' font-weight="700" letter-spacing="8" fill="${on(p.brand, p.paper, 4.5)}">${escapeXml(d.titleLatin.toUpperCase())}</text>`,
  );
  parts.push(
    `<circle cx="${circle.cx}" cy="${circle.cy}" r="${circle.r + 14}" fill="none" stroke="${on(p.brand, p.paper, 3)}" stroke-width="3" opacity="0.6"/>`,
  );
  if (d.photo !== null) {
    parts.push(
      `<defs><clipPath id="${clip}"><circle cx="${circle.cx}" cy="${circle.cy}" r="${circle.r}"/></clipPath></defs>`,
      `<circle cx="${circle.cx}" cy="${circle.cy}" r="${circle.r}" fill="${p.brand}" opacity="0.14"/>`,
      `<image x="${photo.x.toFixed(1)}" y="${photo.y.toFixed(1)}" width="${photo.w.toFixed(1)}" height="${photo.h.toFixed(1)}" href="${d.photo.href}" preserveAspectRatio="xMidYMid meet" clip-path="url(#${clip})"/>`,
    );
  } else {
    parts.push(
      `<circle cx="${circle.cx}" cy="${circle.cy}" r="${circle.r}" fill="${p.brand}" opacity="0.18"/>`,
      `<text x="${circle.cx}" y="${circle.cy + circle.r * 0.34}" text-anchor="middle" font-size="${Math.round(circle.r)}" font-family='${FONT_ZH_SERIF}' font-weight="900" opacity="0.5" fill="${on(p.brand, p.paper, 3)}">${escapeXml(String(d.index).padStart(2, "0"))}</text>`,
    );
  }
  parts.push(
    `<text x="${W / 2}" y="${by.toFixed(1)}" text-anchor="middle" font-size="${schedFs}" font-family='${FONT_ZH}' font-weight="800" fill="${on(p.ink, p.paper)}">${escapeXml(d.schedule)}</text>`,
  );
  by += lineGap(schedFs, 1.4);
  parts.push(
    `<text x="${W / 2}" y="${by.toFixed(1)}" text-anchor="middle" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(`${d.venue} · ${d.price}`)}</text>`,
  );
  by += lineGap(metaFs);
  for (const b of d.bullets) {
    parts.push(
      `<text x="${W / 2}" y="${by.toFixed(1)}" text-anchor="middle" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(b)}</text>`,
    );
    by += lineGap(metaFs);
  }
  parts.push(
    `<text x="${W / 2}" y="${(by + footFs * 0.2).toFixed(1)}" text-anchor="middle" font-size="${footFs}" font-family='${FONT_ZH}' font-weight="700" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(`${d.index}/${d.total} · 详情请访问 `)}<tspan font-size="${footFs + 6}" font-weight="900" fill="${pickReadableFill(p.accent, p.paper, cand, MIN_CONTRAST_CTA_URL)}">sgtoday.sg</tspan></text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

export const p14s13: Combo = {
  slug: "P14-encircled|S13-industrial-top-text",
  stacks: [
    { family: FONT_ZH_SERIF, weight: 900 },
    { family: FONT_ZH, weight: 700 },
    { family: FONT_ZH, weight: 800 },
    { family: FONT_ZH, weight: 600 },
  ],
  render,
};
