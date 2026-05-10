// Layout: magazine
// Top: brand-coloured masthead bar carrying the SG Today wordmark + issue tag.
// Middle: full-width photo as the dominant hero (≈ 56% of height) — bleeds
//   to both edges, no white margin around it.
// Bottom: a clean white info card (rounded, slight drop shadow) sitting on
//   palette.paper, carrying an "EDITOR'S PICK" eyebrow, a big title +
//   English strapline, a hairline rule, then a three-column stacked metadata
//   row (WHERE / WHEN / PRICE) and the brand CTA pill bottom-right.
//
// Earlier rev had two issues: a tall paper section above the photo (so the
// photo region was small and frequently clipped to the wrong area), plus a
// dark band overlapping the photo bottom (further reducing visible image).
// This rev keeps the magazine identity (masthead, big headline) but lets the
// photo dominate; type sits on its own card below.
//
// 2026-05-10 density refresh: the masthead used to be a 60px stripe with
// no text and the info card had ~240px of dead space below the meta row.
// Both filled — masthead now has the SG TODAY · MAGAZINE wordmark; the
// info card replaces the single venue/time/price line with a three-column
// stacked label/value grid that reaches the card's bottom margin.
import sharp from "sharp";
import { compositeOnBase, renderText } from "../image.js";
import { fitImage } from "./fit-image.js";
import { PLATFORM_DIMENSIONS } from "../types.js";
import {
  FONT_ZH_SERIF,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";
import { drawBrandCta } from "./cta.js";
import { fitTitle, truncateToWidth, decodeEntities } from "./text-fit.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#0d0d0d",
  textMuted: "#5a5a5a",
  paper: "#f4ede0",
  surface: "#ffffff",
};

export const layoutMagazine: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Layout regions:
  //   masthead: y 0..80 (brand colour bar carrying wordmark + issue tag)
  //   photo:    y 80..(80 + photoH)  — full-width
  //   info:     remainder (paper + white card)
  const mastheadH = 80;
  const photoH = Math.round(H * 0.56);
  const photoTop = mastheadH;
  const infoTop = mastheadH + photoH;
  const infoH = H - infoTop;

  // Stage: paper bg
  const stage = await sharp({
    create: { width: W, height: H, channels: 4, background: palette.paper },
  })
    .png()
    .toBuffer();

  const photo = await fitImage(base, W, photoH, palette, { letterboxStyle: "blur" });

  // White info card with rounded top corners
  const cardMargin = 50;
  const cardW = W - cardMargin * 2;
  const cardH = infoH - 50; // leave 30 above + 20 below
  const cardLeft = cardMargin;
  const cardTop = infoTop + 20;

  const cardCanvas = await (async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(cardW + 30, cardH + 30);
    const cx = c.getContext("2d");
    // Drop shadow
    for (let i = 5; i >= 0; i--) {
      cx.fillStyle = `rgba(0,0,0,${0.04 + i * 0.012})`;
      cx.beginPath();
      cx.roundRect(15 + i, 15 + i, cardW - i * 1.2, cardH - i * 1.2, 18);
      cx.fill();
    }
    // Always white — palette.surface is dark on coral / ink / oceanic
    // presets and made the dark headline text vanish into the card.
    cx.fillStyle = "#ffffff";
    cx.beginPath();
    cx.roundRect(15, 15, cardW, cardH, 18);
    cx.fill();
    return Buffer.from(c.toBuffer("image/png"));
  })();

  const textOverlay = renderText(W, H, (c2d) => {
    // ---- Masthead bar — wordmark + issue tag ----
    c2d.fillStyle = palette.brand;
    c2d.fillRect(0, 0, W, mastheadH);
    // Thin paper-colour rule near the bottom edge gives the bar a
    // little texture instead of a flat colour stripe.
    c2d.fillStyle = "rgba(255,255,255,0.35)";
    c2d.fillRect(60, mastheadH - 14, W - 120, 2);
    // Centre wordmark — uppercase, letter-spaced for the magazine vibe.
    c2d.fillStyle = "rgba(255,255,255,0.95)";
    c2d.font = `900 26px ${FONT_ZH_SERIF}`;
    c2d.textAlign = "center";
    c2d.textBaseline = "middle";
    c2d.fillText("SG TODAY  ·  MAGAZINE", W / 2, mastheadH / 2 - 4);
    // Flanking issue / city tags so the bar reads as a real masthead
    // (not just "wordmark + air").
    c2d.font = `600 14px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = "rgba(255,255,255,0.78)";
    c2d.textAlign = "left";
    c2d.fillText("ISSUE 04", 60, mastheadH / 2 - 4);
    c2d.textAlign = "right";
    c2d.fillText("SG · 2026", W - 60, mastheadH / 2 - 4);

    // ---- Info card text ----
    const padX = 44;
    const innerLeft = cardLeft + padX;
    const innerRight = cardLeft + cardW - padX;
    const innerWidth = innerRight - innerLeft;

    // Eyebrow — small uppercase brand-coloured label so the card has a
    // recognisable editorial header line.
    c2d.textAlign = "left";
    c2d.textBaseline = "top";
    const eyebrowY = cardTop + 26;
    c2d.font = `700 14px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.brand;
    c2d.fillText("EDITOR'S PICK  ·  ISSUE 04", innerLeft, eyebrowY);
    c2d.textAlign = "right";
    c2d.fillText("SG TODAY · 2026", innerRight, eyebrowY);
    c2d.textAlign = "left";

    // Headline — bold, max 2 lines. fitTitle auto-detects CJK vs Latin
    // and shrinks the font until it fits the card's inner width, so a
    // long English fallback like "Singapore International Festival of
    // Arts 2026: LACRIMA" no longer overflows the white card.
    const titleRaw = decodeEntities(ctx.titleZh);
    const fitted = fitTitle({
      c2d,
      text: titleRaw,
      maxWidth: innerWidth,
      font: (s) => `900 ${s}px ${FONT_ZH_SERIF}`,
      startSize: 64,
      minSize: 32,
      maxLines: 2,
    });
    const titleSize = fitted.size;
    const titleIsCjk = fitted.isCjk;
    const titleLines = fitted.lines;
    const lineH = titleSize + 8;
    c2d.font = `900 ${titleSize}px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.text;
    const titleTop = eyebrowY + 30;
    for (let i = 0; i < titleLines.length; i++) {
      c2d.fillText(titleLines[i], innerLeft, titleTop + i * lineH);
    }
    const afterTitle = titleTop + titleLines.length * lineH;

    // EN strapline — italic to read as the English subtitle. Skip when the
    // headline already IS the English string (Latin-only title), otherwise
    // the same line gets repeated.
    const enStrap = decodeEntities(ctx.titleEn);
    if (titleIsCjk && enStrap.trim() && enStrap.trim() !== titleRaw.trim()) {
      c2d.font = `italic 500 22px ${FONT_ZH_SERIF}`;
      c2d.fillStyle = palette.textMuted;
      c2d.fillText(enStrap, innerLeft, afterTitle + 6);
    }

    // Hairline rule separating headline block from the metadata grid.
    const ruleY = afterTitle + 48;
    c2d.fillStyle = "rgba(0,0,0,0.16)";
    c2d.fillRect(innerLeft, ruleY, innerWidth, 1);

    // ---- Stacked metadata grid: WHERE / WHEN / PRICE ----
    // Each column has a brand-coloured label on top and a serif value
    // underneath. The WHERE column is dropped (and the remaining columns
    // re-split the row evenly) when no venue could be extracted, so the
    // grid never shows a "WHERE" label with an empty value beneath it.
    const cols: Array<{ label: string; value: string; brand: boolean }> = [];
    if (ctx.venue) cols.push({ label: "WHERE", value: ctx.venue, brand: false });
    cols.push({ label: "WHEN", value: ctx.timeZh, brand: false });
    cols.push({ label: "PRICE", value: ctx.price, brand: true });
    const colGap = 24;
    const colW = (innerWidth - colGap * (cols.length - 1)) / cols.length;
    const metaTop = ruleY + 26;
    const labelSize = 16;
    const valueSize = 34;
    for (let i = 0; i < cols.length; i++) {
      const colX = innerLeft + i * (colW + colGap);
      // Tiny label
      c2d.font = `700 ${labelSize}px ${FONT_ZH_SERIF}`;
      c2d.fillStyle = palette.brand;
      c2d.textAlign = "left";
      c2d.textBaseline = "top";
      c2d.fillText(cols[i].label, colX, metaTop);
      // Value — auto-truncate venues that overflow the column.
      c2d.font = `${cols[i].brand ? "900" : "600"} ${valueSize}px ${FONT_ZH_SERIF}`;
      c2d.fillStyle = cols[i].brand ? palette.brand : palette.text;
      const value = truncateToWidth(c2d, cols[i].value, colW);
      c2d.fillText(value, colX, metaTop + 24);
    }
    const metaBottom = metaTop + 24 + valueSize + 6;

    // ---- Secondary masthead strip — fills the gap between the metadata
    // block and the CTA leader so the lower half of the card no longer
    // reads as empty (was the user's red-box issue on the LACRIMA card). ----
    const stripY = metaBottom + 28;
    c2d.fillStyle = "rgba(0,0,0,0.16)";
    c2d.fillRect(innerLeft, stripY, innerWidth, 1);
    c2d.font = `700 13px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.textMuted;
    c2d.textAlign = "left";
    c2d.textBaseline = "top";
    c2d.fillText("PRESENTED BY  ·  SG TODAY", innerLeft, stripY + 14);
    c2d.textAlign = "right";
    c2d.fillText("MAY  ·  2026  ·  ISSUE 04", innerRight, stripY + 14);

    // ---- Bottom row: dotted leader + CTA pill ----
    // The leader fills the horizontal gap between the metadata block and
    // the CTA so the bottom of the card never reads as empty.
    const ctaY = cardTop + cardH - 30;
    c2d.fillStyle = "rgba(0,0,0,0.18)";
    const dotY = ctaY - 6;
    for (let x = innerLeft; x < innerRight - 180; x += 8) {
      c2d.beginPath();
      c2d.arc(x, dotY, 1.4, 0, Math.PI * 2);
      c2d.fill();
    }
    c2d.font = `700 16px ${FONT_ZH_SERIF}`;
    c2d.fillStyle = palette.textMuted;
    c2d.textAlign = "left";
    c2d.textBaseline = "middle";
    c2d.fillText("READ MORE", innerLeft, dotY);

    drawBrandCta(c2d, {
      platform: ctx.platform,
      x: innerRight,
      y: ctaY,
      align: "right",
      palette,
      font: FONT_ZH_SERIF,
      style: "pill",
      fontSize: 22,
    });
  });

  return compositeOnBase(stage, [
    { input: photo, top: photoTop, left: 0 },
    { input: cardCanvas, top: cardTop - 15, left: cardLeft - 15 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
