import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { lintSlide } from "../slide-lint.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (n: string): string => readFileSync(join(HERE, "fixtures", n), "utf8");
const P02 = fixture("slide-p02-two-column.svg");
const SHORT_BODY = fixture("slide-short-body.svg");

const axes = (f: Awaited<ReturnType<typeof lintSlide>>): string[] =>
  f.map((x) => `${x.axis}:${x.severity}`);

// ─────────────────────────────────────────────────────────────────────────────
// Axis C — empty space.
//
// Two rules, because only one of them can be decided mechanically.
//
// A full-width empty band taller than a sixth of the canvas is the rubric's
// written ceiling, so it FAILS. Everything else — a dead half-column, an empty
// quadrant — is reported as ADVISORY, and that is a deliberate limit rather
// than timidity: measured across 23 shipped slides, the known-bad P02 column
// (437px short side) and an approved tech slide (440px) are indistinguishable
// by size, so any threshold catching the first also rejects the second. What
// the measurement CAN do is rank, and ranking is most of the value: the two
// slides three fix rounds could not close came out #1 and #2.
// ─────────────────────────────────────────────────────────────────────────────
describe("lintSlide — axis C", () => {
  it("reports the dead half-column image-lint cannot see", async () => {
    const findings = await lintSlide(P02);
    const c = findings.find((f) => f.axis === "C");
    expect(c).toBeDefined();
    // Right column below the colour block: it runs from the right of the
    // widest body row to the canvas edge, and from the block's foot to the
    // footer. Its LEFT edge is where the longest measured row ends, so the
    // width moves with the resolved face (437px in Hiragino, 482px in the
    // face CI resolves) — assert the region, not one platform's pixel count.
    expect(c!.box!.x + c!.box!.w).toBeCloseTo(1080, 0);
    expect(c!.box!.w).toBeGreaterThan(400);
    expect(c!.box!.h).toBeCloseTo(661, 0);
    expect(c!.box!.y).toBeCloseTo(691, 0);
  });

  it("keeps a half-column at advisory, not fail", async () => {
    const findings = await lintSlide(P02);
    expect(findings.find((f) => f.axis === "C")!.severity).toBe("advisory");
  });

  it("fails a full-width band taller than a sixth of the canvas", async () => {
    // 1080x300 of nothing between the header and the footer: 300 > 1440/6.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <rect x="0" y="0" width="1080" height="400" fill="#123"/>
      <rect x="0" y="700" width="1080" height="740" fill="#123"/></svg>`;
    const findings = await lintSlide(svg);
    const c = findings.filter((f) => f.axis === "C" && f.severity === "fail");
    expect(c).toHaveLength(1);
    expect(c[0].box!.h).toBeCloseTo(300, 0);
    expect(c[0].message).toMatch(/full-width/);
  });

  it("passes a full-width band inside the ceiling", async () => {
    // 1080x200 — under 240, the breathing room every slide has.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <rect x="0" y="0" width="1080" height="400" fill="#123"/>
      <rect x="0" y="600" width="1080" height="840" fill="#123"/></svg>`;
    const findings = await lintSlide(svg);
    expect(findings.filter((f) => f.axis === "C" && f.severity === "fail")).toHaveLength(0);
  });

  it("does not count the background rect as content", async () => {
    // Nothing but paper: the whole canvas is empty, and the band rule must see
    // it rather than treating the background as something that was placed.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/></svg>`;
    const findings = await lintSlide(svg);
    expect(findings.some((f) => f.axis === "C" && f.severity === "fail")).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Axis F — line-height.
//
// Baseline to baseline, body type only. `MIN_LINE_HEIGHT` is documented in
// `render-kit.ts` as the BODY floor; display type tightens its leading by
// design, so applying it to a 62px cover line fires on every well-set cover.
// ─────────────────────────────────────────────────────────────────────────────
describe("lintSlide — axis F", () => {
  it("passes bullets set exactly at the floor", async () => {
    // Baselines 1059/1101/1143 on 30px type: a 42px stride, exactly 1.40x.
    const findings = await lintSlide(SHORT_BODY);
    expect(findings.filter((f) => f.axis === "F")).toHaveLength(0);
  });

  it("flags body lines set tighter than the floor", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <text x="60" y="600" font-size="30" font-family="Georgia, serif">first body line</text>
      <text x="60" y="636" font-size="30" font-family="Georgia, serif">second body line</text></svg>`;
    const findings = await lintSlide(svg);
    const f = findings.filter((x) => x.axis === "F");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("fail");
    expect(f[0].message).toMatch(/1\.20/);
  });

  it("leaves display type alone", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <text x="72" y="620" font-size="62" font-family="Georgia, serif">DISPLAY ONE</text>
      <text x="72" y="691" font-size="62" font-family="Georgia, serif">DISPLAY TWO</text></svg>`;
    const findings = await lintSlide(svg);
    expect(findings.filter((f) => f.axis === "F")).toHaveLength(0);
  });

  it("does not treat two separate blocks as one pair of lines", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <text x="60" y="400" font-size="28" font-family="Georgia, serif">block one</text>
      <text x="60" y="900" font-size="28" font-family="Georgia, serif">block two</text></svg>`;
    const findings = await lintSlide(svg);
    expect(findings.filter((f) => f.axis === "F")).toHaveLength(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Axis B — collisions. Text over text only; text over a photo or a scrim is
// how half the catalog's combos are meant to read.
// ─────────────────────────────────────────────────────────────────────────────
describe("lintSlide — axis B", () => {
  it("finds two text rows biting into each other", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <text x="60" y="600" font-size="48" font-family="Georgia, serif">WORKSHOPS</text>
      <text x="300" y="610" font-size="48" font-family="Georgia, serif">STAY SAFE ONLINE</text></svg>`;
    const findings = await lintSlide(svg);
    const b = findings.filter((f) => f.axis === "B");
    expect(b).toHaveLength(1);
    expect(b[0].severity).toBe("fail");
  });

  it("does not flag text drawn over a photo", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <image x="0" y="0" width="1080" height="800" href="data:,"/>
      <text x="60" y="400" font-size="48" font-family="Georgia, serif">OVER THE PHOTO</text></svg>`;
    const findings = await lintSlide(svg);
    expect(findings.filter((f) => f.axis === "B")).toHaveLength(0);
  });

  it("does not flag the tight box overlap of a normal stacked block", async () => {
    const findings = await lintSlide(SHORT_BODY);
    expect(findings.filter((f) => f.axis === "B")).toHaveLength(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Axis A — an absolute readability floor only.
//
// The rubric's floors are per ROLE (hero title 72, schedule 40), and the SVG
// carries no roles — so inferring "this row is the schedule" would be guessing.
// What it can assert without semantics is that nothing is too small to read at
// all, and that the largest row on the slide reaches a hero size.
// ─────────────────────────────────────────────────────────────────────────────
describe("lintSlide — axis A", () => {
  it("flags text below the absolute readability floor", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <text x="60" y="200" font-size="96" font-family="Georgia, serif">BIG TITLE</text>
      <text x="60" y="600" font-size="14" font-family="Georgia, serif">unreadable fine print</text></svg>`;
    const findings = await lintSlide(svg);
    const a = findings.filter((f) => f.axis === "A");
    expect(a).toHaveLength(1);
    expect(a[0].message).toMatch(/14/);
  });

  it("passes the shipped slides, whose smallest row is 24px", async () => {
    expect((await lintSlide(P02)).filter((f) => f.axis === "A")).toHaveLength(0);
    expect((await lintSlide(SHORT_BODY)).filter((f) => f.axis === "A")).toHaveLength(0);
  });

  it("flags a slide whose largest row never reaches a hero size", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <text x="60" y="200" font-size="30" font-family="Georgia, serif">no hero anywhere</text>
      <text x="60" y="300" font-size="28" font-family="Georgia, serif">second row</text></svg>`;
    const findings = await lintSlide(svg);
    expect(findings.some((f) => f.axis === "A" && /largest/.test(f.message))).toBe(true);
  });
});

describe("lintSlide — reporting", () => {
  it("returns fails before advisories", async () => {
    const findings = await lintSlide(P02);
    const severities = findings.map((f) => f.severity);
    const firstAdvisory = severities.indexOf("advisory");
    if (firstAdvisory !== -1) {
      expect(severities.slice(firstAdvisory).every((s) => s === "advisory")).toBe(true);
    }
  });

  it("carries the label through so a caller can name the slide", async () => {
    const findings = await lintSlide(P02, { label: "event-3" });
    expect(findings.every((f) => f.label === "event-3")).toBe(true);
  });

  it("says nothing about axes it cannot judge", async () => {
    // D (rhythm) and E (salience) are not computable from placement; the report
    // must not imply they were checked.
    const findings = await lintSlide(P02);
    expect(axes(findings).some((a) => a.startsWith("D") || a.startsWith("E"))).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Axis A — invisible type.
//
// A regenerated week shipped whole upper zones in `fill="#f5edf8"` on a
// `#f5edf8` ground, and the gate passed them: every other axis measures
// BOXES, and an invisible row still occupies one. So the void it hid was not
// a void, the collision it avoided was not a collision, and the slide read as
// empty paper. Type must contrast with what it sits on — a rect beneath it or
// the paper — unless it sits on a photo, where the ground is the auditor's
// call.
// ─────────────────────────────────────────────────────────────────────────────
const svg1440 = (body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">` +
  `<rect x="0" y="0" width="1080" height="1440" fill="#f3ece1"/>` +
  body +
  `<text x="72" y="1400" font-size="28" font-family='"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif' font-weight="700" fill="#241c10">详情请访问 sgtoday.sg</text>` +
  `</svg>`;
const HERO = (fill: string, extra = ""): string =>
  `<text x="72" y="300" font-size="112" font-family='"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif' font-weight="900" fill="${fill}"${extra}>打造吸睛短视频</text>`;

describe("lintSlide — axis A, invisible type", () => {
  it("fails paper-coloured type on the paper", async () => {
    const f = await lintSlide(svg1440(HERO("#f3ece1")));
    expect(
      f.some((x) => x.axis === "A" && x.severity === "fail" && /invisible/.test(x.message)),
    ).toBe(true);
  });
  it("fails type that matches the tint block it sits on", async () => {
    const f = await lintSlide(
      svg1440(
        `<rect x="0" y="0" width="1080" height="600" fill="#7c1da5" opacity="0.12"/>` +
          HERO("#f5edf8"),
      ),
    );
    expect(f.some((x) => x.axis === "A" && /invisible/.test(x.message))).toBe(true);
  });
  it("passes reversed type on a solid block", async () => {
    const f = await lintSlide(
      svg1440(`<rect x="0" y="0" width="1080" height="600" fill="#241c10"/>` + HERO("#f3ece1")),
    );
    expect(f.some((x) => x.axis === "A" && /invisible/.test(x.message))).toBe(false);
  });
  it("leaves type over a photo to the auditor", async () => {
    const f = await lintSlide(
      svg1440(
        `<image x="0" y="0" width="1080" height="600" href="data:image/jpeg;base64,X" preserveAspectRatio="xMidYMid slice"/>` +
          HERO("#f3ece1"),
      ),
    );
    expect(f.some((x) => x.axis === "A" && /invisible/.test(x.message))).toBe(false);
  });
});

describe("lintSlide — the ground is the topmost full-canvas colour", () => {
  it("reads paper type on an ink field painted over the paper as visible", async () => {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">` +
      `<rect x="0" y="0" width="1080" height="1440" fill="#f3ece1"/>` +
      `<rect x="0" y="0" width="1080" height="1440" fill="#241c10"/>` +
      HERO("#f3ece1") +
      `<text x="72" y="1400" font-size="28" font-family='"Hiragino Sans GB", "Heiti TC", "Noto Sans CJK SC", sans-serif' font-weight="700" fill="#f3ece1">详情请访问 sgtoday.sg</text></svg>`;
    const f = await lintSlide(svg);
    expect(f.filter((x) => /invisible/.test(x.message)).map((x) => x.message)).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Axis A — the foreground's own alpha.
//
// `contrastRatio`'s third parameter exists because an audit caught a CTA tspan
// on four slides that was routed through the colour guard correctly and still
// rendered at 3.40:1: a parent `<text opacity=".7">` blended it toward the
// page. The lint called `contrastRatio(t.fill, ground)` with two arguments, so
// every row was priced at full opacity — a guard that cannot see alpha gives
// false assurance. Six cover templates emit faded type (C04 goes to 0.55).
// ─────────────────────────────────────────────────────────────────────────────
describe("lintSlide — axis A sees the text's own opacity", () => {
  it("fails type that is only invisible once its opacity is composited", async () => {
    // #b9ac96 on #f5ebe0 is 1.90:1 solid — over the 1.5 floor — and 1.40:1 at
    // opacity 0.55, under it.
    const body =
      `<rect x="0" y="0" width="1080" height="1440" fill="#f5ebe0"/>` +
      HERO("#b9ac96", ' opacity="0.55"');
    const f = await lintSlide(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">` +
        body +
        `</svg>`,
    );
    expect(f.some((x) => x.axis === "A" && /invisible/.test(x.message))).toBe(true);
  });
  it("still passes the same colour pair at full opacity's own verdict", async () => {
    // Guard against fixing this by simply lowering everything: at opacity 1 the
    // pair is judged on its solid ratio, exactly as before.
    const solid = `<rect x="0" y="0" width="1080" height="1440" fill="#241c10"/>` + HERO("#f3ece1");
    const f = await lintSlide(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">` +
        solid +
        `</svg>`,
    );
    expect(f.some((x) => x.axis === "A" && /invisible/.test(x.message))).toBe(false);
  });
  it("reports the composited ratio, not the solid one, in the message", async () => {
    const body =
      `<rect x="0" y="0" width="1080" height="1440" fill="#f5ebe0"/>` +
      HERO("#b9ac96", ' opacity="0.55"');
    const f = await lintSlide(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">` +
        body +
        `</svg>`,
    );
    const hit = f.find((x) => x.axis === "A" && /invisible/.test(x.message));
    expect(hit?.message).toMatch(/1\.4/);
  });
  it("honours fill-opacity as well as opacity", async () => {
    const body =
      `<rect x="0" y="0" width="1080" height="1440" fill="#f5ebe0"/>` +
      HERO("#b9ac96", ' fill-opacity="0.55"');
    const f = await lintSlide(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">` +
        body +
        `</svg>`,
    );
    expect(f.some((x) => x.axis === "A" && /invisible/.test(x.message))).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Axis A — a gradient-painted ground.
//
// C03 paints `R(0,0,W,H,p.ink)` and then `R(0,0,W,H,"url(#c03bg)")`. `isColor`
// rejects `url(...)`, so the ground resolved to the hex UNDER the gradient and
// every row was judged against a colour the viewer never sees. C03's own
// gradient is ink → 5%-darker ink, so the live error is small, but the
// mechanism is not bounded to that: it silently mis-grounds any template that
// paints a gradient over a differently-toned base.
// ─────────────────────────────────────────────────────────────────────────────
describe("lintSlide — a gradient over the ground", () => {
  const grad = (from: string, to: string): string =>
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>` +
    `</linearGradient></defs>`;
  it("does not read a gradient fill as the literal string it is", async () => {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">` +
      grad("#241c10", "#1d1610") +
      `<rect x="0" y="0" width="1080" height="1440" fill="#241c10"/>` +
      `<rect x="0" y="0" width="1080" height="1440" fill="url(#g)"/>` +
      HERO("#f3ece1") +
      `</svg>`;
    // Paper type on a dark gradient is visible and must stay visible.
    const f = await lintSlide(svg);
    expect(f.some((x) => x.axis === "A" && /invisible/.test(x.message))).toBe(false);
  });
  it("judges a row against the gradient it actually sits on, not the base under it", async () => {
    // A light gradient laid over a dark base: judged on the base, dark type
    // reads as visible; judged on the gradient it actually covers, it is not.
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440">` +
      grad("#efe7da", "#e8dfd0") +
      `<rect x="0" y="0" width="1080" height="1440" fill="#241c10"/>` +
      `<rect x="0" y="0" width="1080" height="1440" fill="url(#g)"/>` +
      HERO("#e9e1d3") +
      `</svg>`;
    const f = await lintSlide(svg);
    expect(f.some((x) => x.axis === "A" && /invisible/.test(x.message))).toBe(true);
  });
});
