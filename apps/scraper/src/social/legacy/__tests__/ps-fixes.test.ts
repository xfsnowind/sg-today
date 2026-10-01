import { describe, it, expect, beforeAll } from "vitest";
import {
  PS_STACKS,
  STYLES,
  TREATMENTS,
  renderPS,
  treatmentSuits,
  comboSuits,
  type SlideData,
} from "../ps/index.js";
import { renderCover, type CoverData } from "../../ps/covers.js";
import { calibrateFamily } from "../../text-metrics.js";
import { parsePlacement, type PlacedElement } from "../../placement.js";
import { lintSlide } from "../../slide-lint.js";

// Fixes driven by 24 independent audits of one regenerated week (12 posts
// through this library, 12 through the hand-written baseline). Each test here
// pins one LIBRARY-class finding: a defect the same pairing would reproduce
// for any event, so it is fixed once, here, rather than twelve times.

const PALETTE = { paper: "#f3ece1", ink: "#241c10", brand: "#a8642a", accent: "#8c3b1f" };
const photo = (w: number, h: number): SlideData["photo"] => ({
  href: "data:image/jpeg;base64,X",
  w,
  h,
});

function zh(over: Partial<SlideData> = {}): SlideData {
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
    bullets: [
      "iPad + CapCut 实操，生成数字背景素材与转场",
      "适合零基础初学者与家长同行",
      "现场提供设备",
    ],
    photo: photo(1200, 800),
    palette: PALETTE,
    canvas: { w: 1080, h: 1440 },
    ...over,
  };
}
function en(over: Partial<SlideData> = {}): SlideData {
  return zh({
    locale: "en",
    canvas: { w: 1080, h: 1920 },
    titleZh: "Shape Videos That Stick",
    titleLatin: "Shape Videos That Stick",
    kicker: "next week",
    schedule: "Fri · 5:30 pm",
    venue: "Singapore Chinese Cultural Centre Auditorium",
    price: "From $28",
    bullets: [
      "Hands-on with iPad + CapCut for absolute beginners",
      "Generate digital backdrops and transitions",
      "Devices provided",
    ],
    ...over,
  });
}

// Calibrating every PS_STACKS family takes ~2.4s alone but passed the 10s
// default hook timeout under the full parallel suite (2026-09-30, twice in a
// row). Same ceiling ps.test.ts has used for the identical hook since 56fd60fa.
beforeAll(async () => {
  for (const s of PS_STACKS) await calibrateFamily(s.family, { weight: s.weight });
}, 180_000);

const texts = async (svg: string): Promise<PlacedElement[]> =>
  (await parsePlacement(svg)).elements.filter((e) => e.kind === "text");

describe("no content string is ever cut", () => {
  // S01's pills sliced at 10 characters, S07's strip at 9, S03's columns and
  // S13's sub-line ended in "…" — audits counted the cut words on 7 posts.
  // A string wraps, shrinks to the 20px floor, or is left out whole.
  for (const d of [zh(), en()]) {
    for (const s of Object.keys(STYLES)) {
      it(`${s} on ${d.locale}: bullets, venue and price print whole or not at all`, async () => {
        const els = await texts(renderPS(`P01-flat|${s}`, d));
        const joined = els.map((e) => e.text ?? "");
        for (const t of joined) expect(t, t).not.toMatch(/…$/);
        // A bullet may WRAP across rows; joined and stripped of spaces and
        // markers, the whole string must be there or none of it.
        const strip = (t: string): string => t.replace(/[\s·]/g, "");
        const all = strip(joined.join(" "));
        for (const b of d.bullets) {
          const key = strip(b).slice(0, 6);
          if (all.includes(key)) expect(all, `bullet cut: ${b}`).toContain(strip(b));
        }
      });
    }
  }
});

describe("an English post does not echo its own title", () => {
  // On Instagram `titleZh` and `titleLatin` are one string; S01's bracket,
  // S07/S08's slogan, S09's tag, S10/S11's italic line, S12's bracket and
  // S13's sub-line each printed the title a second time.
  for (const s of Object.keys(STYLES)) {
    it(`${s}: the title appears once`, async () => {
      const d = en();
      const els = await texts(renderPS(`P01-flat|${s}`, d));
      const hits = els.filter(
        (e) => !e.approximate && (e.text ?? "").toLowerCase().includes("shape videos that stick"),
      );
      // The title itself may wrap to several rows; count rows that carry the
      // title's LAST words, which appear exactly once in a single copy.
      const last = els.filter((e) => !e.approximate && /that stick/i.test(e.text ?? ""));
      expect(last.length, hits.map((h) => h.text).join(" | ")).toBeLessThanOrEqual(1);
    });
  }
});

describe("the kicker is not one device shared across styles", () => {
  it("no small kicker node lands at the same spot on three styles", async () => {
    const d = zh();
    const where = new Map<string, string[]>();
    for (const s of Object.keys(STYLES)) {
      for (const e of await texts(renderPS(`P01-flat|${s}`, d))) {
        if ((e.fontSize ?? 0) >= 40 || !(e.text ?? "").includes(d.kicker)) continue;
        const key = `${Math.round(e.x / 40) * 40}|${Math.round((e.baseline ?? 0) / 40) * 40}`;
        where.set(key, [...(where.get(key) ?? []), s]);
      }
    }
    const shared = [...where.entries()].filter(([, v]) => v.length >= 3);
    expect(shared.map(([k, v]) => `${k} ← ${v.join(", ")}`)).toEqual([]);
  });
});

describe("S06 straddles only a photo edge below the title", () => {
  it("clips the title on P01 (photo below) and draws it plain on P07 (photo above)", () => {
    expect(renderPS("P01-flat|S06-crossing-type", zh())).toContain("<clipPath");
    expect(renderPS("P07-full-bleed-text|S06-crossing-type", zh())).not.toContain("<clipPath");
  });
});

describe("P12 splits one image into a grid, it does not repeat it", () => {
  it("places the four cells over one contained rect", async () => {
    const svg = renderPS("P12-grid-split|S13-industrial-top-text", zh());
    const imgs = (await parsePlacement(svg)).elements.filter((e) => e.kind === "image");
    expect(imgs.length).toBe(4);
    const rects = new Set(
      imgs.map(
        (i) => `${Math.round(i.x)}|${Math.round(i.y)}|${Math.round(i.w)}|${Math.round(i.h)}`,
      ),
    );
    expect(rects.size).toBe(1);
  });
});

describe("a poster source is handled as a poster", () => {
  it("refuses the treatments that crop or bleed", () => {
    const land = { w: 1200, h: 800 };
    for (const p of [
      "P02-edge-bleed",
      "P07-full-bleed-text",
      "P14-encircled",
      "P15-diagonal",
      "P16-curve",
    ]) {
      expect(treatmentSuits(p, land, { poster: true }), p).toBe(false);
      expect(treatmentSuits(p, land), p).toBe(true);
    }
    expect(comboSuits("P01-flat|S03-quiet-grid", land, { poster: true })).toBe(true);
  });
  // 2026-09-28 batch audit: P12 clipped four windows through ONE poster and
  // cut its burned-in headline mid-word on 4 slides across 3 posts ("FROM
  // INVISIBL|E", "Ru Age ts / in producbon"); P06 laid a darkened copy of the
  // poster under its own title band, so the title printed twice on 3 slides.
  // Both are fine on a photograph and refused on a poster.
  it("refuses P12's grid split and P06's ghost copy on a poster", () => {
    const land = { w: 1200, h: 800 };
    for (const p of ["P12-grid-split", "P06-stacked-dual-tone"]) {
      expect(treatmentSuits(p, land, { poster: true }), p).toBe(false);
      expect(treatmentSuits(p, land), p).toBe(true);
    }
  });
  it("keeps the title clear of the poster's top edge", () => {
    const plain = TREATMENTS["P01-flat"]({ w: 1080, h: 1440 }, { w: 1200, h: 800 }, zh());
    const poster = TREATMENTS["P01-flat"](
      { w: 1080, h: 1440 },
      { w: 1200, h: 800 },
      zh({ poster: true }),
    );
    expect(poster.bands.title.h).toBeLessThan(plain.bands.title.h - 60);
  });
});

describe("S10's rules sit under the rows", () => {
  it("every rule inside the body band lies just below a row baseline", async () => {
    const svg = renderPS("P01-flat|S10-handwriting-note", zh());
    const pl = await parsePlacement(svg);
    const body = TREATMENTS["P01-flat"]({ w: 1080, h: 1440 }, { w: 1200, h: 800 }, zh()).bands.body;
    const baselines = pl.elements
      .filter(
        (e) =>
          e.kind === "text" &&
          (e.fontSize ?? 0) <= 40 &&
          (e.baseline ?? 0) > body.y &&
          (e.baseline ?? 0) < body.y + body.h,
      )
      .map((e) => e.baseline ?? 0);
    const rules = pl.elements.filter(
      (e) => e.kind === "line" && e.y > body.y && e.y < body.y + body.h && e.w > 500,
    );
    expect(rules.length).toBeGreaterThan(0);
    // Rules under each row, then the same stride down to the band's foot.
    const last = Math.max(...baselines);
    for (const r of rules)
      expect(
        r.y > last + 12 || baselines.some((b) => Math.abs(r.y - (b + 12)) <= 2),
        `rule at ${r.y}`,
      ).toBe(true);
  });
});

describe("S05's corner glyphs frame the title, they do not outweigh it", () => {
  it("the title is the largest opaque row", async () => {
    const svg = renderPS("P01-flat|S05-mega-letter-frame", zh());
    const els = await texts(svg);
    const title = els
      .filter((e) => (e.text ?? "").length > 1)
      .reduce((a, b) => ((a.fontSize ?? 0) >= (b.fontSize ?? 0) ? a : b));
    const glyph = els.find((e) => (e.text ?? "").length === 1)!;
    expect(glyph.fontSize! / title.fontSize!).toBeLessThanOrEqual(1.4);
    expect(svg).toMatch(/opacity="0\.6"/);
  });
});

describe("covers", () => {
  const cover: CoverData = {
    locale: "en",
    canvas: { w: 1080, h: 1920 },
    kicker: "this week",
    titleL1: "This Week",
    titleL2: "in Singapore",
    count: 14,
    countWord: "picks",
    dateRange: "Mon 21 — Fri 25 Sep 2026 · Singapore",
    tags: ["technology", "workshops", "sports", "free", "arts", "libraries"],
    issue: "№ 39",
    photos: Array.from({ length: 8 }, (_, i) => ({
      href: `data:image/jpeg;base64,P${i}`,
      w: 1200,
      h: 800,
    })),
    listings: [],
    palette: PALETTE,
  };
  it("a long tag row drops tags until it fits inside the margins", async () => {
    for (const slug of ["C06-photo-grid-stacked", "C02-grid-overlay", "C04-editorial-masthead"]) {
      const els = await texts(renderCover(slug, cover));
      for (const e of els) {
        expect(e.x, `${slug}: ${e.text}`).toBeGreaterThanOrEqual(40);
        expect(e.x + e.w, `${slug}: ${e.text}`).toBeLessThanOrEqual(1080 - 40);
      }
    }
  });
  it("the CTA carries a verb", () => {
    for (const slug of [
      "C02-grid-overlay",
      "C06-photo-grid-stacked",
      "C07-swiss-color-block",
      "C03-duotone-type",
    ]) {
      expect(renderCover(slug, cover)).toMatch(/Visit |VISIT /);
    }
  });
});

describe("a sparse event (no bullets) still fills its slide", () => {
  // The regenerated week rendered real events with two body rows and no
  // bullets — the copy below is theirs. On four pairings the gate then
  // failed: S02 top-aligned a title in a 734px band, S01's body split its
  // slack into a 242px void under the title, S02's brand ribbon was painted
  // under the footer scrim so its CTA was ink on ink, and S12's chop sat on
  // the CTA in P02's narrow footer.
  const cases: Array<[string, SlideData]> = [
    [
      "P10-centered|S02-oval-frame",
      en({
        index: 7,
        total: 14,
        titleZh: "Grandma Pat's Magical Garden",
        titleLatin: "Grandma Pat's Magical Garden",
        kicker: "family",
        schedule: "Sat, 11:30 am",
        venue: "Yishun Library",
        price: "Free",
        bullets: [],
      }),
    ],
    [
      "P02-edge-bleed|S02-oval-frame",
      en({
        titleZh: "Mid-Autumn Festival Learning Painting Workshop",
        titleLatin: "Mid-Autumn Festival Learning Painting Workshop",
        kicker: "week preview",
        schedule: "Thu, 6:30 pm",
        venue: "Visual Arts Centre at Dhoby Ghaut",
        price: "$70",
        bullets: [],
      }),
    ],
    [
      "P02-edge-bleed|S12-side-edge-photo",
      en({
        titleZh: "Chinese Garden Guided Tour (Session 1)",
        titleLatin: "Chinese Garden Guided Tour (Session 1)",
        kicker: "weekend essentials",
        schedule: "Sat, 9:00 am",
        venue: "Chinese Garden",
        price: "Free",
        bullets: [],
        photo: photo(700, 1100),
      }),
    ],
    [
      "P07-full-bleed-text|S01-cover-classic",
      zh({
        index: 4,
        total: 17,
        titleZh: "Gateway Kids Club – September Storytelling 2026",
        titleLatin: "Gateway Kids Club – September Storytelling 2026",
        kicker: "family",
        schedule: "Sat, 10:00 am",
        venue: "Gateway 剧院 Dance Studio",
        price: "Free",
        bullets: [],
        photo: photo(1200, 640),
      }),
    ],
  ];
  for (const [slug, d] of cases) {
    it(`${slug} on ${d.canvas.h}: no hard finding`, async () => {
      const hard = (await lintSlide(renderPS(slug, d))).filter((f) => f.severity !== "advisory");
      expect(hard.map((f) => `[${f.axis}] ${f.message}`)).toEqual([]);
    });
  }
  it("S02 paints its ribbon over the footer scrim, so the CTA's ground is the ribbon", () => {
    const svg = renderPS("P02-edge-bleed|S02-oval-frame", cases[1][1]);
    const scrim = svg.indexOf('opacity="0.86"');
    const ribbon = svg.lastIndexOf(`fill="${PALETTE.brand}"`);
    expect(scrim).toBeGreaterThan(0);
    // The last brand-filled node is the ribbon rect (the CTA's url tspan is
    // not brand-filled against a brand ground); it must follow the scrim.
    expect(ribbon).toBeGreaterThan(scrim);
  });
});

describe("S02's oval holds every row of the title", () => {
  // The oval was sized to the WIDEST row and the stack's height; an ellipse
  // narrows toward its top and bottom, so on a five-row Instagram title the
  // first and last rows ran through the stroke.
  // The frame is an ellipse, or — when an ellipse wide enough would leave
  // the title's region — a stadium (a rect with fully rounded ends).
  const inside = (
    svg: string,
    els: PlacedElement[],
    canvasW: number,
    images: PlacedElement[] = [],
  ): string[] => {
    const el = /<ellipse cx="([\d.]+)" cy="([\d.]+)" rx="([\d.]+)" ry="([\d.]+)"/.exec(svg);
    const rc =
      /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="([\d.]+)" fill="none"/.exec(
        svg,
      );
    const out: string[] = [];
    let contains: (px: number, py: number) => boolean;
    let left: number, right: number, bottom: number;
    if (el) {
      const [cx, cy, rx, ry] = el.slice(1).map(Number);
      contains = (px, py) => ((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2 <= 1;
      left = cx - rx;
      right = cx + rx;
      bottom = cy + ry;
    } else {
      expect(rc, "no frame").not.toBeNull();
      const [x, y, w, h, r] = rc!.slice(1).map(Number);
      contains = (px, py) => {
        if (px < x || px > x + w || py < y || py > y + h) return false;
        const dx = Math.max(0, Math.abs(px - (x + w / 2)) - (w / 2 - r));
        const dy = Math.max(0, Math.abs(py - (y + h / 2)) - (h / 2 - r));
        return dx * dx + dy * dy <= r * r;
      };
      left = x;
      right = x + w;
      bottom = y + h;
    }
    // …and above the photo: on one RedNote slide the frame's foot crossed
    // into the picture.
    for (const im of images)
      if (im.y > bottom - 200 && im.y < bottom)
        out.push(`frame foot ${Math.round(bottom)} over photo at ${Math.round(im.y)}`);
    // The frame stays on the canvas and clear of the rail's column — the
    // small right-anchored labels at the band's top right.
    const fs = Math.max(...els.map((e) => e.fontSize ?? 0));
    const rail = els.filter((e) => (e.fontSize ?? 0) < fs && e.x > canvasW * 0.6 && e.y < 400);
    const railLeft = rail.length > 0 ? Math.min(...rail.map((e) => e.x)) : canvasW;
    if (left < 16) out.push(`frame left ${Math.round(left)}`);
    if (right > railLeft - 8)
      out.push(`frame right ${Math.round(right)} over rail at ${Math.round(railLeft)}`);
    // The row's ink: cap height 0.8em over the baseline, 0.12em under it,
    // a 0.1em side bearing at each end.
    for (const e of els.filter((t) => t.fontSize === fs)) {
      const b = e.baseline ?? e.y + e.h * 0.8;
      for (const [px, py] of [
        [e.x + fs * 0.1, b - fs * 0.8],
        [e.x + e.w - fs * 0.1, b - fs * 0.8],
        [e.x + fs * 0.1, b + fs * 0.12],
        [e.x + e.w - fs * 0.1, b + fs * 0.12],
      ]) {
        if (!contains(px, py)) out.push(`${e.text} corner (${Math.round(px)},${Math.round(py)})`);
      }
    }
    return out;
  };
  for (const [slug, d] of [
    [
      "P02-edge-bleed|S02-oval-frame",
      en({
        titleZh: "Mid-Autumn Festival Learning Painting Workshop",
        titleLatin: "Mid-Autumn Festival Learning Painting Workshop",
        bullets: [],
      }),
    ],
    ["P01-flat|S02-oval-frame", zh()],
    ["P10-centered|S02-oval-frame", en()],
    [
      "P01-flat|S02-oval-frame",
      zh({
        titleZh: "Fan Swap Zone at Kallang Wave Mall",
        titleLatin: "Fan Swap Zone at Kallang Wave Mall",
        kicker: "live music",
        schedule: "Sat, 12:00 pm",
        venue: "详情见官网",
        price: "免费",
        bullets: [],
      }),
    ],
  ] as Array<[string, SlideData]>) {
    it(`${slug} (${d.titleZh}): no row corner outside the frame, frame above the photo`, async () => {
      const svg = renderPS(slug, d);
      const pl = await parsePlacement(svg);
      const images = pl.elements.filter((e) => e.kind === "image");
      expect(inside(svg, await texts(svg), d.canvas.w, images)).toEqual([]);
    });
  }
});

describe("lintSlide — text over a photo without a scrim is an advisory", () => {
  it("names the row", async () => {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">` +
      `<rect x="0" y="0" width="1080" height="1440" fill="#f3ece1"/>` +
      `<image x="0" y="0" width="1080" height="900" href="data:image/jpeg;base64,X" preserveAspectRatio="xMidYMid slice"/>` +
      `<text x="72" y="500" font-size="100" font-family='"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif' font-weight="900" fill="#241c10">打造吸睛短视频</text>` +
      `<text x="72" y="1400" font-size="28" font-family='"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif' font-weight="700" fill="#241c10">详情请访问 sgtoday.sg</text></svg>`;
    const f = await lintSlide(svg);
    expect(
      f.some((x) => x.axis === "B" && x.severity === "advisory" && /over a photo/.test(x.message)),
    ).toBe(true);
  });
});
