// Layer 2 — the 14 style examples one real week used, as drawing.
//
// Each receives SLOTS from a photo treatment and returns two z-layers: `under`
// (painted beneath the photos) and `over` (on top). It never decides where the
// photo goes — that is layer 1's job — and it must express itself in more than
// colour: the catalog says a slide "re-skinnable from S04 to S13 by only
// changing colour values" has not honoured its style example.
//
// What every style must still satisfy, whatever its form: three logical zones
// present, `sgtoday.sg` in the footer with its own accent colour, and the
// six-axis floors. `writeSlide` enforces the measurable half.
import {
  Flow,
  escapeXml,
  fill,
  lineGap,
  measureBlock,
  measureTextExact,
  metaRows,
  urlFill,
} from "./type-helpers.js";
import {
  FONT_ZH,
  FONT_ZH_BRUSH,
  FONT_ZH_DISPLAY,
  FONT_ZH_ROUND,
  FONT_ZH_SERIF,
} from "../layouts/types.js";
import { HERO_TITLE_MIN_PX, schedulePxFor } from "../render-kit.js";
import type { SlideData, Slots, StyleExample } from "./contract.js";

const T = (
  opts: {
    x: number;
    y: number;
    fs: number;
    family: string;
    weight?: number;
    fill: string;
    anchor?: string;
    ls?: number;
    extra?: string;
  },
  text: string,
): string =>
  `<text x="${opts.x.toFixed(1)}" y="${opts.y.toFixed(1)}" font-size="${opts.fs}" font-family='${opts.family}'` +
  ` font-weight="${opts.weight ?? 700}" fill="${opts.fill}"` +
  (opts.anchor === undefined ? "" : ` text-anchor="${opts.anchor}"`) +
  (opts.ls === undefined ? "" : ` letter-spacing="${opts.ls}"`) +
  (opts.extra ?? "") +
  `>${escapeXml(text)}</text>`;

/** The footer CTA's text run, with the URL in its mandatory own accent. */
function cta(d: SlideData, x: number, y: number, fs: number, bg: string, anchor?: string): string {
  const verb = fill(d, d.palette.ink, bg, 4.5);
  // RedNote is Chinese, Instagram / Facebook / Threads are English. Hardcoding
  // 详情请访问 would have put a Chinese call to action on every Instagram slide.
  const [before, after] = d.locale === "en" ? ["Visit ", " for more"] : ["详情请访问 ", ""];
  return (
    `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${fs}" font-family='${FONT_ZH}' font-weight="700" fill="${verb}"` +
    (anchor === undefined ? "" : ` text-anchor="${anchor}"`) +
    `>${escapeXml(before)}<tspan font-size="${fs + 6}" font-weight="900" fill="${urlFill(d, bg)}">sgtoday.sg</tspan>${escapeXml(after)}</text>`
  );
}

/**
 * The body rows, CENTRED in their band.
 *
 * The band is a fixed region and the row count is data — two bullets or four.
 * Starting at the band's top left the difference open at the bottom, which the
 * gate rejects as a band over `H/6`; centring splits it into two halves that
 * each clear the ceiling, and it is what P10's own rule asks for ("equal
 * margins above and below"). Shared arithmetic, not shared form: each style
 * still chooses the type, the alignment and what sits around it.
 */
export function bodyBlock(
  d: SlideData,
  slots: Slots,
  fsInput: number,
  family: string,
  anchor?: string,
  xOverride?: number,
  notBefore?: number,
  align: "top" | "center" = "center",
): string {
  const fs = fsInput;
  const rows = metaRows(d);
  const b = slots.bands.body;
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;

  // **Shrink to fit, never overflow.** The band's height is fixed, the row
  // count is data, and `notBefore` can push the block down when the title ran
  // long — so the three can add up to more than the band holds. Starting
  // anyway is what put a body row 213x29px into the footer on 19 of the 210
  // combinations. Scale the type down instead, floored at the readability
  // minimum the gate enforces; if even that will not fit, the caller has given
  // this style more rows than the treatment left room for.
  const top = notBefore === undefined ? b.y : Math.max(notBefore, b.y);
  const available = b.y + b.h - top;
  let size = fs;
  const heightAt = (n: number): number =>
    lineGap(schedulePxFor(n), 1.45) + lineGap(n, 1.45) * Math.max(0, rows.length - 1);
  while (size > 20 && heightAt(size) > available) size -= 1;
  // At the floor and still too tall: the treatment's band, the title's
  // overrun and the style's own reserve have left less room than the rows
  // need. Overflowing put body rows into tag columns and footers on six
  // combinations once bands began to follow the source. The bullets are
  // colour; the schedule and venue·price rows are the facts, so drop from the
  // end and never below those two. Whatever still does not fit is the style's
  // to answer for, and the gate will say so.
  while (rows.length > 2 && heightAt(size) > available) rows.pop();

  // Centre whatever is left over, so the slack lands above AND below rather
  // than as one band at the bottom.
  const slack = Math.max(0, available - heightAt(size));
  const schedFs = schedulePxFor(size);
  const flow = new Flow({ ...b, y: top + (align === "top" ? 0 : slack / 2) });
  const x = xOverride ?? (anchor === "middle" ? b.x + b.w / 2 : b.x);
  return rows
    .map((r, i) => {
      const rowFs = i === 0 ? schedFs : size;
      return T(
        {
          x,
          y: flow.row(rowFs, 1.45),
          fs: rowFs,
          family,
          weight: i === 0 ? 800 : 600,
          fill: fill(d, d.palette.ink, bg, 4.5),
          anchor,
        },
        i > 1 ? `· ${r}` : r,
      );
    })
    .join("");
}

/**
 * Kicker + title + optional sub-line, flowed from the title band's top.
 *
 * A kicker drawn at a constant offset inside the band lands INSIDE the title's
 * first line — that overlapped on 15 of the 210 combinations. Flowing them puts
 * each one below the last.
 */
function titleStack(
  d: SlideData,
  band: Slots["bands"]["title"],
  family: string,
  startPx: number,
  bg: string,
  opts: {
    kicker?: string;
    sub?: string;
    subLs?: number;
    anchor?: string;
    weight?: number;
    align?: "top" | "center" | "bottom";
  } = {},
): { svg: string; bottom: number; fontSize: number } {
  const weight = opts.weight ?? 900;
  const x = opts.anchor === "middle" ? band.x + band.w / 2 : band.x;

  // Where in the band the block sits is the STYLE's call, and it matters to the
  // gate: S03 keeps its title small on purpose ("chrome should disappear"), so
  // anchored to the band's top it left 245-315px of nothing between the title
  // and the photo. A small block belongs next to what follows it.
  // Fit to the band's HEIGHT as well as its width. A long title wrapped to
  // four rows at 112px ran 500px past a 300px band, and the body that flowed
  // from its bottom landed on the tag row. Shrink by steps to the hero floor;
  // past that the treatment gave the style too short a band, and the gate
  // reports the overrun.
  const heightOf = (pr: { fontSize: number; lines: string[] }): number =>
    (opts.kicker === undefined ? 0 : lineGap(26, 1.7)) +
    lineGap(pr.fontSize, 1.38) * pr.lines.length +
    (opts.sub === undefined ? 0 : lineGap(Math.max(22, Math.round(pr.fontSize * 0.23)), 1.5) + 12);
  let probe = measureBlock(d.titleZh, band.w, { family, weight }, startPx);
  for (let px = probe.fontSize - 4; heightOf(probe) > band.h && px >= 72; px -= 4) {
    probe = measureBlock(d.titleZh, band.w, { family, weight }, px);
  }
  const blockH = heightOf(probe);
  const slack = Math.max(0, band.h - blockH);
  const offset = opts.align === "bottom" ? slack : opts.align === "center" ? slack / 2 : 0;
  const flow = new Flow({ ...band, y: band.y + offset });
  let svg = "";
  if (opts.kicker !== undefined) {
    svg += T(
      {
        x,
        y: flow.row(26, 1.7),
        fs: 26,
        family: FONT_ZH,
        weight: 900,
        fill: fill(d, d.palette.brand, bg, 4.5),
        ls: 6,
        anchor: opts.anchor,
      },
      opts.kicker,
    );
  }
  const fitted = probe;
  const rows = flow.block(fitted, 1.38);
  svg += fitted.lines
    .map((l, i) =>
      T(
        {
          x,
          y: rows[i],
          fs: fitted.fontSize,
          family,
          weight,
          fill: fill(d, d.palette.ink, bg),
          anchor: opts.anchor,
        },
        l,
      ),
    )
    .join("");
  if (opts.sub !== undefined) {
    const subFs = Math.max(22, Math.round(fitted.fontSize * 0.23));
    flow.gap(12);
    svg += T(
      {
        x,
        y: flow.row(subFs, 1.5),
        fs: subFs,
        family: FONT_ZH,
        weight: 700,
        fill: fill(d, d.palette.brand, bg, 4.5),
        ls: opts.subLs,
        anchor: opts.anchor,
      },
      opts.sub,
    );
  }
  return { svg, bottom: flow.cursor, fontSize: fitted.fontSize };
}

/**
 * Shrink a body band by whatever the style draws below it.
 *
 * A style that paints its own rows — S01's bracket slogan, S03's tag columns,
 * S05's lower corner glyphs, S07's tag strip — is spending space the treatment
 * already allocated to the body. Not deducting it is what produced the last
 * four hard failures out of 210: a CTA 1.29x from the final body row, a tag
 * column 87x12px inside it, and 320-504px bands where the body centred itself
 * in a region its own style had already claimed.
 */
function reserveBelow(slots: Slots, px: number): Slots {
  const b = slots.bands.body;
  return { ...slots, bands: { ...slots.bands, body: { ...b, h: Math.max(80, b.h - px) } } };
}

// ── S01 — cover-classic: densest typographic system, pill rail + bracket ─────
export const s01CoverClassic: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const st = titleStack(d, slots.bands.title, FONT_ZH_SERIF, 112, bg, {
    kicker: `${d.kicker} · ${d.index}/${d.total}`,
  });
  const f = slots.bands.footer;
  const pillFs = 24;
  let px = slots.bands.title.x;
  const pills = d.bullets
    .slice(0, 3)
    .map((t) => {
      const w = measureTextExact(t.slice(0, 10), pillFs, { family: FONT_ZH, weight: 700 }) + 32;
      const el =
        `<rect x="${px.toFixed(1)}" y="${(st.bottom + 10).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.round(pillFs * 1.8)}" rx="${pillFs}" fill="none" stroke="${fill(d, d.palette.ink, bg, 3)}" stroke-opacity="0.5" stroke-width="2"/>` +
        T(
          {
            x: px + w / 2,
            y: st.bottom + 10 + pillFs * 1.26,
            fs: pillFs,
            family: FONT_ZH,
            fill: fill(d, d.palette.ink, bg, 4.5),
            anchor: "middle",
          },
          t.slice(0, 10),
        );
      px += w + 12;
      return el;
    })
    .join("");
  return {
    under: "",
    over:
      st.svg +
      pills +
      bodyBlock(
        d,
        reserveBelow(slots, 46),
        28,
        FONT_ZH,
        undefined,
        undefined,
        st.bottom + pillFs * 2.4,
      ) +
      T(
        {
          x: f.x,
          y: f.y + 34,
          fs: 26,
          family: FONT_ZH,
          weight: 900,
          fill: fill(d, d.palette.brand, d.palette.paper, 4.5),
        },
        `〔 ${d.kicker} 〕`,
      ) +
      // A proper leading below the bracket, not a constant offset from the
      // band's bottom: P02 hands over a 96px footer and the two landed 1.29x
      // apart, which axis F rejects.
      cta(d, f.x, f.y + 34 + lineGap(28, 1.45), 28, d.palette.paper),
  };
};

// ── S02 — oval-frame: rounded type, warm paper, a ribbon under the footer ────
export const s02OvalFrame: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const st = titleStack(d, slots.bands.title, FONT_ZH_ROUND, 96, bg, {
    sub: d.titleLatin.toUpperCase(),
    subLs: 5,
  });
  const f = slots.bands.footer;
  return {
    under: `<rect x="0" y="${(f.y - 6).toFixed(1)}" width="${d.canvas.w}" height="${(f.h + 6).toFixed(1)}" fill="${d.palette.brand}" opacity="0.22"/>`,
    over:
      st.svg +
      bodyBlock(d, slots, 28, FONT_ZH, undefined, undefined, st.bottom + 30) +
      cta(d, f.x, f.y + f.h - 26, 28, d.palette.paper),
  };
};

// ── S03 — quiet-grid: small centred title, chrome disappears, tag columns ────
export const s03QuietGrid: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const t = slots.bands.title;
  const cx = t.x + t.w / 2;
  const st = titleStack(d, t, FONT_ZH_SERIF, 76, bg, {
    kicker: `${d.kicker} · ${d.index}/${d.total}`,
    anchor: "middle",
    align: "center",
  });
  const f = slots.bands.footer;
  const tagFs = 24;
  const tags = d.bullets.slice(0, 4).map((x) => x.slice(0, 10));
  const widths = tags.map((x) => measureTextExact(x, tagFs, { family: FONT_ZH, weight: 700 }));
  const total = widths.reduce((a, b) => a + b, 0) + 40 * Math.max(0, tags.length - 1);
  let tx = cx - total / 2;
  const tagSvg = tags
    .map((x, i) => {
      const el = T(
        {
          x: tx + widths[i] / 2,
          y: f.y - 14,
          fs: tagFs,
          family: FONT_ZH,
          fill: fill(d, d.palette.ink, d.palette.paper, 4.5),
          anchor: "middle",
        },
        x,
      );
      tx += widths[i] + 40;
      return el;
    })
    .join("");
  return {
    under: "",
    over:
      st.svg +
      bodyBlock(
        d,
        reserveBelow(slots, tagFs * 3.6),
        28,
        FONT_ZH,
        "middle",
        undefined,
        st.bottom + 28,
      ) +
      tagSvg +
      cta(d, cx, f.y + f.h - 26, 28, d.palette.paper, "middle"),
  };
};

// ── S04 — color-block: a saturated block carries reversed type ───────────────
export const s04ColorBlock: StyleExample = (slots, d) => {
  const t = slots.bands.title;
  const st = titleStack(d, t, FONT_ZH_DISPLAY, 104, d.palette.brand, {
    kicker: `${d.kicker} · ${d.index}/${d.total}`,
  });
  const f = slots.bands.footer;
  return {
    under: `<rect x="0" y="${(t.y - 36).toFixed(1)}" width="${d.canvas.w}" height="${(st.bottom - t.y + 68).toFixed(1)}" fill="${d.palette.brand}"/>`,
    over:
      st.svg +
      bodyBlock(d, slots, 28, FONT_ZH, undefined, undefined, st.bottom + 34) +
      cta(d, f.x, f.y + f.h - 26, 28, d.palette.paper),
  };
};

// ── S05 — mega-letter-frame: four oversize glyphs anchor the corners ─────────
export const s05MegaLetterFrame: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const t = slots.bands.title;
  const W = d.canvas.w;
  const H = d.canvas.h;
  const mega = 140;
  const glyphs = [...d.titleZh].slice(0, 4);
  const corners: Array<{ x: number; y: number; anchor?: string }> = [
    { x: 52, y: mega + 8 },
    { x: W - 52, y: mega + 8, anchor: "end" },
    { x: 52, y: H - 46 },
    { x: W - 52, y: H - 46, anchor: "end" },
  ];
  const frame = glyphs
    .map((g, i) =>
      T(
        {
          x: corners[i].x,
          y: corners[i].y,
          fs: mega,
          family: FONT_ZH_SERIF,
          weight: 900,
          fill: fill(d, d.palette.brand, bg, 3),
          anchor: corners[i].anchor,
          extra: ' opacity="0.28"',
        },
        g,
      ),
    )
    .join("");
  // The title lives BETWEEN the upper corner glyphs and whatever the treatment
  // put below, centred in that gap. Anchoring it to the band's top instead left
  // 316px of nothing between the glyphs and the photo — the corner frame is
  // chrome, so the gap it opens is the style's to fill.
  const gapTop = mega + 34;
  const gapBottom = slots.photos.length > 0 ? slots.photos[0].rect.y : t.y + t.h;
  const inner = {
    x: t.x + 96,
    y: gapTop,
    w: t.w - 192,
    h: Math.max(120, gapBottom - gapTop),
  };
  const st = titleStack(d, inner, FONT_ZH_SERIF, 70, bg, { anchor: "middle", align: "center" });
  const f = slots.bands.footer;
  // The lower corner glyphs are chrome at the canvas floor, so the body's band
  // stops above them — and it has to be expressed as a DEDUCTION, not as an
  // absolute `H - 190`: P06 hands over a mid-canvas strip and P07 a low one, and
  // an absolute floor left 504px and 320px open on those two.
  const bodySlots = reserveBelow(slots, mega + 30);
  return {
    under: "",
    over:
      frame +
      st.svg +
      bodyBlock(d, bodySlots, 28, FONT_ZH, "middle", undefined, st.bottom + 28) +
      cta(d, W / 2, f.y + f.h - 28, 28, d.palette.paper, "middle"),
  };
};

// ── S06 — crossing-type: the title straddles the seam, half reversed ────────
export const s06CrossingType: StyleExample = (slots, d) => {
  const t = slots.bands.title;
  const f = slots.bands.footer;
  // The straddle needs a photo edge BELOW the title band. P06 hands over its
  // top strip first, at y=0 — anchoring to that put the title at the canvas
  // top and left the whole band as a void — so take the first photo that
  // starts under the band, and without one there is no seam to cross.
  const below = slots.photos.find((ph) => ph.rect.y >= t.y);
  const seam = below ? below.rect.y + 86 : t.y + t.h;
  const fitted = measureBlock(d.titleZh, t.w, { family: FONT_ZH_SERIF, weight: 900 }, 100);
  // Flow from the band, then shift so the LAST line crosses the seam — that
  // straddle is S06's whole signature.
  const flow = new Flow(t);
  const kickerY = flow.row(26, 1.7);
  const rows = flow.block(fitted, 1.36);
  const shift = seam + fitted.fontSize * 0.28 - rows[rows.length - 1];
  const idT = `s06t${d.index}`;
  const idB = `s06b${d.index}`;
  const above = fill(d, d.palette.ink, d.palette.paper);
  return {
    under:
      `<defs><clipPath id="${idT}"><rect x="0" y="0" width="${d.canvas.w}" height="${seam.toFixed(1)}"/></clipPath>` +
      `<clipPath id="${idB}"><rect x="0" y="${seam.toFixed(1)}" width="${d.canvas.w}" height="${(d.canvas.h - seam).toFixed(1)}"/></clipPath></defs>`,
    over:
      T(
        {
          x: t.x,
          y: Math.max(kickerY, kickerY + shift),
          fs: 26,
          family: FONT_ZH,
          weight: 900,
          fill: fill(d, d.palette.brand, d.palette.paper, 4.5),
          ls: 6,
        },
        `${d.kicker} · ${d.index}/${d.total}`,
      ) +
      fitted.lines
        .map(
          (l, i) =>
            T(
              {
                x: t.x,
                y: rows[i] + shift,
                fs: fitted.fontSize,
                family: FONT_ZH_SERIF,
                weight: 900,
                fill: above,
                extra: ` clip-path="url(#${idT})"`,
              },
              l,
            ) +
            T(
              {
                x: t.x,
                y: rows[i] + shift,
                fs: fitted.fontSize,
                family: FONT_ZH_SERIF,
                weight: 900,
                fill: d.palette.paper,
                extra: ` clip-path="url(#${idB})"`,
              },
              l,
            ),
        )
        .join("") +
      bodyBlock(d, slots, 28, FONT_ZH) +
      cta(d, f.x + f.w, f.y + f.h - 26, 28, d.palette.paper, "end"),
  };
};

// ── S07 / S08 — edge-anchored: a narrow rail plus a dense tag strip ─────────
function edgeAnchored(stripAtBottom: boolean): StyleExample {
  return (slots, d) => {
    const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
    const RAIL = 150;
    const tagFs = 24;
    const stripH = Math.round(tagFs * 3);
    const stripY = stripAtBottom ? d.canvas.h - stripH : 0;
    // Vertical type only when vertical type works: multi-column CJK collides at
    // the hero floor, and Latin set vertically is unreadable. Otherwise the
    // rail takes the short kicker and the title runs horizontally in the body.
    // Vertical Latin spells one letter per row and is illegible — an audit
    // found e8/e9 of one post reading "n/e/x/t/w/e/e/k" down the rail. The
    // rail takes CJK or nothing, and that applies to the FALLBACK too: the
    // kicker is a theme slug, which on an English post is Latin.
    const cjkOnly = (t: string): boolean =>
      /^[\u2E80-\u9FFF\u3000-\u303F\uFF00-\uFFEF\s]+$/.test(t);
    const pureCjk = cjkOnly(d.titleZh);
    const railBudget = d.canvas.h - 200 - stripH;
    const railFs = Math.max(HERO_TITLE_MIN_PX, Math.min(88, Math.floor(railBudget / 8)));
    const vertical = pureCjk && [...d.titleZh].length * (railFs + 8) <= railBudget;
    const t = slots.bands.title;
    const inner = {
      x: RAIL + 36,
      y: Math.max(t.y, stripAtBottom ? t.y : stripH + 24),
      w: d.canvas.w - RAIL - 92,
      h: t.h,
    };
    const st = vertical
      ? { svg: "", bottom: inner.y, fontSize: railFs }
      : titleStack(d, inner, FONT_ZH_SERIF, 76, bg);
    const tags = (d.bullets.length > 0 ? d.bullets : [d.kicker])
      .slice(0, 4)
      .map((x) => x.slice(0, 9));
    let tx = 52;
    const tagSvg = tags
      .map((x) => {
        const el = T(
          {
            x: tx,
            y: stripY + stripH / 2 + tagFs * 0.36,
            fs: tagFs,
            family: FONT_ZH,
            fill: d.palette.paper,
            ls: 3,
          },
          x,
        );
        tx += measureTextExact(x, tagFs, { family: FONT_ZH, weight: 700 }) + 46;
        return el;
      })
      .join("");
    // S07 owns a strip of its own, so it cannot spend the footer band the
    // treatment handed over: the strip, the CTA and the body all wanted the
    // same 120px and the body ended up 213x29px inside the CTA on 19
    // combinations. Budget them here — body above the CTA, CTA above the strip.
    const ctaFs = 28;
    const ctaY = (stripAtBottom ? stripY : d.canvas.h) - 34;
    const bodySlots: Slots = {
      ...slots,
      bands: {
        ...slots.bands,
        body: {
          ...slots.bands.body,
          h: Math.max(80, ctaY - ctaFs * 1.6 - slots.bands.body.y),
        },
      },
    };
    return {
      under: `<rect x="0" y="0" width="${RAIL}" height="${d.canvas.h}" fill="${d.palette.brand}" opacity="0.16"/>`,
      over:
        (vertical
          ? T(
              {
                x: RAIL / 2,
                y: stripAtBottom ? 140 : stripH + 140,
                fs: railFs,
                family: FONT_ZH_SERIF,
                weight: 900,
                fill: fill(d, d.palette.ink, d.palette.paper),
                extra: ' writing-mode="tb" letter-spacing="8"',
              },
              d.titleZh,
            )
          : cjkOnly(d.kicker)
            ? T(
                {
                  x: RAIL / 2,
                  y: stripAtBottom ? 140 : stripH + 140,
                  fs: Math.min(railFs, 56),
                  family: FONT_ZH_SERIF,
                  weight: 900,
                  fill: fill(d, d.palette.ink, d.palette.paper),
                  extra: ' writing-mode="tb" letter-spacing="8"',
                },
                d.kicker,
              )
            : // Latin kicker: rotated as a WORD, never stacked letter by letter.
              T(
                {
                  x: RAIL / 2,
                  y: stripAtBottom ? 220 : stripH + 220,
                  fs: 26,
                  family: FONT_ZH,
                  weight: 900,
                  fill: fill(d, d.palette.ink, d.palette.paper),
                  anchor: "middle",
                  ls: 5,
                  extra: ` transform="rotate(-90 ${RAIL / 2} ${stripAtBottom ? 220 : stripH + 220})"`,
                },
                d.kicker.toUpperCase(),
              )) +
        st.svg +
        bodyBlock(d, bodySlots, 28, FONT_ZH, undefined, inner.x, st.bottom + 26) +
        `<rect x="0" y="${stripY}" width="${d.canvas.w}" height="${stripH}" fill="${fill(d, d.palette.ink, d.palette.paper)}"/>` +
        tagSvg +
        cta(d, inner.x, ctaY, ctaFs, d.palette.paper),
    };
  };
}
export const s07EdgeAnchored = edgeAnchored(true);
export const s08EdgeAnchoredAlt = edgeAnchored(false);

// ── S09 — collage-strips: a handwritten Latin tag over the sliced aesthetic ─
export const s09CollageStrips: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const st = titleStack(d, slots.bands.title, FONT_ZH_SERIF, 94, bg);
  const f = slots.bands.footer;
  return {
    under: "",
    over:
      st.svg +
      T(
        {
          x: slots.bands.title.x,
          y: st.bottom + 34,
          fs: 30,
          family: FONT_ZH_BRUSH,
          weight: 700,
          fill: fill(d, d.palette.brand, bg, 4.5),
        },
        `${d.titleLatin} · ${d.index}/${d.total}`,
      ) +
      bodyBlock(d, slots, 28, FONT_ZH, undefined, undefined, st.bottom + 64) +
      cta(d, f.x, f.y + f.h - 26, 28, d.palette.paper),
  };
};

// ── S10 / S11 — handwriting-note: brush slogan, notebook rule, highlighter ──
function handwriting(withHighlighter: boolean): StyleExample {
  return (slots, d) => {
    const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
    const t = slots.bands.title;
    const fitted = measureBlock(
      d.titleZh,
      t.w,
      { family: FONT_ZH_BRUSH, weight: 800 },
      withHighlighter ? 96 : 82,
    );
    const flow = new Flow(t);
    const rows = flow.block(fitted, 1.42);
    const lastW = measureTextExact(fitted.lines[fitted.lines.length - 1], fitted.fontSize, {
      family: FONT_ZH_BRUSH,
      weight: 800,
    });
    const swipe = withHighlighter
      ? `<rect x="${(t.x - 6).toFixed(1)}" y="${(rows[rows.length - 1] - fitted.fontSize * 0.28).toFixed(1)}" width="${Math.min(t.w, lastW + 22).toFixed(1)}" height="${Math.round(fitted.fontSize * 0.38)}" rx="6" fill="${d.palette.brand}" opacity="0.28"/>`
      : "";
    flow.gap(10);
    const subY = flow.row(24, 1.5);
    const f = slots.bands.footer;
    return {
      under: `<line x1="${(t.x - 38).toFixed(1)}" y1="0" x2="${(t.x - 38).toFixed(1)}" y2="${d.canvas.h}" stroke="${d.palette.brand}" stroke-opacity="0.35" stroke-width="3"/>`,
      over:
        swipe +
        fitted.lines
          .map((l, i) =>
            T(
              {
                x: t.x,
                y: rows[i],
                fs: fitted.fontSize,
                family: FONT_ZH_BRUSH,
                weight: 800,
                fill: fill(d, d.palette.ink, bg),
              },
              l,
            ),
          )
          .join("") +
        T(
          {
            x: t.x,
            y: subY,
            fs: 24,
            family: FONT_ZH,
            weight: 600,
            fill: fill(d, d.palette.ink, bg, 4.5),
            extra: ' font-style="italic"',
          },
          d.titleLatin,
        ) +
        bodyBlock(d, slots, 28, FONT_ZH, undefined, undefined, flow.cursor + 24) +
        cta(d, f.x + f.w, f.y + f.h - 26, 28, d.palette.paper, "end"),
    };
  };
}
export const s10HandwritingNote = handwriting(true);
export const s11HandwritingNoteAlt = handwriting(false);

// ── S12 — side-edge-photo: ISO date above, calligraphic title, brand chop ───
export const s12SideEdgePhoto: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const st = titleStack(d, slots.bands.title, FONT_ZH_DISPLAY, 92, bg, { kicker: d.schedule });
  const f = slots.bands.footer;
  return {
    under: "",
    over:
      st.svg +
      bodyBlock(d, slots, 28, FONT_ZH, undefined, undefined, st.bottom + 28) +
      `<circle cx="${(f.x + f.w - 42).toFixed(1)}" cy="${(f.y + 40).toFixed(1)}" r="32" fill="none" stroke="${fill(d, d.palette.brand, d.palette.paper, 3)}" stroke-width="3" opacity="0.7"/>` +
      T(
        {
          x: f.x + f.w - 42,
          y: f.y + 50,
          fs: 24,
          family: FONT_ZH,
          weight: 900,
          fill: fill(d, d.palette.brand, d.palette.paper, 4.5),
          anchor: "middle",
        },
        "SG",
      ) +
      cta(d, f.x, f.y + f.h - 26, 28, d.palette.paper),
  };
};

// ── S13 — industrial-top-text: oversize CJK on a tint, letter-spaced bilingual ─
export const s13IndustrialTopText: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const t = slots.bands.title;
  const st = titleStack(d, t, FONT_ZH_SERIF, 118, bg, {
    kicker: `${d.kicker} · ${d.index}/${d.total}`,
    sub: d.titleLatin.toUpperCase(),
    subLs: 7,
  });
  const f = slots.bands.footer;
  return {
    under: `<rect x="0" y="0" width="${d.canvas.w}" height="${Math.round(st.bottom + 24)}" fill="${d.palette.brand}" opacity="0.12"/>`,
    over:
      st.svg +
      bodyBlock(d, slots, 28, FONT_ZH, undefined, undefined, st.bottom + 30) +
      cta(d, f.x, f.y + f.h - 26, 28, d.palette.paper),
  };
};

// ── S14 — dual-tone-stack: reversed type inside a graded block ──────────────
export const s14DualToneStack: StyleExample = (slots, d) => {
  const t = slots.bands.title;
  const st = titleStack(d, t, FONT_ZH_SERIF, 100, d.palette.ink, {
    kicker: `${d.kicker} · ${d.index}/${d.total}`,
  });
  const f = slots.bands.footer;
  return {
    under: `<rect x="0" y="${(t.y - 28).toFixed(1)}" width="${d.canvas.w}" height="${(st.bottom - t.y + 56).toFixed(1)}" fill="${d.palette.ink}" opacity="0.92"/>`,
    over:
      st.svg +
      bodyBlock(d, slots, 28, FONT_ZH, undefined, undefined, st.bottom + 32) +
      cta(d, f.x, f.y + f.h - 26, 28, d.palette.paper),
  };
};

/** Every style one real week used, keyed by catalog slug. */
export const STYLES: Record<string, StyleExample> = {
  "S01-cover-classic": s01CoverClassic,
  "S02-oval-frame": s02OvalFrame,
  "S03-quiet-grid": s03QuietGrid,
  "S04-color-block": s04ColorBlock,
  "S05-mega-letter-frame": s05MegaLetterFrame,
  "S06-crossing-type": s06CrossingType,
  "S07-edge-anchored": s07EdgeAnchored,
  "S08-edge-anchored-alt": s08EdgeAnchoredAlt,
  "S09-collage-strips": s09CollageStrips,
  "S10-handwriting-note": s10HandwritingNote,
  "S11-handwriting-note-alt": s11HandwritingNoteAlt,
  "S12-side-edge-photo": s12SideEdgePhoto,
  "S13-industrial-top-text": s13IndustrialTopText,
  "S14-dual-tone-stack": s14DualToneStack,
};
