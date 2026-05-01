/**
 * One-off composer: generates Instagram (1080×1350) and Xiaohongshu (1080×1440)
 * announcement carousels for the /exhibitions feature launch.
 *
 * Inputs: 4 raw screenshots in /tmp/exh-raw-{1..4}-*.png
 *   1 hero + filter strip + last chance preview
 *   2 type sections (Art & Galleries)
 *   3 last chance rail closeup
 *   4 mobile bottom-sheet popover
 *
 * Outputs:
 *   apps/scraper/output/social/{date}/exhibitions-launch/instagram/{1..5}.png
 *   apps/scraper/output/social/{date}/exhibitions-launch/rednote/{1..5}.png
 */

import sharp from "sharp";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const BRAND_ORANGE = "#FF6B35";
const BRAND_ORANGE_LIGHT = "#FF8F5C";
const TEXT_PRIMARY = "#1a1a1a";
const TEXT_SECONDARY = "#525252";
const SURFACE = "#FFFFFF";

// Register fonts. .ttc (TrueType collections) need explicit alias names so
// canvas can find them via the `font-family` string.
function tryRegister(path: string, alias: string) {
  try {
    GlobalFonts.registerFromPath(path, alias);
  } catch {
    // best-effort
  }
}
tryRegister("/System/Library/Fonts/Supplemental/Arial Bold.ttf", "Arial");
tryRegister("/System/Library/Fonts/Supplemental/Arial.ttf", "Arial");
tryRegister("/System/Library/Fonts/Hiragino Sans GB.ttc", "PingFang SC");
tryRegister("/System/Library/Fonts/STHeiti Medium.ttc", "PingFang SC");

const PLATFORMS = {
  instagram: { width: 1080, height: 1350 },
  rednote: { width: 1080, height: 1440 },
} as const;

interface SlideSpec {
  id: number;
  raw: string; // path to raw screenshot
  title: string;
  subtitle: string;
  badge?: string;
  cropTop?: number; // optional crop offset on raw
  cropHeight?: number;
}

const SLIDES_EN: SlideSpec[] = [
  {
    id: 1,
    raw: "/tmp/exh-raw-1-hero.png",
    title: "New: /exhibitions",
    subtitle: "Every museum, gallery and attraction in Singapore — one page.",
    badge: "JUST LAUNCHED",
  },
  {
    id: 2,
    raw: "/tmp/exh-raw-2-types.png",
    title: "Grouped by type",
    subtitle: "Art · Heritage · Wildlife · Gardens · Light & Immersive · and 3 more.",
  },
  {
    id: 3,
    raw: "/tmp/exh-raw-3-lastchance.png",
    title: "Last chance",
    subtitle: "Closing within 7 days — never miss what's about to end.",
  },
  {
    id: 4,
    raw: "/tmp/exh-raw-4-popover.png",
    title: "Visiting on…",
    subtitle: "Plan around your trip with one tap. Today, Weekend, Next 7 / 30 days.",
  },
  {
    id: 5,
    raw: "", // generated as gradient CTA
    title: "sgtoday.sg/exhibitions",
    subtitle: "Free · no ads · refreshed every 6 hours",
    badge: "TRY IT NOW",
  },
];

const SLIDES_ZH: SlideSpec[] = [
  {
    id: 1,
    raw: "/tmp/exh-raw-1-hero.png",
    title: "新页面：新加坡看展攻略",
    subtitle: "所有博物馆、艺术馆、景点一页搞定。",
    badge: "新功能上线",
  },
  {
    id: 2,
    raw: "/tmp/exh-raw-2-types.png",
    title: "按类型自动分组",
    subtitle: "艺术 · 表演 · 户外 · 野生动物 · 文化遗产 · 灯光沉浸 · 等 8 类",
  },
  {
    id: 3,
    raw: "/tmp/exh-raw-3-lastchance.png",
    title: "最后机会",
    subtitle: "7 天内即将结束的展,再不冲就没了!",
  },
  {
    id: 4,
    raw: "/tmp/exh-raw-4-popover.png",
    title: "选你来新加坡的日期",
    subtitle: "一键过滤你能赶上的展。今天 / 这周末 / 未来 7 / 30 天",
  },
  {
    id: 5,
    raw: "",
    title: "sgtoday.sg/exhibitions",
    subtitle: "免费 · 无广告 · 每 6 小时自动更新",
    badge: "立即体验",
  },
];

async function composeSlide(
  slide: SlideSpec,
  platform: keyof typeof PLATFORMS,
  language: "en" | "zh",
): Promise<Buffer> {
  const { width: W, height: H } = PLATFORMS[platform];

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext("2d");

  // White background
  ctx.fillStyle = SURFACE;
  ctx.fillRect(0, 0, W, H);

  // Top brand strip (gradient orange, 100px)
  const topGrad = ctx.createLinearGradient(0, 0, W, 0);
  topGrad.addColorStop(0, BRAND_ORANGE);
  topGrad.addColorStop(1, BRAND_ORANGE_LIGHT);
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, W, 100);

  // SGtoday logo text in top strip
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `bold 44px Arial, "Helvetica Neue", sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("SGtoday", 60, 50);

  // Page indicator: slide N / 5
  ctx.font = `bold 22px Arial, sans-serif`;
  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fillText(`${slide.id} / 5`, W - 60, 50);

  // Optional badge below brand strip
  if (slide.badge) {
    ctx.fillStyle = BRAND_ORANGE;
    const badgeText = slide.badge;
    ctx.font = `bold 24px Arial, "PingFang SC", "Helvetica Neue", sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const padX = 24;
    const padY = 12;
    const badgeMetrics = ctx.measureText(badgeText);
    const badgeW = badgeMetrics.width + padX * 2;
    const badgeH = 50;
    const badgeX = 60;
    const badgeY = 130;
    // Rounded rect
    const r = 16;
    ctx.beginPath();
    ctx.moveTo(badgeX + r, badgeY);
    ctx.lineTo(badgeX + badgeW - r, badgeY);
    ctx.quadraticCurveTo(badgeX + badgeW, badgeY, badgeX + badgeW, badgeY + r);
    ctx.lineTo(badgeX + badgeW, badgeY + badgeH - r);
    ctx.quadraticCurveTo(badgeX + badgeW, badgeY + badgeH, badgeX + badgeW - r, badgeY + badgeH);
    ctx.lineTo(badgeX + r, badgeY + badgeH);
    ctx.quadraticCurveTo(badgeX, badgeY + badgeH, badgeX, badgeY + badgeH - r);
    ctx.lineTo(badgeX, badgeY + r);
    ctx.quadraticCurveTo(badgeX, badgeY, badgeX + r, badgeY);
    ctx.closePath();
    ctx.fillStyle = "rgba(255,107,53,0.12)";
    ctx.fill();
    ctx.fillStyle = BRAND_ORANGE;
    ctx.fillText(badgeText, badgeX + padX, badgeY + padY + 2);
  }

  // Title block (large)
  const titleY = slide.badge ? 220 : 150;
  ctx.fillStyle = TEXT_PRIMARY;
  ctx.font = `bold 64px Arial, "PingFang SC", "Helvetica Neue", sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  // Wrap title up to 2 lines
  wrapText(ctx, slide.title, 60, titleY, W - 120, 76);

  // Subtitle
  const subY = titleY + (slide.title.length > 30 ? 180 : 100);
  ctx.fillStyle = TEXT_SECONDARY;
  ctx.font = `400 32px Arial, "PingFang SC", sans-serif`;
  wrapText(ctx, slide.subtitle, 60, subY, W - 120, 44);

  // ---- Body: screenshot or CTA gradient ----
  const screenshotTop = subY + countLines(slide.subtitle, ctx, W - 120) * 44 + 50;
  const screenshotMaxH = H - screenshotTop - 100;

  if (slide.raw && existsSync(slide.raw)) {
    // Composite the raw screenshot into a rounded card
    const rawBuf = await sharp(slide.raw).toBuffer();
    const rawMeta = await sharp(rawBuf).metadata();
    const rawW = rawMeta.width ?? 1080;
    const rawH = rawMeta.height ?? 805;

    // Fit-inside the available bounds (W - 120 wide, screenshotMaxH tall),
    // preserving aspect. Pick the dimension with the tighter ratio.
    const boundW = W - 120;
    const boundH = Math.max(100, Math.min(screenshotMaxH, H - screenshotTop - 60));
    const scale = Math.min(boundW / rawW, boundH / rawH);
    let finalW = Math.round(rawW * scale);
    let finalH = Math.round(rawH * scale);
    // Hard clamp — sharp throws if composite doesn't fit on the base.
    if (finalW + 60 > W) finalW = W - 60;
    if (finalH + screenshotTop > H - 30) finalH = H - 30 - screenshotTop;

    const resized = await sharp(rawBuf).resize(finalW, finalH, { fit: "inside" }).png().toBuffer();
    // Read actual dimensions — sharp's `fit: inside` may produce slightly
    // smaller output than (finalW, finalH) for aspect preservation. The
    // mask below MUST exactly match those actual dims.
    const resizedMeta = await sharp(resized).metadata();
    const actualW = resizedMeta.width ?? finalW;
    const actualH = resizedMeta.height ?? finalH;
    finalW = actualW;
    finalH = actualH;

    const r = 24;
    const mask = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${actualW}" height="${actualH}">` +
        `<rect x="0" y="0" width="${actualW}" height="${actualH}" rx="${r}" ry="${r}" fill="#fff"/>` +
        `</svg>`,
    );
    const rounded = await sharp(resized)
      .composite([{ input: mask, blend: "dest-in" }])
      .png()
      .toBuffer();

    const screenshotX = Math.round((W - finalW) / 2);
    console.log(
      `slide ${slide.id} ${platform}: raw ${rawW}x${rawH} → ${finalW}x${finalH} at (${screenshotX},${screenshotTop}), canvas ${W}x${H}, maxH=${screenshotMaxH}`,
    );
    // Draw shadow underneath
    ctx.shadowColor = "rgba(0,0,0,0.18)";
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 12;
    // Use a rect proxy so the shadow lands; then erase by drawing transparent
    ctx.fillStyle = "rgba(255,255,255,0.001)";
    drawRoundedRect(ctx, screenshotX, screenshotTop, finalW, finalH, r);
    ctx.fill();
    ctx.shadowColor = "rgba(0,0,0,0)";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // Now overlay the rounded screenshot via sharp at the end
    const baseBuf = canvas.toBuffer("image/png");
    return await sharp(baseBuf as Buffer)
      .composite([{ input: rounded, top: screenshotTop, left: screenshotX }])
      .png()
      .toBuffer();
  }

  // CTA slide (no raw): big gradient panel with the URL
  const ctaY = screenshotTop;
  const ctaH = screenshotMaxH;
  const ctaX = 60;
  const ctaW = W - 120;
  const ctaGrad = ctx.createLinearGradient(0, ctaY, 0, ctaY + ctaH);
  ctaGrad.addColorStop(0, BRAND_ORANGE);
  ctaGrad.addColorStop(1, BRAND_ORANGE_LIGHT);
  ctx.fillStyle = ctaGrad;
  drawRoundedRect(ctx, ctaX, ctaY, ctaW, ctaH, 32);
  ctx.fill();
  // Big URL inside CTA panel
  ctx.fillStyle = "#FFFFFF";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `bold 56px Arial, "PingFang SC", sans-serif`;
  ctx.fillText("sgtoday.sg", W / 2, ctaY + ctaH / 2 - 50);
  ctx.font = `bold 64px Arial, "PingFang SC", sans-serif`;
  ctx.fillText("/exhibitions", W / 2, ctaY + ctaH / 2 + 30);
  ctx.font = `400 28px Arial, "PingFang SC", sans-serif`;
  const ctaTagline =
    language === "zh" ? "免费 · 无广告 · 6 小时自动更新" : "Free · no ads · 6h refresh";
  ctx.fillText(ctaTagline, W / 2, ctaY + ctaH - 50);

  return canvas.toBuffer("image/png");
}

function drawRoundedRect(
  ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapText(
  ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
) {
  const words = text.split(/(\s+)/);
  let line = "";
  let yy = y;
  for (const w of words) {
    const test = line + w;
    if (ctx.measureText(test).width > maxWidth && line.length > 0) {
      ctx.fillText(line.trimEnd(), x, yy);
      line = w.replace(/^\s+/, "");
      yy += lineHeight;
    } else {
      line = test;
    }
  }
  if (line) ctx.fillText(line.trimEnd(), x, yy);
}

function countLines(
  text: string,
  ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
  maxWidth: number,
): number {
  const words = text.split(/(\s+)/);
  let line = "";
  let count = 1;
  for (const w of words) {
    const test = line + w;
    if (ctx.measureText(test).width > maxWidth && line.length > 0) {
      count++;
      line = w.replace(/^\s+/, "");
    } else {
      line = test;
    }
  }
  return count;
}

async function main() {
  const date = new Date().toISOString().slice(0, 10);
  // Resolve from this script's location so cwd doesn't matter — script lives
  // at apps/scraper/scripts/, output should land at apps/scraper/output/.
  const scriptDir = new URL(".", import.meta.url).pathname;
  const baseDir = join(scriptDir, "..", "output", "social", date, "exhibitions-launch");

  const platforms: Array<{
    platform: keyof typeof PLATFORMS;
    slides: SlideSpec[];
    language: "en" | "zh";
  }> = [
    { platform: "instagram", slides: SLIDES_EN, language: "en" },
    { platform: "rednote", slides: SLIDES_ZH, language: "zh" },
  ];

  for (const { platform, slides, language } of platforms) {
    const dir = join(baseDir, platform);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    for (const slide of slides) {
      const buf = await composeSlide(slide, platform, language);
      const outPath = join(dir, `slide-${slide.id}.png`);
      writeFileSync(outPath, buf);
      console.log(`  → ${outPath}`);
    }
  }

  console.log(`\nDone. Open: ${baseDir}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
