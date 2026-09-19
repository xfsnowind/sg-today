// P01-flat × S13-industrial-top-text — 8 uses in one week.
//
// Distinct from `p10-s13` despite sharing S13: P01's frame tracks the source's
// own aspect with no 70% cap and stays left-aligned to a 72px rule, so a wide
// banner spans the full column while `p10-s13` would centre and cap it. The
// headline also sits on a full-bleed tint band here rather than a partial one.
import { escapeXml, wrapByWidth, lineGap } from "../render-harness.js";
import { fitFontSizeExact } from "../text-metrics.js";
import { pickReadableFill, MIN_CONTRAST_LARGE, MIN_CONTRAST_CTA_URL } from "../contrast.js";
import { HERO_TITLE_MIN_PX, schedulePxFor } from "../render-kit.js";
import { FONT_ZH, FONT_ZH_SERIF } from "../layouts/types.js";
import { p01Flat } from "./photo-treatments.js";
import type { Combo, SlideData } from "./types.js";

const RULE = 72;

function render(d: SlideData): string {
  const { w: W, h: H } = d.canvas;
  const usable = W - RULE * 2;
  const p = d.palette;
  const cand = [p.ink, p.brand, p.accent, p.paper];
  const on = (c: string, bg: string, min = MIN_CONTRAST_LARGE): string =>
    pickReadableFill(c, bg, cand, min);
  const tOpts = { family: FONT_ZH_SERIF, weight: 900 };

  const titleFs = fitFontSizeExact(d.titleZh, usable, 128, HERO_TITLE_MIN_PX, tOpts);
  const lines = wrapByWidth(d.titleZh, titleFs, usable, tOpts);
  let y = 120 + titleFs * 0.82;
  const rows: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    rows.push(y);
    if (i < lines.length - 1) y += lineGap(titleFs, 1.38);
  }
  const subFs = Math.max(22, Math.round(titleFs * 0.22));
  y += lineGap(subFs, 2.1);
  const subY = y;
  const tintH = Math.round(subY + subFs * 0.6);

  const schedFs = schedulePxFor(titleFs);
  const metaFs = 28;
  const footFs = 28;
  const lowerH =
    schedFs + lineGap(schedFs, 1.4) + lineGap(metaFs) * (1 + d.bullets.length) + lineGap(footFs);
  const lowerTop = H - 72 - lowerH;

  const frame =
    d.photo === null
      ? null
      : p01Flat(
          { x: RULE, y: tintH + 48, w: usable, h: Math.max(160, lowerTop - 48 - tintH - 48) },
          { w: d.photo.w, h: d.photo.h },
        );

  const parts = [
    `<rect x="0" y="0" width="${W}" height="${H}" fill="${p.paper}"/>`,
    `<rect x="0" y="0" width="${W}" height="${tintH}" fill="${p.brand}" opacity="0.13"/>`,
  ];
  lines.forEach((l, i) =>
    parts.push(
      `<text x="${RULE}" y="${rows[i].toFixed(1)}" font-size="${titleFs}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${on(p.ink, p.paper)}">${escapeXml(l)}</text>`,
    ),
  );
  parts.push(
    `<text x="${RULE}" y="${subY.toFixed(1)}" font-size="${subFs}" font-family='${FONT_ZH}' font-weight="700" letter-spacing="7" fill="${on(p.brand, p.paper, 4.5)}">${escapeXml(`${d.titleLatin.toUpperCase()} · ${d.index}/${d.total}`)}</text>`,
  );
  if (frame !== null) {
    parts.push(
      `<image x="${frame.x.toFixed(1)}" y="${frame.y.toFixed(1)}" width="${frame.w.toFixed(1)}" height="${frame.h.toFixed(1)}" href="${d.photo?.href}" preserveAspectRatio="xMidYMid meet"/>`,
    );
  } else {
    parts.push(
      `<rect x="${RULE}" y="${tintH + 48}" width="${usable}" height="${Math.max(160, lowerTop - 96 - tintH)}" fill="${p.brand}" opacity="0.10"/>`,
      `<text x="${W / 2}" y="${tintH + 48 + Math.max(160, lowerTop - 96 - tintH) / 2}" text-anchor="middle" font-size="120" font-family='${FONT_ZH_SERIF}' font-weight="900" opacity="0.4" fill="${on(p.brand, p.paper, 3)}">${escapeXml(String(d.index).padStart(2, "0"))}</text>`,
    );
  }
  let by = lowerTop + schedFs;
  parts.push(
    `<text x="${RULE}" y="${by.toFixed(1)}" font-size="${schedFs}" font-family='${FONT_ZH}' font-weight="800" fill="${on(p.ink, p.paper)}">${escapeXml(d.schedule)}</text>`,
  );
  by += lineGap(schedFs, 1.4);
  parts.push(
    `<text x="${RULE}" y="${by.toFixed(1)}" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(`${d.venue} · ${d.price}`)}</text>`,
  );
  by += lineGap(metaFs);
  for (const b of d.bullets) {
    parts.push(
      `<text x="${RULE}" y="${by.toFixed(1)}" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(`· ${b}`)}</text>`,
    );
    by += lineGap(metaFs);
  }
  parts.push(
    `<text x="${RULE}" y="${(by + footFs * 0.2).toFixed(1)}" font-size="${footFs}" font-family='${FONT_ZH}' font-weight="700" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml("详情请访问 ")}<tspan font-size="${footFs + 6}" font-weight="900" fill="${pickReadableFill(p.accent, p.paper, cand, MIN_CONTRAST_CTA_URL)}">sgtoday.sg</tspan></text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

export const p01s13: Combo = {
  slug: "P01-flat|S13-industrial-top-text",
  stacks: [
    { family: FONT_ZH_SERIF, weight: 900 },
    { family: FONT_ZH, weight: 700 },
    { family: FONT_ZH, weight: 800 },
    { family: FONT_ZH, weight: 600 },
  ],
  render,
};
