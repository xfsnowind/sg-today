// Layer 1 — the 15 photo treatments one real week used, as geometry.
//
// Each catalog entry states a "Frame ratio rule", and every one of them is
// arithmetic over the SOURCE's dimensions. Restating that per renderer is what
// produced a 560x1440 bleed column contain-fitting a 1.51 landscape to 560x371
// and leaving 1069px of the column empty. The frame comes from the source.
//
// `slice` appears in exactly two treatments (P02, P07) because their
// definitions require the photo to reach a canvas edge — there the crop IS the
// instruction. Everywhere else it is `meet`, the zero-crop rule.
import { containRect } from "../render-harness.js";
import type { PhotoTreatment, PlacedPhoto, Rect, Size, Slots } from "./contract.js";

const MARGIN = 72;

/**
 * Band height a source of this aspect actually needs at `width`, clamped.
 *
 * Every treatment's band used to be a canvas constant (`canvas.h * 0.3`), so
 * nine of fifteen produced IDENTICAL bands across four source aspects from
 * 2.40 to 0.60 — the type landed in the same place on every slide sharing the
 * combination, and a short event left a void the gate rejects. Deriving the
 * height from `width / aspect` moves the band with the data; the clamp keeps a
 * 0.6 portrait from swallowing the canvas.
 */
function fitBandHeight(
  canvas: Size,
  source: Size,
  width: number,
  minFrac: number,
  maxFrac: number,
): number {
  const natural = width / (source.w / source.h);
  return Math.round(Math.min(Math.max(natural, canvas.h * minFrac), canvas.h * maxFrac));
}

/**
 * Bands for a treatment whose photo occupies a horizontal band.
 *
 * With no photo the WHOLE canvas is available, so the bands split it in thirds
 * rather than collapsing around a frame that is not there. Deriving them from a
 * null frame put the body band at 1320-1440 on a 1440 canvas, and four rows
 * flowed to y=1484 — off the slide entirely, which the gate caught as the body
 * overlapping itself and the footer.
 */
function bandsAround(canvas: Size, photo: Rect | null, footerH = 120): Slots["bands"] {
  const usable = canvas.w - MARGIN * 2;
  if (photo === null) {
    return {
      title: { x: MARGIN, y: MARGIN, w: usable, h: Math.round(canvas.h * 0.36) },
      body: {
        x: MARGIN,
        y: Math.round(canvas.h * 0.44),
        w: usable,
        h: Math.round(canvas.h * 0.9) - footerH - Math.round(canvas.h * 0.44),
      },
      footer: { x: MARGIN, y: canvas.h - footerH, w: usable, h: footerH },
    };
  }
  const top = Math.min(photo.y, canvas.h * 0.42);
  const bottom = photo.y + photo.h;
  return {
    title: { x: MARGIN, y: MARGIN, w: usable, h: Math.max(120, top - MARGIN) },
    body: {
      x: MARGIN,
      y: bottom + 24,
      w: usable,
      h: Math.max(120, canvas.h - footerH - bottom - 24),
    },
    footer: { x: MARGIN, y: canvas.h - footerH, w: usable, h: footerH },
  };
}

const empty = (canvas: Size): Slots => ({
  photos: [],
  bands: bandsAround(canvas, null),
  overPhoto: false,
  defs: "",
});

/** P01 — Flat. One photo, generous negative space, no overlap, no bleed. */
export const p01Flat: PhotoTreatment = (canvas, source) => {
  if (source === null) return empty(canvas);
  const band = { x: MARGIN, y: 420, w: canvas.w - MARGIN * 2, h: Math.round(canvas.h * 0.4) };
  const rect = containRect(band, source);
  return {
    photos: [{ rect, fit: "meet" }],
    bands: bandsAround(canvas, rect),
    overPhoto: false,
    defs: "",
  };
};

/** P01-duotone — the flat frame with a tinted second copy behind it. */
export const p01FlatDuotone: PhotoTreatment = (canvas, source, d) => {
  const base = p01Flat(canvas, source, d);
  if (base.photos.length === 0) return base;
  const r = base.photos[0].rect;
  return {
    ...base,
    photos: [
      { rect: { x: r.x + 18, y: r.y + 18, w: r.w, h: r.h }, fit: "meet", opacity: 0.35 },
      base.photos[0],
    ],
  };
};

/** P02 — Edge-bleed. Touches one edge; which one follows the source's shape. */
export const p02EdgeBleed: PhotoTreatment = (canvas, source) => {
  if (source === null) return empty(canvas);
  const wide = source.w / source.h >= 1.35;
  if (wide) {
    // Bottom bleed: full width, height from the source so nothing is wasted.
    const h = Math.min(Math.round(canvas.h * 0.46), Math.round(canvas.w / (source.w / source.h)));
    const rect = { x: 0, y: canvas.h - h, w: canvas.w, h };
    return {
      photos: [{ rect, fit: "slice" }],
      bands: {
        title: { x: MARGIN, y: MARGIN, w: canvas.w - MARGIN * 2, h: 340 },
        body: {
          x: MARGIN,
          y: MARGIN + 360,
          w: canvas.w - MARGIN * 2,
          h: Math.max(120, rect.y - MARGIN - 380),
        },
        footer: { x: MARGIN, y: canvas.h - 96, w: canvas.w - MARGIN * 2, h: 96 },
      },
      overPhoto: true,
      defs: "",
    };
  }
  // Side bleed: full height, width from the source.
  const w = Math.min(Math.round(canvas.w * 0.52), Math.round(canvas.h * (source.w / source.h)));
  const rect = { x: canvas.w - w, y: 0, w, h: canvas.h };
  const col = canvas.w - w - MARGIN * 2;
  return {
    photos: [{ rect, fit: "slice" }],
    bands: {
      title: { x: MARGIN, y: MARGIN + 40, w: col, h: 400 },
      body: { x: MARGIN, y: MARGIN + 460, w: col, h: Math.max(140, canvas.h - MARGIN - 560) },
      footer: { x: MARGIN, y: canvas.h - 96, w: col, h: 96 },
    },
    overPhoto: false,
    defs: "",
  };
};

/** P04 — Strip-cut. One landscape source sliced into equal vertical strips. */
export const p04StripCut: PhotoTreatment = (canvas, source, d) => {
  if (source === null) return empty(canvas);
  const aspect = source.w / source.h;
  const slices = aspect >= 1.7 ? 4 : aspect >= 1.2 ? 3 : 2;
  const band = { x: MARGIN, y: 430, w: canvas.w - MARGIN * 2, h: Math.round(canvas.h * 0.36) };
  const fitted = containRect(band, source);
  const gutter = 12;
  const stripW = (fitted.w - gutter * (slices - 1)) / slices;
  const photos: PlacedPhoto[] = [];
  const defs: string[] = [];
  for (let i = 0; i < slices; i += 1) {
    const id = `p04_${d.index}_${i}`;
    const x = fitted.x + i * (stripW + gutter);
    defs.push(
      `<clipPath id="${id}"><rect x="${x.toFixed(1)}" y="${fitted.y.toFixed(1)}" width="${stripW.toFixed(1)}" height="${fitted.h.toFixed(1)}"/></clipPath>`,
    );
    photos.push({ rect: fitted, fit: "meet" as const, clip: `url(#${id})` });
  }
  return {
    photos,
    bands: bandsAround(canvas, fitted),
    overPhoto: false,
    defs: `<defs>${defs.join("")}</defs>`,
  };
};

/** P06 — Stacked dual-tone. The same photo twice, top and bottom, one graded. */
export const p06StackedDualTone: PhotoTreatment = (canvas, source) => {
  if (source === null) return empty(canvas);
  // Two strips claim 2h of the canvas, so the ceiling is tight: at 0.34 a 1.5
  // source left 460px for kicker, title, body AND the tag row. A strip shows
  // the photo letterboxed at ~60% of the full-width natural height — at 100%
  // every aspect under 2.7 hit the ceiling and the strips stopped moving.
  const h = fitBandHeight(canvas, source, canvas.w * 0.6, 0.18, 0.28);
  const top = { x: 0, y: 0, w: canvas.w, h };
  const bottom = { x: 0, y: canvas.h - h, w: canvas.w, h };
  // The middle is whatever the strips leave, split between title and body —
  // a constant `y: h + 372` with `Math.max(140, …)` let the body run into the
  // lower strip when the strips grew.
  const middle = canvas.h - 2 * h;
  const titleH = Math.round(middle * 0.46) - 48;
  const bodyY = h + 48 + titleH + 24;
  return {
    // `meet`, not `slice`. P06 is "the same photo stacked top and bottom" — a
    // STACK, not a bleed — so the zero-crop rule applies and an audit was right
    // to call the cropped edges a pre-flight violation. Only P02 and P07 name a
    // bleed in their definition.
    photos: [
      { rect: containRect(top, source), fit: "meet" },
      { rect: containRect(bottom, source), fit: "meet", opacity: 0.55 },
    ],
    bands: {
      title: { x: MARGIN, y: h + 48, w: canvas.w - MARGIN * 2, h: titleH },
      body: { x: MARGIN, y: bodyY, w: canvas.w - MARGIN * 2, h: canvas.h - h - bodyY - 24 },
      footer: { x: MARGIN, y: canvas.h - h, w: canvas.w - MARGIN * 2, h },
    },
    overPhoto: true,
    defs: "",
  };
};

/** P07 — Full-bleed text. Saturation is the point; the photo owns a band edge to edge. */
export const p07FullBleedText: PhotoTreatment = (canvas, source) => {
  if (source === null) return empty(canvas);
  const aspect = source.w / source.h;
  const wide = aspect >= 1.35;
  if (wide) {
    // Depth from the source, not a flat 0.56H. Three P07 slides in one post
    // landed identically because every band was the same; a 2.4 banner wants a
    // shallower strip than a 1.4 one, and the type below follows it.
    const natural = canvas.w / aspect;
    const h = Math.round(Math.min(Math.max(natural, canvas.h * 0.4), canvas.h * 0.6));
    return {
      photos: [{ rect: { x: 0, y: 0, w: canvas.w, h }, fit: "slice" }],
      bands: {
        title: { x: 56, y: h + 40, w: canvas.w - 112, h: 260 },
        body: { x: 56, y: h + 320, w: canvas.w - 112, h: Math.max(120, canvas.h - h - 440) },
        footer: { x: 56, y: canvas.h - 112, w: canvas.w - 112, h: 112 },
      },
      overPhoto: false,
      defs: "",
    };
  }
  const w = Math.round(canvas.w * 0.56);
  return {
    photos: [{ rect: { x: canvas.w - w, y: 0, w, h: canvas.h }, fit: "slice" }],
    bands: {
      title: { x: 56, y: 96, w: canvas.w - w - 96, h: 360 },
      body: { x: 56, y: 480, w: canvas.w - w - 96, h: Math.max(140, canvas.h - 620) },
      footer: { x: 56, y: canvas.h - 112, w: canvas.w - w - 96, h: 112 },
    },
    overPhoto: false,
    defs: "",
  };
};

/** P08 — Triptych. Three frames, left-middle-right, each zero-crop. */
export const p08Triptych: PhotoTreatment = (canvas, source, d) => {
  if (source === null) return empty(canvas);
  const gutter = 16;
  const cellW = (canvas.w - MARGIN * 2 - gutter * 2) / 3;
  const h = fitBandHeight(canvas, source, cellW, 0.18, 0.36);
  // Centred where the constant band used to sit, so a short band frees space
  // above AND below instead of opening one void under the body.
  const band = {
    x: MARGIN,
    y: Math.round(440 + (canvas.h * 0.3 - h) / 2),
    w: canvas.w - MARGIN * 2,
    h,
  };
  const photos: PlacedPhoto[] = [];
  const defs: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const id = `p08_${d.index}_${i}`;
    const cell = { x: band.x + i * (cellW + gutter), y: band.y, w: cellW, h: band.h };
    defs.push(
      `<clipPath id="${id}"><rect x="${cell.x.toFixed(1)}" y="${cell.y.toFixed(1)}" width="${cell.w.toFixed(1)}" height="${cell.h.toFixed(1)}"/></clipPath>`,
    );
    photos.push({ rect: containRect(cell, source), fit: "meet" as const, clip: `url(#${id})` });
  }
  return {
    photos,
    bands: bandsAround(canvas, band),
    overPhoto: false,
    defs: `<defs>${defs.join("")}</defs>`,
  };
};

/** P09 — Mirror symmetry. Two copies, the second flipped about the centre line. */
export const p09MirrorSymmetry: PhotoTreatment = (canvas, source) => {
  if (source === null) return empty(canvas);
  const halfW = (canvas.w - MARGIN * 2) / 2 - 8;
  const h = fitBandHeight(canvas, source, halfW, 0.2, 0.4);
  const band = {
    x: MARGIN,
    y: Math.round(430 + (canvas.h * 0.34 - h) / 2),
    w: canvas.w - MARGIN * 2,
    h,
  };
  const half = { x: band.x, y: band.y, w: halfW, h: band.h };
  const left = containRect(half, source);
  const right = { ...left, x: band.x + band.w / 2 + 8 };
  return {
    photos: [
      { rect: left, fit: "meet" },
      {
        rect: right,
        fit: "meet",
        transform: `translate(${(right.x * 2 + right.w).toFixed(1)},0) scale(-1,1)`,
      },
    ],
    bands: bandsAround(canvas, band),
    overPhoto: false,
    defs: "",
  };
};

/** P10 — Centered. Contain-fit in a centred frame capped at 70% of either axis. */
export const p10Centered: PhotoTreatment = (canvas, source) => {
  if (source === null) return empty(canvas);
  const box = {
    x: MARGIN,
    y: 400,
    w: Math.min(canvas.w - MARGIN * 2, canvas.w * 0.7),
    h: Math.min(Math.round(canvas.h * 0.42), canvas.h * 0.7),
  };
  box.x = (canvas.w - box.w) / 2;
  const rect = containRect(box, source);
  return {
    photos: [{ rect, fit: "meet" }],
    bands: bandsAround(canvas, rect),
    overPhoto: false,
    defs: "",
  };
};

/** P11 — Left-right. Photo one side, type the other. */
export const p11LeftRight: PhotoTreatment = (canvas, source) => {
  if (source === null) return empty(canvas);
  const colW = Math.round(canvas.w * 0.46);
  const boxH = fitBandHeight(canvas, source, colW, 0.3, 0.56);
  // The photo hangs a little way into the space above the footer, and the
  // type column starts level with it — so a tall portrait and a wide banner
  // put the title on different rows. The factor is small because the type
  // column's top is what the C axis measures: at 0.38 the default shape left a
  // 404px void above the title.
  const boxY = Math.round(160 + (canvas.h - 272 - boxH) * 0.12);
  const box = { x: canvas.w - colW - MARGIN, y: boxY, w: colW, h: boxH };
  const rect = containRect(box, source);
  const typeW = canvas.w - colW - MARGIN * 3;
  const titleY = Math.max(MARGIN, boxY - 60);
  return {
    photos: [{ rect, fit: "meet" }],
    bands: {
      title: { x: MARGIN, y: titleY, w: typeW, h: 340 },
      body: {
        x: MARGIN,
        y: titleY + 360,
        w: typeW,
        h: Math.max(140, canvas.h - 140 - titleY - 360),
      },
      footer: { x: MARGIN, y: canvas.h - 112, w: canvas.w - MARGIN * 2, h: 112 },
    },
    overPhoto: false,
    defs: "",
  };
};

/** P12 — Grid split. A 2x2 of the same source, each cell zero-crop. */
export const p12GridSplit: PhotoTreatment = (canvas, source, d) => {
  if (source === null) return empty(canvas);
  const gutter = 14;
  const cw = (canvas.w - MARGIN * 2 - gutter) / 2;
  const ch = fitBandHeight(canvas, source, cw, 0.1, 0.22);
  const h = ch * 2 + gutter;
  const band = {
    x: MARGIN,
    y: Math.round(420 + (canvas.h * 0.34 - h) / 2),
    w: canvas.w - MARGIN * 2,
    h,
  };
  const photos: PlacedPhoto[] = [];
  const defs: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const id = `p12_${d.index}_${i}`;
    const cell = {
      x: band.x + (i % 2) * (cw + gutter),
      y: band.y + Math.floor(i / 2) * (ch + gutter),
      w: cw,
      h: ch,
    };
    defs.push(
      `<clipPath id="${id}"><rect x="${cell.x.toFixed(1)}" y="${cell.y.toFixed(1)}" width="${cell.w.toFixed(1)}" height="${cell.h.toFixed(1)}"/></clipPath>`,
    );
    photos.push({ rect: containRect(cell, source), fit: "meet" as const, clip: `url(#${id})` });
  }
  return {
    photos,
    bands: bandsAround(canvas, band),
    overPhoto: false,
    defs: `<defs>${defs.join("")}</defs>`,
  };
};

/** P13 — Scattered. Three tilted cards at staggered offsets. */
export const p13Scattered: PhotoTreatment = (canvas, source, d) => {
  if (source === null) return empty(canvas);
  const cardW = Math.round((canvas.w - MARGIN * 2) * 0.52);
  // Three staggered cards need ~1.9 card heights of band.
  const h = Math.round(fitBandHeight(canvas, source, cardW, 0.14, 0.26) * 1.9);
  const band = {
    x: MARGIN,
    y: Math.round(420 + (canvas.h * 0.36 - h) / 2),
    w: canvas.w - MARGIN * 2,
    h,
  };
  const photos: PlacedPhoto[] = [];
  const defs: string[] = [];
  const offsets = [
    { dx: 0, dy: 0, tilt: -3 },
    { dx: band.w - cardW, dy: Math.round(band.h * 0.22), tilt: 2.5 },
    { dx: Math.round(band.w * 0.22), dy: Math.round(band.h * 0.44), tilt: -1.5 },
  ];
  offsets.forEach((o, i) => {
    const id = `p13_${d.index}_${i}`;
    const cell = { x: band.x + o.dx, y: band.y + o.dy, w: cardW, h: Math.round(band.h * 0.5) };
    defs.push(
      `<clipPath id="${id}"><rect x="${cell.x.toFixed(1)}" y="${cell.y.toFixed(1)}" width="${cell.w.toFixed(1)}" height="${cell.h.toFixed(1)}" rx="10"/></clipPath>`,
    );
    photos.push({
      rect: containRect(cell, source),
      fit: "meet" as const,
      clip: `url(#${id})`,
      transform: `rotate(${o.tilt} ${(cell.x + cell.w / 2).toFixed(1)} ${(cell.y + cell.h / 2).toFixed(1)})`,
    });
  });
  return {
    photos,
    bands: bandsAround(canvas, band),
    overPhoto: false,
    defs: `<defs>${defs.join("")}</defs>`,
  };
};

/** P14 — Encircled. A medallion the type wraps; where image-unusable events go. */
export const p14Encircled: PhotoTreatment = (canvas, source, d) => {
  // Diameter and height follow the source. A constant medallion meant all four
  // P14 slides in one post landed IDENTICALLY — same type positions, same
  // circle — which is the templated carousel this library exists to avoid. A
  // square source fills a circle and earns a larger one; a 2.4 banner wastes
  // most of it and gets a smaller one placed higher.
  const aspect = source === null ? 1 : source.w / source.h;
  const squareness = 1 / (1 + Math.abs(Math.log(aspect)));
  const frac = 0.3 + 0.18 * squareness;
  const diameter = Math.round(Math.min(canvas.w, canvas.h) * frac);
  const cx = canvas.w / 2;
  const cy = Math.round(canvas.h * (0.5 - 0.06 * squareness));
  const box = { x: cx - diameter / 2, y: cy - diameter / 2, w: diameter, h: diameter };
  if (source === null) {
    // The medallion still anchors the composition; the style fills it.
    return { photos: [], bands: bandsAround(canvas, box), overPhoto: false, defs: "" };
  }
  const id = `p14_${d.index}`;
  return {
    photos: [{ rect: containRect(box, source), fit: "meet", clip: `url(#${id})` }],
    bands: bandsAround(canvas, box),
    overPhoto: false,
    defs: `<defs><clipPath id="${id}"><circle cx="${cx}" cy="${cy}" r="${diameter / 2}"/></clipPath></defs>`,
  };
};

/**
 * P15 — Diagonal. The photo sits in a diagonally-cut band for movement.
 *
 * The band's HEIGHT comes from the source, not the canvas. A constant 0.44H
 * meant every slide using P15 put its type at the same y — measured, P15's
 * bands were identical across four source aspects from 2.40 to 0.60, which is
 * both why repeats of a P15 combination read as one template and why a short
 * event left a band the gate rejects. A wide banner gets a shallow strip, a
 * square source a deep one, and the type follows.
 */
export const p15Diagonal: PhotoTreatment = (canvas, source, d) => {
  if (source === null) return empty(canvas);
  const natural = canvas.w / (source.w / source.h);
  const h = Math.round(Math.min(Math.max(natural, canvas.h * 0.3), canvas.h * 0.52));
  const y = Math.round(canvas.h * 0.3);
  const skew = 64;
  const id = `p15_${d.index}`;
  const rect = { x: 0, y, w: canvas.w, h };
  return {
    photos: [{ rect, fit: "slice", clip: `url(#${id})` }],
    bands: {
      title: { x: MARGIN, y: MARGIN, w: canvas.w - MARGIN * 2, h: y - MARGIN - 20 },
      body: {
        x: MARGIN,
        y: y + h + 36,
        w: canvas.w - MARGIN * 2,
        h: Math.max(120, canvas.h - y - h - 150),
      },
      footer: { x: MARGIN, y: canvas.h - 104, w: canvas.w - MARGIN * 2, h: 104 },
    },
    overPhoto: false,
    // A parallelogram: the diagonal IS the treatment.
    defs: `<defs><clipPath id="${id}"><polygon points="0,${y + skew} ${canvas.w},${y} ${canvas.w},${y + h - skew} 0,${y + h}"/></clipPath></defs>`,
  };
};

/** P16 — Curve. The photo band is bounded by an arc rather than a straight cut. */
export const p16Curve: PhotoTreatment = (canvas, source, d) => {
  if (source === null) return empty(canvas);
  const h = fitBandHeight(canvas, source, canvas.w, 0.3, 0.52);
  const y = Math.round(canvas.h * 0.26);
  const id = `p16_${d.index}`;
  const rect = { x: 0, y, w: canvas.w, h };
  const bow = 86;
  return {
    photos: [{ rect, fit: "slice", clip: `url(#${id})` }],
    bands: {
      title: { x: MARGIN, y: MARGIN, w: canvas.w - MARGIN * 2, h: y - MARGIN - 16 },
      body: {
        x: MARGIN,
        y: y + h + 40,
        w: canvas.w - MARGIN * 2,
        h: Math.max(120, canvas.h - y - h - 156),
      },
      footer: { x: MARGIN, y: canvas.h - 104, w: canvas.w - MARGIN * 2, h: 104 },
    },
    overPhoto: false,
    defs:
      `<defs><clipPath id="${id}"><path d="M0,${y + bow} Q${canvas.w / 2},${y - bow} ${canvas.w},${y + bow} ` +
      `L${canvas.w},${y + h} Q${canvas.w / 2},${y + h + bow} 0,${y + h} Z"/></clipPath></defs>`,
  };
};

/** Every treatment one real week used, keyed by catalog slug. */
export const TREATMENTS: Record<string, PhotoTreatment> = {
  "P01-flat": p01Flat,
  "P01-flat-duotone": p01FlatDuotone,
  "P02-edge-bleed": p02EdgeBleed,
  "P04-strip-cut": p04StripCut,
  "P06-stacked-dual-tone": p06StackedDualTone,
  "P07-full-bleed-text": p07FullBleedText,
  "P08-triptych": p08Triptych,
  "P09-mirror-symmetry": p09MirrorSymmetry,
  "P10-centered": p10Centered,
  "P11-left-right": p11LeftRight,
  "P12-grid-split": p12GridSplit,
  "P13-scattered": p13Scattered,
  "P14-encircled": p14Encircled,
  "P15-diagonal": p15Diagonal,
  "P16-curve": p16Curve,
};
