import { describe, it, expect, beforeAll } from "vitest";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import {
  escapeXml,
  wrapByWidth,
  containRect,
  lineGap,
  embedJpeg,
  writeSlide,
} from "../render-harness.js";
import { measureTextExact, calibrateFamily } from "../text-metrics.js";
import { MIN_LINE_HEIGHT } from "../render-kit.js";

const FAMILY = "Georgia, serif";
const WEIGHT = 700;

beforeAll(async () => {
  await calibrateFamily(FAMILY, { weight: WEIGHT });
  await calibrateFamily(FAMILY, { weight: 800 });
}, 60_000);

// ─────────────────────────────────────────────────────────────────────────────
// escapeXml
//
// Six versions shipped in the 2026-09 batch, differing only in completeness:
// all escaped & < >, some added ", exactly one added ', and some accepted null
// while others printed "null". A bare & makes librsvg reject the whole document
// ("Input buffer has corrupt header"), and a bare " terminates an attribute the
// same way — so the fullest version is strictly the correct one.
//
// Adopting it everywhere is safe inside a text node, which is where titles go:
// measured, `&quot;Care!&quot;` and `"Care!"` rasterise to an identical 197px
// with identical ink, as do `Let&apos;s` and `Let's`.
// ─────────────────────────────────────────────────────────────────────────────
describe("escapeXml", () => {
  it("escapes every character that can break a document or an attribute", () => {
    expect(escapeXml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&apos;");
  });

  it("escapes the ampersand first so entities are not double-escaped", () => {
    expect(escapeXml("Learn & Share")).toBe("Learn &amp; Share");
    expect(escapeXml("&amp;")).toBe("&amp;amp;");
  });

  it("renders null and undefined as empty, not as the word", () => {
    expect(escapeXml(null)).toBe("");
    expect(escapeXml(undefined)).toBe("");
  });

  it("handles the real titles that carry these characters", () => {
    // All four shipped in the 2026-09 batch.
    expect(escapeXml(`"Good things are better shared…"`)).toBe(
      "&quot;Good things are better shared…&quot;",
    );
    expect(escapeXml("Stray Kids World Tour <RUN IT SINGAPORE>")).toBe(
      "Stray Kids World Tour &lt;RUN IT SINGAPORE&gt;",
    );
    expect(escapeXml("Let's Dance Learning Community")).toBe("Let&apos;s Dance Learning Community");
    expect(escapeXml("Learn & Share - Non-Fiction Book Club")).toBe(
      "Learn &amp; Share - Non-Fiction Book Club",
    );
  });

  it("produces a document librsvg accepts", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="#fff"/><text x="10" y="60" font-size="24" font-family="${FAMILY}">${escapeXml(`Learn & Share "x" <y>`)}</text></svg>`;
    await expect(sharp(Buffer.from(svg)).png().toBuffer()).resolves.toBeInstanceOf(Buffer);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// wrapByWidth
//
// Six versions shipped, in three genuinely different strategies, and NOT ONE was
// correct on all of this pipeline's content. Measured at 48px against a 600px
// column:
//
//   by character   pure CJK ok, but splits Latin mid-word ("WEEKEND ESSENTIAL /
//                  S FOR THE WHOLE FA / MILY")
//   by word        Latin and mixed ok, but a CJK sentence has no spaces, so it
//                  is one "word" and never wraps — 1056px on a 600px column
//   by token       Latin by word + everything else by glyph: correct on CJK,
//                  Latin and mixed — but still overflows an unbreakable token
//                  (1468px)
//
// Overflow is SILENT: librsvg draws the line past the canvas edge and the
// rasteriser crops it, which is the recurring "title clipped" defect. So the
// contract here is that no returned line exceeds the budget, ever.
// ─────────────────────────────────────────────────────────────────────────────
describe("wrapByWidth", () => {
  const opts = { family: FAMILY, weight: WEIGHT };
  const FS = 48;
  const MAX = 600;
  const widths = (lines: string[]): number[] => lines.map((l) => measureTextExact(l, FS, opts));

  const CASES: Array<[string, string]> = [
    ["pure CJK", "本周新加坡最值得去的十场演唱会与展览精选推荐"],
    ["pure Latin", "WEEKEND ESSENTIALS FOR THE WHOLE FAMILY"],
    ["mixed CJK/Latin", "Language Exchange Meetup: 日本語 & English Practice!"],
    ["unbreakable token", "BOYNEXTDOORWORLDTOURKNOCKKNOCKSINGAPORE"],
    ["real shipped title", "ITZY 3rd World Tour <TUNNEL VISION> In Singapore"],
  ];

  for (const [label, text] of CASES) {
    it(`keeps every line inside the budget — ${label}`, () => {
      const lines = wrapByWidth(text, FS, MAX, opts);
      for (const [i, w] of widths(lines).entries()) {
        expect(w, `line ${i}: "${lines[i]}"`).toBeLessThanOrEqual(MAX);
      }
    });

    it(`loses no characters — ${label}`, () => {
      const lines = wrapByWidth(text, FS, MAX, opts);
      const rejoined = lines.join(" ").replace(/\s+/g, "");
      expect(rejoined).toBe(text.replace(/\s+/g, ""));
    });
  }

  it("breaks Latin at spaces, not inside a word", () => {
    const text = "WEEKEND ESSENTIALS FOR THE WHOLE FAMILY";
    const lines = wrapByWidth(text, FS, MAX, opts);
    // Every line starts and ends on a whole word.
    for (const line of lines) {
      expect(line).not.toMatch(/^[a-z]/);
      expect(line.trim()).toBe(line);
    }
    // WHERE it breaks depends on the resolved face — the same string wraps
    // after "WEEKEND" in Georgia and after "WEEKEND ESSENTIALS" in the face
    // CI resolves. What must hold on any face is that the words come back
    // whole, in order, with nothing added or lost.
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe(text);
  });

  it("breaks CJK between glyphs, since a CJK sentence carries no spaces", () => {
    const lines = wrapByWidth("本周新加坡最值得去的十场演唱会与展览精选推荐", FS, MAX, opts);
    expect(lines.length).toBeGreaterThan(1);
  });

  it("splits an unbreakable token rather than overflowing it", () => {
    const lines = wrapByWidth("BOYNEXTDOORWORLDTOURKNOCKKNOCKSINGAPORE", FS, MAX, opts);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(measureTextExact(line, FS, opts)).toBeLessThanOrEqual(MAX);
    }
  });

  it("returns a single line when the text already fits", () => {
    expect(wrapByWidth("SHORT", FS, MAX, opts)).toEqual(["SHORT"]);
  });

  it("returns one empty line for empty text, so callers can index [0]", () => {
    expect(wrapByWidth("", FS, MAX, opts)).toEqual([""]);
    expect(wrapByWidth("   ", FS, MAX, opts)).toEqual([""]);
  });

  it("does not hang when even one glyph exceeds the budget", () => {
    // A 48px glyph cannot fit a 10px column. The contract cannot be met; the
    // function must still terminate and return the glyph rather than loop.
    const lines = wrapByWidth("本周新加坡", FS, 10, opts);
    expect(lines.length).toBe(5);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// containRect
//
// Three versions shipped, mathematically identical but with different
// signatures — two took a precomputed aspect ratio, one took the source pixel
// dimensions. This takes the dimensions: `sharp().metadata()` hands them over
// directly, and a caller who has to divide first is a caller who can divide
// wrong. That is the zero-crop rule's arithmetic, so it should not be restated
// per renderer.
// ─────────────────────────────────────────────────────────────────────────────
describe("containRect", () => {
  it("fits a wide source by width, centring the letterbox", () => {
    const r = containRect({ x: 0, y: 0, w: 1000, h: 1000 }, { w: 2000, h: 1000 });
    expect(r).toEqual({ x: 0, y: 250, w: 1000, h: 500 });
  });

  it("fits a tall source by height", () => {
    const r = containRect({ x: 0, y: 0, w: 1000, h: 1000 }, { w: 500, h: 1000 });
    expect(r).toEqual({ x: 250, y: 0, w: 500, h: 1000 });
  });

  it("fills the frame exactly when the aspects match", () => {
    const r = containRect({ x: 40, y: 80, w: 600, h: 300 }, { w: 1200, h: 600 });
    expect(r).toEqual({ x: 40, y: 80, w: 600, h: 300 });
  });

  it("offsets by the frame origin", () => {
    const r = containRect({ x: 100, y: 200, w: 400, h: 400 }, { w: 800, h: 400 });
    expect(r.x).toBe(100);
    expect(r.y).toBe(300);
  });

  it("never exceeds the frame — the zero-crop rule", () => {
    for (const source of [
      { w: 3000, h: 100 },
      { w: 100, h: 3000 },
      { w: 1194, h: 556 },
    ]) {
      const frame = { x: 68, y: 402, w: 944, h: 637 };
      const r = containRect(frame, source);
      expect(r.x).toBeGreaterThanOrEqual(frame.x);
      expect(r.y).toBeGreaterThanOrEqual(frame.y);
      expect(r.x + r.w).toBeLessThanOrEqual(frame.x + frame.w + 1e-9);
      expect(r.y + r.h).toBeLessThanOrEqual(frame.y + frame.h + 1e-9);
    }
  });

  it("preserves the source aspect ratio", () => {
    const r = containRect({ x: 0, y: 0, w: 944, h: 637 }, { w: 1194, h: 556 });
    expect(r.w / r.h).toBeCloseTo(1194 / 556, 6);
  });
});

describe("lineGap", () => {
  it("defaults to the body line-height floor", () => {
    expect(lineGap(30)).toBe(Math.round(30 * MIN_LINE_HEIGHT));
  });

  it("accepts a looser leading", () => {
    expect(lineGap(30, 1.6)).toBe(48);
  });

  it("returns an integer, because a fractional stride accumulates drift", () => {
    expect(lineGap(27)).toBe(Math.ceil(27 * MIN_LINE_HEIGHT));
    expect(Number.isInteger(lineGap(27))).toBe(true);
  });

  it("refuses a tight leading on BODY type, which axis F would reject", () => {
    expect(() => lineGap(30, 1.2)).toThrow(/below the 1\.4/);
    expect(() => lineGap(40, 1.2)).toThrow(/below the 1\.4/);
  });

  it("allows a tight leading on DISPLAY type, which axis F exempts", () => {
    // `MIN_LINE_HEIGHT` is the BODY floor and `lintSlide` skips anything over
    // 40px, so a 96px title at 1.2x is a normal display decision that the gate
    // passes. Throwing on it made the helper an obstacle: the renderer's only
    // way forward was to stop using it and hand-roll the stride, which is what
    // the shared helper exists to prevent. Measured before this fix —
    //   fs30 @1.2  lineGap THROWS   axis-F FAIL   (agreed)
    //   fs96 @1.2  lineGap THROWS   axis-F pass   (disagreed)
    //   fs132 @1.05 lineGap THROWS  axis-F pass   (disagreed)
    // ceil, not round — see "the returned stride always clears the floor"
    // below for why. 96 * 1.2 = 115.2 -> 116.
    expect(lineGap(96, 1.2)).toBe(116);
    expect(lineGap(132, 1.05)).toBe(139);
  });

  it("agrees with the gate on where the body/display boundary sits", () => {
    // 40px is body (floor applies); 41px is display (it does not).
    expect(() => lineGap(40, 1.2)).toThrow();
    expect(() => lineGap(41, 1.2)).not.toThrow();
  });
});

describe("embedJpeg", () => {
  it("produces a data URI a renderer can drop into href", () => {
    const uri = embedJpeg(Buffer.from([0xff, 0xd8, 0xff]));
    expect(uri).toBe("data:image/jpeg;base64,/9j/");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// writeSlide — the choke point.
//
// This is the whole reason the harness exists. `lintSlide` only helps if it
// cannot be skipped, and a renderer that rasterises with its own
// `sharp(Buffer.from(svg))` line can skip it by simply not calling it. Routing
// the write through here makes the check structural: there is no way to get a
// JPG on disk without it having passed.
// ─────────────────────────────────────────────────────────────────────────────
describe("writeSlide", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "sgtoday-slide-"));
  });

  const goodSvg = (): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#f5ebe0"/>
      <rect x="0" y="0" width="1080" height="700" fill="#3a1a14"/>
      <text x="60" y="200" font-size="96" font-family="${FAMILY}" font-weight="800">WESTLIFE</text>
      <text x="60" y="380" font-size="40" font-family="${FAMILY}" font-weight="700">Saturday 20:00</text>
      <rect x="0" y="760" width="1080" height="680" fill="#3a1a14"/>
      <text x="60" y="900" font-size="30" font-family="${FAMILY}" font-weight="700">Indoor Stadium</text>
      <text x="60" y="942" font-size="30" font-family="${FAMILY}" font-weight="700">From $138</text>
    </svg>`;

  it("writes a JPEG at the SVG's own dimensions", async () => {
    const file = join(dir, "ok.jpg");
    const result = await writeSlide({ svg: goodSvg(), file, label: "ok" });
    const meta = await sharp(await readFile(file)).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(1080);
    expect(meta.height).toBe(1440);
    expect(result.file).toBe(file);
  }, 30_000);

  it("returns the advisories so a renderer can log them", async () => {
    const result = await writeSlide({ svg: goodSvg(), file: join(dir, "adv.jpg"), label: "adv" });
    expect(Array.isArray(result.advisories)).toBe(true);
    expect(result.advisories.every((f) => f.severity === "advisory")).toBe(true);
  }, 30_000);

  it("throws on a lint failure instead of writing the file", async () => {
    const file = join(dir, "never.jpg");
    // Body lines 36px apart on 30px type: 1.20x, under the 1.40x floor.
    const bad = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <rect x="0" y="0" width="1080" height="700" fill="#123"/>
      <rect x="0" y="760" width="1080" height="680" fill="#123"/>
      <text x="60" y="200" font-size="96" font-family="${FAMILY}" font-weight="800">TITLE</text>
      <text x="60" y="900" font-size="30" font-family="${FAMILY}">first body line</text>
      <text x="60" y="936" font-size="30" font-family="${FAMILY}">second body line</text>
    </svg>`;
    await expect(writeSlide({ svg: bad, file, label: "bad" })).rejects.toThrow(/\[F\]/);
    expect(existsSync(file)).toBe(false);
  }, 30_000);

  it("names the slide in the error so a 17-slide run is diagnosable", async () => {
    const bad = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <text x="60" y="200" font-size="14" font-family="${FAMILY}">tiny</text>
    </svg>`;
    await expect(
      writeSlide({ svg: bad, file: join(dir, "named.jpg"), label: "event-7" }),
    ).rejects.toThrow(/event-7/);
  }, 30_000);

  it("can be told to write despite failures, but says so", async () => {
    // The escape hatch exists for a deliberate human override; it must be
    // explicit at the call site rather than a default.
    const file = join(dir, "forced.jpg");
    const bad = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
      <rect x="0" y="0" width="1080" height="1440" fill="#fff"/>
      <text x="60" y="200" font-size="14" font-family="${FAMILY}">tiny</text>
    </svg>`;
    const result = await writeSlide({ svg: bad, file, label: "forced", allowFailures: true });
    expect(result.failures.length).toBeGreaterThan(0);
    expect((await stat(file)).size).toBeGreaterThan(0);
  }, 30_000);
});

// ─────────────────────────────────────────────────────────────────────────────
// wrapByWidth — the invariant, over the shapes real content takes.
//
// The five named cases above are the ones that separated the three shipped
// strategies. This sweeps the combinations instead, because a wrapper that
// happens to satisfy five hand-picked strings is a wrapper fitted to five
// hand-picked strings. Run against every distinct title, venue and body line in
// the 2026-09 batch — 216 strings across 4 font stacks, 7 sizes and 5 column
// widths, 30,240 calls — this produced zero overflowing lines and zero lost
// characters. The sample below is the same sweep, small enough to live in a test.
// ─────────────────────────────────────────────────────────────────────────────
describe("wrapByWidth — invariants across real content shapes", () => {
  // Each of these shipped in the 2026-09 batch.
  const REAL = [
    "ITZY 3rd World Tour <TUNNEL VISION> In Singapore",
    "Stray Kids World Tour <RUN IT SINGAPORE>",
    "Language Exchange Meetup: 日本語 & English Practice!",
    `[LOLA 2026] "Good things are better shared… Tell Them You Care!"`,
    "Let's Dance Learning Community | Time of Your Life",
    "Learn & Share - Non-Fiction Book Club : Sep 2026",
    "King's Flute Choir Presents: Flutes in the Forest",
    "Muzikal Tari: M3kar M3wangi",
    "本周新加坡最值得去的十场演唱会与展览精选推荐",
    "国家图书馆大厦 · 中峇鲁",
    "周六 · 20:00 · Singapore 室内体育馆 · $138–$328",
    "详情请访问 sgtoday.sg",
    "BOYNEXTDOORWORLDTOURKNOCKKNOCKSINGAPORE",
    "TUNNEL VISION 三巡",
  ];
  const SIZES = [26, 40, 72, 132];
  const WIDTHS = [280, 600, 944];
  const opts = { family: FAMILY, weight: WEIGHT };

  it("never returns a line wider than the budget", () => {
    for (const text of REAL) {
      for (const fontSize of SIZES) {
        for (const maxWidth of WIDTHS) {
          for (const line of wrapByWidth(text, fontSize, maxWidth, opts)) {
            const w = measureTextExact(line, fontSize, opts);
            // A single glyph wider than the whole column is the one documented
            // exception — no split can help there.
            if (Array.from(line).length === 1) continue;
            expect(w, `fs${fontSize} max${maxWidth} "${line}"`).toBeLessThanOrEqual(maxWidth);
          }
        }
      }
    }
  }, 60_000);

  it("never loses or duplicates a character", () => {
    for (const text of REAL) {
      for (const fontSize of SIZES) {
        for (const maxWidth of WIDTHS) {
          const rejoined = wrapByWidth(text, fontSize, maxWidth, opts)
            .join(" ")
            .replace(/\s+/g, "");
          expect(rejoined, `fs${fontSize} max${maxWidth} "${text.slice(0, 30)}"`).toBe(
            text.replace(/\s+/g, ""),
          );
        }
      }
    }
  }, 60_000);

  it("always returns at least one line, so a caller can index [0]", () => {
    for (const text of [...REAL, "", "   ", "x"]) {
      expect(wrapByWidth(text, 40, 300, opts).length).toBeGreaterThanOrEqual(1);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// lineGap must not hand back a stride the gate then rejects.
//
// It rounded, and rounding goes DOWN half the time: `lineGap(28)` returned
// `round(28 * 1.4)` = `round(39.2)` = 39, and 39/28 = 1.393, which `lintSlide`
// fails as under the 1.4x floor. Found by a committed combo renderer using the
// helper exactly as documented and being refused by the gate — the helper was
// wrong, not the caller.
// ─────────────────────────────────────────────────────────────────────────────
describe("lineGap — the returned stride always clears the floor", () => {
  it("never yields a ratio below MIN_LINE_HEIGHT, at any body size", () => {
    for (let fs = 20; fs <= 40; fs += 1) {
      const stride = lineGap(fs);
      expect(stride / fs, `lineGap(${fs}) = ${stride}`).toBeGreaterThanOrEqual(MIN_LINE_HEIGHT);
    }
  });

  it("pins the case that was wrong", () => {
    // round() gave 39 (1.393x); the floor needs 40.
    expect(lineGap(28)).toBe(40);
  });

  it("honours a requested leading above the floor the same way", () => {
    for (let fs = 20; fs <= 40; fs += 1) {
      expect(lineGap(fs, 1.6) / fs).toBeGreaterThanOrEqual(1.6);
    }
  });

  it("still returns an integer, since a fractional stride accumulates drift", () => {
    for (let fs = 20; fs <= 40; fs += 1) expect(Number.isInteger(lineGap(fs))).toBe(true);
  });
});
