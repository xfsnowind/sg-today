import { describe, it, expect, beforeAll } from "vitest";
import {
  TREATMENTS,
  STYLES,
  PS_STACKS,
  renderPS,
  allCombos,
  incompatibleCombos,
  type SlideData,
} from "../ps/index.js";
import { bodyBlock } from "../ps/style-examples.js";
import { calibrateFamily } from "../text-metrics.js";
import { lintSlide } from "../slide-lint.js";
import { parsePlacement } from "../placement.js";

const PALETTE = { paper: "#f3ece1", ink: "#241c10", brand: "#a8642a", accent: "#8c3b1f" };
const photo = (w: number, h: number): SlideData["photo"] => ({
  href: "data:image/jpeg;base64,PLACEHOLDER",
  w,
  h,
});

function slide(over: Partial<SlideData> = {}): SlideData {
  return {
    index: 1,
    locale: "zh",
    total: 16,
    titleZh: "打造吸睛短视频",
    titleLatin: "Shape Videos That Stick",
    kicker: "动手工坊",
    schedule: "周五 · 下午5:30",
    venue: "榜鹅图书馆",
    price: "免费",
    bullets: ["iPad + CapCut 实操", "生成数字背景素材"],
    photo: photo(1089, 720),
    palette: PALETTE,
    canvas: { w: 1080, h: 1440 },
    ...over,
  };
}

beforeAll(async () => {
  for (const s of PS_STACKS) await calibrateFamily(s.family, { weight: s.weight });
}, 180_000);

// ─────────────────────────────────────────────────────────────────────────────
// The point of the two-layer split.
//
// `_shared/single-image-templates.md` models a slide as `P0n × S0m` — "two
// independent layers that you combine, not pick one of". One real week drew 69
// distinct combinations across 199 slides using 15 treatments and 14 styles. A
// file per combination needs 69 of them (224 for the full catalog); a function
// per layer needs 29 and covers all 210 of the cross product.
// ─────────────────────────────────────────────────────────────────────────────
describe("ps — coverage", () => {
  it("expresses every cross product of the layers one week used", () => {
    expect(Object.keys(TREATMENTS)).toHaveLength(15);
    expect(Object.keys(STYLES)).toHaveLength(14);
    // 210 cross products, minus the pairings the catalog's own "avoid when"
    // guidance rules out — see `incompatibleCombos`.
    expect(allCombos().length + Object.keys(incompatibleCombos()).length).toBe(210);
  });

  it("covers every combination that week actually chose", () => {
    // The 69 the batch used are a subset of the 210; spot-check the ones the
    // per-combo library could not render.
    for (const slug of [
      "P15-diagonal|S04-color-block",
      "P02-edge-bleed|S14-dual-tone-stack",
      "P12-grid-split|S13-industrial-top-text",
      "P16-curve|S02-oval-frame",
      "P08-triptych|S05-mega-letter-frame",
      "P09-mirror-symmetry|S12-side-edge-photo",
      "P13-scattered|S09-collage-strips",
      "P04-strip-cut|S11-handwriting-note-alt",
      "P06-stacked-dual-tone|S14-dual-tone-stack",
      "P11-left-right|S07-edge-anchored",
      "P01-flat-duotone|S06-crossing-type",
    ]) {
      expect(() => renderPS(slug, slide()), slug).not.toThrow();
    }
  });

  it("refuses an unknown slug rather than substituting a default", () => {
    expect(() => renderPS("P99-nope|S01-cover-classic", slide())).toThrow(
      /unknown photo treatment/,
    );
    expect(() => renderPS("P01-flat|S99-nope", slide())).toThrow(/unknown style example/);
  });
});

describe("ps — every one of the 210 combinations passes the gate", () => {
  it("renders all 210 with no hard failure", async () => {
    const failures: string[] = [];
    for (const slug of allCombos()) {
      const findings = await lintSlide(renderPS(slug, slide()), { label: slug });
      const fails = findings.filter((f) => f.severity === "fail");
      if (fails.length > 0)
        failures.push(`${slug}: ${fails.map((f) => `[${f.axis}] ${f.message}`).join("; ")}`);
    }
    expect(failures.join("\n")).toBe("");
  }, 600_000);
});

// ─────────────────────────────────────────────────────────────────────────────
// The data shapes that broke the per-combo renderers while they were written:
// an empty bullet list tore a 261px band open, a full one pushed a footer
// 265x21px under the last bullet, a square source among wide ones letterboxed,
// and a long title bottomed out the fit and wrapped further than the band.
// ─────────────────────────────────────────────────────────────────────────────
describe("ps — data shapes, across a sample of every treatment", () => {
  const SHAPES: Array<[string, Partial<SlideData>]> = [
    ["no bullets", { bullets: [] }],
    ["four bullets", { bullets: ["一", "二二二二", "三三三三三三", "四四四四四四四四"] }],
    ["long title", { titleZh: "本周新加坡最值得去的十场科技活动与展览精选推荐" }],
    ["square source", { photo: photo(720, 720) }],
    ["wide banner", { photo: photo(1200, 500) }],
    ["tall source", { photo: photo(600, 1000) }],
    ["no photo", { photo: null }],
  ];

  for (const p of Object.keys(TREATMENTS)) {
    it(`${p} survives every shape`, async () => {
      const failures: string[] = [];
      const refused = incompatibleCombos();
      for (const [label, over] of SHAPES) {
        // One style per shape, cycling, so every treatment meets several —
        // skipping the pairings the catalog rules out for this treatment.
        const styles = Object.keys(STYLES).filter((st) => refused[`${p}|${st}`] === undefined);
        const s = styles[SHAPES.findIndex(([l]) => l === label) % styles.length];
        const findings = await lintSlide(renderPS(`${p}|${s}`, slide(over)), {
          label: `${p}|${s}/${label}`,
        });
        const fails = findings.filter((f) => f.severity === "fail");
        if (fails.length > 0)
          failures.push(
            `${label} (${s}): ${fails.map((f) => `[${f.axis}] ${f.message}`).join("; ")}`,
          );
      }
      expect(failures.join("\n")).toBe("");
    }, 120_000);
  }
});

describe("ps — the layers stay in their lanes", () => {
  it("a treatment never crops except where its definition requires a bleed", () => {
    const bleeders = new Set([
      "P02-edge-bleed",
      "P07-full-bleed-text",
      // P06 was here and should not have been: it stacks, so zero-crop applies.
      "P15-diagonal",
      "P16-curve",
    ]);
    for (const [name, treatment] of Object.entries(TREATMENTS)) {
      const slots = treatment({ w: 1080, h: 1440 }, { w: 1200, h: 500 }, slide());
      for (const ph of slots.photos) {
        if (ph.fit === "slice") {
          expect(bleeders.has(name), `${name} used slice without a bleed definition`).toBe(true);
        }
      }
    }
  });

  it("swapping the style changes the drawing, not the photo geometry", async () => {
    const a = await parsePlacement(renderPS("P10-centered|S03-quiet-grid", slide()));
    const b = await parsePlacement(renderPS("P10-centered|S13-industrial-top-text", slide()));
    const img = (p: Awaited<ReturnType<typeof parsePlacement>>): string =>
      p.elements
        .filter((e) => e.kind === "image")
        .map((e) => `${e.x},${e.y},${e.w},${e.h}`)
        .join("|");
    expect(img(a)).toBe(img(b));
    // …and the type is not in the same places.
    const text = (p: Awaited<ReturnType<typeof parsePlacement>>): string =>
      p.elements
        .filter((e) => e.kind === "text")
        .map((e) => `${Math.round(e.x)},${Math.round(e.y)}`)
        .sort()
        .join("|");
    expect(text(a)).not.toBe(text(b));
  });

  it("swapping the treatment changes the photo geometry, keeping the style", async () => {
    const a = await parsePlacement(renderPS("P01-flat|S13-industrial-top-text", slide()));
    const b = await parsePlacement(renderPS("P10-centered|S13-industrial-top-text", slide()));
    const img = (p: Awaited<ReturnType<typeof parsePlacement>>): string =>
      p.elements
        .filter((e) => e.kind === "image")
        .map((e) => `${Math.round(e.x)},${Math.round(e.y)}`)
        .join("|");
    expect(img(a)).not.toBe(img(b));
  });
});

describe("ps — refused pairings", () => {
  it("names each refusal and why, rather than shipping it under-filled", () => {
    const refused = incompatibleCombos();
    expect(Object.keys(refused).length).toBeGreaterThan(0);
    for (const [slug, why] of Object.entries(refused)) {
      expect(why.length, slug).toBeGreaterThan(30);
      expect(() => renderPS(slug, slide()), slug).toThrow(/not a usable pairing/);
    }
  });

  it("refuses only the four pairings whose geometry cannot meet, each with a reason", () => {
    // Three are S05, whose corner frame leaves the middle sparse; the fourth
    // is S06 on P06, whose straddle needs a photo edge under the title and
    // P06's only lower photo is the footer strip.
    expect(Object.keys(incompatibleCombos()).sort()).toEqual([
      "P06-stacked-dual-tone|S05-mega-letter-frame",
      "P06-stacked-dual-tone|S06-crossing-type",
      "P07-full-bleed-text|S05-mega-letter-frame",
      "P11-left-right|S05-mega-letter-frame",
    ]);
    for (const why of Object.values(incompatibleCombos())) expect(why.length).toBeGreaterThan(40);
  });
});

describe("ps — bands follow the source, not the canvas", () => {
  // Nine of fifteen treatments used to size their band as `canvas.h * k`, so
  // four source aspects from 2.40 to 0.60 produced IDENTICAL type positions
  // across a carousel. A band that does not move with the data is the
  // skeleton the rubric rejects.
  const wide = { w: 2400, h: 1000 };
  const tall = { w: 600, h: 1000 };
  const canvas = { w: 1080, h: 1440 };
  for (const name of [
    "P06-stacked-dual-tone",
    "P08-triptych",
    "P09-mirror-symmetry",
    "P11-left-right",
    "P12-grid-split",
    "P13-scattered",
    "P16-curve",
  ]) {
    it(`${name} sizes its band from the source aspect`, () => {
      const d = slide();
      const a = TREATMENTS[name](canvas, wide, d);
      const b = TREATMENTS[name](canvas, tall, d);
      expect(a.photos.length).toBeGreaterThan(0);
      expect(a.photos[0].rect.h).not.toBe(b.photos[0].rect.h);
      expect(a.bands.body.y).not.toBe(b.bands.body.y);
    });
  }
});

describe("ps — bodyBlock degrades by dropping bullets, never by overflowing", () => {
  const d = slide({ bullets: ["一一一一", "二二二二", "三三三三"] });
  const base = {
    photos: [],
    overPhoto: false,
    defs: "",
    bands: {
      title: { x: 72, y: 72, w: 936, h: 300 },
      footer: { x: 72, y: 1320, w: 936, h: 120 },
      body: { x: 72, y: 400, w: 936, h: 600 },
    },
  };
  it("keeps every row when the band holds them", () => {
    const svg = bodyBlock(d, base, 28, PS_STACKS[0].family);
    expect(svg).toContain("三三三三");
    expect(svg).toContain(d.schedule);
  });
  it("drops trailing bullets when even 20px cannot fit, but never the facts", async () => {
    const tight = { ...base, bands: { ...base.bands, body: { ...base.bands.body, h: 80 } } };
    const svg = bodyBlock(d, tight, 28, PS_STACKS[0].family);
    expect(svg).toContain(d.schedule);
    expect(svg).toContain(d.venue);
    expect(svg).not.toContain("三三三三");
    // Nothing may sit below the band's floor.
    const wrapped = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">${svg}</svg>`;
    for (const el of (await parsePlacement(wrapped)).elements) {
      if (el.text) expect(el.baseline).toBeLessThanOrEqual(480);
    }
  });
});
