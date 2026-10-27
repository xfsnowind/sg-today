import { describe, it, expect, beforeAll } from "vitest";
import { PS_STACKS, STYLES, renderPS, type SlideData } from "../ps/index.js";
import { calibrateFamily } from "../../text-metrics.js";
import { parsePlacement, type PlacedElement } from "../../placement.js";

// Two independent audits of a regenerated week reached the same finding on
// layer 2: "every style catalog entry collapses to one generic skeleton" —
// kicker → title → body → footer, re-skinned. The catalog is explicit that a
// slide "re-skinnable from S04 to S13 by only changing colour values" has not
// honoured its style example. These tests pin each style to the FEATURES its
// catalog row names, and pin the set to structural variety.

const PALETTE = { paper: "#f3ece1", ink: "#241c10", brand: "#a8642a", accent: "#8c3b1f" };

function slide(over: Partial<SlideData> = {}): SlideData {
  return {
    index: 3,
    locale: "zh",
    total: 16,
    titleZh: "打造吸睛短视频",
    titleLatin: "Shape Videos That Stick",
    kicker: "动手工坊",
    schedule: "周五 · 下午5:30",
    venue: "榜鹅图书馆",
    price: "免费",
    bullets: ["iPad + CapCut 实操", "生成数字背景素材", "适合初学者"],
    photo: { href: "data:image/jpeg;base64,PLACEHOLDER", w: 1200, h: 800 },
    palette: PALETTE,
    canvas: { w: 1080, h: 1440 },
    ...over,
  };
}

// Calibrating every PS_STACKS family takes ~2.4s alone but passed the 10s
// default hook timeout under the full parallel suite (2026-09-30, twice in a
// row). Same ceiling ps.test.ts has used for the identical hook since 56fd60fa.
beforeAll(async () => {
  for (const s of PS_STACKS) await calibrateFamily(s.family, { weight: s.weight });
}, 180_000);

async function texts(svg: string): Promise<PlacedElement[]> {
  return (await parsePlacement(svg)).elements.filter((e) => e.kind === "text");
}
const render = (style: string, d = slide(), p = "P01-flat"): string => renderPS(`${p}|${style}`, d);

describe("ps styles — each one carries the features its catalog row names", () => {
  it("S01 cover-classic: pill tags with an ink stroke, a vertical CJK mark, a bracket slogan", async () => {
    const svg = render("S01-cover-classic");
    expect((svg.match(/<rect [^>]*rx="/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(svg).toContain('writing-mode="tb"');
    expect(svg).toContain("〔");
    const els = await texts(svg);
    const mark = els.find((e) => e.text === "动手工坊");
    expect(mark, "vertical mark present").toBeDefined();
    expect(mark!.h).toBeGreaterThan(mark!.w); // a column, not a row
  });

  it("S02 oval-frame: an oval around the title, paired CJK/EN labels, a ribbon CTA", async () => {
    const d = slide();
    const svg = render("S02-oval-frame", d);
    expect(svg).toContain("<ellipse");
    expect(svg).toContain("SHAPE VIDEOS");
    // The ribbon: a full-width brand rect in the footer zone.
    expect(svg).toMatch(
      /<rect x="0(\.0)?" y="1[23]\d\d(\.\d)?" width="1080(\.0)?" height="\d+(\.\d)?"[^>]*fill="#a8642a"/,
    );
  });

  it("S03 quiet-grid: a small title up top, tags in columns along the bottom", async () => {
    const svg = render("S03-quiet-grid");
    const els = await texts(svg);
    const largest = Math.max(...els.map((e) => e.fontSize ?? 0));
    expect(largest).toBeLessThanOrEqual(84);
    expect(largest).toBeGreaterThanOrEqual(72);
    const bottom = els.filter((e) => (e.baseline ?? 0) > 1440 * 0.8 && (e.fontSize ?? 0) <= 30);
    const byBaseline = new Map<number, number>();
    for (const e of bottom) {
      const k = Math.round(e.baseline ?? 0);
      byBaseline.set(k, (byBaseline.get(k) ?? 0) + 1);
    }
    expect(Math.max(...byBaseline.values())).toBeGreaterThanOrEqual(3);
  });

  it("S04 color-block: a saturated block carries the title in reversed type", async () => {
    const svg = render("S04-color-block");
    const els = await texts(svg);
    const title = els.reduce((a, b) => ((a.fontSize ?? 0) >= (b.fontSize ?? 0) ? a : b));
    expect(title.fill?.toLowerCase()).toBe(PALETTE.paper);
    expect(svg).toMatch(
      /<rect x="0(\.0)?" y="\d+(\.\d)?" width="1080(\.0)?" height="\d+(\.\d)?" fill="#a8642a"\/>/,
    );
  });

  it("S05 mega-letter-frame: four oversize glyphs in the corners", async () => {
    const els = await texts(render("S05-mega-letter-frame"));
    // Sized from the title now (≤1.4× it), so ~110px on this fixture rather than 140.
    const mega = els.filter((e) => (e.text ?? "").length === 1 && (e.fontSize ?? 0) >= 100);
    expect(mega.length).toBe(4);
    expect(mega.filter((e) => e.x < 100).length).toBe(2);
    expect(mega.filter((e) => e.x + e.w > 980).length).toBe(2);
  });

  it("S06 crossing-type: the title is clipped in two, one half each side of the seam", () => {
    const svg = render("S06-crossing-type");
    expect((svg.match(/<clipPath/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("S07 / S08 edge-anchored: a rail on the left and a tag strip, bottom or top", () => {
    const a = render("S07-edge-anchored");
    const b = render("S08-edge-anchored-alt");
    for (const svg of [a, b]) expect(svg).toMatch(/<rect x="0" y="0" width="150" height="1440"/);
    expect(a).toMatch(/<rect x="0" y="13\d\d" width="1080" height="\d+"/);
    expect(b).toMatch(/<rect x="0" y="0" width="1080" height="\d+"/);
  });

  it("S09 collage-strips: tilted strips and a handwritten Latin tag", () => {
    const d = slide();
    const svg = render("S09-collage-strips", d);
    expect((svg.match(/<rect [^>]*transform="rotate/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(svg).toMatch(
      /font-family='[^']*(Brush|Xingkai|Kaiti|brush)[^']*'[^>]*>[^<]*Shape Videos/,
    );
  });

  it("S10 / S11 handwriting-note: brush slogan, notebook rules; only S10 highlights", () => {
    const a = render("S10-handwriting-note");
    const b = render("S11-handwriting-note-alt");
    expect((a.match(/<line /g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect((b.match(/<line /g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(a).toContain('opacity="0.28"'); // the highlighter swipe
    expect(b).not.toContain('opacity="0.28"');
  });

  it("S12 side-edge-photo: a letter-spaced date line, a bracket slogan, a brand chop", () => {
    const svg = render("S12-side-edge-photo");
    expect(svg).toContain("〔");
    expect(svg).toMatch(/<rect [^>]*fill="#8c3b1f"[^>]*\/>\s*<text [^>]*>SG<\/text>/);
  });

  it("S13 industrial-top-text: oversize headline on a tint, a bilingual sub-line that never clips", async () => {
    const d = slide({ titleLatin: "International Festival of Very Long Names and Subtitles" });
    const svg = render("S13-industrial-top-text", d);
    expect(svg).toMatch(
      /<rect x="0" y="0" width="1080" height="\d+" fill="#a8642a" opacity="0\.1\d?"/,
    );
    const els = await texts(svg);
    expect(Math.max(...els.map((e) => e.fontSize ?? 0))).toBeGreaterThanOrEqual(110);
    for (const e of els) expect(e.x + e.w, e.text).toBeLessThanOrEqual(1080 - 40);
    // On an English post the two titles are one string: no "X / X…" sub-line.
    const en = render(
      "S13-industrial-top-text",
      slide({ locale: "en", titleZh: "Shape Videos That Stick" }),
    );
    expect(en).not.toContain(" / SHAPE VIDEOS");
  });

  it("S14 dual-tone-stack: a bilingual pill up top, the headline reversed at the bottom", async () => {
    const svg = render("S14-dual-tone-stack", slide(), "P06-stacked-dual-tone");
    const els = await texts(svg);
    const title = els.reduce((a, b) => ((a.fontSize ?? 0) >= (b.fontSize ?? 0) ? a : b));
    expect(title.fill?.toLowerCase()).toBe(PALETTE.paper);
    expect(title.baseline ?? 0).toBeGreaterThan(1440 * 0.68);
    const pill = svg.match(/<rect [^>]*y="(\d+)(?:\.\d)?" [^>]*rx="/);
    expect(pill, "pill present").not.toBeNull();
    expect(Number(pill![1])).toBeLessThan(1440 * 0.35); // anchors the top
  });
});

describe("ps styles — the set is structurally varied, not one skeleton", () => {
  // The rubric's own test: ≥3 slides sharing a text node at the same
  // 20px-rounded position and size is a shared skeleton. Apply it ACROSS the
  // styles on one treatment and one event — if the style layer did its job,
  // no title-class node lands in the same place on three of them.
  for (const p of ["P01-flat", "P10-centered"]) {
    it(`${p}: no title-class node shared by three styles`, async () => {
      const d = slide();
      const where = new Map<string, string[]>();
      for (const s of Object.keys(STYLES)) {
        let svg: string;
        try {
          svg = renderPS(`${p}|${s}`, d);
        } catch {
          continue; // refused pairing
        }
        for (const e of await texts(svg)) {
          if ((e.fontSize ?? 0) < 60) continue;
          const key = `${Math.round(e.x / 20) * 20}|${Math.round((e.baseline ?? 0) / 20) * 20}|${Math.round((e.fontSize ?? 0) / 4) * 4}`;
          where.set(key, [...(where.get(key) ?? []), s]);
        }
      }
      const shared = [...where.entries()].filter(([, v]) => v.length >= 3);
      expect(shared.map(([k, v]) => `${k} ← ${v.join(", ")}`)).toEqual([]);
    });
  }

  it("the largest row is not at the same height on more than three styles", async () => {
    const d = slide();
    const tops = new Map<number, string[]>();
    for (const s of Object.keys(STYLES)) {
      const els = await texts(renderPS(`P01-flat|${s}`, d));
      const title = els.reduce((a, b) => ((a.fontSize ?? 0) >= (b.fontSize ?? 0) ? a : b));
      const k = Math.round((title.baseline ?? 0) / 40) * 40;
      tops.set(k, [...(tops.get(k) ?? []), s]);
    }
    for (const [k, v] of tops)
      expect(v.length, `baseline ≈${k}: ${v.join(", ")}`).toBeLessThanOrEqual(3);
  });
});

describe("ps styles — type scales with the canvas", () => {
  it("body rows are larger on the 1920 canvas than on 1440", async () => {
    const rn = await texts(render("S03-quiet-grid", slide()));
    const ig = await texts(
      render("S03-quiet-grid", slide({ locale: "en", canvas: { w: 1080, h: 1920 } })),
    );
    // The body row is "venue · price". A bare "榜鹅图书馆" is the venue TAG in
    // the bottom row, whose size and presence depend on whether four columns
    // fit at ≥20px — font metrics, not canvas scale. Taking the min over both
    // went red in CI (RN tag dropped, 25 vs the RN body row's 40) with nothing
    // broken.
    const body = (els: PlacedElement[]): number => {
      const row = els.find((e) => (e.text ?? "").startsWith("榜鹅图书馆 · "));
      expect(row, "venue · price body row").toBeDefined();
      return row!.fontSize ?? 0;
    };
    expect(body(ig)).toBeGreaterThan(body(rn));
  });
});
