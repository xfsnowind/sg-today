/**
 * Render the feature-launch slides at REEL size (1080×1920) and stage them
 * where `social:reel` expects to find them.
 *
 * WHY A SEPARATE RENDER rather than padding the 4:5 set: `reel.ts` documents
 * two input paths — a bespoke native-1080×1920 `reel/` folder used verbatim,
 * or a fallback that pads finished 4:5 slides onto a 1080×1920 canvas. The
 * fallback letterboxes, and these slides are already letterboxed screenshots,
 * so padding a padded image would leave the actual content occupying a thin
 * band in the middle. Re-rendering at 9:16 gives the screenshots the full
 * frame height they need to stay readable on a phone.
 *
 * Output: output/social/{DATE}/instagram/{THEME}/reel/00-cover.jpg, 01.jpg, …
 * so the existing composer picks them up with no changes.
 */
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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

const HERE = dirname(fileURLToPath(import.meta.url));
const IMG = join(HERE, "images");

// Staged under a real release date + theme so `social:reel` finds it by its
// normal CLI contract. `feature-launch` is an ad-hoc theme, not a cadence one.
const DATE = process.argv[2] ?? "2026-09-13";
const THEME = "feature-launch";
// HERE is `output/social/feature-concerts`, so the social root is one level
// up — `../..` reached `output/` and staged the frames where social:reel does
// not look.
const SOCIAL_ROOT = resolve(HERE, "..");
const OUT = join(SOCIAL_ROOT, DATE, "instagram", THEME, "reel");
mkdirSync(OUT, { recursive: true });

const C = { orange: "#ff6b35", ink: "#1a1a1a", muted: "#64646e", surface: "#f7f7f8" };

const COPY = {
  kicker: "NEW ON SGTODAY",
  title: ["A concert page", "that tells you", "the details."],
  sub: "Sale status, real price ranges and the venue — on the card, before you click.",
  stats: [
    ["282", "concerts listed"],
    ["84%", "with a price range"],
    ["70%", "with sale status"],
  ],
  url: "sgtoday.sg/concerts",
};

/** Caption strip under each screenshot — a reel is watched, not read closely. */
const SHOTS = [
  ["anno-03-price.png", "Real price ranges", "From the venue's own pricing table"],
  ["anno-02-badge.png", "Sale status on the card", "On sale · Just on sale · Tickets soon"],
  ["anno-04-filters.png", "Filter by release", "See only what just opened"],
];

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1080, height: 1920 },
  deviceScaleFactor: 1,
});

const FONTS = `<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@700;800&family=DM+Sans:wght@400;500;700&display=swap" rel="stylesheet">`;

// ── Cover, laid out for 9:16 rather than scaled from 4:5 ───────────────────
const cover = `<!doctype html><html><head><meta charset="utf-8">${FONTS}<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{width:1080px;height:1920px;background:#fff;color:${C.ink};
    font-family:"DM Sans",sans-serif;display:flex;flex-direction:column;
    justify-content:space-between;padding:150px 80px 120px}
  .kicker{font:700 30px/1 "DM Sans",sans-serif;letter-spacing:.16em;color:${C.orange}}
  h1{font-family:"Outfit",sans-serif;font-weight:800;font-size:132px;line-height:1.02;
    letter-spacing:-.03em;margin-top:44px}
  h1 .hi{color:${C.orange}}
  .sub{font:400 40px/1.45 "DM Sans",sans-serif;color:${C.muted};margin-top:48px}
  .stats{display:flex;flex-direction:column;gap:26px}
  .stat{background:${C.surface};border-radius:26px;padding:38px 36px;
    border-left:8px solid ${C.orange};display:flex;align-items:baseline;gap:26px}
  .stat b{font-family:"Outfit",sans-serif;font-weight:800;font-size:76px;line-height:1}
  .stat span{font:500 32px/1.3 "DM Sans",sans-serif;color:${C.muted}}
  .foot{display:flex;align-items:center;justify-content:space-between}
  .logo{font-family:"Outfit",sans-serif;font-weight:800;font-size:54px}
  .logo .sg{color:${C.orange}}
  .url{font:700 34px/1 "DM Sans",sans-serif;color:#fff;background:${C.ink};
    padding:24px 36px;border-radius:999px}
</style></head><body>
  <div>
    <div class="kicker">${COPY.kicker}</div>
    <h1>${COPY.title.map((l, i) => (i === COPY.title.length - 1 ? `<span class="hi">${l}</span>` : l)).join("<br>")}</h1>
    <p class="sub">${COPY.sub}</p>
  </div>
  <div class="stats">${COPY.stats.map(([n, l]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`).join("")}</div>
  <div class="foot"><div class="logo"><span class="sg">SG</span>today</div>
    <div class="url">${COPY.url}</div></div>
</body></html>`;

await page.setContent(cover, { waitUntil: "networkidle" });
await page.waitForTimeout(900);
await page.screenshot({ path: join(OUT, "00-cover.jpg"), type: "jpeg", quality: 88 });

// ── Screenshot slides: headline, the shot, a one-line explainer ────────────
let n = 0;
for (const [file, heading, note] of SHOTS) {
  n += 1;
  const src = join(IMG, file);
  if (!existsSync(src)) throw new Error(`missing source shot: ${src}`);
  const b64 = readFileSync(src).toString("base64");

  const html = `<!doctype html><html><head><meta charset="utf-8">${FONTS}<style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{width:1080px;height:1920px;background:#fff;color:${C.ink};
      font-family:"DM Sans",sans-serif;display:flex;flex-direction:column;
      padding:120px 60px 110px}
    h2{font-family:"Outfit",sans-serif;font-weight:800;font-size:82px;line-height:1.06;
      letter-spacing:-.02em}
    h2 .hi{color:${C.orange}}
    .note{font:500 34px/1.4 "DM Sans",sans-serif;color:${C.muted};margin-top:24px}
    /* The screenshot gets the remaining height and is never cropped —
       contain, for the same reason the 4:5 set uses it. */
    .shot{flex:1;margin-top:52px;display:flex;align-items:center;justify-content:center;
      min-height:0}
    .shot img{max-width:100%;max-height:100%;object-fit:contain;
      border-radius:22px;box-shadow:0 12px 48px rgba(0,0,0,.14)}
    .foot{display:flex;align-items:center;justify-content:space-between;margin-top:44px}
    .logo{font-family:"Outfit",sans-serif;font-weight:800;font-size:44px}
    .logo .sg{color:${C.orange}}
    .step{font:700 30px/1 "DM Sans",sans-serif;color:${C.muted}}
  </style></head><body>
    <h2><span class="hi">${heading}</span></h2>
    <p class="note">${note}</p>
    <div class="shot"><img src="data:image/png;base64,${b64}"></div>
    <div class="foot"><div class="logo"><span class="sg">SG</span>today</div>
      <div class="step">${n} / ${SHOTS.length}</div></div>
  </body></html>`;

  await page.setContent(html, { waitUntil: "load" });
  await page.waitForTimeout(700);
  // Same load guard as the 4:5 crops: a screenshot "succeeds" over a broken
  // image, so the only way to know is to ask.
  const loaded = await page.evaluate(() => {
    const img = document.querySelector("img");
    return !!img && img.complete && img.naturalWidth > 0;
  });
  if (!loaded) throw new Error(`shot failed to load into frame: ${file}`);

  const out = join(OUT, `${String(n).padStart(2, "0")}.jpg`);
  await page.screenshot({ path: out, type: "jpeg", quality: 88 });
  console.log("frame", out);
}

await browser.close();
console.log(`\nframes in ${OUT}`);
console.log(
  `next: pnpm --filter @sg-today/scraper social:reel -- --date ${DATE} --platform instagram --theme ${THEME}`,
);
