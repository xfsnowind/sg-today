// P10-centered × S07-edge-anchored — 6 uses in one week.
//
// S07 anchors a VERTICAL CJK title in a narrow left column and runs a dense tag
// strip along the bottom, which is the one combo here whose type is not
// horizontal. `placement.ts` had to learn `writing-mode` before this could be
// gated honestly — measured as a row, a 3-glyph vertical label reads 120px wide
// instead of 40px and can push the envelope past the canvas edge.
import { escapeXml, wrapByWidth, lineGap } from "../render-harness.js";
import { fitFontSizeExact, measureTextExact } from "../text-metrics.js";
import { pickReadableFill, MIN_CONTRAST_LARGE, MIN_CONTRAST_CTA_URL } from "../contrast.js";
import { HERO_TITLE_MIN_PX, schedulePxFor } from "../render-kit.js";
import { FONT_ZH, FONT_ZH_SERIF } from "../layouts/types.js";
import { p10Centered } from "./photo-treatments.js";
import type { Combo, SlideData } from "./types.js";

/** The narrow left rail S07 hangs its vertical title in. */
const RAIL_MIN = 168;
const M = 56;

function render(d: SlideData): string {
  const { w: W, h: H } = d.canvas;
  const p = d.palette;
  const cand = [p.ink, p.brand, p.accent, p.paper];
  const on = (c: string, bg: string, min = MIN_CONTRAST_LARGE): string =>
    pickReadableFill(c, bg, cand, min);

  // The rail's title is vertical, so its length is bounded by the canvas HEIGHT
  // rather than its width — a long title shrinks instead of overflowing off the
  // bottom.
  const railTop = 150;
  const railSpacing = 8;
  const stripHeight = Math.round(24 * 3.2);
  const railBudget = H - railTop - stripHeight - 48;

  // **The rail takes vertical type only when vertical type actually works.**
  // Multi-column CJK looked like the answer to a long title and was not: at the
  // 72px hero floor two columns of a 23-glyph title collided, and Latin letters
  // set vertically are unreadable regardless of spacing — `Bruno Mars` came out
  // as a stack of single letters overlapping the CJK beside it. So the fork is
  // data-driven: a short pure-CJK title hangs in the rail as S07 intends, and
  // anything else puts the short kicker there and sets the title horizontally
  // in the body. Both are S07 — a narrow anchored rail plus a bracket
  // sub-slogan — and neither is a compromise on the other's behalf.
  const glyphs = [...d.titleZh];
  const pureCjk = /^[\u2E80-\u9FFF\u3000-\u303F\uFF00-\uFFEF\s]+$/.test(d.titleZh);
  const railFs = Math.max(HERO_TITLE_MIN_PX, Math.min(92, Math.floor(railBudget / 8)));
  const perCol = Math.max(1, Math.floor(railBudget / (railFs + railSpacing)));
  const railVertical = pureCjk && glyphs.length <= perCol;
  const railText = railVertical ? d.titleZh : d.kicker;
  const railGlyphCount = [...railText].length;
  const railFsUsed = railVertical
    ? railFs
    : Math.max(
        HERO_TITLE_MIN_PX,
        Math.min(railFs, Math.floor(railBudget / Math.max(1, railGlyphCount))),
      );
  const RAIL = RAIL_MIN;
  const bodyX = RAIL + 40;
  const bodyW = W - bodyX - M;
  const subFs = 26;
  const schedFs = schedulePxFor(railFs);
  const metaFs = 28;
  const tagFs = 24;
  const footFs = 28;

  let titleBottom = 0;
  const subLines = wrapByWidth(d.titleLatin, subFs, bodyW, { family: FONT_ZH, weight: 700 });
  let y = 150;
  const subRows: number[] = [];
  for (let i = 0; i < subLines.length; i += 1) {
    subRows.push(y);
    y += lineGap(subFs, 1.5);
  }

  const stripH = stripHeight;
  const lowerH =
    schedFs +
    lineGap(schedFs, 1.45) +
    lineGap(metaFs) * (1 + d.bullets.length) +
    lineGap(footFs, 1.6);
  const lowerTop = H - stripH - lowerH;

  const bandStart = Math.max(y, titleBottom) + 36;
  const avail = { x: bodyX, y: bandStart, w: bodyW, h: Math.max(200, lowerTop - 48 - bandStart) };
  const frame =
    d.photo === null ? null : p10Centered(avail, { w: d.photo.w, h: d.photo.h }, d.canvas);

  const parts = [
    `<rect x="0" y="0" width="${W}" height="${H}" fill="${p.paper}"/>`,
    `<rect x="0" y="0" width="${RAIL}" height="${H}" fill="${p.brand}" opacity="0.16"/>`,
  ];
  parts.push(
    `<text x="${RAIL / 2}" y="${railTop}" writing-mode="tb" letter-spacing="${railSpacing}" font-size="${railFsUsed}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${on(p.ink, p.paper)}">${escapeXml(railText)}</text>`,
  );
  subLines.forEach((l, i) =>
    parts.push(
      `<text x="${bodyX}" y="${subRows[i].toFixed(1)}" font-size="${subFs}" font-family='${FONT_ZH}' font-weight="700" font-style="italic" fill="${on(p.brand, p.paper, 4.5)}">${escapeXml(l)}</text>`,
    ),
  );
  if (!railVertical) {
    const bodyTitleFs = fitFontSizeExact(d.titleZh, bodyW, 76, HERO_TITLE_MIN_PX, {
      family: FONT_ZH_SERIF,
      weight: 900,
    });
    const bodyTitleLines = wrapByWidth(d.titleZh, bodyTitleFs, bodyW, {
      family: FONT_ZH_SERIF,
      weight: 900,
    });
    let ty = subRows[subRows.length - 1] + lineGap(bodyTitleFs, 1.5);
    for (const l of bodyTitleLines) {
      parts.push(
        `<text x="${bodyX}" y="${ty.toFixed(1)}" font-size="${bodyTitleFs}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${on(p.ink, p.paper)}">${escapeXml(l)}</text>`,
      );
      ty += lineGap(bodyTitleFs, 1.36);
    }
    titleBottom = ty;
  }
  if (frame !== null) {
    parts.push(
      `<image x="${frame.x.toFixed(1)}" y="${frame.y.toFixed(1)}" width="${frame.w.toFixed(1)}" height="${frame.h.toFixed(1)}" href="${d.photo?.href}" preserveAspectRatio="xMidYMid meet"/>`,
    );
    const gapBelow = avail.y + avail.h - (frame.y + frame.h);
    if (gapBelow > 150) {
      parts.push(
        `<text x="${bodyX}" y="${(frame.y + frame.h + gapBelow / 2).toFixed(1)}" font-size="${tagFs}" font-family='${FONT_ZH}' font-weight="700" letter-spacing="6" fill="${on(p.brand, p.paper, 4.5)}">${escapeXml(`〔 ${d.kicker} 〕`)}</text>`,
      );
    }
  } else {
    parts.push(
      `<rect x="${avail.x}" y="${avail.y}" width="${avail.w}" height="${avail.h}" fill="${p.brand}" opacity="0.12"/>`,
      `<text x="${(avail.x + avail.w / 2).toFixed(1)}" y="${(avail.y + avail.h / 2).toFixed(1)}" text-anchor="middle" font-size="84" font-family='${FONT_ZH_SERIF}' font-weight="900" opacity="0.42" fill="${on(p.brand, p.paper, 3)}">${escapeXml(d.kicker)}</text>`,
    );
  }
  let by = lowerTop + schedFs;
  parts.push(
    `<text x="${bodyX}" y="${by.toFixed(1)}" font-size="${schedFs}" font-family='${FONT_ZH}' font-weight="800" fill="${on(p.ink, p.paper)}">${escapeXml(d.schedule)}</text>`,
  );
  by += lineGap(schedFs, 1.45);
  parts.push(
    `<text x="${bodyX}" y="${by.toFixed(1)}" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(`${d.venue} · ${d.price}`)}</text>`,
  );
  by += lineGap(metaFs);
  for (const b of d.bullets) {
    parts.push(
      `<text x="${bodyX}" y="${by.toFixed(1)}" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(`· ${b}`)}</text>`,
    );
    by += lineGap(metaFs);
  }
  parts.push(
    `<text x="${bodyX}" y="${(by + footFs * 0.2).toFixed(1)}" font-size="${footFs}" font-family='${FONT_ZH}' font-weight="700" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml("详情请访问 ")}<tspan font-size="${footFs + 6}" font-weight="900" fill="${pickReadableFill(p.accent, p.paper, cand, MIN_CONTRAST_CTA_URL)}">sgtoday.sg</tspan></text>`,
  );
  // S07's dense bottom strip.
  parts.push(
    `<rect x="0" y="${H - stripH}" width="${W}" height="${stripH}" fill="${on(p.ink, p.paper)}"/>`,
  );
  const tags = (d.bullets.length > 0 ? d.bullets : [d.kicker])
    .slice(0, 4)
    .map((t) => t.slice(0, 9));
  let tx = M;
  for (const t of tags) {
    const tw = measureTextExact(t, tagFs, { family: FONT_ZH, weight: 700 });
    parts.push(
      `<text x="${tx.toFixed(1)}" y="${(H - stripH / 2 + tagFs * 0.36).toFixed(1)}" font-size="${tagFs}" font-family='${FONT_ZH}' font-weight="700" letter-spacing="3" fill="${p.paper}">${escapeXml(t)}</text>`,
    );
    tx += tw + 52;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

export const p10s07: Combo = {
  slug: "P10-centered|S07-edge-anchored",
  stacks: [
    { family: FONT_ZH_SERIF, weight: 900 },
    { family: FONT_ZH, weight: 700 },
    { family: FONT_ZH, weight: 800 },
    { family: FONT_ZH, weight: 600 },
  ],
  render,
};
