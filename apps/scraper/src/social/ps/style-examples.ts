// Layer 2 — the 14 style examples one real week used, as drawing.
//
// Each receives SLOTS from a photo treatment and returns two z-layers: `under`
// (painted beneath the photos) and `over` (on top). It never decides where the
// photo goes — that is layer 1's job — and it must express itself in more than
// colour: the catalog says a slide "re-skinnable from S04 to S13 by only
// changing colour values" has not honoured its style example.
//
// The first cut of this file failed exactly that test. Two independent audits
// of a regenerated week found that "every style catalog entry collapses to one
// generic skeleton" — kicker → title → body → footer, re-skinned — with S01's
// pill rail, S03's tag columns, S04's colour block, S09's strips and S13's
// bilingual sub-line all missing. So every style here arranges the SAME data
// differently, along the features its catalog row names, and
// `ps-styles.test.ts` pins each feature and the set's structural variety.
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
  wrapByWidth,
} from "./type-helpers.js";
import {
  FONT_ZH,
  FONT_ZH_BRUSH,
  FONT_ZH_DISPLAY,
  FONT_ZH_ROUND,
  FONT_ZH_SERIF,
} from "../layouts/types.js";
import { HERO_TITLE_MIN_PX, SCHEDULE_MIN_PX, schedulePxFor } from "../render-kit.js";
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
    opacity?: number;
    extra?: string;
  },
  text: string,
): string =>
  `<text x="${opts.x.toFixed(1)}" y="${opts.y.toFixed(1)}" font-size="${opts.fs}" font-family='${opts.family}'` +
  ` font-weight="${opts.weight ?? 700}" fill="${opts.fill}"` +
  (opts.anchor === undefined ? "" : ` text-anchor="${opts.anchor}"`) +
  (opts.ls === undefined ? "" : ` letter-spacing="${opts.ls}"`) +
  (opts.opacity === undefined ? "" : ` opacity="${opts.opacity}"`) +
  (opts.extra ?? "") +
  `>${escapeXml(text)}</text>`;

const R = (x: number, y: number, w: number, h: number, fillColor: string, extra = ""): string =>
  `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${fillColor}"${extra}/>`;

const CJK_ONLY = /^[⺀-鿿　-〿＀-￯\s·]+$/;
const cjkOnly = (t: string): boolean => CJK_ONLY.test(t) && /[一-鿿]/.test(t);

/**
 * Type scale for the canvas. Instagram's 1920 canvas is a third taller than
 * RedNote's 1440 at the same width, and 28px body type that fills a 1440 body
 * band leaves a 400px void under itself on 1920 — 22 of 27 remaining C-axis
 * failures in one regenerated week were exactly that, all on Instagram.
 * Capped so body type stays under the 40px body/display line the gate draws.
 */
const scale = (d: SlideData): number => Math.min(1.25, d.canvas.h / 1440);
const bodyPx = (d: SlideData): number => Math.round(28 * scale(d));
const ctaPx = (d: SlideData): number => Math.round(28 * scale(d));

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
 * The footer's ground, and the scrim that makes it one.
 *
 * A bleed treatment (P02, P07) puts the footer band on the photo; the CTA
 * drawn in ink over a dark poster was unreadable on two audited slides. When
 * the footer sits on a photo the style lays an ink scrim across the band and
 * sets its footer type against ink; otherwise the ground is paper.
 */
const footerBg = (slots: Slots, d: SlideData): string =>
  slots.footerOverPhoto ? d.palette.ink : d.palette.paper;
function scrim(slots: Slots, d: SlideData): string {
  if (!slots.footerOverPhoto) return "";
  const f = slots.bands.footer;
  // 0.86, not 0.72: at 0.72 a poster's own bottom banner still read through
  // under the CTA on one audited slide.
  return R(0, f.y - 24, d.canvas.w, d.canvas.h - f.y + 24, d.palette.ink, ' opacity="0.86"');
}

/**
 * The Latin title, when it is a second language — and nothing when it is
 * the title again. On Instagram `titleZh` and `titleLatin` are one string,
 * and six styles printed the headline twice (S01's bracket, S07/S08's slogan,
 * S09's tag, S10/S11's italic line, S12's bracket, S13's sub-line).
 */
const latinEcho = (d: SlideData): string | null =>
  d.titleLatin.trim().toLowerCase() === d.titleZh.trim().toLowerCase() ? null : d.titleLatin;

/**
 * As many of `items` as fit `maxW` in a row at `fs`, whole — a string is
 * never cut. Shrinks to the 20px floor before giving an item up.
 */
function fitRow(
  items: readonly string[],
  maxW: number,
  fs: number,
  opts: { family: string; weight: number; ls?: number; gap: number },
): { items: string[]; fs: number } {
  const width = (t: string, f: number): number =>
    measureTextExact(t, f, {
      family: opts.family,
      weight: opts.weight,
      letterSpacing: opts.ls ?? 0,
    });
  for (let f = fs; f >= 20; f -= 2) {
    const out: string[] = [];
    let used = 0;
    for (const it of items) {
      const w = width(it, f) + (out.length > 0 ? opts.gap : 0);
      if (used + w > maxW) break;
      out.push(it);
      used += w;
    }
    if (out.length === items.length) return { items: out, fs: f };
    if (f - 2 < 20) return { items: out, fs: f };
  }
  return { items: [], fs };
}

/** `〔 text 〕` — the bracket slogan S01, S07/S08 and S12 all carry. */
const bracket = (text: string): string => `〔 ${text} 〕`;

/**
 * One line that MUST fit `maxW`: tighten the letter-spacing, then the size,
 * then cut with an ellipsis. S13's letter-spaced bilingual sub-line clipped
 * mid-word at the right edge ("…FESTIV", "…AND") on two audited slides
 * because it was drawn at a constant size and spacing.
 */
function fitLine(
  text: string,
  maxW: number,
  fs: number,
  opts: { family: string; weight: number; ls?: number; minFs?: number },
): { text: string; fs: number; ls: number } {
  // 20px is the gate's readability floor; nothing may shrink under it.
  const minFs = Math.max(20, opts.minFs ?? 20);
  let ls = opts.ls ?? 0;
  const width = (t: string, f: number, l: number): number =>
    measureTextExact(t, f, { family: opts.family, weight: opts.weight, letterSpacing: l });
  while (ls > 0 && width(text, fs, ls) > maxW) ls -= 1;
  while (fs > minFs && width(text, fs, ls) > maxW) fs -= 1;
  let t = text;
  while (t.length > 4 && width(t + "…", fs, ls) > maxW) t = t.slice(0, -1).trimEnd();
  return { text: t === text ? text : t + "…", fs, ls };
}

interface BodyOpts {
  anchor?: string;
  x?: number;
  notBefore?: number;
  /**
   * Where the content above the band actually ends (the title's last row).
   * The gap between it and the band top is part of the void the gate
   * measures above the block, and the split accounts for it.
   */
  after?: number;
  align?: "top" | "center";
  /** Override the rows; styles that place the schedule or bullets elsewhere. */
  rows?: string[];
  /** Background the rows sit on, when it is not the band's default. */
  bg?: string;
  /** Receives every row's baseline, for a style that draws rules under them. */
  out?: { baselines: number[] };
}

/**
 * The body rows, CENTRED in their band.
 *
 * The band is a fixed region and the row count is data — two bullets or four.
 * Starting at the band's top left the difference open at the bottom, which the
 * gate rejects as a band over `H/6`; centring splits it into two halves that
 * each clear the ceiling, and it is what P10's own rule asks for ("equal
 * margins above and below"). Shared arithmetic, not shared form: each style
 * still chooses the type, the alignment, which rows, and what sits around them.
 */
export function bodyBlock(
  d: SlideData,
  slots: Slots,
  fsInput: number,
  family: string,
  o: BodyOpts = {},
): string {
  const rows = [...(o.rows ?? metaRows(d))];
  const b = slots.bands.body;
  const bg = o.bg ?? (slots.overPhoto ? d.palette.ink : d.palette.paper);
  const isSchedule = rows[0] === d.schedule;
  const firstBullet = o.rows === undefined ? 2 : 0;
  const rowPx = (i: number, n: number): number => (i === 0 && isSchedule ? schedulePxFor(n) : n);
  const weightOf = (i: number): number => (i === 0 && isSchedule ? 800 : 600);
  const label = (r: string, i: number): string =>
    i >= firstBullet && d.bullets.includes(r) ? `· ${r}` : r;
  // The gate measures leading against the LARGER of two neighbouring rows, so
  // the step from a 40px schedule to a smaller body row must be sized on 40:
  // `Flow.row` advances by the current row's stride, which left the venue row
  // 1.30x under a grown schedule.
  const schedGap = (n: number): number =>
    isSchedule && rows.length > 1 ? Math.max(0, 0.84 * (rowPx(0, n) - n)) : 0;
  // Rows WRAP to the band. An English venue runs long — "Singapore Chinese
  // Cultural Centre Auditorium · From $28" is ~1000px at 35px — and P11's
  // type column is 240px wide; a row that overran its band was invisible to
  // every axis but the reader's.
  const linesOf = (n: number): string[][] =>
    rows.map((r, i) => wrapByWidth(label(r, i), rowPx(i, n), b.w, { family, weight: weightOf(i) }));
  let leading = 1.45;
  const heightAt = (n: number, l = leading): number =>
    linesOf(n).reduce((sum, ls, i) => sum + lineGap(rowPx(i, n), l) * ls.length, 0) + schedGap(n);

  // **Shrink to fit, never overflow.** The band's height is fixed, the row
  // count is data, and `notBefore` can push the block down when the title ran
  // long — so the three can add up to more than the band holds. Starting
  // anyway is what put a body row 213x29px into the footer on 19 of the 210
  // combinations. Scale the type down instead, floored at the readability
  // minimum the gate enforces.
  const top = o.notBefore === undefined ? b.y : Math.max(o.notBefore, b.y);
  const available = b.y + b.h - top;
  let size = fsInput;
  while (size > 20 && heightAt(size) > available) size -= 1;
  // At the floor and still too tall: the treatment's band, the title's
  // overrun and the style's own reserve have left less room than the rows
  // need. The bullets are colour; the schedule and venue·price rows are the
  // facts, so drop from the end and never below those two. Whatever still
  // does not fit is the style's to answer for, and the gate will say so.
  const keep = o.rows === undefined ? 2 : 1;
  while (rows.length > keep && heightAt(size) > available) rows.pop();
  // The other direction: a band far taller than its rows — a no-photo slide,
  // P11's column — grows the type toward the body line rather than leaving
  // the rows small in a void: 40 on RedNote, 50 on Instagram, whose 1920
  // canvas is read at the same phone width. Type carries a slide the photo
  // cannot.
  const grow = Math.min(Math.round(40 * scale(d)), Math.round(fsInput * 1.45));
  // Grow toward a slack the split below CAN hold — 120 above plus the footer-
  // aware allowance below. Growing only to a fixed 200px of slack guaranteed
  // a remainder the two bounds could not share.
  const target = 120 + belowMax(d) - 40;
  while (size < grow && heightAt(size + 1) <= available - target) size += 1;
  // Still a tall band: open the leading, to 1.9 at most — a spaced list is an
  // editorial choice; a small island in a void is not.
  while (leading < 2.1 && heightAt(size, leading + 0.05) <= available - target) leading += 0.05;
  leading = Math.round(leading * 100) / 100;

  const slack = Math.max(0, available - heightAt(size));
  // The gap under the title counts only when the title band ABUTS the body
  // band; when the photo lies between them (P08's strip, P10's centre) it
  // is the photo, not a void, that fills the distance.
  const tb = slots.bands.title;
  const abuts = tb.y + tb.h >= b.y - 60;
  const gapAbove = o.after === undefined || !abuts ? 0 : Math.max(0, top - o.after);
  const above = o.align === "top" ? 0 : splitSlack(d, slack, gapAbove);
  const flow = new Flow({ ...b, y: top + above });
  const x = o.x ?? (o.anchor === "middle" ? b.x + b.w / 2 : o.anchor === "end" ? b.x + b.w : b.x);
  const wrapped = linesOf(size);
  return rows
    .map((_, i) => {
      const rowFs = rowPx(i, size);
      const out = wrapped[i]
        .map((line) =>
          (() => {
            const y = flow.row(rowFs, leading);
            o.out?.baselines.push(y);
            return T(
              {
                x,
                y,
                fs: rowFs,
                family,
                weight: weightOf(i),
                fill: fill(d, d.palette.ink, bg, 4.5),
                anchor: o.anchor,
              },
              line,
            );
          })(),
        )
        .join("");
      if (i === 0) flow.gap(schedGap(size));
      return out;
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
  startPxIn: number,
  bg: string,
  opts: {
    kicker?: string;
    kickerFs?: number;
    sub?: string;
    subLs?: number;
    anchor?: string;
    weight?: number;
    align?: "top" | "center" | "bottom";
    leading?: number;
    fill?: string;
    text?: string;
  } = {},
): {
  svg: string;
  bottom: number;
  top: number;
  fontSize: number;
  lines: string[];
  /** Each title row's baseline. */
  rows: number[];
} {
  let startPx = startPxIn;
  const weight = opts.weight ?? 900;
  const leading = opts.leading ?? 1.38;
  const text = opts.text ?? d.titleZh;
  // A poster carries its own headline; ours steps down so the two do not
  // read as one title stamped twice.
  if (d.poster === true) startPx = Math.round(startPx * 0.85);
  const kickerFs = opts.kickerFs ?? 26;
  const x =
    opts.anchor === "middle"
      ? band.x + band.w / 2
      : opts.anchor === "end"
        ? band.x + band.w
        : band.x;

  // Where in the band the block sits is the STYLE's call, and it matters to the
  // gate: S03 keeps its title small on purpose ("chrome should disappear"), so
  // anchored to the band's top it left 245-315px of nothing between the title
  // and the photo. A small block belongs next to what follows it.
  //
  // Fit to the band's HEIGHT as well as its width. A long title wrapped to
  // four rows at 112px ran 500px past a 300px band, and the body that flowed
  // from its bottom landed on the tag row. Shrink by steps to the hero floor;
  // past that the treatment gave the style too short a band, and the gate
  // reports the overrun.
  // The sub-line WRAPS to two rows at most; it used to end in an ellipsis,
  // which four audits counted as a cut word.
  const subLines = (pr: { fontSize: number }): { fs: number; lines: string[] } => {
    if (opts.sub === undefined) return { fs: 0, lines: [] };
    let fs = Math.max(22, Math.round(pr.fontSize * 0.23));
    let lines = wrapByWidth(opts.sub, fs, band.w, {
      family: FONT_ZH,
      weight: 700,
      letterSpacing: opts.subLs ?? 0,
    });
    if (lines.length > 2) {
      fs = 20;
      lines = wrapByWidth(opts.sub, fs, band.w, {
        family: FONT_ZH,
        weight: 700,
        letterSpacing: opts.subLs ?? 0,
      });
    }
    return { fs, lines: lines.slice(0, 2) };
  };
  const heightOf = (pr: { fontSize: number; lines: string[] }): number => {
    const sl = subLines(pr);
    return (
      (opts.kicker === undefined ? 0 : lineGap(kickerFs, 1.7)) +
      lineGap(pr.fontSize, leading) * pr.lines.length +
      (sl.lines.length === 0 ? 0 : lineGap(sl.fs, 1.5) * sl.lines.length + 12)
    );
  };
  const probe = fitTitle(text, band.w, { family, weight }, startPx, (pr) => heightOf(pr) <= band.h);
  const blockH = heightOf(probe);
  const slack = Math.max(0, band.h - blockH);
  // A bottom-aligned block in a tall band opens the band's head as a void;
  // cap what it may leave above itself under the C-axis ceiling.
  // A top-aligned block in a band with more than three quarters of the
  // C-axis ceiling to spare centres itself: the treatment moved the photo
  // down for a short body, and the void that would open under the title is
  // the same void, relocated.
  const ceiling = d.canvas.h / 6;
  const offset =
    opts.align === "bottom"
      ? Math.min(slack, 150)
      : opts.align === "center" || (opts.align === undefined && slack > ceiling * 0.75)
        ? slack / 2
        : 0;
  const flow = new Flow({ ...band, y: band.y + offset });
  const top = flow.cursor;
  let svg = "";
  if (opts.kicker !== undefined) {
    svg += T(
      {
        x,
        y: flow.row(kickerFs, 1.7),
        fs: kickerFs,
        family: FONT_ZH,
        weight: 900,
        fill: fill(d, d.palette.brand, bg, 4.5),
        ls: 6,
        anchor: opts.anchor,
      },
      opts.kicker,
    );
  }
  const rows = flow.block(probe, leading);
  svg += probe.lines
    .map((l, i) =>
      T(
        {
          x,
          y: rows[i],
          fs: probe.fontSize,
          family,
          weight,
          fill: opts.fill ?? fill(d, d.palette.ink, bg),
          anchor: opts.anchor,
        },
        l,
      ),
    )
    .join("");
  if (opts.sub !== undefined) {
    const sl = subLines(probe);
    flow.gap(12);
    for (const line of sl.lines) {
      svg += T(
        {
          x,
          y: flow.row(sl.fs, 1.5),
          fs: sl.fs,
          family: FONT_ZH,
          weight: 700,
          fill: fill(d, d.palette.brand, bg, 4.5),
          ls: opts.subLs,
          anchor: opts.anchor,
        },
        line,
      );
    }
  }
  return { svg, bottom: flow.cursor, top, fontSize: probe.fontSize, lines: probe.lines, rows };
}

/**
 * The largest type that holds the title in up to three lines within `fits`.
 *
 * `measureBlock` shrinks the title until it fits ONE line, so a Latin title
 * lands at 80px where a CJK one lands at 130 — and on Instagram's 1920 canvas
 * that left a 400px void under every English title. A title is display type:
 * wrap it large first, and only when even three lines at the hero floor will
 * not fit fall back to the single-line shrink.
 */
function fitTitle(
  text: string,
  width: number,
  opts: { family: string; weight: number },
  startPx: number,
  fits: (pr: { fontSize: number; lines: string[] }) => boolean,
): { fontSize: number; lines: string[]; baselines: number[]; bottom: number } {
  const oneLine = measureBlock(text, width, opts, startPx);
  if (oneLine.fontSize >= startPx * 0.8 && fits(oneLine)) return oneLine;
  for (let px = startPx; px >= HERO_TITLE_MIN_PX; px -= 4) {
    const lines = wrapByWidth(text, px, width, opts);
    const pr = { fontSize: px, lines, baselines: [], bottom: 0 };
    if (lines.length <= 3 && lines.every((l) => measureTextExact(l, px, opts) <= width) && fits(pr))
      return pr;
  }
  let probe = oneLine;
  for (let px = probe.fontSize - 4; !fits(probe) && px >= HERO_TITLE_MIN_PX; px -= 4) {
    probe = measureBlock(text, width, opts, px);
  }
  return probe;
}

/**
 * How much of a block's slack goes ABOVE it.
 *
 * Centre, but never open more than 120px between what came before and the
 * block (a centred block under a centred title merged two half-gaps into one
 * 372px void), and never leave more than the C-axis ceiling (H/6) minus the
 * footer's own inner gap open BELOW it — the void the gate measures runs from
 * the last row to the CTA's cap height, not to the footer band's edge. When
 * both bounds cannot hold, the band is taller than its content can fill and
 * the gate says so; the answer is more content or larger type.
 */
// 64 (80 on 1920), not "the ceiling minus the footer": the gate measures the
// void to the CTA's cap height and read 231-244px under S13 on Instagram at
// the old allowance — legal, and still the emptiest region on the slide.
const belowMax = (d: SlideData): number => Math.round(64 * scale(d));
function splitSlack(d: SlideData, slack: number, gapAbove = 0): number {
  // Up to 120 above and `belowMax` below; whatever neither bound can take
  // is shared evenly, so one side never carries the whole excess.
  const base = Math.min(slack / 2, 120);
  const rest = Math.max(0, slack - base - belowMax(d));
  const pref = Math.max(0, base + rest / 2);
  // Neither side may open a void the gate rejects. The gate's ceiling is
  // H/6; the void it measures runs a little past the block on both sides
  // (the title's descent above, the footer's inner gap below), so each side
  // is held 60px under it. When the two bounds cross, the band is taller
  // than its rows can fill, and an even split is the least bad answer —
  // S01 on P07 opened 242px under the title with the whole excess above.
  const lim = d.canvas.h / 6 - 60;
  const hi = Math.max(0, lim - gapAbove);
  const lo = Math.max(0, slack - lim);
  return lo <= hi ? Math.min(Math.max(pref, lo), hi) : Math.max(0, (slack - gapAbove) / 2);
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

/** A body band whose floor is `bottom`, for styles that own the lower canvas. */
function bodyUntil(slots: Slots, bottom: number): Slots {
  const b = slots.bands.body;
  return {
    ...slots,
    bands: { ...slots.bands, body: { ...b, h: Math.max(80, Math.min(b.h, bottom - b.y)) } },
  };
}

/**
 * A footer CTA pair: bracket slogan above, CTA below, and the block's TOP so
 * the caller can stop its body above it. The slogan wraps to two rows at a
 * smaller size rather than ending in an ellipsis; if even that is too much,
 * the theme name stands in for it.
 */
function bracketFooter(
  d: SlideData,
  slots: Slots,
  slogan: string | null,
  bg: string,
  rightReserve = 0,
): { svg: string; top: number } {
  const f = slots.bands.footer;
  const ctaFs = ctaPx(d);
  const ctaY = f.y + f.h - Math.round(26 * scale(d));
  if (slogan === null) return { svg: cta(d, f.x, ctaY, ctaFs, bg), top: ctaY - ctaFs * 0.85 };
  const maxW = f.w - rightReserve;
  let fs = Math.round(26 * scale(d));
  const wrap = (text: string, px: number): string[] =>
    wrapByWidth(bracket(text), px, maxW, { family: FONT_ZH, weight: 900 });
  let lines = wrap(slogan, fs);
  if (lines.length > 1) {
    fs = Math.max(20, Math.round(22 * scale(d)));
    lines = wrap(slogan, fs);
  }
  if (lines.length > 2) lines = wrap(d.kicker, fs);
  const stride = lineGap(fs, 1.45);
  const block = stride * lines.length + lineGap(ctaFs, 1.45);
  // Anchor the block to the footer's bottom edge; a two-row slogan climbs
  // above the band, and the caller's body stops above `top`.
  const first = ctaY - lineGap(ctaFs, 1.45) - stride * (lines.length - 1);
  const svg =
    lines
      .map((l, i) =>
        T(
          {
            x: f.x,
            y: first + i * stride,
            fs,
            family: FONT_ZH,
            weight: 900,
            fill: fill(d, d.palette.brand, bg, 4.5),
          },
          l,
        ),
      )
      .join("") + cta(d, f.x, ctaY, ctaFs, bg);
  return { svg, top: ctaY - block };
}

// ── S01 — cover-classic: densest typographic system ─────────────────────────
// Left pill-tag rail, right vertical CJK mark under an index badge, bottom
// bracket slogan, white pills with a thin ink stroke. Every quadrant loaded.
export const s01CoverClassic: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const t = slots.bands.title;
  const b = slots.bands.body;
  const k = scale(d);
  // The mark is four CJK characters or nothing — the theme name when it is
  // CJK, else the title's first four. A Latin post gets no mark: vertical
  // Latin spells one letter per row and is illegible.
  const cjk = [...(cjkOnly(d.kicker) ? d.kicker : d.titleZh)].filter((c) =>
    /[\u4E00-\u9FFF]/.test(c),
  );
  const mark = cjk.slice(0, 4).join("");
  const hasMark = mark.length >= 2;
  // The index lives in a badge at the band's top right — S01's own device,
  // not the small top-left kicker four other styles used to share.
  const badgeFs = Math.round(24 * k);
  const badgeText = hasMark ? String(d.index) : `${d.index}/${d.total}`;
  const badgeW = Math.max(
    Math.round(52 * k),
    measureTextExact(badgeText, badgeFs, { family: FONT_ZH, weight: 900 }) + 28,
  );
  const badgeH = Math.round(52 * k);
  const col = Math.max(badgeW, hasMark ? 104 : 0);
  const titleBand = { ...t, w: t.w - col - 20 };
  const st = titleStack(d, titleBand, FONT_ZH_SERIF, Math.round(104 * k), bg);
  const badgeX = t.x + t.w - col / 2;
  const badge =
    R(
      badgeX - badgeW / 2,
      t.y,
      badgeW,
      badgeH,
      d.palette.paper,
      ` stroke="${fill(d, d.palette.ink, d.palette.paper)}" stroke-width="2"`,
    ) +
    T(
      {
        x: badgeX,
        y: t.y + badgeH / 2 + badgeFs * 0.36,
        fs: badgeFs,
        family: FONT_ZH,
        weight: 900,
        fill: fill(d, d.palette.ink, d.palette.paper, 4.5),
        anchor: "middle",
      },
      badgeText,
    );
  const markTop = t.y + badgeH + 44;
  const markFs = hasMark
    ? Math.max(40, Math.min(72, Math.floor((t.h - badgeH - 64) / mark.length / 1.12)))
    : 0;
  const markSvg = hasMark
    ? `<line x1="${(t.x + t.w - col - 10).toFixed(1)}" y1="${markTop.toFixed(1)}" x2="${(t.x + t.w - col - 10).toFixed(1)}" y2="${(markTop + markFs * mark.length * 1.12 + 8).toFixed(1)}" stroke="${fill(d, d.palette.brand, bg, 3)}" stroke-width="2" stroke-opacity="0.6"/>` +
      T(
        {
          x: badgeX,
          y: markTop,
          fs: markFs,
          family: FONT_ZH_SERIF,
          weight: 900,
          fill: fill(d, d.palette.brand, bg, 3),
          extra: ' writing-mode="tb" letter-spacing="6"',
        },
        mark,
      )
    : "";

  // The footer first: its bracket may climb, and the body stops above it.
  const footer = bracketFooter(d, slots, latinEcho(d) ?? d.kicker, footerBg(slots, d));
  const bodySlots = bodyUntil(slots, footer.top - 24);
  const bb = bodySlots.bands.body;

  // Pills stack down the LEFT of the body band as a rail; the facts sit to
  // their right. White fill, thin ink stroke. A pill holds its WHOLE bullet:
  // it shrinks to the 20px floor, and a bullet that still will not fit half
  // the band becomes a fact row instead of a cut word.
  const pillMaxW = bb.w * 0.5;
  const pillH = Math.round(24 * k * 1.9);
  const wanted =
    bb.h > 400 ? Math.max(1, Math.min(3, d.bullets.length) - 1) : Math.min(3, d.bullets.length);
  const pills: Array<{ text: string; fs: number; w: number }> = [];
  const rows: string[] = [];
  d.bullets.slice(0, 3).forEach((x, i) => {
    let fs = Math.round(24 * k);
    let w = measureTextExact(x, fs, { family: FONT_ZH, weight: 700 }) + 36;
    while (w > pillMaxW && fs > 20) {
      fs -= 1;
      w = measureTextExact(x, fs, { family: FONT_ZH, weight: 700 }) + 36;
    }
    if (i < wanted && w <= pillMaxW) pills.push({ text: x, fs, w });
    else rows.push(x);
  });
  const railW = pills.length > 0 ? Math.max(...pills.map((p) => p.w)) : 0;
  const bodyTop = Math.max(bb.y, st.bottom + 24);
  const pillsH = pills.length * (pillH + 10);
  const pillTop = bodyTop + splitSlack(d, Math.max(0, bb.y + bb.h - bodyTop - pillsH));
  const pillSvg = pills
    .map((p, i) => {
      const y = pillTop + i * (pillH + 10);
      return (
        R(
          bb.x,
          y,
          p.w,
          pillH,
          d.palette.paper,
          ` rx="${pillH / 2}" stroke="${d.palette.ink}" stroke-width="2"`,
        ) +
        T(
          {
            x: bb.x + p.w / 2,
            y: y + pillH / 2 + p.fs * 0.36,
            fs: p.fs,
            family: FONT_ZH,
            fill: fill(d, d.palette.ink, d.palette.paper, 4.5),
            anchor: "middle",
          },
          p.text,
        )
      );
    })
    .join("");
  const factsSlots: Slots = {
    ...bodySlots,
    bands: {
      ...bodySlots.bands,
      body: {
        ...bb,
        x: bb.x + (railW > 0 ? railW + 28 : 0),
        w: bb.w - (railW > 0 ? railW + 28 : 0),
      },
    },
  };
  return {
    under: "",
    over:
      scrim(slots, d) +
      st.svg +
      badge +
      markSvg +
      pillSvg +
      bodyBlock(d, factsSlots, bodyPx(d), FONT_ZH, {
        rows: [d.schedule, metaRows(d)[1], ...rows],
        notBefore: bodyTop,
        after: st.bottom,
      }) +
      footer.svg,
  };
};

// ── S02 — oval-frame: an oval around rounded type, paired labels, a ribbon ──
export const s02OvalFrame: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const t = slots.bands.title;
  const f = slots.bands.footer;
  const k = scale(d);
  // Right rail: paired CJK / EN label groups, `都市 / URBANUTOPIA`.
  // The rail needs a wide band: P02's tall variant hands over ~400px, and a
  // 64px oval column set the title one letter per row.
  const hasRail = t.w >= 700;
  const railW = hasRail ? 236 : 0;
  const railX = t.x + t.w;
  const labelFs = Math.round(26 * k);
  const latinFs = Math.max(20, Math.round(20 * k));
  const echo = latinEcho(d);
  const latinLines = wrapByWidth((echo ?? "").toUpperCase(), latinFs, Math.max(railW, 1), {
    family: FONT_ZH,
    weight: 700,
    letterSpacing: 2,
  }).slice(0, 2);
  const railFlow = new Flow({ x: railX, y: t.y + 12, w: railW, h: t.h });
  const rail =
    T(
      {
        x: railX,
        y: railFlow.row(labelFs, 1.4),
        fs: labelFs,
        family: FONT_ZH_ROUND,
        weight: 800,
        fill: fill(d, d.palette.brand, bg, 4.5),
        anchor: "end",
      },
      d.kicker,
    ) +
    // The gate measures the step against the larger row.
    (railFlow.gap(0.84 * (labelFs - latinFs)), "") +
    latinLines
      .map((l) =>
        T(
          {
            x: railX,
            y: railFlow.row(latinFs, 1.5),
            fs: latinFs,
            family: FONT_ZH,
            fill: fill(d, d.palette.ink, bg, 4.5),
            anchor: "end",
            ls: 2,
          },
          l,
        ),
      )
      .join("") +
    `<line x1="${(railX - 60).toFixed(1)}" y1="${(railFlow.cursor + 10).toFixed(1)}" x2="${railX.toFixed(1)}" y2="${(railFlow.cursor + 10).toFixed(1)}" stroke="${fill(d, d.palette.brand, bg, 3)}" stroke-width="2"/>` +
    (() => {
      railFlow.gap(26);
      const idx = `${d.index}/${d.total}`;
      return T(
        {
          x: railX,
          y: railFlow.row(labelFs, 1.4),
          fs: labelFs,
          family: FONT_ZH_ROUND,
          weight: 800,
          fill: fill(d, d.palette.ink, bg, 4.5),
          anchor: "end",
        },
        idx,
      );
    })();
  // The oval: the title sits inside an ellipse, so it is set narrower than the
  // band and centred, and the ellipse is drawn round the measured block.
  // 40px of headroom and 36 below: the frame's arc rises above the first
  // row and falls under the last, and a title set to the band's edges left
  // it nowhere to go but off the canvas above and into the photo below.
  const inner = hasRail
    ? { x: t.x + 40, y: t.y + 40, w: t.w - railW - 100, h: t.h - 76 }
    : { x: t.x + 20, y: t.y + 40, w: t.w - 40, h: t.h - 76 };
  // Top-aligned — S02's own height among the styles — unless that leaves a
  // void under the title the gate rejects (Instagram's 734px band on P10
  // left 388px; P08's strip on RedNote 362px). Then the stack drops to the
  // lower third of its slack: the rail breaks the space above it, and what
  // remains below clears the ceiling.
  const stackOpts = { anchor: "middle", align: "top" as const, weight: 800, leading: 1.3 };
  let st = titleStack(d, inner, FONT_ZH_ROUND, Math.round(92 * k), bg, stackOpts);
  const slack = inner.y + inner.h - st.bottom;
  if (slack > d.canvas.h / 6 - 60) {
    const shift = Math.round(slack * 0.6);
    st = titleStack(
      d,
      { ...inner, y: inner.y + shift, h: inner.h - shift },
      FONT_ZH_ROUND,
      Math.round(92 * k),
      bg,
      stackOpts,
    );
  }
  const cx = inner.x + inner.w / 2;
  const cy = (st.top + st.bottom) / 2;
  // An ellipse narrows toward its top and bottom, so it is sized to hold
  // every row's CORNERS, not the widest row at the centre: for a row whose
  // corner sits dy from the centre, the half-width the ellipse has there is
  // rx·√(1 − (dy/ry)²). Sized to the widest row alone, a five-row Instagram
  // title ran its first and last rows through the stroke.
  const rxFor = (ry: number): number =>
    Math.max(
      ...st.lines.map((l, i) => {
        // The row's INK, not its layout box: cap height 0.8em above the
        // baseline, 0.12em of descent below, a 0.1em side bearing each end.
        const hw =
          measureTextExact(l, st.fontSize, { family: FONT_ZH_ROUND, weight: 800 }) / 2 -
          st.fontSize * 0.1;
        const corners = [st.rows[i] - st.fontSize * 0.8, st.rows[i] + st.fontSize * 0.12];
        return Math.max(
          ...corners.map((y) => hw / Math.sqrt(Math.max(0.05, 1 - ((y - cy) / ry) ** 2))),
        );
      }),
    ) + 24;
  // …and never wider than the title's own region, or it would run off the
  // canvas and through the rail. When the flat ellipse is too wide it grows
  // TALLER first (a rounder oval round one row); a stack too tall for any
  // ellipse of that width is framed by a stadium of the same height — the
  // same stroke, rounded ends, every row inside it.
  const rightLimit = hasRail ? railX - railW - 16 : t.x + t.w + 24;
  const rxMax = Math.min(cx - 24, rightLimit - cx);
  // The frame's foot stays above the photo: its arc was 4–26px into the
  // picture on two audited slides.
  const footLimit = t.y + t.h - 8;
  const half = (st.bottom - st.top) / 2;
  const ryBase = Math.max(half + 8, Math.min(half + 30, footLimit - cy));
  let ry = ryBase;
  let rx = rxFor(ry);
  while (rx > rxMax && ry < ryBase * 1.8 && cy - ry > t.y - 40 && cy + ry < footLimit - 6) {
    ry += 6;
    rx = rxFor(ry);
  }
  const stroke = `fill="none" stroke="${fill(d, d.palette.brand, bg, 3)}" stroke-width="3"`;
  const oval =
    rx <= rxMax
      ? `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" ${stroke}/>`
      : `<rect x="${(cx - rxMax).toFixed(1)}" y="${(cy - ryBase).toFixed(1)}" width="${(rxMax * 2).toFixed(1)}" height="${(ryBase * 2).toFixed(1)}" rx="${(Math.min(rxMax, ryBase) / 2).toFixed(1)}" ${stroke}/>`;
  const frameBottom = rx <= rxMax ? cy + ry : cy + ryBase;
  // The ribbon: a solid brand band with the CTA reversed inside it.
  const ribbonH = Math.max(f.h, Math.round(84 * k));
  const ribbonY = d.canvas.h - ribbonH;
  // The ribbon is painted AFTER the footer scrim: under it, the scrim
  // covered the brand ground and the CTA chosen for that ground was ink on
  // ink over P02's photo.
  return {
    under: "",
    over:
      scrim(slots, d) +
      R(0, ribbonY, d.canvas.w, ribbonH, d.palette.brand) +
      oval +
      st.svg +
      (hasRail ? rail : "") +
      bodyBlock(d, bodyUntil(slots, ribbonY - 24), bodyPx(d), FONT_ZH_ROUND, {
        notBefore: Math.max(st.bottom + 40, frameBottom + 24),
      }) +
      cta(
        d,
        d.canvas.w / 2,
        ribbonY + ribbonH / 2 + ctaPx(d) * 0.36,
        ctaPx(d),
        d.palette.brand,
        "middle",
      ),
  };
};

// ── S03 — quiet-grid: small title, chrome disappears, four-column tags ───────
export const s03QuietGrid: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const t = slots.bands.title;
  const f = slots.bands.footer;
  const k = scale(d);
  const cx = t.x + t.w / 2;
  // Small on purpose, and set against what follows it rather than the band's top.
  // The kicker pins the band's head so the small title can sit centred in
  // what remains: bottom-aligned it left the whole head of a tall band empty.
  const kickerFs = 22;
  const kicker = T(
    {
      x: cx,
      y: t.y + kickerFs * 0.84,
      fs: kickerFs,
      family: FONT_ZH,
      weight: 900,
      fill: fill(d, d.palette.brand, bg, 4.5),
      ls: 6,
      anchor: "middle",
    },
    `${d.kicker} · ${d.index}/${d.total}`,
  );
  const st = titleStack(
    d,
    { ...t, y: t.y + kickerFs * 2.2, h: t.h - kickerFs * 2.2 },
    FONT_ZH,
    78,
    bg,
    { anchor: "middle", align: "center", weight: 800 },
  );
  // Four columns of tags along the bottom, divided by hairlines. The bullets
  // ARE the tags; a short event pads with venue and price.
  // A tall body band (P08, P09) takes the first bullet as a body row, so the
  // rows do not sit as a small island between the photo and the tag row.
  // One bullet past 420px of band, two past 600 (Instagram's bands).
  const bodyBullets = d.bullets.slice(
    0,
    slots.bands.body.h > 600 ? 2 : slots.bands.body.h > 420 ? 1 : 0,
  );
  const pool = [...d.bullets.slice(bodyBullets.length), d.venue, d.price].filter(
    (x, i, a) => x && a.indexOf(x) === i,
  );
  // As many whole tags as fit in equal columns at ≥20px — a column never
  // ends in an ellipsis. Try four columns, then three, then two.
  let tags: string[] = [];
  let tagFs = Math.round(22 * k);
  const fitsCol = (x: string, fs: number, colW: number): boolean =>
    measureTextExact(x, fs, { family: FONT_ZH, weight: 700 }) <= colW - 28;
  for (const n of [4, 3, 2]) {
    const candidates = pool.slice(0, n);
    if (candidates.length < n) continue;
    let fs = Math.round(22 * k);
    while (fs > 20 && !candidates.every((x) => fitsCol(x, fs, f.w / n))) fs -= 1;
    if (candidates.every((x) => fitsCol(x, fs, f.w / n))) {
      tags = candidates;
      tagFs = fs;
      break;
    }
  }
  if (tags.length === 0)
    tags = pool
      .slice(0, 1)
      .filter((x) => measureTextExact(x, 20, { family: FONT_ZH, weight: 700 }) <= f.w - 28);
  const cols = Math.max(1, tags.length);
  const colW = f.w / cols;
  // Two rows need ~110px of footer. P02 hands over less, so the tag row then
  // sits just above the footer band and the body stops above IT.
  const twoRows = f.h >= Math.round(110 * k);
  // Above the footer band the row must also clear the SCRIM a bleed lays
  // from 24px above the band — ink on that scrim is invisible.
  const rowY = twoRows ? f.y + Math.round(tagFs * 1.6) : f.y - 24 - Math.round(tagFs * 0.5);
  const bodySlots = twoRows ? slots : bodyUntil(slots, rowY - tagFs * 1.6);
  const tagSvg = tags
    .map((x, i) => {
      const line = { text: x, fs: tagFs };
      const divider =
        i === 0
          ? ""
          : `<line x1="${(f.x + i * colW).toFixed(1)}" y1="${(rowY - tagFs * 1.1).toFixed(1)}" x2="${(f.x + i * colW).toFixed(1)}" y2="${(rowY + tagFs * 0.4).toFixed(1)}" stroke="${fill(d, d.palette.ink, twoRows ? footerBg(slots, d) : bg, 3)}" stroke-opacity="0.35" stroke-width="1.5"/>`;
      return (
        divider +
        T(
          {
            x: f.x + i * colW + colW / 2,
            y: rowY,
            fs: line.fs,
            family: FONT_ZH,
            fill: fill(d, d.palette.ink, twoRows ? footerBg(slots, d) : bg, 4.5),
            anchor: "middle",
          },
          line.text,
        )
      );
    })
    .join("");
  const ruleY = rowY - tagFs * 1.5;
  const rule = `<line x1="${f.x.toFixed(1)}" y1="${ruleY.toFixed(1)}" x2="${(f.x + f.w).toFixed(1)}" y2="${ruleY.toFixed(1)}" stroke="${fill(d, d.palette.ink, twoRows ? footerBg(slots, d) : bg, 3)}" stroke-opacity="0.35" stroke-width="1.5"/>`;
  return {
    under: "",
    over:
      scrim(slots, d) +
      kicker +
      st.svg +
      bodyBlock(d, bodySlots, bodyPx(d), FONT_ZH, {
        anchor: "middle",
        notBefore: st.bottom + 28,
        rows: [d.schedule, metaRows(d)[1], ...bodyBullets],
      }) +
      rule +
      tagSvg +
      cta(d, cx, f.y + f.h - Math.round(22 * k), ctaPx(d), footerBg(slots, d), "middle"),
  };
};

// ── S04 — color-block: a saturated block carries reversed type ───────────────
// The block runs from the canvas top down to half-way over the photo — the
// photo is half-inset — and the title AND schedule sit inside it in paper.
export const s04ColorBlock: StyleExample = (slots, d) => {
  const t = slots.bands.title;
  const f = slots.bands.footer;
  const k = scale(d);
  const brand = d.palette.brand;
  const onBrand = fill(d, d.palette.paper, brand);
  const photo = slots.photos[0];
  const blockBottom =
    photo !== undefined && photo.rect.y >= t.y ? photo.rect.y + photo.rect.h * 0.5 : t.y + t.h + 24;
  // Kicker as a paper-outlined pill, then the title, then the schedule row —
  // all reversed on the block.
  const pillFs = Math.round(22 * k);
  const pillText = `${d.kicker} · ${d.index}/${d.total}`;
  const pillW =
    measureTextExact(pillText, pillFs, { family: FONT_ZH, weight: 800, letterSpacing: 3 }) + 40;
  const pillH = Math.round(pillFs * 1.9);
  const pill =
    R(t.x, t.y, pillW, pillH, "none", ` rx="${pillH / 2}" stroke="${onBrand}" stroke-width="2"`) +
    T(
      {
        x: t.x + pillW / 2,
        y: t.y + pillH / 2 + pillFs * 0.36,
        fs: pillFs,
        family: FONT_ZH,
        weight: 800,
        fill: onBrand,
        anchor: "middle",
        ls: 3,
      },
      pillText,
    );
  // The schedule row follows the title INSIDE the block, so the title fits
  // the band less that row: a three-line title had pushed it onto the photo.
  const schedFs0 = Math.max(SCHEDULE_MIN_PX, Math.round(44 * k));
  const titleBand = { ...t, y: t.y + pillH + 20, h: t.h - pillH - 20 - schedFs0 * 1.5 };
  const st = titleStack(d, titleBand, FONT_ZH_DISPLAY, Math.round(108 * k), brand, {
    fill: onBrand,
  });
  const schedFs = Math.max(SCHEDULE_MIN_PX, Math.floor(st.fontSize * 0.5));
  const schedY = st.bottom + schedFs * 1.1;
  const sched = T(
    { x: t.x, y: schedY, fs: schedFs, family: FONT_ZH, weight: 800, fill: onBrand },
    d.schedule,
  );
  const blockH = Math.max(blockBottom, schedY + schedFs * 0.6);
  const rows = metaRows(d).slice(1);
  return {
    under: R(0, 0, d.canvas.w, blockH, brand),
    over:
      scrim(slots, d) +
      pill +
      st.svg +
      sched +
      bodyBlock(d, slots, bodyPx(d), FONT_ZH, { rows, notBefore: blockH + 24 }) +
      cta(d, f.x, f.y + f.h - Math.round(26 * k), ctaPx(d), footerBg(slots, d)),
  };
};

// ── S05 — mega-letter-frame: four oversize glyphs anchor the corners ─────────
export const s05MegaLetterFrame: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const t = slots.bands.title;
  const W = d.canvas.w;
  const H = d.canvas.h;
  const glyphs = [...d.titleZh].slice(0, 4);
  // The frame is sized from the TITLE (≤1.4× it) and set at 0.6 opacity, so
  // the title stays the largest opaque element — three audited slides had
  // 140px corner glyphs dwarfing a 70px title.
  const gapTop0 = Math.round(140 * scale(d)) + 34;
  const gapBottom0 = slots.photos.length > 0 ? slots.photos[0].rect.y : t.y + t.h;
  const probe = titleStack(
    d,
    { x: t.x + 96, y: gapTop0, w: t.w - 192, h: Math.max(120, gapBottom0 - gapTop0) },
    FONT_ZH_SERIF,
    Math.round(84 * scale(d)),
    bg,
    { anchor: "middle", align: "center" },
  );
  const mega = Math.min(Math.round(140 * scale(d)), Math.floor(probe.fontSize * 1.4));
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
          opacity: 0.6,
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
  const inner = { x: t.x + 96, y: gapTop, w: t.w - 192, h: Math.max(120, gapBottom - gapTop) };
  const st = titleStack(d, inner, FONT_ZH_SERIF, Math.round(84 * scale(d)), bg, {
    anchor: "middle",
    align: "center",
  });
  const f = slots.bands.footer;
  // The lower corner glyphs are chrome at the canvas floor, so the body's band
  // stops above them — and it has to be expressed as a DEDUCTION, not as an
  // absolute `H - 190`: P06 hands over a mid-canvas strip and P07 a low one, and
  // an absolute floor left 504px and 320px open on those two.
  const bodySlots = reserveBelow(slots, mega + 30);
  return {
    under: "",
    over:
      scrim(slots, d) +
      frame +
      st.svg +
      bodyBlock(d, bodySlots, bodyPx(d), FONT_ZH, { anchor: "middle", notBefore: st.bottom + 28 }) +
      cta(d, W / 2, f.y + f.h - 28, ctaPx(d), footerBg(slots, d), "middle"),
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
  // No photo below the band (P07 bleeds the TOP): there is no seam to cross,
  // and the reversed half would fall on paper — which is how a title came out
  // cut in two. Then the title is set plain, in one colour.
  const straddle = below !== undefined;
  const seam = below ? below.rect.y + 86 : t.y + t.h;
  const fitted = fitTitle(
    d.titleZh,
    t.w,
    { family: FONT_ZH_SERIF, weight: 900 },
    Math.round(100 * scale(d)),
    (pr) => lineGap(pr.fontSize, 1.36) * pr.lines.length <= t.h - 60,
  );
  // Flow from the band, then shift so the LAST line crosses the seam — that
  // straddle is S06's whole signature.
  const flow = new Flow(t);
  const kickerY = flow.row(26, 1.7);
  const rows = flow.block(fitted, 1.36);
  // The straddle is S06's signature, but not at any price: when the seam is
  // so far below the band that reaching it opens the canvas top past the
  // C-axis ceiling (P02's bleed starts at 0.54H), the title stays in its band
  // and the two-tone clip simply falls entirely on the paper side.
  const wanted = seam + fitted.fontSize * 0.28 - rows[rows.length - 1];
  // …so the block moves as far toward the seam as the ceiling allows, and
  // straddles only when that is far enough.
  // 0.7 of the ceiling from the band's top: the void the gate measures runs
  // from the canvas edge to the kicker's cap height, above the baseline.
  const maxShift = Math.max(0, (d.canvas.h / 6) * 0.7 - (kickerY - t.y));
  const shift = straddle ? Math.min(wanted, maxShift) : 0;
  const idT = `s06t${d.index}`;
  const idB = `s06b${d.index}`;
  const kickerText = `${d.kicker} · ${d.index}/${d.total}`;
  const kickerW = measureTextExact(kickerText, 26, {
    family: FONT_ZH,
    weight: 900,
    letterSpacing: 6,
  });
  const above = fill(d, d.palette.ink, d.palette.paper);
  return {
    under: straddle
      ? `<defs><clipPath id="${idT}"><rect x="0" y="0" width="${d.canvas.w}" height="${seam.toFixed(1)}"/></clipPath>` +
        `<clipPath id="${idB}"><rect x="0" y="${seam.toFixed(1)}" width="${d.canvas.w}" height="${(d.canvas.h - seam).toFixed(1)}"/></clipPath></defs>`
      : "",
    over:
      scrim(slots, d) +
      // S06's kicker sits flush RIGHT with a short rule to its left — its
      // own device, not the top-left line other styles used to share.
      `<line x1="${(t.x + t.w - kickerW - 84).toFixed(1)}" y1="${(Math.max(kickerY, kickerY + shift) - 9).toFixed(1)}" x2="${(t.x + t.w - kickerW - 20).toFixed(1)}" y2="${(Math.max(kickerY, kickerY + shift) - 9).toFixed(1)}" stroke="${fill(d, d.palette.brand, d.palette.paper, 3)}" stroke-width="3"/>` +
      T(
        {
          x: t.x + t.w,
          y: Math.max(kickerY, kickerY + shift),
          fs: 26,
          family: FONT_ZH,
          weight: 900,
          fill: fill(d, d.palette.brand, d.palette.paper, 4.5),
          ls: 6,
          anchor: "end",
        },
        kickerText,
      ) +
      fitted.lines
        .map((l, i) =>
          straddle
            ? T(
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
              )
            : T(
                {
                  x: t.x,
                  y: rows[i],
                  fs: fitted.fontSize,
                  family: FONT_ZH_SERIF,
                  weight: 900,
                  fill: above,
                },
                l,
              ),
        )
        .join("") +
      // High-energy: the facts set flush right, opposite the title — and above
      // the kicker when the straddle has pulled title and kicker down to a low
      // seam (P02 on the 1920 canvas put the kicker on a body row).
      (below !== undefined && slots.bands.body.x + slots.bands.body.w <= below.rect.x + 1
        ? // P11: the body band sits beside the photo, level with the seam the
          // title crosses, so the rows start under the title's last line.
          bodyBlock(d, slots, bodyPx(d), FONT_ZH, {
            anchor: "end",
            notBefore: rows[rows.length - 1] + shift + 40,
          })
        : kickerY + shift > slots.bands.body.y
          ? // A low seam pulled kicker and title into the body band: the rows stop above them.
            bodyBlock(d, bodyUntil(slots, kickerY + shift - 26 * 1.2), bodyPx(d), FONT_ZH, {
              anchor: "end",
            })
          : bodyBlock(d, slots, bodyPx(d), FONT_ZH, { anchor: "end" })) +
      cta(d, f.x + f.w, f.y + f.h - 26, ctaPx(d), footerBg(slots, d), "end"),
  };
};

// ── S07 / S08 — edge-anchored: a narrow rail, a bracket slogan, a tag strip ─
function edgeAnchored(stripAtBottom: boolean): StyleExample {
  return (slots, d) => {
    const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
    const k = scale(d);
    const RAIL = 150;
    const tagFs = Math.round(24 * k);
    const stripH = Math.round(tagFs * 3);
    const stripY = stripAtBottom ? d.canvas.h - stripH : 0;
    // Vertical type only when vertical type works: multi-column CJK collides at
    // the hero floor, and Latin set vertically is unreadable. Otherwise the
    // rail takes the short kicker and the title runs horizontally in the body.
    // The rail takes CJK or nothing, and that applies to the FALLBACK too: the
    // kicker is a theme slug, which on an English post is Latin — an audit
    // found e8/e9 of one post reading "n/e/x/t/w/e/e/k" down the rail.
    const pureCjk = cjkOnly(d.titleZh);
    const railBudget = d.canvas.h - 200 - stripH;
    const railFs = Math.max(HERO_TITLE_MIN_PX, Math.min(88, Math.floor(railBudget / 8)));
    const vertical = pureCjk && [...d.titleZh].length * (railFs + 8) <= railBudget;
    const t = slots.bands.title;
    // S08's strip is at the top, so its title starts under the strip with a
    // generous gap — which is also what separates the two variants' title rows.
    const inner = {
      x: RAIL + 36,
      y: stripAtBottom ? t.y : Math.max(t.y, stripH + 100),
      w: d.canvas.w - RAIL - 92,
      h: t.h,
    };
    const st = vertical
      ? { svg: "", bottom: inner.y, fontSize: railFs }
      : titleStack(d, inner, FONT_ZH_SERIF, Math.round(76 * k), bg);
    // The large bracket sub-slogan: under the title on S07, above the CTA on S08.
    const bracketFs = Math.round(30 * k);
    const echo = latinEcho(d);
    const slogan =
      echo === null
        ? null
        : fitLine(bracket(echo), inner.w, bracketFs, {
            family: FONT_ZH_SERIF,
            weight: 900,
            minFs: 22,
          });
    // Whole tags only: as many as the strip holds at ≥20px, never a cut word
    // ("Foundatio", "Hybrid: o" on two audited slides).
    const fittedTags = fitRow(
      d.bullets.length > 0 ? d.bullets.slice(0, 4) : [d.kicker],
      d.canvas.w - 104,
      tagFs,
      { family: FONT_ZH, weight: 700, ls: 3, gap: 46 },
    );
    const tags = fittedTags.items;
    const tagFsFit = fittedTags.fs;
    let tx = 52;
    const tagSvg = tags
      .map((x) => {
        const el = T(
          {
            x: tx,
            y: stripY + stripH / 2 + tagFsFit * 0.36,
            fs: tagFsFit,
            family: FONT_ZH,
            fill: d.palette.paper,
            ls: 3,
          },
          x,
        );
        tx +=
          measureTextExact(x, tagFsFit, { family: FONT_ZH, weight: 700, letterSpacing: 3 }) + 46;
        return el;
      })
      .join("");
    // S07 owns a strip of its own, so it cannot spend the footer band the
    // treatment handed over: the strip, the CTA and the body all wanted the
    // same 120px and the body ended up 213x29px inside the CTA on 19
    // combinations. Budget them here — body above the CTA, CTA above the strip.
    const ctaFs = ctaPx(d);
    const ctaY = (stripAtBottom ? stripY : d.canvas.h) - 34;
    const sloganTopY = stripAtBottom ? st.bottom + bracketFs * 1.2 : ctaY - lineGap(ctaFs + 6, 1.5);
    const bodyTop =
      slogan !== null && stripAtBottom ? sloganTopY + bracketFs * 0.5 + 20 : st.bottom + 26;
    // The body stays inside the band the treatment handed over: sizing it to
    // the CTA alone ran rows over P02's photo.
    const bandBottom = slots.bands.body.y + slots.bands.body.h;
    const bodyBottom = Math.min(
      bandBottom,
      slogan !== null && !stripAtBottom ? sloganTopY - bracketFs * 1.4 : ctaY - ctaFs * 1.6,
    );
    const bodySlots: Slots = {
      ...slots,
      bands: {
        ...slots.bands,
        body: {
          ...slots.bands.body,
          x: inner.x,
          w: inner.w,
          h: Math.max(80, bodyBottom - slots.bands.body.y),
        },
      },
    };
    const railText = vertical
      ? T(
          {
            x: RAIL / 2,
            y: stripAtBottom ? 100 : stripH + 140,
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
              y: stripAtBottom ? 100 : stripH + 140,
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
          );
    return {
      under: `<rect x="0" y="0" width="${RAIL}" height="${d.canvas.h}" fill="${d.palette.brand}" opacity="0.16"/>`,
      over:
        scrim(slots, d) +
        railText +
        st.svg +
        (slogan === null
          ? ""
          : T(
              {
                x: inner.x,
                y: sloganTopY,
                fs: slogan.fs,
                family: FONT_ZH_SERIF,
                weight: 900,
                fill: fill(d, d.palette.brand, stripAtBottom ? bg : footerBg(slots, d), 4.5),
              },
              slogan.text,
            )) +
        bodyBlock(d, bodySlots, bodyPx(d), FONT_ZH, { x: inner.x, notBefore: bodyTop }) +
        `<rect x="0" y="${stripY}" width="${d.canvas.w}" height="${stripH}" fill="${fill(d, d.palette.ink, d.palette.paper)}"/>` +
        tagSvg +
        cta(d, inner.x, ctaY, ctaFs, footerBg(slots, d)),
    };
  };
}
export const s07EdgeAnchored = edgeAnchored(true);
export const s08EdgeAnchoredAlt = edgeAnchored(false);

// ── S09 — collage-strips: tilted strips, a small sun, a handwritten tag ──────
export const s09CollageStrips: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const t = slots.bands.title;
  const b = slots.bands.body;
  const f = slots.bands.footer;
  const k = scale(d);
  const W = d.canvas.w;
  // Strips: three tilted bands, two through the title zone and one through
  // the body, in brand and accent at low opacity. Rotated around their own
  // centre so the tilt reads as sliced paper, not a skewed block.
  const strip = (y: number, h: number, deg: number, color: string, op: number): string => {
    const cx = W / 2;
    const cy = y + h / 2;
    return R(
      -W * 0.1,
      y,
      W * 1.2,
      h,
      color,
      ` opacity="${op}" transform="rotate(${deg} ${cx.toFixed(1)} ${cy.toFixed(1)})"`,
    );
  };
  const strips =
    strip(t.y + t.h * 0.55, Math.round(30 * k), -6, d.palette.brand, 0.22) +
    strip(t.y + t.h * 0.55 + 46 * k, Math.round(14 * k), -6, d.palette.accent, 0.3) +
    strip(b.y + b.h * 0.7, Math.round(22 * k), 4, d.palette.brand, 0.16);
  // A small sun in the title zone's top right; the title band gives it room.
  const sunR = 22;
  const sunX = t.x + t.w - sunR - 8;
  const sunY = t.y + sunR + 8;
  const sunColor = fill(d, d.palette.accent, bg, 3);
  const rays = [0, 45, 90, 135, 180, 225, 270, 315]
    .map((a) => {
      const r = (a * Math.PI) / 180;
      return `<line x1="${(sunX + Math.cos(r) * (sunR + 8)).toFixed(1)}" y1="${(sunY + Math.sin(r) * (sunR + 8)).toFixed(1)}" x2="${(sunX + Math.cos(r) * (sunR + 18)).toFixed(1)}" y2="${(sunY + Math.sin(r) * (sunR + 18)).toFixed(1)}" stroke="${sunColor}" stroke-width="3"/>`;
    })
    .join("");
  const sun =
    `<circle cx="${sunX.toFixed(1)}" cy="${sunY.toFixed(1)}" r="${sunR}" fill="none" stroke="${sunColor}" stroke-width="3"/>` +
    rays;
  const inner = { ...t, w: t.w - (sunR + 18) * 2 - 12 };
  // At the band's foot, under the strips: S02, S03 and S11 already centre.
  const st = titleStack(
    d,
    { ...inner, y: inner.y + Math.round(40 * k), h: inner.h - Math.round(40 * k) },
    FONT_ZH_SERIF,
    Math.round(94 * k),
    bg,
    { align: "bottom" },
  );
  // The handwritten Latin tag, tilted like a sticker.
  const tagFs = Math.round(32 * k);
  // The tag stays clear of the photo: when the title band leaves it no room
  // below the title it goes above the title instead (it landed on the sky of
  // two audited slides).
  const photoTop =
    slots.photos.length > 0 ? Math.min(...slots.photos.map((ph) => ph.rect.y)) : t.y + t.h;
  const tagY =
    st.bottom + tagFs * 1.1 + tagFs * 0.3 > photoTop - 12
      ? t.y + tagFs * 0.9
      : st.bottom + tagFs * 1.1;
  const tag = T(
    {
      x: t.x + 6,
      y: tagY,
      fs: tagFs,
      family: FONT_ZH_BRUSH,
      weight: 700,
      fill: fill(d, d.palette.brand, bg, 4.5),
      extra: ` transform="rotate(-4 ${(t.x + 6).toFixed(1)} ${tagY.toFixed(1)})"`,
    },
    `${latinEcho(d) ?? d.kicker} · ${d.index}/${d.total}`,
  );
  return {
    under: strips,
    over:
      scrim(slots, d) +
      sun +
      st.svg +
      tag +
      bodyBlock(d, slots, bodyPx(d), FONT_ZH, { notBefore: tagY + tagFs * 0.9 }) +
      cta(d, f.x, f.y + f.h - 26, ctaPx(d), footerBg(slots, d)),
  };
};

// ── S10 / S11 — handwriting-note: brush slogan, notebook rules, highlighter ──
function handwriting(withHighlighter: boolean): StyleExample {
  return (slots, d) => {
    const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
    const t = slots.bands.title;
    const b = slots.bands.body;
    const f = slots.bands.footer;
    const k = scale(d);
    const fitted = fitTitle(
      d.titleZh,
      t.w,
      { family: FONT_ZH_BRUSH, weight: 800 },
      Math.round((withHighlighter ? 96 : 84) * k),
      (pr) => lineGap(pr.fontSize, 1.42) * pr.lines.length <= t.h - 60,
    );
    // S10 heads the band and S11 sits at its foot — two positions, two
    // styles. In a TALL band either one opens a void the gate rejects, so
    // there both move toward the centre, still offset from each other.
    const subFs = Math.round(24 * k);
    const blockH =
      lineGap(fitted.fontSize, 1.42) * fitted.lines.length +
      10 +
      (latinEcho(d) === null ? 0 : lineGap(subFs, 1.5));
    const slack = Math.max(0, t.h - blockH);
    // …and never so high that the gap under the block passes the ceiling.
    const offset = Math.max(
      Math.min(150, slack / 2 + (withHighlighter ? -60 : 30)),
      slack - (d.canvas.h / 6) * 0.8,
      0,
    );
    // The notebook's header: the kicker, hand-written and right-aligned at
    // the band's top like a subject line, under a short dashed rule. It is
    // S10/S11's own kicker device, and on a tall band it is also what keeps
    // the space above the title from reading as an empty page.
    const headFs = Math.round(28 * k);
    const headFit = fitLine(d.kicker, Math.round(t.w * 0.6), headFs, {
      family: FONT_ZH_BRUSH,
      weight: 800,
    });
    const headY = t.y + headFit.fs;
    const headW = measureTextExact(headFit.text, headFit.fs, {
      family: FONT_ZH_BRUSH,
      weight: 800,
    });
    const head =
      T(
        {
          x: t.x + t.w,
          y: headY,
          fs: headFit.fs,
          family: FONT_ZH_BRUSH,
          weight: 800,
          fill: fill(d, d.palette.accent, bg, 4.5),
          anchor: "end",
        },
        headFit.text,
      ) +
      `<line x1="${(t.x + t.w - headW).toFixed(1)}" y1="${(headY + 10).toFixed(1)}" x2="${(t.x + t.w).toFixed(1)}" y2="${(headY + 10).toFixed(1)}" stroke="${fill(d, d.palette.accent, bg, 3)}" stroke-opacity="0.6" stroke-width="2" stroke-dasharray="3 5"/>`;
    const flow = new Flow({ ...t, y: t.y + Math.max(offset, headFit.fs + 24) });
    const rows = flow.block(fitted, 1.42);
    const lastW = measureTextExact(fitted.lines[fitted.lines.length - 1], fitted.fontSize, {
      family: FONT_ZH_BRUSH,
      weight: 800,
    });
    const swipe = withHighlighter
      ? R(
          t.x - 6,
          rows[rows.length - 1] - fitted.fontSize * 0.28,
          Math.min(t.w, lastW + 22),
          Math.round(fitted.fontSize * 0.38),
          d.palette.brand,
          ' rx="6" opacity="0.28"',
        )
      : "";
    const echo = latinEcho(d);
    flow.gap(10);
    const subY = echo === null ? flow.cursor : flow.row(subFs, 1.5);
    // Notebook rules sit UNDER the rows, like ruled paper — drawn from the
    // rows' own baselines rather than every 46px, which struck through the
    // text on an audited slide. Rules continue below the last row to the
    // band's foot at the same stride.
    const ruleColor = fill(d, d.palette.brand, d.palette.paper, 3);
    const baselines: number[] = [];
    const bodySvg = bodyBlock(d, slots, bodyPx(d), FONT_ZH_BRUSH, {
      notBefore: flow.cursor + 24,
      align: "top",
      out: { baselines },
    });
    let rules = "";
    const ruleAt = (y: number): string =>
      `<line x1="${(t.x - 38).toFixed(1)}" y1="${y.toFixed(1)}" x2="${(d.canvas.w - 72).toFixed(1)}" y2="${y.toFixed(1)}" stroke="${ruleColor}" stroke-opacity="0.22" stroke-width="1.5"${withHighlighter ? "" : ' stroke-dasharray="4 6"'}/>`;
    for (const y of baselines) rules += ruleAt(y + 12);
    if (baselines.length >= 2) {
      const stride = baselines[baselines.length - 1] - baselines[baselines.length - 2];
      for (
        let y = baselines[baselines.length - 1] + 12 + stride;
        y < b.y + b.h - 8 && stride > 20;
        y += stride
      )
        rules += ruleAt(y);
    }
    const margin = `<line x1="${(t.x - 38).toFixed(1)}" y1="0" x2="${(t.x - 38).toFixed(1)}" y2="${d.canvas.h}" stroke="${fill(d, d.palette.accent, d.palette.paper, 3)}" stroke-opacity="0.45" stroke-width="3"/>`;
    return {
      under: margin + rules,
      over:
        scrim(slots, d) +
        head +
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
        (echo === null
          ? ""
          : withHighlighter
            ? T(
                {
                  x: t.x,
                  y: subY,
                  fs: subFs,
                  family: FONT_ZH,
                  weight: 600,
                  fill: fill(d, d.palette.ink, bg, 4.5),
                  extra: ' font-style="italic"',
                },
                echo,
              )
            : T(
                {
                  x: t.x,
                  y: subY,
                  fs: subFs - 4,
                  family: FONT_ZH,
                  weight: 700,
                  fill: fill(d, d.palette.brand, bg, 4.5),
                  ls: 4,
                },
                fitLine(echo.toUpperCase(), t.w, subFs - 4, { family: FONT_ZH, weight: 700, ls: 4 })
                  .text,
              )) +
        bodySvg +
        cta(d, f.x + f.w, f.y + f.h - 26, ctaPx(d), footerBg(slots, d), "end"),
    };
  };
}
export const s10HandwritingNote = handwriting(true);
export const s11HandwritingNoteAlt = handwriting(false);

// ── S12 — side-edge-photo: date line, calligraphic title, bracket, chop ──────
export const s12SideEdgePhoto: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const t = slots.bands.title;
  const f = slots.bands.footer;
  const k = scale(d);
  // The date line sits ABOVE the title, letter-spaced like an ISO stamp, at
  // the schedule floor — it is the schedule, not a kicker.
  const dateFs = Math.max(SCHEDULE_MIN_PX, Math.round(40 * k));
  const st = titleStack(d, t, FONT_ZH_DISPLAY, Math.round(92 * k), bg, {
    align: "bottom",
    kicker: d.schedule,
    kickerFs: dateFs,
  });
  // The chop: a solid accent square with SG reversed, top right of the footer.
  const chop = Math.round(60 * k);
  const chopX = f.x + f.w - chop;
  // The CTA is start-anchored and the chop right-anchored; in P02's narrow
  // footer column on Instagram they met. When the band cannot hold both
  // with a gap, the chop is left out — the CTA is the row that must read.
  const ctaW = measureTextExact(
    d.locale === "en" ? "Visit sgtoday.sg for more" : "详情请访问 sgtoday.sg",
    ctaPx(d) + 6,
    { family: FONT_ZH, weight: 900 },
  );
  const hasChop = f.w - chop - 24 >= ctaW + 16;
  const footer = bracketFooter(
    d,
    slots,
    latinEcho(d) ?? d.kicker,
    footerBg(slots, d),
    hasChop ? chop + 24 : 0,
  );
  const chopSvg = !hasChop
    ? ""
    : R(chopX, f.y + 6, chop, chop, d.palette.accent, ' rx="4"') +
      T(
        {
          x: chopX + chop / 2,
          y: f.y + 6 + chop / 2 + 9 * k,
          fs: Math.round(24 * k),
          family: FONT_ZH,
          weight: 900,
          fill: fill(d, d.palette.paper, d.palette.accent),
          anchor: "middle",
        },
        "SG",
      );
  return {
    under: "",
    over:
      scrim(slots, d) +
      st.svg +
      bodyBlock(d, bodyUntil(slots, footer.top - 24), bodyPx(d), FONT_ZH, {
        rows: metaRows(d).slice(1),
        notBefore: st.bottom + 28,
      }) +
      chopSvg +
      footer.svg,
  };
};

// ── S13 — industrial-top-text: oversize CJK on a tint, letter-spaced bilingual ─
export const s13IndustrialTopText: StyleExample = (slots, d) => {
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const t = slots.bands.title;
  const f = slots.bands.footer;
  const k = scale(d);
  const echo = latinEcho(d);
  // Bilingual when there are two languages. On an English post the second
  // language is absent, so the letter-spaced secondary line carries the theme
  // and index instead — and the kicker above the title goes, or the title
  // would be framed by the same words twice.
  const kickerText = `${d.kicker} · ${d.index}/${d.total}`;
  const st = titleStack(d, t, FONT_ZH_SERIF, Math.round(150 * k), bg, {
    kicker: echo === null ? undefined : kickerText,
    sub:
      echo === null
        ? `${d.kicker.toUpperCase()} · ${d.index}/${d.total}`
        : `${d.titleZh} / ${echo.toUpperCase()}`,
    subLs: 6,
    leading: 1.2,
  });
  // S13's kicker is an EYEBROW: the rule runs from the word to the band's
  // edge — its own device, not the bare top-left line other styles shared.
  const kickerW = measureTextExact(kickerText, 26, {
    family: FONT_ZH,
    weight: 900,
    letterSpacing: 6,
  });
  const eyebrowRule =
    echo === null
      ? ""
      : `<line x1="${(t.x + kickerW + 18).toFixed(1)}" y1="${(st.top + 26 * 0.55).toFixed(1)}" x2="${(t.x + t.w).toFixed(1)}" y2="${(st.top + 26 * 0.55).toFixed(1)}" stroke="${fill(d, d.palette.brand, bg, 3)}" stroke-width="2" stroke-opacity="0.7"/>`;
  return {
    under: `<rect x="0" y="0" width="${d.canvas.w}" height="${Math.round(st.bottom + 24)}" fill="${d.palette.brand}" opacity="0.12"/>`,
    over:
      scrim(slots, d) +
      st.svg +
      eyebrowRule +
      bodyBlock(d, slots, bodyPx(d), FONT_ZH, { notBefore: st.bottom + 30 }) +
      cta(d, f.x, f.y + f.h - 26, ctaPx(d), footerBg(slots, d)),
  };
};

// ── S14 — dual-tone-stack: bilingual pill up top, headline reversed at the foot ─
// The graded block is the LOWER part of the canvas — on P06 it is the second,
// faded photo strip — and the headline sits inside it in paper.
export const s14DualToneStack: StyleExample = (slots, d) => {
  const t = slots.bands.title;
  const f = slots.bands.footer;
  const k = scale(d);
  const bg = slots.overPhoto ? d.palette.ink : d.palette.paper;
  const W = d.canvas.w;
  const H = d.canvas.h;
  // The small bilingual tag pill anchors the top. It holds its whole text:
  // when theme + title will not fit, it holds the theme alone.
  const pillFs = Math.round(22 * k);
  const echo = latinEcho(d);
  const full = echo === null ? d.kicker : `${d.kicker} · ${echo}`;
  const pillText =
    measureTextExact(full, pillFs, { family: FONT_ZH, weight: 800 }) + 40 <= t.w ? full : d.kicker;
  const pillW = measureTextExact(pillText, pillFs, { family: FONT_ZH, weight: 800 }) + 40;
  const pillH = Math.round(pillFs * 1.9);
  const pill =
    R(
      t.x,
      t.y,
      pillW,
      pillH,
      "none",
      ` rx="${pillH / 2}" stroke="${fill(d, d.palette.ink, bg, 3)}" stroke-width="2"`,
    ) +
    T(
      {
        x: t.x + pillW / 2,
        y: t.y + pillH / 2 + pillFs * 0.36,
        fs: pillFs,
        family: FONT_ZH,
        weight: 800,
        fill: fill(d, d.palette.ink, bg, 4.5),
        anchor: "middle",
      },
      pillText,
    );
  // ONE flow of rows under the pill — schedule, bullets, venue·price — top-
  // aligned in the region above the block. Two separate zones left the venue
  // row alone 200px under the bullets on an audited slide.
  const blockMin = Math.max(f.h, Math.round(250 * k));
  const region: Slots = {
    ...slots,
    bands: {
      ...slots.bands,
      body: { x: t.x, y: t.y + pillH + 24, w: t.w, h: H - blockMin - 24 - (t.y + pillH + 24) },
    },
  };
  const baselines: number[] = [];
  const rows = bodyBlock(d, region, bodyPx(d), FONT_ZH, {
    rows: [d.schedule, ...d.bullets.slice(0, 3), metaRows(d)[1]],
    align: "top",
    bg,
    out: { baselines },
  });
  const rowsBottom = baselines.length > 0 ? baselines[baselines.length - 1] + 14 : t.y + pillH + 24;
  // The block climbs to just under the rows and the headline sits at ITS
  // foot, above the CTA, so the dark field opens above the headline where the
  // eye reads it as the block's own margin.
  const blockY = Math.min(H - blockMin, rowsBottom + Math.round(40 * k));
  const blockH = H - blockY;
  const ctaFs = ctaPx(d);
  const headBand = { x: t.x, y: blockY + 24, w: t.w, h: blockH - 24 - lineGap(ctaFs, 1.5) - 24 };
  const st = titleStack(d, headBand, FONT_ZH_SERIF, Math.round(100 * k), d.palette.ink, {
    fill: d.palette.paper,
    align: "bottom",
    leading: 1.25,
  });
  const grade = R(0, blockY, W, blockH, d.palette.ink, ' opacity="0.86"');
  return {
    under: "",
    over: pill + rows + grade + st.svg + cta(d, t.x + t.w, H - 28, ctaFs, d.palette.ink, "end"),
  };
};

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
