import { describe, it, expect, beforeAll } from "vitest";
import { COVERS, renderCover, pickCoverTemplate, type CoverData } from "../ps/covers.js";
import { PS_STACKS } from "../legacy/ps/index.js";
import { calibrateFamily } from "../text-metrics.js";
import { lintSlide } from "../slide-lint.js";
import { parsePlacement } from "../placement.js";

// The cover templates the catalog names, as code: each one renders on both
// canvases, in both languages, with the photos the post actually has, and
// passes the same gate as an event slide. What a template is FOR is pinned
// structurally — the photos it shows, the numeral it leads with, the rows it
// lists — so a template cannot quietly become another.

const PALETTE = { paper: "#f3ece1", ink: "#1f2a44", brand: "#b0472f", accent: "#d99a3e" };
const photo = (i: number) => ({ href: `data:image/jpeg;base64,PHOTO${i}`, w: 1200, h: 800 });

function cover(over: Partial<CoverData> = {}): CoverData {
  return {
    locale: "zh",
    canvas: { w: 1080, h: 1440 },
    kicker: "本周末",
    titleL1: "本周末看什么",
    titleL2: "就在新加坡",
    count: 16,
    countWord: "精选",
    dateRange: "周六 24 日 — 周日 27 日 · 9 月 2026",
    tags: ["亲子", "免费", "图书馆", "户外"],
    issue: "№ 39",
    photos: Array.from({ length: 8 }, (_, i) => photo(i + 1)),
    listings: [
      { day: "周四 · 下午", title: "把爱说出口：亲子故事会", venue: "淡滨尼" },
      { day: "周五 · 上午", title: "奶奶的魔法花园", venue: "榜鹅" },
      { day: "周六 · 下午", title: "森林朋友 · 珍·古道尔特展", venue: "中央馆" },
      { day: "周日 · 上午", title: "Playtest Party 桌游试玩", venue: "大巴窑" },
    ],
    palette: PALETTE,
    ...over,
  };
}
const EN: Partial<CoverData> = {
  locale: "en",
  canvas: { w: 1080, h: 1920 },
  kicker: "this week",
  titleL1: "This Week",
  titleL2: "in Singapore",
  countWord: "picks",
  dateRange: "Mon 21 — Sat 26 Sep 2026 · Singapore",
  tags: ["family", "free", "libraries", "outdoors"],
  listings: [
    { day: "TUE · PM", title: "Silver Explorer Project: Growing Through Games", venue: "Punggol" },
    { day: "WED · AM", title: "Storytime for Toddlers", venue: "Tampines" },
    { day: "SAT · PM", title: "Forest Friends: A Jane Goodall Special", venue: "Central" },
  ],
};

// Calibrating every PS_STACKS family takes ~2.4s alone but passed the 10s
// default hook timeout under the full parallel suite (2026-09-30, twice in a
// row). Same ceiling ps.test.ts has used for the identical hook since 56fd60fa.
beforeAll(async () => {
  for (const s of PS_STACKS) await calibrateFamily(s.family, { weight: s.weight });
}, 180_000);

const images = (svg: string): number => (svg.match(/<image /g) ?? []).length;

describe("covers — every template passes the gate on both canvases", () => {
  for (const slug of Object.keys(COVERS)) {
    for (const [label, over] of [
      ["rednote 1440 zh", {}],
      ["instagram 1920 en", EN],
      ["rednote, three photos", { photos: [photo(1), photo(2), photo(3)] }],
    ] as Array<[string, Partial<CoverData>]>) {
      it(`${slug} on ${label}`, async () => {
        const svg = renderCover(slug, cover(over));
        const fails = (await lintSlide(svg, { label: slug })).filter((f) => f.severity === "fail");
        expect(fails.map((f) => `[${f.axis}] ${f.message}`)).toEqual([]);
      });
    }
  }
});

describe("covers — each template is structurally itself", () => {
  it("C02 shows every photo full-bleed under a title band", () => {
    expect(images(renderCover("C02-grid-overlay", cover()))).toBe(8);
    expect(renderCover("C02-grid-overlay", cover())).toContain('fill="url(#c02band)"');
  });
  it("C03 has no photo and leads with the count as an outlined numeral", async () => {
    const svg = renderCover("C03-duotone-type", cover());
    expect(images(svg)).toBe(0);
    const els = (await parsePlacement(svg)).elements.filter((e) => e.kind === "text");
    const numeral = els.find((e) => e.text === "16");
    expect(numeral?.fontSize ?? 0).toBeGreaterThanOrEqual(200);
  });
  it("C04 shows exactly one feature photo — the hero", () => {
    const svg = renderCover("C04-editorial-masthead", cover());
    expect(images(svg)).toBe(1);
    expect(svg).toContain("PHOTO1");
    expect(svg).toContain("SG Today");
  });
  it("C05 shows no photo and lists the rows it was given", () => {
    const svg = renderCover("C05-programme-listing", cover());
    expect(images(svg)).toBe(0);
    for (const r of cover().listings) expect(svg).toContain(r.venue);
    expect(svg).toContain("免费");
  });
  it("C06 shows the four strongest photos above an ink panel", () => {
    expect(images(renderCover("C06-photo-grid-stacked", cover()))).toBe(4);
  });
  it("C07 leads with the numeral and its word, roman only, no photo", async () => {
    const svg = renderCover("C07-swiss-color-block", cover());
    expect(images(svg)).toBe(0);
    expect(svg).not.toContain('font-style="italic"');
    const els = (await parsePlacement(svg)).elements.filter((e) => e.kind === "text");
    const numeral = els.find((e) => e.text === "16");
    expect(numeral?.fontSize ?? 0).toBeGreaterThanOrEqual(300);
    expect(svg).toContain("精选");
  });
  it("the language follows the locale", () => {
    const zh = renderCover("C04-editorial-masthead", cover());
    const en = renderCover("C04-editorial-masthead", cover(EN));
    expect(zh).toContain("周 末 指 南");
    expect(en).toContain("THE WEEKLY GUIDE");
  });
  it("refuses an unknown template rather than substituting one", () => {
    expect(() => renderCover("C01-photo-mosaic", cover())).toThrow(/unknown template/);
  });
});

describe("covers — the catalog's signal-driven selector", () => {
  const base = {
    nDistinct: 8,
    nSimilar: 0,
    hasMarqueeHero: false,
    lowPhotoAppeal: false,
    countHeadline: false,
  };
  it("follows the seven rules in order", () => {
    expect(pickCoverTemplate({ ...base, nDistinct: 1 })).toBe("C03-duotone-type");
    expect(pickCoverTemplate({ ...base, nDistinct: 3, hasMarqueeHero: true })).toBe(
      "C04-editorial-masthead",
    );
    expect(pickCoverTemplate({ ...base, lowPhotoAppeal: true })).toBe("C05-programme-listing");
    expect(pickCoverTemplate({ ...base, nDistinct: 5, nSimilar: 3 })).toBe(
      "C06-photo-grid-stacked",
    );
    expect(pickCoverTemplate({ ...base, countHeadline: true })).toBe("C07-swiss-color-block");
    expect(pickCoverTemplate({ ...base })).toBe("C02-grid-overlay");
    expect(pickCoverTemplate({ ...base, nDistinct: 4 })).toBe("C06-photo-grid-stacked");
  });
});
