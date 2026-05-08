// Layout: quote
// Photo as a darkened background; on top, a giant decorative open-quote glyph
// in palette.brand and the title rendered as a pull-quote (italic). Meta
// runs beneath the quote on a single muted row.
//
// Best for cultural / talks / literature / theatre — events that have a
// "voice" attached. The rhetorical framing makes the slide feel editorial
// rather than promotional. Avoid for K-pop / rave-type events where it
// would read as off-tone.
import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import { compositeOnBase, renderText } from "../image.js";
import { fitImage } from "./fit-image.js";
import { PLATFORM_DIMENSIONS } from "../types.js";
import {
  FONT_ZH,
  type LayoutContext,
  type LayoutFn,
  type LayoutPalette,
  mergePalette,
} from "./types.js";

const DEFAULT_PALETTE: LayoutPalette = {
  brand: "#FF6B35",
  text: "#ffffff",
  textMuted: "rgba(255,255,255,0.72)",
  paper: "#ffffff",
  surface: "rgba(0,0,0,0.55)",
};

export const layoutQuote: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Image dimmed
  const fitted = await fitImage(base, W, H, palette);
  const photo = await sharp(fitted).modulate({ brightness: 0.62, saturation: 0.85 }).toBuffer();

  // Top → mid wash for type legibility; lower half stays photographic.
  const wash = await (async () => {
    const c = createCanvas(W, H);
    const cx = c.getContext("2d");
    const g = cx.createLinearGradient(0, 0, 0, H * 0.78);
    g.addColorStop(0, "rgba(0,0,0,0.78)");
    g.addColorStop(0.6, "rgba(0,0,0,0.5)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    cx.fillStyle = g;
    cx.fillRect(0, 0, W, H);
    // Bottom band for meta legibility
    const g2 = cx.createLinearGradient(0, H, 0, H * 0.7);
    g2.addColorStop(0, "rgba(0,0,0,0.7)");
    g2.addColorStop(1, "rgba(0,0,0,0)");
    cx.fillStyle = g2;
    cx.fillRect(0, 0, W, H);
    return Buffer.from(c.toBuffer("image/png"));
  })();

  const textOverlay = renderText(W, H, (c2d) => {
    // Brand top-left
    c2d.font = `500 22px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.7)";
    c2d.textAlign = "left";
    c2d.fillText(ctx.brandUrl, 60, 64);

    // Giant open-quote glyph — use ZH font stack so the glyph is found
    // (a serif-only stack rendered an incomplete glyph on the test base)
    c2d.font = `900 280px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "left";
    c2d.textBaseline = "alphabetic";
    c2d.fillText("“", 50, 360);

    // Pull quote — italic, mid-weight, generous line height. Always white
    // with heavy drop shadow: photographic bases vary too much for palette.text
    // (e.g. dark green text on a green-leaf photo disappears).
    c2d.shadowColor = "rgba(0,0,0,0.85)";
    c2d.shadowBlur = 24;
    c2d.shadowOffsetY = 2;
    c2d.font = `italic 700 64px ${FONT_ZH}`;
    c2d.fillStyle = "#ffffff";
    const titleLines = wrapTitleZh(ctx.titleZh, 14); // ≤14 chars per line
    let y = 440;
    for (const line of titleLines) {
      c2d.fillText(line, 60, y);
      y += 80;
    }

    // EN attribution-ish subtitle (smaller, muted)
    c2d.font = `400 22px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.78)";
    c2d.fillText(`— ${ctx.titleEn}`, 60, y + 12);
    c2d.shadowBlur = 0;

    // Bottom strip — meta + price
    c2d.font = `500 24px ${FONT_ZH}`;
    c2d.fillStyle = "rgba(255,255,255,0.92)";
    c2d.textAlign = "left";
    c2d.fillText(`${ctx.venue}  ·  ${ctx.timeZh}`, 60, H - 100);

    c2d.font = `900 44px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - 60, H - 90);
  });

  return compositeOnBase(photo, [
    { input: wash, top: 0, left: 0 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};

function wrapTitleZh(s: string, maxPerLine: number): string[] {
  const stripped = s.replace(/\s+/g, "");
  if (stripped.length <= maxPerLine) return [stripped];
  const lines: string[] = [];
  let i = 0;
  while (i < stripped.length) {
    lines.push(stripped.slice(i, i + maxPerLine));
    i += maxPerLine;
  }
  return lines.slice(0, 3);
}
