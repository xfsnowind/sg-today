import { describe, it, expect } from "vitest";
import {
  lintHtmlSlide,
  imageScale,
  type MeasuredNode,
  type SlideMeasure,
} from "../../src/social/html-gates.js";

const CANVAS = { w: 1080, h: 1440 };

function text(over: Partial<MeasuredNode> = {}): MeasuredNode {
  return {
    kind: "text",
    selector: "p.t",
    text: "周六 · 晚上7点",
    rect: { x: 60, y: 1200, w: 400, h: 50 },
    fontSize: 40,
    bleed: false,
    backdrop: false,
    clipOk: false,
    clipRect: null,
    overflowX: false,
    ...over,
  };
}
function image(over: Partial<MeasuredNode> = {}): MeasuredNode {
  return {
    kind: "image",
    selector: "img.hero",
    rect: { x: 0, y: 200, w: 1080, h: 720 },
    bleed: false,
    backdrop: false,
    clipOk: false,
    clipRect: null,
    overflowX: false,
    scale: 1,
    ...over,
  };
}
/** A slide that passes every rule: url, index, readable text, a 1:1 photo. */
function slide(nodes: MeasuredNode[] = []): SlideMeasure {
  return {
    canvas: CANVAS,
    nodes: [
      text({ text: "sgtoday.sg", rect: { x: 800, y: 1380, w: 200, h: 30 }, fontSize: 24 }),
      text({ text: "05 / 17", rect: { x: 900, y: 40, w: 120, h: 30 }, fontSize: 24 }),
      image(),
      ...nodes,
    ],
  };
}
const rules = (m: SlideMeasure, opts?: Parameters<typeof lintHtmlSlide>[1]) =>
  lintHtmlSlide(m, opts).map((f) => `${f.level}:${f.rule}`);

describe("lintHtmlSlide", () => {
  it("passes a clean slide", () => {
    expect(lintHtmlSlide(slide(), { requireIndex: true })).toEqual([]);
  });

  it("fails text that runs off the canvas", () => {
    expect(rules(slide([text({ rect: { x: 700, y: 100, w: 420, h: 60 } })]))).toContain(
      "error:off-canvas",
    );
  });

  it("allows an element marked as an intentional bleed", () => {
    expect(
      rules(slide([text({ bleed: true, rect: { x: -40, y: 100, w: 1200, h: 200 } })])),
    ).toEqual([]);
  });

  // The 2026-09-30 experiment: the venue's second line sat inside a rounded
  // frame with overflow:hidden. It was inside the canvas, so the canvas check
  // passed, and half of it was invisible — only a human read-back caught it.
  it("fails text cut by an ancestor's clip even when it is inside the canvas", () => {
    expect(
      rules(
        slide([
          text({
            rect: { x: 100, y: 900, w: 300, h: 80 },
            clipRect: { x: 80, y: 700, w: 900, h: 240 },
          }),
        ]),
      ),
    ).toContain("error:clipped");
  });

  // Crossing type (S06) draws the title twice — white inside the photo block,
  // black outside — and lets each block clip its copy. The cut is the design.
  it("allows a clip the designer marked as intentional", () => {
    expect(
      rules(
        slide([
          text({
            clipOk: true,
            rect: { x: 100, y: 900, w: 300, h: 80 },
            clipRect: { x: 80, y: 700, w: 900, h: 240 },
          }),
        ]),
      ),
    ).toEqual([]);
  });

  it("fails text that overflows its own box", () => {
    expect(rules(slide([text({ overflowX: true })]))).toContain("error:text-overflow");
  });

  it("fails unreadably small text and advises on small text", () => {
    expect(rules(slide([text({ fontSize: 16 })]))).toContain("error:tiny-text");
    expect(rules(slide([text({ fontSize: 20 })]))).toContain("advisory:small-text");
  });

  it("fails a photo stretched past 2x and advises past 1.4x", () => {
    expect(rules(slide([image({ scale: 2.4 })]))).toContain("error:upscaled");
    expect(rules(slide([image({ scale: 1.6 })]))).toContain("advisory:upscaled");
  });

  it("does not grade a blurred backdrop copy for sharpness", () => {
    expect(rules(slide([image({ scale: 4, backdrop: true })]))).toEqual([]);
  });

  it("fails a slide without the sgtoday.sg footer", () => {
    const m = slide();
    m.nodes = m.nodes.filter((n) => n.text !== "sgtoday.sg");
    expect(rules(m)).toContain("error:missing-url");
  });

  // 2026-10-22: Xiaohongshu restricted a note for 网址/站外 links, so RedNote
  // slides carry NO URL — the footer rule above is Instagram's only.
  it("RedNote: a slide without sgtoday.sg passes, one with a URL fails", () => {
    const bare = slide();
    bare.nodes = bare.nodes.filter((n) => n.text !== "sgtoday.sg");
    expect(rules(bare, { platform: "rednote" })).toEqual([]);
    expect(rules(slide(), { platform: "rednote" })).toContain("error:url-on-rednote");
    const link = slide();
    link.nodes = link.nodes.map((n) =>
      n.text === "sgtoday.sg" ? { ...n, text: "购票 www.sistic.com.sg" } : n,
    );
    expect(rules(link, { platform: "rednote" })).toContain("error:url-on-rednote");
  });

  // A short link or an organiser host outside .sg/.com/.org/.net/.io is still
  // a link to Xiaohongshu; names and prices with a dot in them are not.
  const rednoteRules = (t: string) => {
    const m = slide();
    m.nodes = m.nodes.map((n) => (n.text === "sgtoday.sg" ? { ...n, text: t } : n));
    return rules(m, { platform: "rednote" });
  };
  for (const t of ["报名 lu.ma/sg-ai-night", "bit.ly/3xYz", "更多 linktr.ee/abc", "lu.ma"]) {
    it(`RedNote: fails a slide that shows ${t}`, () => {
      expect(rednoteRules(t)).toContain("error:url-on-rednote");
    });
  }
  for (const t of [
    "7.30pm",
    "S$12.50",
    "Vol.2",
    "3.5小时",
    "No.1",
    "2026.12.25",
    "$9.90",
    "a.m.",
    "J.Sheon 一晚限定",
    "KSUG.AI #50",
    "ZENITH.SGP 主办",
    "S.U.R.E.vivor",
  ]) {
    it(`RedNote: passes a slide that shows ${t}`, () => {
      expect(rednoteRules(t)).not.toContain("error:url-on-rednote");
    });
  }

  it("Instagram keeps the sgtoday.sg footer rule", () => {
    const m = slide();
    m.nodes = m.nodes.filter((n) => n.text !== "sgtoday.sg");
    expect(rules(m, { platform: "instagram" })).toContain("error:missing-url");
  });

  it("fails an event slide without its NN / NN index, but not a cover", () => {
    const m = slide();
    m.nodes = m.nodes.filter((n) => n.text !== "05 / 17");
    expect(rules(m, { requireIndex: true })).toContain("error:missing-index");
    expect(rules(m, { requireIndex: false })).toEqual([]);
  });
});

describe("imageScale", () => {
  it("is the larger ratio for object-fit: cover (the photo is cropped to fill)", () => {
    expect(imageScale("cover", { w: 1080, h: 1440 }, { w: 800, h: 533 })).toBeCloseTo(1440 / 533);
  });
  it("is the smaller ratio for object-fit: contain (the photo is letterboxed)", () => {
    expect(imageScale("contain", { w: 1080, h: 1440 }, { w: 800, h: 533 })).toBeCloseTo(1080 / 800);
  });
  it("is the larger ratio for fill, which stretches the worse axis", () => {
    expect(imageScale("fill", { w: 1000, h: 500 }, { w: 500, h: 500 })).toBe(2);
  });
  it("treats an image with no natural size as unscaled rather than dividing by zero", () => {
    expect(imageScale("cover", { w: 100, h: 100 }, { w: 0, h: 0 })).toBe(1);
  });
});
