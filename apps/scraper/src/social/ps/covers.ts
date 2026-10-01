// Layer 3 — the cover templates `C02–C07`, as code.
//
// A cover is not a `P × S` slide: it teases the whole carousel at once, so it
// has its own decision space (`legacy/_shared/single-image-templates.md` § "Layer 3 —
// Cover Templates"). Until now each post's cover was a one-shot script an
// agent wrote from that catalog — six geometries, re-derived twelve times a
// week. The geometry is the reusable half and lives here; what varies — which
// template, the two title lines, the date range, the count, the tags, which
// photos, the listing rows — arrives as `CoverData` from the agent's plan.
//
// Every template is drawn on the 1440 design and scaled to the canvas: vertical
// constants by `H / 1440`, type by the same factor capped at 1.25. Photo cells
// use `slice` — cropping is allowed on a cover, it is the per-event slides that
// carry the zero-crop rule. Every cover goes through the same gate as a slide
// (`writeSlide`), and `covers.test.ts` renders each template on both canvases.
import {
  escapeXml,
  fill,
  lineGap,
  measureTextExact,
  fitFontSizeExact,
  urlFill,
} from "./type-helpers.js";
import { blend } from "../contrast.js";
import { FONT_ZH, FONT_ZH_SERIF } from "../layouts/types.js";
import type { ComboPalette, ComboPhoto, SlideData } from "./slide-data.js";

export interface CoverListing {
  /** Day chip, e.g. `SAT · AM` / `周六 · 上午`. */
  day: string;
  title: string;
  /** Short venue label, e.g. `Bugis` / `淡滨尼`. */
  venue: string;
}

/** Everything a cover varies by. */
export interface CoverData {
  locale: "zh" | "en";
  canvas: { w: number; h: number };
  /** Eyebrow / kicker, e.g. `本周末` / `THIS WEEKEND` (the `SG TODAY ·` prefix is the template's). */
  kicker: string;
  /** The strong line and the accent line of the headline. */
  titleL1: string;
  titleL2: string;
  /** Number of events in the carousel, and the word after it (`精选` / `PICKS`). */
  count: number;
  countWord: string;
  /** The carousel's window, e.g. `周六 24 日 — 周日 27 日 · 9 月 2026`. */
  dateRange: string;
  /** Category words, ` · ` separated on the cover. */
  tags: string[];
  /** Issue mark, e.g. `№ 39`. */
  issue: string;
  /** Photos in carousel order — `photos[0]` seeds the palette and is the hero. */
  photos: ComboPhoto[];
  /** C05's rows, 3–5, chronological. */
  listings: CoverListing[];
  palette: ComboPalette;
}

export type CoverTemplate = (d: CoverData) => string;

const MARGIN = 72;
const T = (
  o: {
    x: number;
    y: number;
    fs: number;
    family: string;
    weight?: number;
    fill: string;
    anchor?: string;
    ls?: number;
    italic?: boolean;
    opacity?: number;
    extra?: string;
  },
  text: string,
): string =>
  `<text x="${o.x.toFixed(1)}" y="${o.y.toFixed(1)}" font-size="${o.fs}" font-family='${o.family}' font-weight="${o.weight ?? 700}" fill="${o.fill}"` +
  (o.anchor === undefined ? "" : ` text-anchor="${o.anchor}"`) +
  (o.ls === undefined ? "" : ` letter-spacing="${o.ls}"`) +
  (o.italic === true ? ' font-style="italic"' : "") +
  (o.opacity === undefined ? "" : ` opacity="${o.opacity}"`) +
  (o.extra ?? "") +
  `>${escapeXml(text)}</text>`;
const R = (x: number, y: number, w: number, h: number, f: string, extra = ""): string =>
  `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${f}"${extra}/>`;
const LINE = (x1: number, y1: number, x2: number, y2: number, stroke: string, extra = ""): string =>
  `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${stroke}"${extra}/>`;
const IMG = (p: ComboPhoto, x: number, y: number, w: number, h: number, clip?: string): string =>
  `<image x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" href="${p.href}" preserveAspectRatio="xMidYMid slice"${clip === undefined ? "" : ` clip-path="${clip}"`}/>`;

interface Geo {
  W: number;
  H: number;
  /** A vertical constant from the 1440 design, on this canvas. */
  Y: (v: number) => number;
  /** Type scale: `H / 1440`, capped at 1.25. */
  k: number;
  /** A font size from the 1440 design, on this canvas. */
  F: (v: number) => number;
}
const geo = (d: CoverData): Geo => {
  const { w: W, h: H } = d.canvas;
  const k = Math.min(1.25, H / 1440);
  return { W, H, Y: (v) => Math.round((v * H) / 1440), k, F: (v) => Math.round(v * k) };
};

/** The largest size ≤ `startPx` at which `text` fits `maxW` on one line, never under `minPx`. */
const fitLine = (
  text: string,
  maxW: number,
  startPx: number,
  minPx: number,
  family: string,
  weight: number,
  ls = 0,
): number => fitFontSizeExact(text, maxW, startPx, minPx, { family, weight, letterSpacing: ls });

/** Cut with an ellipsis to fit `maxW` at `fs`. */
function clip(
  text: string,
  maxW: number,
  fs: number,
  family: string,
  weight: number,
  ls = 0,
): string {
  const width = (t: string): number =>
    measureTextExact(t, fs, { family, weight, letterSpacing: ls });
  if (width(text) <= maxW) return text;
  let t = text;
  while (t.length > 2 && width(t + "…") > maxW) t = t.slice(0, -1).trimEnd();
  return t + "…";
}

const isCjk = (t: string): boolean => /[一-鿿]/.test(t);
/** CJK display sizes from the catalog, and the Latin cap beside them. */
const display = (t: string, cjk: number, latin: number): number => (isCjk(t) ? cjk : latin);

/** The tag row: as many whole tags as fit `maxW`, never a cut word. */
function tagsLine(d: CoverData, maxW: number, fs: number, ls: number, weight = 700): string {
  const items = d.tags.slice(0, 5).map((t) => (d.locale === "en" ? t.toUpperCase() : t));
  const width = (line: string): number =>
    measureTextExact(line, fs, { family: FONT_ZH, weight, letterSpacing: ls });
  for (let n = items.length; n >= 1; n -= 1) {
    const line = items.slice(0, n).join(" · ");
    if (width(line) <= maxW) return line;
  }
  return items[0] ?? "";
}
// A verb, on both platforms: "MORE ON sgtoday.sg" failed the CTA rule on
// every audited cover that carried it.
const ctaVerb = (d: CoverData): [string, string] =>
  d.locale === "en" ? ["Visit ", ""] : ["更多请访问 ", ""];
const eyebrow = (d: CoverData): string =>
  `SG TODAY · ${d.locale === "en" ? d.kicker.toUpperCase() : d.kicker}`;

/** The footer URL run: verb in `verbFill`, `sgtoday.sg` in its own accent against `bg`. */
function urlRun(
  d: CoverData,
  x: number,
  y: number,
  fs: number,
  bg: string,
  verbFill: string,
  anchor: string,
  ls = 0,
): string {
  const [before, after] = ctaVerb(d);
  return (
    `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${fs}" font-family='${FONT_ZH}' font-weight="700" fill="${verbFill}" text-anchor="${anchor}"${ls ? ` letter-spacing="${ls}"` : ""}>` +
    `${escapeXml(before)}<tspan font-size="${fs + 4}" font-weight="900" fill="${urlFill(asSlide(d), bg)}">sgtoday.sg</tspan>${escapeXml(after)}</text>`
  );
}
/** `fill` / `urlFill` take a SlideData-shaped argument; a cover carries the same palette and canvas. */
const asSlide = (d: CoverData): SlideData => ({
  palette: d.palette,
  canvas: d.canvas,
  locale: d.locale,
  index: 0,
  total: d.count,
  titleZh: d.titleL1,
  titleLatin: d.titleL1,
  kicker: d.kicker,
  schedule: d.dateRange,
  venue: "",
  price: "",
  bullets: [],
  photo: null,
});

/** Two headline lines, each fitted to `maxW` and the pair sharing one size. */
function headlinePair(
  d: CoverData,
  maxW: number,
  cjkPx: number,
  latinPx: number,
  family: string,
): number {
  const start = display(d.titleL1 + d.titleL2, cjkPx, latinPx);
  const a = fitLine(d.titleL1, maxW, start, 72, family, 900);
  const b = fitLine(d.titleL2, maxW, start, 72, family, 900);
  return Math.min(a, b);
}

// ── C02 — Grid Overlay: every photo full-bleed, title on a feathered ink band ─
export const c02GridOverlay: CoverTemplate = (d) => {
  const { W, H, Y, F } = geo(d);
  const p = d.palette;
  const n = Math.max(2, Math.min(8, d.photos.length));
  const cols = n >= 8 ? 4 : n >= 6 ? 3 : 2;
  const rows = 2;
  const cw = W / cols;
  const ch = H / rows;
  const photos = d.photos.slice(0, cols * rows);
  const cells = photos
    .map((ph, i) => IMG(ph, (i % cols) * cw, Math.floor(i / cols) * ch, cw, ch))
    .join("");
  const lines =
    Array.from({ length: cols - 1 }, (_, i) =>
      LINE((i + 1) * cw, 0, (i + 1) * cw, H, p.paper, ' stroke-width="2" opacity="0.5"'),
    ).join("") + LINE(0, ch, W, ch, p.paper, ' stroke-width="2" opacity="0.5"');
  const band0 = Y(420);
  const bandH = Y(580);
  const defs =
    `<defs><linearGradient id="c02band" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${p.ink}" stop-opacity="0"/><stop offset="0.18" stop-color="${p.ink}" stop-opacity="0.85"/>` +
    `<stop offset="0.5" stop-color="${p.ink}" stop-opacity="0.97"/><stop offset="0.82" stop-color="${p.ink}" stop-opacity="0.85"/>` +
    `<stop offset="1" stop-color="${p.ink}" stop-opacity="0"/></linearGradient>` +
    `<filter id="c02shadow" x="-10%" y="-10%" width="120%" height="140%"><feGaussianBlur in="SourceAlpha" stdDeviation="6"/><feOffset dy="4" result="s"/><feComponentTransfer in="s"><feFuncA type="linear" slope="0.9"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;
  const stroke = ` paint-order="stroke fill" stroke="${p.ink}" stroke-width="6" filter="url(#c02shadow)"`;
  const fs = headlinePair(d, W - MARGIN * 2, F(156), F(140), FONT_ZH_SERIF);
  const cx = W / 2;
  const cta0 = H - Y(88);
  return (
    defs +
    cells +
    lines +
    R(0, band0, W, bandH, "url(#c02band)") +
    T(
      {
        x: cx,
        y: band0 + Y(70),
        fs: F(26),
        family: FONT_ZH,
        weight: 900,
        fill: p.brand,
        anchor: "middle",
        ls: 10,
      },
      eyebrow(d),
    ) +
    LINE(cx - 40, band0 + Y(84), cx + 40, band0 + Y(84), p.brand, ' stroke-width="4"') +
    T(
      {
        x: cx,
        y: band0 + Y(230),
        fs,
        family: FONT_ZH_SERIF,
        weight: 900,
        fill: p.paper,
        anchor: "middle",
        extra: stroke,
      },
      d.titleL1,
    ) +
    T(
      {
        x: cx,
        y: band0 + Y(380),
        fs,
        family: FONT_ZH_SERIF,
        weight: 900,
        fill: p.brand,
        anchor: "middle",
        italic: true,
        extra: stroke,
      },
      d.titleL2,
    ) +
    T(
      {
        x: cx,
        y: band0 + Y(470),
        fs: fitLine(d.dateRange, W - MARGIN * 2, F(52), 24, FONT_ZH_SERIF, 700),
        family: FONT_ZH_SERIF,
        weight: 700,
        fill: p.paper,
        anchor: "middle",
        italic: true,
        extra: ` paint-order="stroke fill" stroke="${p.ink}" stroke-width="3"`,
      },
      d.dateRange,
    ) +
    T(
      {
        x: cx,
        y: band0 + Y(540),
        fs: F(24),
        family: FONT_ZH,
        weight: 800,
        fill: p.accent,
        anchor: "middle",
        ls: 8,
        extra: ` paint-order="stroke fill" stroke="${p.ink}" stroke-width="2"`,
      },
      tagsLine(d, W - MARGIN * 2, F(24), 8, 800),
    ) +
    R(0, cta0, W, H - cta0, p.ink) +
    urlRun(d, cx, cta0 + Y(56), F(26), p.ink, fill(asSlide(d), p.paper, p.ink, 4.5), "middle", 4)
  );
};

// ── C03 — Duotone Type: an ink field, the count as a graphic, italic accent ──
export const c03DuotoneType: CoverTemplate = (d) => {
  const { W, H, Y, F } = geo(d);
  const p = d.palette;
  const bottom = blend("#000000", p.ink, 0.05);
  const onInk = (want: string, min = 3): string => fill(asSlide(d), want, p.ink, min);
  const fs = headlinePair(d, W - MARGIN * 2, F(172), F(156), FONT_ZH_SERIF);
  // The upper field is not left to the ink alone: the catalog's spec put the
  // title in the lower third and nothing above, and a solid field that tall is
  // exactly the flat band both gates reject. The count — data, not chrome —
  // sits there as an outlined numeral.
  const numeral = String(d.count);
  const anchor = Y(860);
  // The numeral fills the field between the eyebrow and the title's cap
  // height, and stops there: as text it must not touch the title (axis B).
  const regionTop = Y(150);
  const regionBottom = anchor - fs * 0.9 - Y(24);
  const numFs = Math.min(
    fitLine(numeral, W - MARGIN * 2, F(560), F(160), FONT_ZH, 900),
    Math.round((regionBottom - regionTop) / 1.25),
  );
  const numBase = regionBottom - numFs * 0.3;
  return (
    `<defs><linearGradient id="c03bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.ink}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>` +
    R(0, 0, W, H, p.ink) +
    R(0, 0, W, H, "url(#c03bg)") +
    T(
      {
        x: MARGIN,
        y: Y(104),
        fs: F(22),
        family: FONT_ZH,
        weight: 700,
        fill: onInk(p.paper, 4.5),
        ls: 8,
        opacity: 0.6,
      },
      eyebrow(d),
    ) +
    T(
      {
        x: W - MARGIN,
        y: numBase,
        fs: numFs,
        family: FONT_ZH,
        weight: 900,
        fill: "none",
        anchor: "end",
        extra: ` stroke="${onInk(p.paper)}" stroke-width="3" stroke-opacity="0.35"`,
      },
      numeral,
    ) +
    T(
      { x: MARGIN, y: anchor, fs, family: FONT_ZH_SERIF, weight: 900, fill: onInk(p.paper) },
      d.titleL1,
    ) +
    T(
      {
        x: MARGIN,
        y: anchor + Y(180),
        fs,
        family: FONT_ZH_SERIF,
        weight: 900,
        fill: onInk(p.brand),
        italic: true,
      },
      d.titleL2,
    ) +
    T(
      {
        x: MARGIN,
        y: Y(1235),
        fs: fitLine(d.dateRange, W - MARGIN * 2, F(28), 20, FONT_ZH, 700),
        family: FONT_ZH,
        weight: 700,
        fill: onInk(p.paper, 4.5),
        opacity: 0.85,
      },
      d.dateRange,
    ) +
    LINE(0, Y(1290), W, Y(1290), p.paper, ' stroke-width="1" opacity="0.25"') +
    T(
      {
        x: MARGIN,
        y: Y(1340),
        fs: F(22),
        family: FONT_ZH,
        weight: 700,
        fill: onInk(p.accent, 4.5),
        ls: 6,
      },
      tagsLine(d, W * 0.5, F(22), 6),
    ) +
    urlRun(d, W - MARGIN, Y(1340), F(22), p.ink, onInk(p.accent, 4.5), "end", 4)
  );
};

// ── C04 — Editorial Masthead: newspaper masthead, one feature photo ──────────
export const c04EditorialMasthead: CoverTemplate = (d) => {
  const { W, H, Y, F } = geo(d);
  const p = d.palette;
  const onPaper = (want: string, min = 3): string => fill(asSlide(d), want, p.paper, min);
  const ink = onPaper(p.ink);
  const meta = onPaper(p.ink, 4.5);
  const zh = d.locale === "zh";
  const fs = headlinePair(d, W - MARGIN * 2, F(156), F(140), FONT_ZH_SERIF);
  const hero = d.photos[0];
  const cell = { x: MARGIN, y: Y(620), w: W - MARGIN * 2, h: Y(670) };
  const cx = W / 2;
  return (
    R(0, 0, W, H, p.paper) +
    T(
      {
        x: 92,
        y: Y(120),
        fs: F(22),
        family: FONT_ZH,
        weight: 700,
        fill: meta,
        ls: 6,
        opacity: 0.75,
      },
      zh ? "新 加 坡" : "SINGAPORE",
    ) +
    T(
      {
        x: cx,
        y: Y(124),
        fs: F(64),
        family: FONT_ZH_SERIF,
        weight: 700,
        fill: ink,
        anchor: "middle",
        italic: true,
      },
      "SG Today",
    ) +
    T(
      {
        x: W - 92,
        y: Y(120),
        fs: F(22),
        family: FONT_ZH,
        weight: 700,
        fill: meta,
        anchor: "end",
        ls: 6,
        opacity: 0.75,
      },
      "EST. 2024",
    ) +
    LINE(0, Y(140), W, Y(140), ink, ' stroke-width="1" opacity="0.18"') +
    T(
      {
        x: cx,
        y: Y(180),
        fs: F(22),
        family: FONT_ZH,
        weight: 700,
        fill: onPaper(p.brand, 4.5),
        anchor: "middle",
        ls: 8,
      },
      zh ? "周 末 指 南 · 免 费" : "THE WEEKLY GUIDE · FREE",
    ) +
    T(
      { x: MARGIN, y: Y(300) + fs * 0.84, fs, family: FONT_ZH_SERIF, weight: 900, fill: ink },
      d.titleL1,
    ) +
    T(
      {
        x: MARGIN,
        y: Y(300) + fs * 0.84 + lineGap(fs, 1.1),
        fs,
        family: FONT_ZH_SERIF,
        weight: 900,
        fill: onPaper(p.brand),
        italic: true,
      },
      d.titleL2,
    ) +
    (hero === undefined
      ? R(cell.x, cell.y, cell.w, cell.h, p.brand, ' opacity="0.18"')
      : IMG(hero, cell.x, cell.y, cell.w, cell.h)) +
    T(
      {
        x: MARGIN,
        y: Y(1330),
        fs: F(36),
        family: FONT_ZH_SERIF,
        weight: 700,
        fill: ink,
        italic: true,
      },
      clip(d.dateRange, W * 0.56, F(36), FONT_ZH_SERIF, 700),
    ) +
    T(
      {
        x: W - MARGIN,
        y: Y(1330),
        fs: F(26),
        family: FONT_ZH,
        weight: 700,
        fill: meta,
        anchor: "end",
        ls: 8,
        opacity: 0.75,
      },
      tagsLine(d, W * 0.3, F(26), 8),
    ) +
    T(
      {
        x: MARGIN,
        y: Y(1390),
        fs: F(20),
        family: FONT_ZH,
        weight: 700,
        fill: meta,
        ls: 6,
        opacity: 0.55,
      },
      d.issue,
    ) +
    urlRun(d, cx, Y(1390), F(22), p.paper, meta, "middle", 8) +
    T(
      {
        x: W - MARGIN,
        y: Y(1390),
        fs: F(20),
        family: FONT_ZH,
        weight: 700,
        fill: meta,
        anchor: "end",
        ls: 6,
        opacity: 0.55,
      },
      zh ? "周六–周日" : "SAT–SUN",
    )
  );
};

// ── C05 — Programme Listing: brand band, serif title, stamp, text-only rows ──
export const c05ProgrammeListing: CoverTemplate = (d) => {
  const { W, H, Y, F } = geo(d);
  const p = d.palette;
  const onPaper = (want: string, min = 3): string => fill(asSlide(d), want, p.paper, min);
  const onBrand = (want: string, min = 3): string => fill(asSlide(d), want, p.brand, min);
  const zh = d.locale === "zh";
  const ink = onPaper(p.ink, 4.5);
  const fs = headlinePair(d, W - MARGIN - 320, F(128), F(116), FONT_ZH_SERIF);
  const rows = d.listings.slice(0, 5);
  const rows0 = Y(620);
  const rowsH = Y(610);
  const rowH = rows.length > 0 ? Math.max(Y(120), rowsH / rows.length) : rowsH;
  // The title column starts after the widest day chip, not at a constant.
  const chipW = Math.max(
    0,
    ...rows.map((r) =>
      measureTextExact(r.day, F(22), { family: FONT_ZH, weight: 800, letterSpacing: 6 }),
    ),
  );
  const titleX = MARGIN + chipW + 28;
  const venueW = 180;
  const titleW = W - 96 - venueW - 24 - titleX;
  const listing = rows
    .map((r, i) => {
      const y = rows0 + i * rowH;
      const base = y + F(44) * 0.84 + Y(20);
      return (
        T(
          {
            x: MARGIN,
            y: base,
            fs: F(22),
            family: FONT_ZH,
            weight: 800,
            fill: onPaper(p.brand, 4.5),
            ls: 6,
          },
          r.day,
        ) +
        T(
          { x: titleX, y: base, fs: F(44), family: FONT_ZH_SERIF, weight: 700, fill: ink },
          clip(r.title, titleW, F(44), FONT_ZH_SERIF, 700),
        ) +
        T(
          {
            x: W - 96,
            y: base,
            fs: F(22),
            family: FONT_ZH,
            weight: 700,
            fill: ink,
            anchor: "end",
            ls: 6,
            opacity: 0.65,
          },
          clip(r.venue, 180, F(22), FONT_ZH, 700, 6),
        ) +
        LINE(
          MARGIN,
          y + rowH - Y(24),
          W - MARGIN,
          y + rowH - Y(24),
          p.ink,
          ' stroke-width="1" opacity="0.25" stroke-dasharray="2 6"',
        )
      );
    })
    .join("");
  const sx = W - 152;
  const sy = Y(320);
  const stampR = F(90);
  return (
    R(0, 0, W, H, p.paper) +
    R(0, 0, W, Y(130), p.brand) +
    T(
      {
        x: MARGIN,
        y: Y(86),
        fs: F(56),
        family: FONT_ZH_SERIF,
        weight: 700,
        fill: onBrand(p.paper),
        italic: true,
      },
      "SG Today",
    ) +
    T(
      {
        x: W - MARGIN,
        y: Y(82),
        fs: F(22),
        family: FONT_ZH,
        weight: 700,
        fill: onBrand(p.paper, 4.5),
        anchor: "end",
        ls: 6,
      },
      d.issue,
    ) +
    T(
      {
        x: MARGIN,
        y: Y(200),
        fs: F(24),
        family: FONT_ZH,
        weight: 700,
        fill: ink,
        ls: 6,
        opacity: 0.75,
      },
      `${zh ? "周末节目" : "PROGRAMME"} · ${d.dateRange}`,
    ) +
    T(
      {
        x: MARGIN,
        y: Y(270) + fs * 0.84,
        fs,
        family: FONT_ZH_SERIF,
        weight: 900,
        fill: onPaper(p.brand),
      },
      d.titleL1,
    ) +
    T(
      {
        x: MARGIN,
        y: Y(270) + fs * 0.84 + lineGap(fs, 1.1),
        fs,
        family: FONT_ZH_SERIF,
        weight: 900,
        fill: onPaper(p.accent),
        italic: true,
      },
      d.titleL2,
    ) +
    // The stamp is a rect with rx = r — a circle the placement parser measures.
    `<g transform="rotate(-6 ${sx} ${sy})">` +
    R(
      sx - stampR,
      sy - stampR,
      stampR * 2,
      stampR * 2,
      "none",
      ` rx="${stampR}" stroke="${p.brand}" stroke-opacity="0.55" stroke-width="2"`,
    ) +
    T(
      {
        x: sx,
        y: sy - F(6),
        fs: F(22),
        family: FONT_ZH,
        weight: 800,
        fill: onPaper(p.brand, 4.5),
        anchor: "middle",
        ls: 4,
        opacity: 0.85,
      },
      zh ? "免费" : "FREE",
    ) +
    T(
      {
        x: sx,
        y: sy + F(26),
        fs: F(22),
        family: FONT_ZH,
        weight: 800,
        fill: onPaper(p.brand, 4.5),
        anchor: "middle",
        ls: 4,
        opacity: 0.85,
      },
      zh ? "指南" : "GUIDE",
    ) +
    `</g>` +
    listing +
    LINE(
      0,
      Y(1320),
      W,
      Y(1320),
      p.brand,
      ' stroke-width="1" opacity="0.7" stroke-dasharray="4 4"',
    ) +
    urlRun(d, W / 2, Y(1380), F(26), p.paper, ink, "middle", 6)
  );
};

// ── C06 — Photo Grid Stacked: 2×2 photos above, an ink title panel below ──────
export const c06PhotoGridStacked: CoverTemplate = (d) => {
  const { W, H, Y, F } = geo(d);
  const p = d.palette;
  const onInk = (want: string, min = 3): string => fill(asSlide(d), want, p.ink, min);
  const outer = 56;
  const gap = 32;
  const gridTop = Y(64);
  const gridBottom = Y(800);
  const cw = (W - outer * 2 - gap) / 2;
  const ch = (gridBottom - gridTop - gap) / 2;
  const photos = d.photos.slice(0, 4);
  const cells = photos
    .map((ph, i) =>
      IMG(ph, outer + (i % 2) * (cw + gap), gridTop + Math.floor(i / 2) * (ch + gap), cw, ch),
    )
    .join("");
  const cx = W / 2;
  const fs = display(d.titleL1 + d.titleL2, F(126), F(116));
  const whole = `${d.titleL1} ${d.titleL2}`;
  const oneLine = fitLine(whole, W - MARGIN * 2, fs, 72, FONT_ZH_SERIF, 900);
  // L1 roman + L2 italic on one baseline when they fit; else two baselines.
  const stacked = oneLine < fs * 0.8;
  // Two stacked lines must fit between the kicker (Y880) and the schedule row
  // (Y1190); one line sits on the panel's classic baseline.
  const size = stacked
    ? Math.min(headlinePair(d, W - MARGIN * 2, fs, fs, FONT_ZH_SERIF), Math.floor(Y(190) / 2.15))
    : oneLine;
  const y1 = Y(1000);
  const b1 = Y(910) + size * 0.84;
  const title = stacked
    ? T(
        {
          x: cx,
          y: b1,
          fs: size,
          family: FONT_ZH_SERIF,
          weight: 900,
          fill: onInk(p.paper),
          anchor: "middle",
        },
        d.titleL1,
      ) +
      T(
        {
          x: cx,
          y: b1 + lineGap(size, 1.05),
          fs: size,
          family: FONT_ZH_SERIF,
          weight: 900,
          fill: onInk(p.brand),
          anchor: "middle",
          italic: true,
        },
        d.titleL2,
      )
    : `<text x="${cx}" y="${y1}" font-size="${size}" font-family='${FONT_ZH_SERIF}' font-weight="900" fill="${onInk(p.paper)}" text-anchor="middle">${escapeXml(d.titleL1)} <tspan fill="${onInk(p.brand)}" font-style="italic">${escapeXml(d.titleL2)}</tspan></text>`;
  return (
    R(0, 0, W, H, p.ink) +
    cells +
    T(
      {
        x: cx,
        y: Y(880),
        fs: F(28),
        family: FONT_ZH,
        weight: 800,
        fill: onInk(p.brand, 4.5),
        anchor: "middle",
        ls: 10,
      },
      eyebrow(d),
    ) +
    title +
    T(
      {
        x: cx,
        y: Y(1190),
        fs: fitLine(d.dateRange, W - MARGIN * 2, F(32), 20, FONT_ZH, 700),
        family: FONT_ZH,
        weight: 700,
        fill: onInk(p.paper, 4.5),
        anchor: "middle",
        opacity: 0.85,
      },
      d.dateRange,
    ) +
    LINE(cx - 100, Y(1236), cx + 100, Y(1236), p.paper, ' stroke-width="1" opacity="0.4"') +
    T(
      {
        x: cx,
        y: Y(1282),
        fs: F(28),
        family: FONT_ZH,
        weight: 700,
        fill: onInk(p.brand, 4.5),
        anchor: "middle",
        ls: 10,
      },
      tagsLine(d, W - MARGIN * 2, F(28), 10),
    ) +
    urlRun(d, cx, Y(1336), F(28), p.ink, onInk(p.paper, 4.5), "middle")
  );
};

// ── C07 — Swiss Color Block: hard split, the count as the entry, roman only ──
export const c07SwissColorBlock: CoverTemplate = (d) => {
  const { W, H, Y, F } = geo(d);
  const p = d.palette;
  const onInk = (want: string, min = 3): string => fill(asSlide(d), want, p.ink, min);
  const onPaper = (want: string, min = 3): string => fill(asSlide(d), want, p.paper, min);
  const onAccent = (want: string, min = 3): string => fill(asSlide(d), want, p.accent, min);
  const zh = d.locale === "zh";
  const numeral = String(d.count);
  const numFs = F(352);
  const numW = measureTextExact(numeral, numFs, { family: FONT_ZH, weight: 900 });
  const word = zh ? d.countWord : d.countWord.toUpperCase();
  const wordFs = fitLine(word, W - MARGIN * 2 - numW - 24, F(160), 72, FONT_ZH, 900, 4);
  const base = Y(300) + numFs * 0.72;
  const numBottom = base + numFs * 0.32;
  const ruleY = Math.max(Y(560), numBottom + Y(16));
  const schedY = ruleY + Y(60);
  const split = Math.max(Y(720), schedY + Y(70));
  const fs = headlinePair(d, W - MARGIN * 2, F(104), F(96), FONT_ZH);
  const pillFs = F(22);
  const titleBase = split + Y(140) + fs * 0.84;
  const pillsTop = titleBase + lineGap(fs, 1.15) + Y(70);
  let px = MARGIN;
  const pills = d.tags
    .slice(0, 5)
    .map((t) => {
      const w = measureTextExact(t, pillFs, { family: FONT_ZH, weight: 700 }) + 56;
      const y = pillsTop;
      const el =
        R(
          px,
          y,
          w,
          pillFs * 2.2,
          "none",
          ` rx="${pillFs * 1.1}" stroke="${onPaper(p.ink)}" stroke-width="2"`,
        ) +
        T(
          {
            x: px + w / 2,
            y: y + pillFs * 1.5,
            fs: pillFs,
            family: FONT_ZH,
            weight: 700,
            fill: onPaper(p.ink, 4.5),
            anchor: "middle",
          },
          t,
        );
      px += w + 12;
      return el;
    })
    .join("");
  const cta0 = H - Y(80);
  const [before0] = ctaVerb(d);
  const before = zh ? before0 : before0.toUpperCase();
  return (
    R(0, 0, W, split, p.ink) +
    R(0, split, W, H - split, p.paper) +
    T(
      {
        x: MARGIN,
        y: Y(72),
        fs: F(22),
        family: FONT_ZH,
        weight: 700,
        fill: onInk(p.paper, 4.5),
        ls: 6,
        opacity: 0.85,
      },
      "SG TODAY",
    ) +
    R(W - MARGIN - 200, Y(56), 16, 16, p.accent) +
    T(
      {
        x: W - MARGIN,
        y: Y(72),
        fs: F(22),
        family: FONT_ZH,
        weight: 700,
        fill: onInk(p.paper, 4.5),
        anchor: "end",
        ls: 6,
      },
      zh ? d.kicker : d.kicker.toUpperCase(),
    ) +
    T(
      { x: MARGIN, y: base, fs: numFs, family: FONT_ZH, weight: 900, fill: onInk(p.paper) },
      numeral,
    ) +
    T(
      {
        x: MARGIN + numW + 24,
        y: base,
        fs: wordFs,
        family: FONT_ZH,
        weight: 900,
        fill: onInk(p.accent),
        ls: 4,
      },
      word,
    ) +
    LINE(0, ruleY, W, ruleY, p.paper, ' stroke-width="1" opacity="0.45"') +
    T(
      {
        x: MARGIN,
        y: schedY,
        fs: fitLine(d.dateRange, W - MARGIN * 2, F(28), 20, FONT_ZH, 700),
        family: FONT_ZH,
        weight: 700,
        fill: onInk(p.paper, 4.5),
      },
      d.dateRange,
    ) +
    T(
      { x: MARGIN, y: titleBase, fs, family: FONT_ZH, weight: 900, fill: onPaper(p.ink) },
      d.titleL1,
    ) +
    T(
      {
        x: MARGIN,
        y: titleBase + lineGap(fs, 1.15),
        fs,
        family: FONT_ZH,
        weight: 900,
        fill: onPaper(p.ink),
      },
      d.titleL2,
    ) +
    pills +
    R(0, cta0, W, H - cta0, p.accent) +
    `<text x="${W / 2}" y="${(cta0 + Y(50)).toFixed(1)}" font-size="${F(28)}" font-family='${FONT_ZH}' font-weight="700" fill="${onAccent(p.paper, 4.5)}" text-anchor="middle" letter-spacing="6">${escapeXml(before)}<tspan font-weight="900" fill="${onAccent(p.ink, 4.5)}">SGTODAY.SG</tspan></text>`
  );
};

/** The cover templates the catalog names, keyed by slug. `C01` is legacy and not here. */
export const COVERS: Record<string, CoverTemplate> = {
  "C02-grid-overlay": c02GridOverlay,
  "C03-duotone-type": c03DuotoneType,
  "C04-editorial-masthead": c04EditorialMasthead,
  "C05-programme-listing": c05ProgrammeListing,
  "C06-photo-grid-stacked": c06PhotoGridStacked,
  "C07-swiss-color-block": c07SwissColorBlock,
};

/** Render a cover as a complete SVG document. Throws on an unknown slug. */
export function renderCover(slug: string, d: CoverData): string {
  const t = COVERS[slug];
  if (t === undefined)
    throw new Error(
      `covers: unknown template ${JSON.stringify(slug)} — one of ${Object.keys(COVERS).join(", ")}`,
    );
  const { w: W, h: H } = d.canvas;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    R(0, 0, W, H, d.palette.paper) +
    t(d) +
    `</svg>`
  );
}

/** The catalog's signal-driven selector, in the order it is written. */
export interface CoverSignals {
  /** Visually distinct hero photos among the carousel's events. */
  nDistinct: number;
  /** Photos that look alike (same poster template, same source). */
  nSimilar: number;
  hasMarqueeHero: boolean;
  lowPhotoAppeal: boolean;
  /** The post leads with a count (`9 picks`, `12 free events`). */
  countHeadline: boolean;
}
/**
 * Every template the signals allow, best first: the catalog's rules in their
 * written order, then the rest in the catalog's own fallback order. Phase A
 * de-collides consecutive themes by walking down this list, so a theme whose
 * first choice is taken gets its NEXT-best, not an arbitrary one.
 */
export function rankCoverTemplates(s: CoverSignals): Array<keyof typeof COVERS> {
  const out: string[] = [];
  const add = (t: keyof typeof COVERS): void => {
    if (!out.includes(t)) out.push(t);
  };
  if (s.nDistinct <= 1) add("C03-duotone-type");
  if (s.hasMarqueeHero && s.nDistinct <= 3) add("C04-editorial-masthead");
  if (s.lowPhotoAppeal) add("C05-programme-listing");
  if (s.nDistinct >= 4 && s.nSimilar >= 3) add("C06-photo-grid-stacked");
  if (s.countHeadline) add("C07-swiss-color-block");
  if (s.nDistinct >= 6) add("C02-grid-overlay");
  add("C06-photo-grid-stacked");
  // Fallbacks a photo-poor post can still carry, then the photo-led ones.
  if (s.nDistinct <= 3) add("C05-programme-listing");
  if (s.nDistinct <= 3) add("C03-duotone-type");
  for (const t of [
    "C07-swiss-color-block",
    "C04-editorial-masthead",
    "C02-grid-overlay",
    "C05-programme-listing",
    "C03-duotone-type",
  ] as const) {
    if (t === "C04-editorial-masthead" && s.nDistinct === 0) continue;
    if (t === "C02-grid-overlay" && s.nDistinct < 4) continue;
    add(t);
  }
  return out as Array<keyof typeof COVERS>;
}

/** The catalog's signal-driven selector: the first template the signals allow. */
export function pickCoverTemplate(s: CoverSignals): keyof typeof COVERS {
  return rankCoverTemplates(s)[0];
}

/**
 * Assign one template per theme in FEED order so no two consecutive themes
 * share one: each theme takes the best of its ranking that differs from the
 * previous theme's assignment. Consecutive days in the same feed must not
 * look like the same post.
 */
export function assignCoverTemplates(ranked: ReadonlyArray<ReadonlyArray<string>>): string[] {
  const out: string[] = [];
  for (const [i, ranks] of ranked.entries()) {
    const prev = out[i - 1];
    out.push(ranks.find((t) => t !== prev) ?? ranks[0]);
  }
  return out;
}
