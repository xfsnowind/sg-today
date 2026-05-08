// Layout: frame
// A simplified, non-rotated polaroid: thick white frame around the full
// photo (no label area, no rotation, no shadow gymnastics). Title + meta sit
// in the surrounding paper margin above and below the framed image.
//
// Reads as "magazine framed plate". Less playful than polaroid, more usable
// across event types — works for both photographic bases and posters since
// the white frame plus paper bg always feels intentional.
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
  text: "#1a1a1a",
  textMuted: "#5a5a5a",
  paper: "#f4ede0",
  surface: "#ffffff",
};

export const layoutFrame: LayoutFn = async (base, ctx: LayoutContext) => {
  const { width: W, height: H } = PLATFORM_DIMENSIONS[ctx.platform];
  const palette = mergePalette(DEFAULT_PALETTE, ctx.palette);

  // Paper bg w/ subtle noise
  const bgCanvas = createCanvas(W, H);
  const bgCtx = bgCanvas.getContext("2d");
  bgCtx.fillStyle = palette.paper;
  bgCtx.fillRect(0, 0, W, H);
  for (let i = 0; i < 2200; i++) {
    bgCtx.fillStyle = `rgba(120,90,40,${Math.random() * 0.04})`;
    bgCtx.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }
  const bg = Buffer.from(bgCanvas.toBuffer("image/png"));

  // Framed image — sits in the middle, image fills inside the white frame.
  // Allow a tall band of head-room above the frame so the EVENT kicker, title,
  // and EN subtitle can stack with breathing room before the photo starts.
  const frameMargin = 80;
  const photoTop = 320;
  const frameW = W - frameMargin * 2;
  const frameH = Math.round(H * 0.55);
  const photoFrame = 22;
  const innerW = frameW - photoFrame * 2;
  const innerH = frameH - photoFrame * 2;

  const photo = await fitImage(base, innerW, innerH, palette, {
    letterboxColour: "#ffffff",
  });

  // Build framed card on its own canvas (drop shadow + white plate + photo)
  const cardCanvas = createCanvas(frameW + 40, frameH + 40);
  const cardCtx = cardCanvas.getContext("2d");
  for (let i = 5; i >= 0; i--) {
    cardCtx.fillStyle = `rgba(0,0,0,${0.04 + i * 0.012})`;
    cardCtx.beginPath();
    cardCtx.roundRect(20 + i, 20 + i, frameW - i * 1.2, frameH - i * 1.2, 4);
    cardCtx.fill();
  }
  cardCtx.fillStyle = "#ffffff";
  cardCtx.beginPath();
  cardCtx.roundRect(20, 20, frameW, frameH, 4);
  cardCtx.fill();
  // Photo embedded
  const photoCanvas = createCanvas(innerW, innerH);
  const photoCtx = photoCanvas.getContext("2d");
  photoCtx.drawImage(
    await (async () => {
      const { loadImage } = await import("@napi-rs/canvas");
      return loadImage(photo);
    })(),
    0,
    0,
    innerW,
    innerH,
  );
  cardCtx.drawImage(photoCanvas, 20 + photoFrame, 20 + photoFrame);

  const card = Buffer.from(cardCanvas.toBuffer("image/png"));

  // Caption + meta in the margins. The head-room above the frame is
  // 320px, organised as:
  //   y ≈ 100  — kicker rule + EVENT label (their own row, well above title)
  //   y ≈ 180  — title baseline
  //   y ≈ 240  — EN subtitle baseline (still ~60px clear of frame top at 320)
  const textOverlay = renderText(W, H, (c2d) => {
    // Top kicker — brand-coloured short rule + uppercase event tag (their own row)
    c2d.fillStyle = palette.brand;
    c2d.fillRect(frameMargin, 100, 48, 4);

    c2d.font = `700 18px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "left";
    c2d.fillText("EVENT", frameMargin + 60, 110);

    // Title (above the frame)
    c2d.font = `900 60px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.textAlign = "left";
    c2d.fillText(ctx.titleZh, frameMargin, 180);

    // EN subtitle — well clear of the frame top
    c2d.font = `400 22px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.titleEn, frameMargin, 224);

    // Meta (below the frame)
    const metaTop = photoTop + frameH + 80;
    c2d.font = `500 24px ${FONT_ZH}`;
    c2d.fillStyle = palette.text;
    c2d.fillText(ctx.venue, frameMargin, metaTop);
    c2d.fillStyle = palette.textMuted;
    c2d.fillText(ctx.timeZh, frameMargin, metaTop + 32);

    // Price right
    c2d.font = `900 42px ${FONT_ZH}`;
    c2d.fillStyle = palette.brand;
    c2d.textAlign = "right";
    c2d.fillText(ctx.price, W - frameMargin, metaTop + 24);

    // Brand bottom
    c2d.font = `500 18px ${FONT_ZH}`;
    c2d.fillStyle = palette.textMuted;
    c2d.textAlign = "right";
    c2d.fillText(ctx.brandUrl, W - frameMargin, H - 60);
  });

  return compositeOnBase(bg, [
    { input: card, top: photoTop - 20, left: frameMargin - 20 },
    { input: textOverlay, top: 0, left: 0 },
  ]);
};
