// P01-flat × S09-collage-strips — 7 uses in one week.
//
// S09 is the magazine-collage register: the photo is sliced into tilted strips
// with a handwritten Latin tag. The slice count comes from the source's aspect
// — a wide banner gives four readable columns, a square one only two — which is
// the structural fork that keeps this from being a fixed chassis.
import { escapeXml, wrapByWidth, lineGap } from "../render-harness.js";
import { fitFontSizeExact } from "../text-metrics.js";
import { pickReadableFill, MIN_CONTRAST_LARGE, MIN_CONTRAST_CTA_URL } from "../contrast.js";
import { HERO_TITLE_MIN_PX, schedulePxFor } from "../render-kit.js";
import { FONT_ZH, FONT_ZH_BRUSH, FONT_ZH_SERIF } from "../layouts/types.js";
import { p01Flat } from "./photo-treatments.js";
import type { Combo, SlideData } from "./types.js";

const M = 60;

function render(d: SlideData): string {
  const { w: W, h: H } = d.canvas;
  const usable = W - M * 2;
  const p = d.palette;
  const cand = [p.ink, p.brand, p.accent, p.paper];
  const on = (c: string, bg: string, min = MIN_CONTRAST_LARGE): string =>
    pickReadableFill(c, bg, cand, min);
  const tOpts = { family: FONT_ZH_SERIF, weight: 900 };

  const titleFs = fitFontSizeExact(d.titleZh, usable, 100, HERO_TITLE_MIN_PX, tOpts);
  const lines = wrapByWidth(d.titleZh, titleFs, usable, tOpts);
  let y = 138 + titleFs * 0.8;
  const rows: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    rows.push(y);
    if (i < lines.length - 1) y += lineGap(titleFs, 1.36);
  }
  const tagFs = 30;
  y += lineGap(tagFs, 1.8);
  const tagY = y;

  const schedFs = schedulePxFor(titleFs);
  const metaFs = 28;
  const footFs = 28;
  const lowerH =
    schedFs +
    lineGap(schedFs, 1.45) +
    lineGap(metaFs) * (1 + d.bullets.length) +
    lineGap(footFs, 1.6);
  const lowerTop = H - M - lowerH;

  const band = { x: M, y: tagY + 52, w: usable, h: Math.max(200, lowerTop - 56 - tagY - 52) };
  const frame = d.photo === null ? null : p01Flat(band, { w: d.photo.w, h: d.photo.h });
  const srcAspect = d.photo === null ? 1.5 : d.photo.w / d.photo.h;
  const slices = srcAspect >= 1.7 ? 4 : srcAspect >= 1.2 ? 3 : 2;

  const parts = [`<rect x="0" y="0" width="${W}" height="${H}" fill="${p.paper}"/>`];
  lines.forEach((l, i) =>
    parts.push(
      `<text x="${M}" y="${rows[i].toFixed(1)}" font-size="${titleFs}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${on(p.ink, p.paper)}">${escapeXml(l)}</text>`,
    ),
  );
  parts.push(
    `<text x="${M}" y="${tagY.toFixed(1)}" font-size="${tagFs}" font-family='${FONT_ZH_BRUSH}' font-weight="700" fill="${on(p.brand, p.paper, 4.5)}">${escapeXml(`${d.titleLatin} · ${d.index}/${d.total}`)}</text>`,
  );
  if (frame !== null) {
    // Tilted strips, each clipped to its own column of the source.
    const gutter = 10;
    const stripW = (frame.w - gutter * (slices - 1)) / slices;
    for (let i = 0; i < slices; i += 1) {
      const id = `s${d.index}_${i}`;
      const x = frame.x + i * (stripW + gutter);
      const tilt = (i % 2 === 0 ? -1 : 1) * 1.6;
      parts.push(
        `<defs><clipPath id="${id}"><rect x="${x.toFixed(1)}" y="${frame.y.toFixed(1)}" width="${stripW.toFixed(1)}" height="${frame.h.toFixed(1)}"/></clipPath></defs>`,
        `<g transform="rotate(${tilt} ${(x + stripW / 2).toFixed(1)} ${(frame.y + frame.h / 2).toFixed(1)})" clip-path="url(#${id})">` +
          `<image x="${frame.x.toFixed(1)}" y="${frame.y.toFixed(1)}" width="${frame.w.toFixed(1)}" height="${frame.h.toFixed(1)}" href="${d.photo?.href}" preserveAspectRatio="xMidYMid meet"/></g>`,
      );
    }
  } else {
    parts.push(
      `<rect x="${band.x}" y="${band.y}" width="${band.w}" height="${band.h}" fill="${p.brand}" opacity="0.14"/>`,
      `<text x="${(band.x + band.w / 2).toFixed(1)}" y="${(band.y + band.h / 2).toFixed(1)}" text-anchor="middle" font-size="90" font-family='${FONT_ZH_BRUSH}' font-weight="700" opacity="0.45" fill="${on(p.brand, p.paper, 3)}">${escapeXml(d.kicker)}</text>`,
    );
  }
  let by = lowerTop + schedFs;
  parts.push(
    `<text x="${M}" y="${by.toFixed(1)}" font-size="${schedFs}" font-family='${FONT_ZH}' font-weight="800" fill="${on(p.ink, p.paper)}">${escapeXml(d.schedule)}</text>`,
  );
  by += lineGap(schedFs, 1.45);
  parts.push(
    `<text x="${M}" y="${by.toFixed(1)}" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(`${d.venue} · ${d.price}`)}</text>`,
  );
  by += lineGap(metaFs);
  for (const b of d.bullets) {
    parts.push(
      `<text x="${M}" y="${by.toFixed(1)}" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(`— ${b}`)}</text>`,
    );
    by += lineGap(metaFs);
  }
  parts.push(
    `<text x="${M}" y="${(by + footFs * 0.2).toFixed(1)}" font-size="${footFs}" font-family='${FONT_ZH_BRUSH}' font-weight="700" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml("详情请访问 ")}<tspan font-size="${footFs + 6}" font-weight="900" fill="${pickReadableFill(p.accent, p.paper, cand, MIN_CONTRAST_CTA_URL)}">sgtoday.sg</tspan></text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

export const p01s09: Combo = {
  slug: "P01-flat|S09-collage-strips",
  stacks: [
    { family: FONT_ZH_SERIF, weight: 900 },
    { family: FONT_ZH_BRUSH, weight: 700 },
    { family: FONT_ZH, weight: 700 },
    { family: FONT_ZH, weight: 800 },
    { family: FONT_ZH, weight: 600 },
  ],
  render,
};
