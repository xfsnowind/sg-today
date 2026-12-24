// Render model-designed HTML slides to JPG and gate them.
//
//   pnpm social:render-html -- output/social/{date}/{platform}/{theme}
//   pnpm social:render-html -- output/social/{date}/{platform}/{theme} --only event-3,cover
//
// Reads {post dir}/slides/*.html (each one a complete page that links
// ../base.css and references photos as ../raw/…), screenshots it at the
// platform canvas and writes:
//   rednote    1080×1440  {post dir}/{name}.jpg       (cover.html → cover.jpg, event-N.html → event-N.jpg)
//   instagram  1080×1920  {post dir}/reel/{name}.jpg  (00-cover.html → reel/00-cover.jpg, 01.html → reel/01.jpg)
// then measures the page in the browser and runs `lintHtmlSlide`
// (src/social/html-gates.ts). Every finding is printed; `_render.json` keeps
// them for the auditor. Exits 1 if any slide has an error.
//
// It also writes {post dir}/base.css on first run if absent: the fonts shipped
// in apps/scraper/fonts as @font-face rules, plus the canvas box.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { lintHtmlSlide, type Finding, type SlideMeasure } from "../src/social/html-gates.js";
import { CANVAS } from "../src/social/image-lint.js";
import { SLIDE_IMAGES } from "../src/social/post-dir.js";

const args = process.argv.slice(2).filter((a) => a !== "--");
const dirArg = args.find((a) => !a.startsWith("--"));
if (!dirArg) {
  console.error("usage: social:render-html -- <post dir> [--only a,b]");
  process.exit(2);
}
const dir = resolve(dirArg);
const onlyIdx = args.indexOf("--only");
const only = onlyIdx === -1 ? null : new Set(args[onlyIdx + 1].split(","));
const platform = (["rednote", "instagram"] as const).find((p) => dir.split("/").includes(p));
if (!platform) {
  console.error(`social:render-html: ${dir} is not under a rednote/ or instagram/ directory`);
  process.exit(2);
}
const canvas = { w: CANVAS[platform].width, h: CANVAS[platform].height };

const fontsDir = resolve(import.meta.dirname, "..", "fonts");
const baseCss = join(dir, "base.css");
if (!existsSync(baseCss)) {
  writeFileSync(
    baseCss,
    [
      `@font-face{font-family:'Smiley';src:url('${pathToFileURL(join(fontsDir, "smiley-sans.ttf")).href}')}`,
      `@font-face{font-family:'WenKai';src:url('${pathToFileURL(join(fontsDir, "lxgw-wenkai.ttf")).href}')}`,
      "*{margin:0;padding:0;box-sizing:border-box}",
      `html,body{width:${canvas.w}px;height:${canvas.h}px;overflow:hidden}`,
      "body{position:relative;font-family:'PingFang SC','Helvetica Neue',sans-serif;-webkit-font-smoothing:antialiased}",
      "img{display:block}",
      "",
    ].join("\n"),
  );
  console.log(`wrote ${baseCss}`);
}

// Runs in the page. A string, not a function: tsx's transform can inject
// helpers into a function body that do not exist in the browser.
const MEASURE = `(() => {
  const r = (b) => ({ x: b.left, y: b.top, w: b.width, h: b.height });
  const sel = (el) => el.tagName.toLowerCase() + (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\\s+/).join(".") : "");
  const visible = (el) => { const s = getComputedStyle(el); return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0; };
  const clipOf = (el) => {
    let c = null;
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (a === document.body) break;
      if (s.overflowX !== "visible" || s.overflowY !== "visible" || s.clipPath !== "none") {
        const b = a.getBoundingClientRect();
        if (!c) c = { l: b.left, t: b.top, r: b.right, b: b.bottom };
        else c = { l: Math.max(c.l, b.left), t: Math.max(c.t, b.top), r: Math.min(c.r, b.right), b: Math.min(c.b, b.bottom) };
      }
    }
    return c ? { x: c.l, y: c.t, w: Math.max(0, c.r - c.l), h: Math.max(0, c.b - c.t) } : null;
  };
  const nodes = [];
  for (const el of document.body.querySelectorAll("*")) {
    if (!visible(el)) continue;
    const bleed = !!el.closest("[data-bleed]");
    const backdrop = !!el.closest("[data-backdrop]");
    const clipOk = !!el.closest("[data-clip-ok]");
    if (el.tagName === "IMG") {
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      const fit = getComputedStyle(el).objectFit;
      const nw = el.naturalWidth, nh = el.naturalHeight;
      const rx = nw ? b.width / nw : 1, ry = nh ? b.height / nh : 1;
      const scale = !nw || !nh ? 1 : (fit === "contain" || fit === "scale-down") ? Math.min(rx, ry) : Math.max(rx, ry);
      nodes.push({ kind: "image", selector: sel(el), rect: r(b), bleed, backdrop, clipOk, clipRect: clipOf(el), overflowX: false, scale });
      continue;
    }
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own.length) continue;
    const range = document.createRange();
    let box = null;
    for (const t of own) {
      range.selectNodeContents(t);
      for (const q of range.getClientRects()) {
        if (!q.width) continue;
        box = box ? { l: Math.min(box.l, q.left), t: Math.min(box.t, q.top), r: Math.max(box.r, q.right), b: Math.max(box.b, q.bottom) } : { l: q.left, t: q.top, r: q.right, b: q.bottom };
      }
    }
    if (!box) continue;
    const s = getComputedStyle(el);
    const clipsSelf = s.overflowX !== "visible";
    nodes.push({
      kind: "text", selector: sel(el), text: el.textContent.trim().replace(/\\s+/g, " "),
      rect: { x: box.l, y: box.t, w: box.r - box.l, h: box.b - box.t },
      fontSize: parseFloat(s.fontSize), bleed, backdrop, clipOk, clipRect: clipOf(el),
      overflowX: clipsSelf && el.scrollWidth > el.clientWidth + 1,
    });
  }
  return nodes;
})()`;

const slidesDir = join(dir, "slides");
if (!existsSync(slidesDir)) {
  console.error(`social:render-html: no slides/ in ${dir}`);
  process.exit(2);
}
const names = readdirSync(slidesDir)
  .filter((f) => f.endsWith(".html"))
  .map((f) => f.slice(0, -5))
  .filter((n) => only === null || only.has(n))
  .sort();
const outDir = join(dir, dirname(SLIDE_IMAGES[platform].cover));
mkdirSync(outDir, { recursive: true });

const report: Record<string, { findings: Finding[]; maxFontPx: number }> = {};
let errors = 0;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: canvas.w, height: canvas.h } });
  for (const name of names) {
    await page.goto(pathToFileURL(join(slidesDir, `${name}.html`)).href, { waitUntil: "load" });
    await page.evaluate("document.fonts.ready");
    const broken = (await page.evaluate(
      "[...document.images].filter((i) => !i.complete || !i.naturalWidth).map((i) => i.getAttribute('src'))",
    )) as string[];
    const measure: SlideMeasure = {
      canvas,
      nodes: (await page.evaluate(MEASURE)) as SlideMeasure["nodes"],
    };
    const isCover = /cover/.test(name);
    const findings = lintHtmlSlide(measure, { requireIndex: !isCover, platform });
    for (const src of broken) {
      findings.push({
        level: "error",
        rule: "broken-image",
        message: `image did not load: ${src}`,
      });
    }
    await page.screenshot({ path: join(outDir, `${name}.jpg`), type: "jpeg", quality: 90 });
    const maxFontPx = Math.max(0, ...measure.nodes.map((n) => n.fontSize ?? 0));
    report[name] = { findings, maxFontPx };
    const errs = findings.filter((f) => f.level === "error");
    errors += errs.length;
    console.log(`${errs.length ? "✗" : "✓"} ${name}${findings.length ? "" : "  clean"}`);
    for (const f of findings)
      console.log(`    ${f.level === "error" ? "ERROR" : "advisory"} ${f.rule}: ${f.message}`);
  }
} finally {
  await browser.close();
}
writeFileSync(
  join(dir, "_render.json"),
  JSON.stringify({ platform, canvas, slides: report }, null, 2),
);
if (errors > 0) {
  console.error(`\n${errors} error(s) — fix the slide HTML and re-run with --only <name>`);
  process.exit(1);
}
