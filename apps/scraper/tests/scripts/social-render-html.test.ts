/**
 * `social:render-html` measures each slide in a real browser and gates it with
 * `lintHtmlSlide`. html-gates.test.ts pins the rules on hand-built
 * measurements; this runs the script on slides whose geometry is known, so
 * the in-page measurement (painted text boxes, clipping ancestors, computed
 * font sizes, image scale under object-fit, the bleed/clip-ok/backdrop marks,
 * hidden elements, broken images) is what gets tested.
 *
 * Everything lands in a temp post dir. The slides load nothing remote.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRAPER = join(import.meta.dirname, "..", "..");
const TSX = join(SCRAPER, "node_modules", ".bin", "tsx");

const svg = (w: number, h: number) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="teal"/></svg>`,
  )}`;

const page = (css: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="../base.css">` +
  `<style>.at{position:absolute} .idx{left:60px;top:60px;font-size:28px} ${css}</style></head>` +
  `<body>${body}</body></html>`;

const SLIDES: Record<string, string> = {
  // A cover needs no carousel index. The hidden 10px notes are not measured:
  // they keep a layout box, but nobody sees them.
  cover: page(
    "h1{left:80px;top:120px;font-size:72px} .sub{left:80px;top:300px;font-size:32px}" +
      " .hid{left:80px;top:500px;font-size:10px;visibility:hidden} .clear{left:80px;top:600px;font-size:10px;opacity:0}",
    `<h1 class="at">Weekend picks</h1><p class="at sub">Six things to do</p>` +
      `<p class="at hid">hidden note</p><p class="at clear">see-through note</p>`,
  ),
  "event-1": page(
    ".off,.bleed{left:900px;font-size:48px;white-space:nowrap} .off{top:400px} .bleed{top:600px}",
    `<div class="at idx">01 / 06</div><div class="at off">Off the right edge</div>` +
      `<div class="at bleed" data-bleed>Bleeds off on purpose</div>`,
  ),
  "event-2": page(
    ".box{left:100px;width:300px;height:60px;overflow:hidden} .box p{font-size:40px;white-space:nowrap}",
    `<div class="at idx">02 / 06</div>` +
      `<div class="at box" style="top:300px"><p class="cut">Far too long for its box</p></div>` +
      `<div class="at box" style="top:500px" data-clip-ok><p class="kept">Far too long for its box</p></div>`,
  ),
  "event-3": page(
    ".tight{left:100px;top:300px;width:200px;overflow:hidden;white-space:nowrap;font-size:40px}",
    `<div class="at idx">03 / 06</div><div class="at tight">Wider than its own box</div>`,
  ),
  "event-4": page(
    ".tiny{left:100px;top:300px;font-size:14px} .small{left:100px;top:400px;font-size:20px}",
    `<div class="at idx">04 / 06</div><p class="at tiny">Fine print</p><p class="at small">Small note</p>`,
  ),
  "event-5": page(
    "img{position:absolute;left:100px} .fit{object-fit:contain}",
    `<div class="at idx">05 / 06</div>` +
      `<img class="big" src="${svg(100, 100)}" style="top:200px;width:300px;height:300px">` +
      `<img class="soft" src="${svg(100, 100)}" style="top:550px;width:150px;height:150px">` +
      `<img class="sharp" src="${svg(100, 100)}" style="top:750px;width:100px;height:100px">` +
      `<img class="fit" src="${svg(100, 100)}" style="top:900px;width:400px;height:100px">` +
      `<div data-backdrop><img class="blur" src="${svg(100, 100)}" style="top:1050px;width:500px;height:300px"></div>` +
      `<img class="missing" src="../raw/missing.jpg" style="left:600px;top:200px;width:100px;height:100px">`,
  ),
  // RedNote carries no URL, and an event slide needs its NN / NN index.
  "event-6": page(
    ".link{left:100px;top:300px;font-size:32px}",
    `<p class="at link">Tickets at sgtoday.sg</p>`,
  ),
};

let root: string;
let post: string;
let reelPost: string;
let run: ReturnType<typeof spawnSync>;
let reelRun: ReturnType<typeof spawnSync>;

function render(dir: string, slides: Record<string, string>) {
  mkdirSync(join(dir, "slides"), { recursive: true });
  for (const [name, html] of Object.entries(slides)) {
    writeFileSync(join(dir, "slides", `${name}.html`), html);
  }
  return spawnSync(TSX, ["scripts/social-render-html.ts", dir], {
    cwd: SCRAPER,
    encoding: "utf8",
    timeout: 120_000,
  });
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "render-html-"));
  post = join(root, "2026-12-28", "rednote", "weekend-essentials");
  run = render(post, SLIDES);
  reelPost = join(root, "2026-12-28", "instagram", "weekend-essentials");
  // Its lowest line sits below a RedNote canvas and inside a reel frame.
  reelRun = render(reelPost, {
    "00-cover": page(
      "p{left:80px;top:1700px;font-size:48px}",
      `<p class="at">More at sgtoday.sg</p>`,
    ),
  });
}, 280_000);

afterAll(() => rmSync(root, { recursive: true, force: true }));

const report = (dir = post) =>
  JSON.parse(readFileSync(join(dir, "_render.json"), "utf8")) as {
    platform: string;
    canvas: { w: number; h: number };
    slides: Record<string, { findings: unknown[]; maxFontPx: number }>;
  };

describe("social:render-html", () => {
  it("reports every slide's findings and largest font in _render.json", () => {
    expect(run.error).toBeUndefined();
    const written = existsSync(join(post, "_render.json"));
    expect(written, `no _render.json; the script said:\n${run.stdout}\n${run.stderr}`).toBe(true);
    expect(report()).toEqual({
      platform: "rednote",
      canvas: { w: 1080, h: 1440 },
      slides: {
        cover: { findings: [], maxFontPx: 72 },
        "event-1": {
          findings: [
            {
              level: "error",
              rule: "off-canvas",
              message: 'div.at.off "Off the right edge" runs past the canvas edge',
            },
          ],
          maxFontPx: 48,
        },
        "event-2": {
          findings: [
            {
              level: "error",
              rule: "clipped",
              message: 'p.cut "Far too long for its box" is cut by a clipping ancestor',
            },
          ],
          maxFontPx: 40,
        },
        "event-3": {
          findings: [
            {
              level: "error",
              rule: "text-overflow",
              message: 'div.at.tight "Wider than its own box" is wider than its own box',
            },
          ],
          maxFontPx: 40,
        },
        "event-4": {
          findings: [
            {
              level: "error",
              rule: "tiny-text",
              message: 'p.at.tiny "Fine print" is 14px (floor 18px)',
            },
            { level: "advisory", rule: "small-text", message: 'p.at.small "Small note" is 20px' },
          ],
          maxFontPx: 28,
        },
        "event-5": {
          findings: [
            { level: "error", rule: "upscaled", message: "img.big is stretched 3.00x" },
            { level: "advisory", rule: "upscaled", message: "img.soft is stretched 1.50x" },
            {
              level: "error",
              rule: "broken-image",
              message: "image did not load: ../raw/missing.jpg",
            },
          ],
          maxFontPx: 28,
        },
        "event-6": {
          findings: [
            {
              level: "error",
              rule: "url-on-rednote",
              message: 'p.at.link "Tickets at sgtoday.sg" is a URL',
            },
            {
              level: "error",
              rule: "missing-index",
              message: "no NN / NN carousel index on the slide",
            },
          ],
          maxFontPx: 32,
        },
      },
    });
  });

  it("writes one JPG per slide next to the slides and fails the run on any error", () => {
    for (const name of Object.keys(SLIDES))
      expect(existsSync(join(post, `${name}.jpg`))).toBe(true);
    expect(existsSync(join(post, "base.css"))).toBe(true);
    expect(run.stdout).toContain("✓ cover  clean");
    expect(run.stderr).toContain("8 error(s)");
    expect(run.status).toBe(1);
  });

  it("draws a RedNote slide at 1080×1440 and an Instagram frame at 1080×1920 under reel/", async () => {
    const size = async (file: string) => {
      const { width, height } = await sharp(readFileSync(file)).metadata();
      return [width, height];
    };
    expect(await size(join(post, "cover.jpg"))).toEqual([1080, 1440]);
    expect(readFileSync(join(post, "base.css"), "utf8")).toContain("width:1080px;height:1440px");

    expect(reelRun.status, `${reelRun.stdout}\n${reelRun.stderr}`).toBe(0);
    expect(await size(join(reelPost, "reel", "00-cover.jpg"))).toEqual([1080, 1920]);
    expect(readFileSync(join(reelPost, "base.css"), "utf8")).toContain(
      "width:1080px;height:1920px",
    );
    expect(report(reelPost)).toEqual({
      platform: "instagram",
      canvas: { w: 1080, h: 1920 },
      slides: { "00-cover": { findings: [], maxFontPx: 48 } },
    });
  });
});
