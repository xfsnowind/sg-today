// P01-flat × S06-crossing-type — 6 uses in one week.
//
// S06's signature is a title that spans the SEAM between the paper above and
// the photo below, half of it reversed. Two `<text>` nodes at the same baseline,
// each clipped to one side of the seam, is what produces it — one node cannot
// change colour mid-glyph. Borrowed for high-energy events.
import { escapeXml, wrapByWidth, lineGap } from "../render-harness.js";
import { fitFontSizeExact } from "../text-metrics.js";
import { pickReadableFill, MIN_CONTRAST_LARGE, MIN_CONTRAST_CTA_URL } from "../contrast.js";
import { HERO_TITLE_MIN_PX } from "../render-kit.js";
import { FONT_ZH, FONT_ZH_SERIF } from "../layouts/types.js";
import { p01Flat } from "./photo-treatments.js";
import type { Combo, SlideData } from "./types.js";

const M = 64;

function render(d: SlideData): string {
  const { w: W, h: H } = d.canvas;
  const usable = W - M * 2;
  const p = d.palette;
  const cand = [p.ink, p.brand, p.accent, p.paper];
  const on = (c: string, bg: string, min = MIN_CONTRAST_LARGE): string =>
    pickReadableFill(c, bg, cand, min);
  const tOpts = { family: FONT_ZH_SERIF, weight: 900 };

  const schedFs = 44;
  const metaFs = 28;
  const footFs = 28;
  const lowerH =
    schedFs +
    lineGap(schedFs, 1.45) +
    lineGap(metaFs) * (1 + d.bullets.length) +
    lineGap(footFs, 1.6);
  const lowerTop = H - M - lowerH;

  // The photo band, and with it the seam, is placed by the source's aspect.
  const bandTop = 470;
  const frame =
    d.photo === null
      ? null
      : p01Flat(
          { x: 0, y: bandTop, w: W, h: Math.max(200, lowerTop - 56 - bandTop) },
          { w: d.photo.w, h: d.photo.h },
        );
  const seam = frame === null ? bandTop + 120 : frame.y + 96;

  const titleFs = fitFontSizeExact(d.titleZh, usable, 112, HERO_TITLE_MIN_PX, tOpts);
  const lines = wrapByWidth(d.titleZh, titleFs, usable, tOpts);
  // The LAST line straddles the seam; earlier lines sit wholly on paper.
  const lastBase = seam + titleFs * 0.34;
  const rows: number[] = [];
  for (let i = lines.length - 1; i >= 0; i -= 1)
    rows.unshift(
      i === lines.length - 1
        ? lastBase
        : lastBase - lineGap(titleFs, 1.34) * (lines.length - 1 - i),
    );

  const clipTop = `ct${d.index}`;
  const clipBot = `cb${d.index}`;
  const parts = [
    `<rect x="0" y="0" width="${W}" height="${H}" fill="${p.paper}"/>`,
    `<defs><clipPath id="${clipTop}"><rect x="0" y="0" width="${W}" height="${seam}"/></clipPath>` +
      `<clipPath id="${clipBot}"><rect x="0" y="${seam}" width="${W}" height="${H - seam}"/></clipPath></defs>`,
  ];
  if (frame !== null) {
    parts.push(
      `<image x="${frame.x.toFixed(1)}" y="${frame.y.toFixed(1)}" width="${frame.w.toFixed(1)}" height="${frame.h.toFixed(1)}" href="${d.photo?.href}" preserveAspectRatio="xMidYMid meet"/>`,
    );
  } else {
    parts.push(
      `<rect x="0" y="${bandTop}" width="${W}" height="${Math.max(200, lowerTop - 56 - bandTop)}" fill="${p.brand}" opacity="0.2"/>`,
    );
  }
  // Clear of the title's own box: `rows[0]` is a BASELINE, so the block's top
  // edge is a further `titleFs * 0.85` above it. A flat 54px offset put the
  // kicker inside the first line and the gate caught a 256x31px overlap.
  const kickerFs = 26;
  const kickerY = rows[0] - titleFs * 0.85 - lineGap(kickerFs, 1.5);
  parts.push(
    `<text x="${M}" y="${kickerY.toFixed(1)}" font-size="${kickerFs}" font-family='${FONT_ZH}' font-weight="900" letter-spacing="6" fill="${on(p.brand, p.paper, 4.5)}">${escapeXml(`${d.kicker} · ${d.index}/${d.total}`)}</text>`,
  );
  // Same baselines twice: once clipped above the seam in ink, once below in paper.
  lines.forEach((l, i) => {
    parts.push(
      `<text x="${M}" y="${rows[i].toFixed(1)}" font-size="${titleFs}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${on(p.ink, p.paper)}" clip-path="url(#${clipTop})">${escapeXml(l)}</text>`,
    );
    parts.push(
      `<text x="${M}" y="${rows[i].toFixed(1)}" font-size="${titleFs}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${p.paper}" clip-path="url(#${clipBot})">${escapeXml(l)}</text>`,
    );
  });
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
      `<text x="${M}" y="${by.toFixed(1)}" font-size="${metaFs}" font-family='${FONT_ZH}' font-weight="600" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml(`· ${b}`)}</text>`,
    );
    by += lineGap(metaFs);
  }
  parts.push(
    `<text x="${W - M}" y="${(by + footFs * 0.2).toFixed(1)}" text-anchor="end" font-size="${footFs}" font-family='${FONT_ZH}' font-weight="700" fill="${on(p.ink, p.paper, 4.5)}">${escapeXml("详情请访问 ")}<tspan font-size="${footFs + 6}" font-weight="900" fill="${pickReadableFill(p.accent, p.paper, cand, MIN_CONTRAST_CTA_URL)}">sgtoday.sg</tspan></text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join("")}</svg>`;
}

export const p01s06: Combo = {
  slug: "P01-flat|S06-crossing-type",
  stacks: [
    { family: FONT_ZH_SERIF, weight: 900 },
    { family: FONT_ZH, weight: 700 },
    { family: FONT_ZH, weight: 800 },
    { family: FONT_ZH, weight: 600 },
  ],
  render,
};
