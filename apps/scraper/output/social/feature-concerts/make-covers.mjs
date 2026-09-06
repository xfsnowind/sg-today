/**
 * Cover slides + 4:5 crops for the /concerts feature-launch post.
 *
 * WHY RENDER THE COVER IN A BROWSER instead of composing an image: the cover
 * must sit beside three real screenshots, so it has to use the SAME typefaces
 * the product uses — Outfit for display, DM Sans for body (globals.css:16-17).
 * Loading them from Google Fonts in a headless page is the cheapest way to be
 * exact rather than approximate.
 *
 * 4:5 (1080×1350) is the tallest frame Instagram and RedNote both render
 * without cropping, so one set serves every platform.
 */
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// Resolved through apps/web, the package that declares the dependency. This
// folder has no package.json, so a bare import fails from here — which is why
// this originally carried a hardcoded absolute path into one machine's pnpm
// store, pinned to playwright@1.59.1. That ran nowhere but the laptop that
// wrote it and would have broken on the next dependency bump.
//
// `@playwright/test`, not `playwright`: apps/web declares the former and it
// re-exports `chromium`. The bare `playwright` package is only present as a
// hoisted transitive, so resolving it would depend on the store layout rather
// than on a dependency anyone declared.
const pw = await import(
  pathToFileURL(
    createRequire(new URL("../../../../web/package.json", import.meta.url)).resolve(
      "@playwright/test",
    ),
  ).href
);
// `@playwright/test` is CJS, so under ESM interop the exports land on `default`
// rather than as named bindings — destructuring `{ chromium }` directly yields
// undefined and fails later at `.launch()`. Read both shapes so this keeps
// working if the package ever ships real ESM.
const chromium = pw.chromium ?? pw.default?.chromium;
if (!chromium) throw new Error("could not resolve chromium from @playwright/test");

// 🚨 Anchored to THIS FILE, not to the caller's cwd. Relative paths meant that
// running the script from apps/web (which is where the dev server lives, so
// the natural place to run it from) silently wrote the covers into
// apps/web/images/ and left the real output untouched — the script reported
// "done" either way. The `file://` crop bug earlier had the same root cause.
const HERE = dirname(fileURLToPath(import.meta.url));
const IMG = join(HERE, "images");
const OUT_4_5 = join(HERE, "images", "4x5");
mkdirSync(OUT_4_5, { recursive: true });

const LOCALE = process.argv[2] === "zh" ? "zh" : "en";
const SUFFIX = LOCALE === "zh" ? "-zh" : "";

/** Site palette, copied from apps/web/app/globals.css. */
const C = {
  orange: "#ff6b35",
  green: "#16a34a",
  ink: "#1a1a1a",
  muted: "#64646e",
  surface: "#f7f7f8",
  anno: "#7c3aed",
};

/**
 * Cover copy.
 *
 * 🚨 REWRITTEN. The first version led with "Never miss a ticket drop." /
 * 「不再错过抢票时刻」 — an urgency hook, and the wrong story. Only 2 of 282
 * future music events have a release still ahead of them, so "don't miss the
 * drop" describes something that is almost never actionable, and it promises
 * an alert the page does not send.
 *
 * What actually shipped is a CONCERT PAGE THAT SHOWS THE INFORMATION: sale
 * status on 70% of rows, a real price range on 84%, grouped by venue. That is
 * a browsing improvement, not a race. The copy says what a reader will see
 * when they arrive, which is also the only claim the page can keep.
 */
const COPY = {
  en: {
    kicker: "NEW ON SGTODAY",
    title: ["A concert page", "that tells you", "the details."],
    sub: "Sale status, real price ranges and the venue — on the card, before you click.",
    stats: [
      ["282", "concerts listed"],
      ["84%", "with a price range"],
      ["70%", "with sale status"],
    ],
    url: "sgtoday.sg/concerts",
  },
  zh: {
    kicker: "SGTODAY 新功能",
    title: ["演唱会页面", "信息一目了然"],
    sub: "开票状态、真实票价区间、演出场馆 —— 都在卡片上，点进去之前就看得到。",
    stats: [
      ["282", "场演唱会"],
      ["84%", "标注票价区间"],
      ["70%", "标注开票状态"],
    ],
    url: "sgtoday.sg/concerts",
  },
}[LOCALE];

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1080, height: 1350 },
  deviceScaleFactor: 1,
});

/**
 * The cover.
 *
 * Orange is used here ON PURPOSE, unlike in the annotations: this slide is
 * SGToday speaking as itself, so the brand accent is correct. Violet stays
 * reserved for "we drew this on top of a screenshot" — the two never appear
 * in the same frame.
 */
const cover = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@700;800&family=DM+Sans:wght@400;500;700&family=Noto+Sans+SC:wght@400;700;900&display=swap" rel="stylesheet">
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body {
    width:1080px; height:1350px; background:#fff;
    font-family:"DM Sans","Noto Sans SC",sans-serif; color:${C.ink};
    display:flex; flex-direction:column; justify-content:space-between;
    padding:86px 76px 76px;
  }
  .kicker {
    font:700 26px/1 "DM Sans","Noto Sans SC",sans-serif;
    letter-spacing:.16em; color:${C.orange};
  }
  h1 {
    font-family:"Outfit","Noto Sans SC",sans-serif; font-weight:800;
    font-size:${LOCALE === "zh" ? "138px" : "126px"}; line-height:1.02;
    letter-spacing:${LOCALE === "zh" ? "0" : "-.03em"}; margin-top:34px;
  }
  h1 .hi { color:${C.orange}; }
  .sub {
    font:400 34px/1.45 "DM Sans","Noto Sans SC",sans-serif;
    color:${C.muted}; margin-top:34px; max-width:880px;
  }
  .stats { display:flex; gap:22px; }
  .stat {
    flex:1; background:${C.surface}; border-radius:22px; padding:30px 28px;
    border-left:6px solid ${C.orange};
  }
  .stat b {
    display:block; font-family:"Outfit","Noto Sans SC",sans-serif;
    font-weight:800; font-size:60px; line-height:1;
  }
  .stat span {
    display:block; font:500 23px/1.35 "DM Sans","Noto Sans SC",sans-serif;
    color:${C.muted}; margin-top:12px;
  }
  .foot { display:flex; align-items:center; justify-content:space-between; }
  .logo { font-family:"Outfit",sans-serif; font-weight:800; font-size:44px; }
  .logo .sg { color:${C.orange}; }
  .url {
    font:700 30px/1 "DM Sans",sans-serif; color:#fff;
    background:${C.ink}; padding:20px 30px; border-radius:999px;
  }
</style></head><body>
  <div>
    <div class="kicker">${COPY.kicker}</div>
    <h1>${COPY.title
      .map((l, i) => (i === COPY.title.length - 1 ? `<span class="hi">${l}</span>` : l))
      .join("<br>")}</h1>
    <p class="sub">${COPY.sub}</p>
  </div>
  <div class="stats">
    ${COPY.stats.map(([n, l]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`).join("")}
  </div>
  <div class="foot">
    <div class="logo"><span class="sg">SG</span>today</div>
    <div class="url">${COPY.url}</div>
  </div>
</body></html>`;

await page.setContent(cover, { waitUntil: "networkidle" });
await page.waitForTimeout(900); // let webfonts settle before the shot
await page.screenshot({ path: `${IMG}/4x5/01-cover${SUFFIX}.png` });

/**
 * Fit each annotated screenshot into a 4:5 frame.
 *
 * 🚨 `cover` WAS WRONG FOR THE LANDSCAPE SHOT, and it silently mutilated it.
 * The badge and price captures are already 1240×1550 (ratio 0.800), so `cover`
 * was a no-op there — but the filter capture is 2000×1440 (ratio 1.389,
 * deliberately desktop-width because the chip strip is `hidden sm:flex`).
 * Cropping that to 4:5 meant zooming ~39% and slicing BOTH edges: the ringed
 * chip lost its left half, the page title read "演唱会" instead of
 * "新加坡演唱会", and the annotation label was the only thing still intact.
 *
 * So: `contain` on a white ground. A letterboxed screenshot reads as a
 * screenshot; a cropped one reads as a mistake. Padding costs a little frame
 * area and keeps every pixel of the thing being explained.
 */
const shots = readdirSync(IMG)
  .filter((f) => f.startsWith("anno-") && f.endsWith(`${SUFFIX || ""}.png`))
  .filter((f) => (SUFFIX ? f.includes("-zh") : !f.includes("-zh")))
  .sort();

let n = 1;
for (const f of shots) {
  n += 1;
  // Inlined as a data URI rather than referenced by `file://`: the first
  // version resolved the path against process.cwd() and every crop rendered
  // as a broken-image icon on a blank page — a silent failure, since the
  // screenshot still "succeeded".
  const b64 = readFileSync(join(IMG, f)).toString("base64");
  const html = `<!doctype html><html><head><style>
    *{margin:0;padding:0}
    body{width:1080px;height:1350px;background:#fff;overflow:hidden}
    /* contain, not cover: see the note above. Centred so the letterbox is
       symmetric rather than pinned to one edge. */
    body{display:flex;align-items:center;justify-content:center}
    img{max-width:1080px;max-height:1350px;width:auto;height:auto;object-fit:contain;display:block}
  </style></head><body><img src="data:image/png;base64,${b64}"></body></html>`;
  await page.setContent(html, { waitUntil: "load" });
  await page.waitForTimeout(250);
  // A blank crop is the failure this guard exists for: the screenshot call
  // succeeds either way, so "did the image actually load" has to be asked.
  const loaded = await page.evaluate(() => {
    const img = document.querySelector("img");
    return !!img && img.complete && img.naturalWidth > 0;
  });
  if (!loaded) throw new Error(`crop source failed to load: ${f}`);

  const out = `${OUT_4_5}/0${n}-${f.replace(/^anno-\d+-/, "").replace(".png", "")}.png`;
  await page.screenshot({ path: out });
  console.log("cropped", f, "->", out);
}

await browser.close();
console.log(`done (${LOCALE})`);
