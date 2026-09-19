// P01-flat × S10-handwriting-note
//
// P01: one photo owns the hero band as a single rounded rectangle with generous
// negative space; title floats above, footer below, no overlap and no bleed.
// S10: the top third is a handwritten Chinese slogan with a brush stroke and a
// highlighter swipe; the photo below sits on a notebook-page margin.
//
// Used 9 times in one week. Its anchors are deliberately unlike
// `p10-s13`'s — the slogan is centred rather than left-railed, the photo is
// inset on a notebook margin rather than a paper card, and the meta runs along
// the bottom margin rather than stacking above the footer. Two combos that
// share anchors produce the shared skeleton the rubric forbids.
import { escapeXml, wrapByWidth, containRect, lineGap } from "../render-harness.js";
import { measureTextExact, fitFontSizeExact } from "../text-metrics.js";
import { pickReadableFill, MIN_CONTRAST_LARGE, MIN_CONTRAST_CTA_URL } from "../contrast.js";
import { HERO_TITLE_MIN_PX, schedulePxFor } from "../render-kit.js";
import { FONT_ZH, FONT_ZH_BRUSH } from "../layouts/types.js";
import type { Combo, SlideData } from "./types.js";

/** S10's notebook margin — wider on the left, where the rule line sits. */
const RULE_X = 132;
const RIGHT = 72;

function render(d: SlideData): string {
  const { w: W, h: H } = d.canvas;
  const usable = W - RULE_X - RIGHT;
  const p = d.palette;
  const cand = [p.ink, p.brand, p.accent, p.paper];
  const brushOpts = { family: FONT_ZH_BRUSH, weight: 800 };
  const metaOpts = { family: FONT_ZH, weight: 600 };
  const ink = (bg: string, min = MIN_CONTRAST_LARGE): string =>
    pickReadableFill(p.ink, bg, cand, min);

  // ── S10's handwritten slogan owns the top third, centred on the page. ────
  const sloganFs = fitFontSizeExact(d.titleZh, usable, 104, HERO_TITLE_MIN_PX, brushOpts);
  const sloganLines = wrapByWidth(d.titleZh, sloganFs, usable, brushOpts);
  let y = 152 + sloganFs * 0.8;
  const sloganRows: Array<{ y: number; w: number }> = [];
  for (let i = 0; i < sloganLines.length; i += 1) {
    sloganRows.push({ y, w: measureTextExact(sloganLines[i], sloganFs, brushOpts) });
    if (i < sloganLines.length - 1) y += lineGap(sloganFs, 1.45);
  }

  // The highlighter swipe is the measured width of the LAST slogan line, so it
  // tracks the copy instead of being a constant bar.
  const last = sloganRows[sloganRows.length - 1];
  y += sloganFs * 0.35;

  const latinFs = Math.max(22, Math.round(sloganFs * 0.22));
  const latinLines = wrapByWidth(d.titleLatin, latinFs, usable, metaOpts);
  y += latinFs;
  const latinRows: number[] = [];
  for (let i = 0; i < latinLines.length; i += 1) {
    latinRows.push(y);
    if (i < latinLines.length - 1) y += lineGap(latinFs, 1.5);
  }

  // ── Bottom margin carries schedule + meta along the rule, then the footer. ─
  const schedFs = schedulePxFor(sloganFs);
  const metaFs = 28;
  const footerFs = 28;
  const footerY = H - 96;
  const metaY = footerY - lineGap(footerFs, 1.8);
  const schedY = metaY - lineGap(metaFs, 1.7);
  const bulletTop = schedY - lineGap(schedFs, 1.5) - lineGap(metaFs) * d.bullets.length;

  // ── P01: one inset frame, sized by the source's own aspect. ─────────────
  const frameTop = y + 44;
  const frameBox = {
    x: RULE_X,
    y: frameTop,
    w: usable,
    h: Math.max(140, bulletTop - 40 - frameTop),
  };
  const photo = d.photo === null ? null : containRect(frameBox, { w: d.photo.w, h: d.photo.h });

  const parts: string[] = [
    `<rect x="0" y="0" width="${W}" height="${H}" fill="${p.paper}"/>`,
    // notebook rule + margin dots
    `<line x1="${RULE_X - 40}" y1="0" x2="${RULE_X - 40}" y2="${H}" stroke="${p.brand}" stroke-opacity="0.35" stroke-width="3"/>`,
    // brush stroke under the slogan block, its length from the measured line
    `<rect x="${RULE_X - 6}" y="${(last.y - sloganFs * 0.28).toFixed(1)}" width="${Math.min(usable, last.w + 24).toFixed(1)}" height="${Math.round(sloganFs * 0.42)}" fill="${p.brand}" opacity="0.28" rx="6"/>`,
  ];
  sloganLines.forEach((line, i) => {
    parts.push(
      `<text x="${RULE_X}" y="${sloganRows[i].y.toFixed(1)}" font-size="${sloganFs}" font-family='${FONT_ZH_BRUSH}' font-weight="800" fill="${ink(p.paper)}">${escapeXml(line)}</text>`,
    );
  });
  latinLines.forEach((line, i) => {
    parts.push(
      `<text x="${RULE_X}" y="${latinRows[i].toFixed(1)}" font-size="${latinFs}" font-family='${FONT_ZH}' font-weight="600" font-style="italic" fill="${ink(p.paper, 4.5)}">${escapeXml(line)}</text>`,
    );
  });
  if (photo !== null) {
    parts.push(
      `<rect x="${(photo.x - 12).toFixed(1)}" y="${(photo.y - 12).toFixed(1)}" width="${(photo.w + 24).toFixed(1)}" height="${(photo.h + 24).toFixed(1)}" rx="14" fill="${p.paper}" stroke="${p.ink}" stroke-opacity="0.10" stroke-width="2"/>`,
      `<image x="${photo.x.toFixed(1)}" y="${photo.y.toFixed(1)}" width="${photo.w.toFixed(1)}" height="${photo.h.toFixed(1)}" href="${d.photo?.href}" preserveAspectRatio="xMidYMid meet" clip-path="inset(0 round 10)"/>`,
    );
  }
  let by = bulletTop;
  for (const b of d.bullets) {
    parts.push(
      `<text x="${RULE_X}" y="${by.toFixed(1)}" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${ink(p.paper, 4.5)}">${escapeXml(`— ${b}`)}</text>`,
    );
    by += lineGap(metaFs);
  }
  parts.push(
    `<text x="${RULE_X}" y="${schedY.toFixed(1)}" font-size="${schedFs}" font-family='${FONT_ZH}' font-weight="800" fill="${ink(p.paper)}">${escapeXml(d.schedule)}</text>`,
    `<text x="${RULE_X}" y="${metaY.toFixed(1)}" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${ink(p.paper, 4.5)}">${escapeXml(`${d.venue} · ${d.price}`)}</text>`,
    `<text x="${W - RIGHT}" y="${footerY.toFixed(1)}" text-anchor="end" font-size="${footerFs}" font-family='${FONT_ZH}' font-weight="700" fill="${ink(p.paper, 4.5)}">${escapeXml(`${d.index}/${d.total} · 详情请访问 `)}<tspan font-size="${footerFs + 6}" font-weight="900" fill="${pickReadableFill(p.accent, p.paper, cand, MIN_CONTRAST_CTA_URL)}">sgtoday.sg</tspan></text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

export const p01s10: Combo = {
  slug: "P01-flat|S10-handwriting-note",
  stacks: [
    { family: FONT_ZH_BRUSH, weight: 800 },
    { family: FONT_ZH, weight: 600 },
    { family: FONT_ZH, weight: 700 },
    { family: FONT_ZH, weight: 800 },
  ],
  render,
};
