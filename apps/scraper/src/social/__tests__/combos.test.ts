import { describe, it, expect, beforeAll } from "vitest";
import { COMBOS, p10s13, p01s10, p07s01, type SlideData } from "../combos/index.js";
import { calibrateFamily } from "../text-metrics.js";
import { lintSlide } from "../slide-lint.js";
import { parsePlacement } from "../placement.js";

const PALETTE = { paper: "#f3ece1", ink: "#241c10", brand: "#a8642a", accent: "#8c3b1f" };
const PHOTO = (w: number, h: number): SlideData["photo"] => ({
  href: "data:image/jpeg;base64,PLACEHOLDER",
  w,
  h,
});

function slide(over: Partial<SlideData> = {}): SlideData {
  return {
    index: 1,
    total: 6,
    titleZh: "打造吸睛短视频",
    titleLatin: "Shape Videos That Stick",
    kicker: "动手工坊",
    schedule: "周五 · 下午5:30",
    venue: "榜鹅图书馆",
    price: "免费",
    bullets: ["iPad + CapCut 实操", "生成数字背景素材", "抠像换景合成场景"],
    photo: PHOTO(1089, 720),
    palette: PALETTE,
    canvas: { w: 1080, h: 1440 },
    ...over,
  };
}

beforeAll(async () => {
  for (const combo of Object.values(COMBOS)) {
    for (const s of combo.stacks) await calibrateFamily(s.family, { weight: s.weight });
  }
}, 120_000);

describe("combos — every renderer produces a slide the gate accepts", () => {
  for (const [slug, combo] of Object.entries(COMBOS)) {
    // The data shapes that broke these renderers while they were written: a
    // long title, an empty bullet list (which tore a 261px band open in
    // p07-s01), a full bullet list (which pushed the footer 265x21px under the
    // last bullet in p10-s13), and a square source among wide ones.
    const CASES: Array<[string, Partial<SlideData>]> = [
      ["typical", {}],
      ["no bullets", { bullets: [] }],
      ["one bullet", { bullets: ["只有一条看点"] }],
      [
        "long title",
        { titleZh: "本周新加坡最值得去的十场科技活动与展览精选推荐", bullets: ["一条"] },
      ],
      ["square photo", { photo: PHOTO(720, 720) }],
      ["wide banner", { photo: PHOTO(1024, 512) }],
    ];
    for (const [label, over] of CASES) {
      it(`${slug} — ${label}`, async () => {
        const findings = await lintSlide(combo.render(slide(over)), { label: `${slug}/${label}` });
        const fails = findings.filter((f) => f.severity === "fail");
        expect(fails.map((f) => `[${f.axis}] ${f.message}`).join("; "), `${slug} / ${label}`).toBe(
          "",
        );
      }, 30_000);
    }
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// The property the whole idea rests on.
//
// `LAYOUTS` was deprecated for producing "visibly templated carousels", and the
// rubric's own test for that (social-post-self-audit.md pre-flight #5) is: if
// three slides carry the same node — same font-size, same fill, same position
// rounded to 20px — the carousel has a shared skeleton.
//
// Measured: SIX slides through ONE combo produced 12 such nodes and 4 present
// on every slide. Six slides across THREE combos produced 0. Six bespoke
// renderers (what ships today) produced 1. So the library is only safe under a
// reuse cap, and that cap is what this test pins.
// ─────────────────────────────────────────────────────────────────────────────
describe("combos — reuse cap, not library size, is what prevents a skeleton", () => {
  // TEXT and PHOTO nodes only. The rubric's wording — "the same nodes (same
  // string content modulo index, same font-size, same fill colour, same
  // position rounded to 20px)" — is about type, and it is type landing in the
  // same place that reads as one template. Decorative fills are excluded on
  // purpose: three S13 combos all paint S13's top tint band at `rect@0,0`,
  // which is them sharing the STYLE layer correctly while their photo
  // treatments differ. Counting that as a skeleton would forbid a style from
  // having a signature at all.
  const nodeSignatures = async (svg: string): Promise<Set<string>> => {
    const { elements } = await parsePlacement(svg);
    const q = (v: number): number => Math.round(v / 20) * 20;
    return new Set(
      elements
        .filter((e) => !e.isBackground && (e.kind === "text" || e.kind === "image"))
        .map((e) => `${e.kind}@${q(e.x)},${q(e.y)}|${e.fontSize ?? "-"}|${e.fill ?? "-"}`),
    );
  };

  const sharedByAtLeastThree = (sigs: Array<Set<string>>): number => {
    const count = new Map<string, number>();
    for (const s of sigs) for (const n of s) count.set(n, (count.get(n) ?? 0) + 1);
    return [...count.values()].filter((n) => n >= 3).length;
  };

  const SIX: Array<Partial<SlideData>> = [
    { index: 1, photo: PHOTO(640, 363), bullets: ["一条看点"] },
    {
      index: 2,
      photo: PHOTO(1024, 512),
      titleZh: "AI 如何帮小企业省时间",
      bullets: ["实战演示", "现场问答"],
    },
    {
      index: 3,
      photo: PHOTO(676, 380),
      titleZh: "从数据到意义",
      bullets: ["数据标准", "一线实践", "需登记"],
    },
    { index: 4, photo: PHOTO(1089, 720) },
    {
      index: 5,
      photo: PHOTO(1089, 720),
      titleZh: "Python 用户组聚会",
      bullets: ["闪电演讲", "自由交流"],
    },
    { index: 6, photo: PHOTO(720, 720), titleZh: "前沿技术分享", bullets: [] },
  ];

  it("one combo carrying all six slides IS a shared skeleton", async () => {
    const sigs = [];
    for (const over of SIX) sigs.push(await nodeSignatures(p10s13.render(slide(over))));
    // Documenting the failure mode, not endorsing it: this is why the cap exists.
    expect(sharedByAtLeastThree(sigs)).toBeGreaterThan(5);
  }, 60_000);

  it("three combos across six slides is not", async () => {
    const cycle = [p10s13, p07s01, p01s10, p10s13, p07s01, p01s10];
    const sigs = [];
    for (let i = 0; i < SIX.length; i += 1)
      sigs.push(await nodeSignatures(cycle[i].render(slide(SIX[i]))));
    expect(sharedByAtLeastThree(sigs)).toBe(0);
  }, 60_000);

  it("the full library across ten slides, one combo each, is not", async () => {
    // The real distribution: one week used 69 combos across 199 slides, ~2.9
    // uses each, and within a single carousel almost always once or twice.
    const combos = Object.values(COMBOS);
    expect(combos.length).toBeGreaterThanOrEqual(10);
    const sigs = [];
    for (let i = 0; i < 10; i += 1) {
      const over = { ...SIX[i % SIX.length], index: i + 1, total: 10 };
      sigs.push(await nodeSignatures(combos[i % combos.length].render(slide(over))));
    }
    expect(sharedByAtLeastThree(sigs)).toBe(0);
  }, 120_000);

  it("every combo in the library declares a distinct slug", () => {
    const slugs = Object.values(COMBOS).map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Image-unusable events. The skill routes them to two specific combos, so one
// of ours must stand without a photo and the bleed treatment must refuse.
// ─────────────────────────────────────────────────────────────────────────────
describe("combos — no photo", () => {
  it("P10-centered|S13 stands on its own, since the skill routes here", async () => {
    const findings = await lintSlide(p10s13.render(slide({ photo: null })), { label: "no-photo" });
    expect(
      findings
        .filter((f) => f.severity === "fail")
        .map((f) => f.message)
        .join("; "),
    ).toBe("");
  }, 30_000);

  it("P07-full-bleed refuses rather than leaving a photo-shaped hole", () => {
    expect(() => p07s01.render(slide({ photo: null }))).toThrow(/requires a photo/);
  });

  it("P01-flat also stands, its frame being an inset card", async () => {
    const findings = await lintSlide(p01s10.render(slide({ photo: null })), { label: "no-photo" });
    expect(
      findings
        .filter((f) => f.severity === "fail")
        .map((f) => f.message)
        .join("; "),
    ).toBe("");
  }, 30_000);
});
