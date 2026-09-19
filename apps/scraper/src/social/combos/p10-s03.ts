// P10-centered × S03-quiet-grid
//
// S03 is the minimalist end of the catalog: a small top title, a large photo,
// and a four-column tag strip at the bottom — chrome disappears so the photo
// carries the message. Its anchors are centred, which is what separates it from
// the left-railed S13 combos.
import { escapeXml, wrapByWidth, lineGap } from "../render-harness.js";
import { fitFontSizeExact, measureTextExact } from "../text-metrics.js";
import { pickReadableFill, MIN_CONTRAST_LARGE, MIN_CONTRAST_CTA_URL } from "../contrast.js";
import { HERO_TITLE_MIN_PX, schedulePxFor } from "../render-kit.js";
import { FONT_ZH, FONT_ZH_SERIF } from "../layouts/types.js";
import { p10Centered } from "./photo-treatments.js";
import type { Combo, SlideData } from "./types.js";

const M = 120;

function render(d: SlideData): string {
  const { w: W, h: H } = d.canvas;
  const usable = W - M * 2;
  const p = d.palette;
  const cand = [p.ink, p.brand, p.accent, p.paper];
  const on = (c: string, bg: string, min = MIN_CONTRAST_LARGE): string =>
    pickReadableFill(c, bg, cand, min);
  const tOpts = { family: FONT_ZH_SERIF, weight: 900 };

  // S03 keeps the title small and centred — the photo is the message.
  const titleFs = fitFontSizeExact(d.titleZh, usable, 84, HERO_TITLE_MIN_PX, tOpts);
  const lines = wrapByWidth(d.titleZh, titleFs, usable, tOpts);
  let y = 132 + titleFs * 0.8;
  const rows: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    rows.push(y);
    if (i < lines.length - 1) y += lineGap(titleFs, 1.36);
  }
  const kickerFs = 24;
  y += lineGap(kickerFs, 1.9);
  const kickerY = y;

  const tagFs = 24;
  const footFs = 28;
  const schedFs = schedulePxFor(titleFs);
  const tagRowH = d.bullets.length > 0 ? lineGap(tagFs, 2.2) : 0;
  const lowerH = schedFs + lineGap(schedFs, 1.5) + tagRowH + lineGap(footFs, 1.7);
  const lowerTop = H - M - lowerH;

  const avail = {
    x: M,
    y: kickerY + 52,
    w: usable,
    h: Math.max(180, lowerTop - 52 - kickerY - 52),
  };
  const frame =
    d.photo === null ? null : p10Centered(avail, { w: d.photo.w, h: d.photo.h }, d.canvas);

  const parts = [`<rect x="0" y="0" width="${W}" height="${H}" fill="${p.paper}"/>`];
  lines.forEach((l, i) =>
    parts.push(
      `<text x="${W / 2}" y="${rows[i].toFixed(1)}" text-anchor="middle" font-size="${titleFs}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${on(p.ink, p.paper)}">${escapeXml(l)}</text>`,
    ),
  );
  parts.push(
    `<text x="${W / 2}" y="${kickerY.toFixed(1)}" text-anchor="middle" font-size="${kickerFs}" font-family='${FONT_ZH}' font-weight="700" letter-spacing="9" fill="${on(p.brand, p.paper, 4.5)}">${escapeXml(`${d.kicker} · ${d.index}/${d.total}`)}</text>`,
  );
  if (frame !== null) {
    // P10 gives equal margins above and below, but a wide source contain-fits
    // short inside the 70% cap and those two margins become one continuous void
    // — 1024x512 left 241px against the 240px ceiling. S03's register is a
    // minimalist grid, so a hairline rule at the midpoint of each margin breaks
    // the run with an element the style already owns rather than by nudging a
    // constant until this one case passes.
    const topGap = frame.y - avail.y;
    const botGap = avail.y + avail.h - (frame.y + frame.h);
    const rule = (yy: number): string =>
      `<line x1="${M + 40}" y1="${yy.toFixed(1)}" x2="${W - M - 40}" y2="${yy.toFixed(1)}" stroke="${on(p.brand, p.paper, 3)}" stroke-width="2" opacity="0.5"/>`;
    if (topGap > 150) parts.push(rule(avail.y + topGap / 2));
    if (botGap > 150) parts.push(rule(frame.y + frame.h + botGap / 2));
    parts.push(
      `<image x="${frame.x.toFixed(1)}" y="${frame.y.toFixed(1)}" width="${frame.w.toFixed(1)}" height="${frame.h.toFixed(1)}" href="${d.photo?.href}" preserveAspectRatio="xMidYMid meet"/>`,
    );
  } else {
    parts.push(
      `<rect x="${avail.x}" y="${avail.y}" width="${avail.w}" height="${avail.h}" fill="${p.brand}" opacity="0.12"/>`,
      `<text x="${W / 2}" y="${(avail.y + avail.h / 2).toFixed(1)}" text-anchor="middle" font-size="96" font-family='${FONT_ZH_SERIF}' font-weight="900" opacity="0.38" fill="${on(p.brand, p.paper, 3)}">${escapeXml(d.kicker)}</text>`,
    );
  }
  let by = lowerTop + schedFs;
  parts.push(
    `<text x="${W / 2}" y="${by.toFixed(1)}" text-anchor="middle" font-size="${schedFs}" font-family='${FONT_ZH}' font-weight="800" fill="${on(p.ink, p.paper)}">${escapeXml(d.schedule)}</text>`,
  );
  by += lineGap(schedFs, 1.5);
  // S03's bottom tag columns, spaced by measured width rather than a guess.
  if (d.bullets.length > 0) {
    const tags = d.bullets.slice(0, 4).map((t) => t.slice(0, 10));
    const widths = tags.map((t) => measureTextExact(t, tagFs, { family: FONT_ZH, weight: 700 }));
    const gap = 40;
    const total = widths.reduce((a, b) => a + b, 0) + gap * (tags.length - 1);
    let tx = (W - total) / 2;
    tags.forEach((t, i) => {
      parts.push(
        `<text x="${(tx + widths[i] / 2).toFixed(1)}" y="${by.toFixed(1)}" text-anchor="middle" font-size="${tagFs}" font-family='${FONT_ZH}' font-weight="700" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(t)}</text>`,
      );
      tx += widths[i] + gap;
    });
    by += lineGap(tagFs, 2.2);
  }
  parts.push(
    `<text x="${W / 2}" y="${by.toFixed(1)}" text-anchor="middle" font-size="${footFs}" font-family='${FONT_ZH}' font-weight="700" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(`${d.venue} · ${d.price} · 详情请访问 `)}<tspan font-size="${footFs + 6}" font-weight="900" fill="${pickReadableFill(p.accent, p.paper, cand, MIN_CONTRAST_CTA_URL)}">sgtoday.sg</tspan></text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

export const p10s03: Combo = {
  slug: "P10-centered|S03-quiet-grid",
  stacks: [
    { family: FONT_ZH_SERIF, weight: 900 },
    { family: FONT_ZH, weight: 700 },
    { family: FONT_ZH, weight: 800 },
  ],
  render,
};
