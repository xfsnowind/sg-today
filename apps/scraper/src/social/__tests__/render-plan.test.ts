import { describe, it, expect } from "vitest";
import {
  parsePlan,
  canvasFor,
  slideFileFor,
  slideDataFor,
  coverFileFor,
  coverDataFor,
} from "../render-plan.js";

const good = {
  platform: "rednote",
  kicker: "亲子周末",
  slides: [
    {
      title: "Storytime",
      combo: "P01-flat|S03-quiet-grid",
      titleZh: "亲子故事会",
      titleLatin: "Storytime",
      schedule: "周六 · 10:30",
      venue: "榜鹅图书馆",
      price: "免费",
      bullets: ["适合 4-8 岁"],
    },
  ],
};

describe("parsePlan", () => {
  it("accepts a complete plan", () => {
    expect(parsePlan(JSON.stringify(good)).slides).toHaveLength(1);
  });
  it("names every missing field rather than the first", () => {
    const bad = { ...good, slides: [{ title: "x", combo: "P01-flat|S03-quiet-grid" }] };
    expect(() => parsePlan(JSON.stringify(bad))).toThrow(
      /titleZh is required.*schedule is required.*price is required/,
    );
  });
  it("refuses a pairing slug the catalog does not have", () => {
    const bad = { ...good, slides: [{ ...good.slides[0], combo: "P99-nope|S03-quiet-grid" }] };
    expect(() => parsePlan(JSON.stringify(bad))).toThrow(/unknown photo treatment "P99-nope"/);
  });
  it("caps bullets at three and thirty characters", () => {
    const many = { ...good, slides: [{ ...good.slides[0], bullets: ["a", "b", "c", "d"] }] };
    expect(() => parsePlan(JSON.stringify(many))).toThrow(/at most 3/);
    const long = { ...good, slides: [{ ...good.slides[0], bullets: ["x".repeat(31)] }] };
    expect(() => parsePlan(JSON.stringify(long))).toThrow(/over 30 characters/);
  });
  it("requires a known platform and a kicker", () => {
    expect(() => parsePlan(JSON.stringify({ ...good, platform: "threads" }))).toThrow(
      /platform must be/,
    );
    expect(() => parsePlan(JSON.stringify({ ...good, kicker: "" }))).toThrow(/kicker is required/);
  });
});

describe("platform mapping", () => {
  it("picks the canvas and the file name by platform", () => {
    expect(canvasFor("rednote")).toEqual({ w: 1080, h: 1440 });
    expect(canvasFor("instagram")).toEqual({ w: 1080, h: 1920 });
    expect(slideFileFor("rednote", 3)).toBe("event-3.jpg");
    expect(slideFileFor("instagram", 3)).toBe("reel/03.jpg");
  });
  it("maps a plan slide to SlideData with the post's locale and total", () => {
    const plan = parsePlan(JSON.stringify({ ...good, platform: "instagram", kicker: "family" }));
    const d = slideDataFor(plan, plan.slides[0], 1, null, {
      paper: "#fff",
      ink: "#000",
      brand: "#123456",
      accent: "#654321",
    });
    expect(d.locale).toBe("en");
    expect(d.total).toBe(1);
    expect(d.kicker).toBe("family");
    expect(d.canvas.h).toBe(1920);
    expect(d.photo).toBeNull();
  });
});

describe("the cover block", () => {
  const cover = {
    template: "C06-photo-grid-stacked",
    titleL1: "本周末看什么",
    titleL2: "就在新加坡",
    dateRange: "周六 24 日 — 周日 27 日",
    tags: ["亲子", "免费"],
    countWord: "精选",
    issue: "№ 39",
  };
  it("is optional, validated when present, and names its template", () => {
    expect(parsePlan(JSON.stringify(good)).cover).toBeUndefined();
    expect(parsePlan(JSON.stringify({ ...good, cover })).cover?.template).toBe(
      "C06-photo-grid-stacked",
    );
    expect(() =>
      parsePlan(JSON.stringify({ ...good, cover: { ...cover, template: "C01-photo-mosaic" } })),
    ).toThrow(/unknown cover template/);
    expect(() => parsePlan(JSON.stringify({ ...good, cover: { ...cover, titleL2: "" } }))).toThrow(
      /cover.titleL2 is required/,
    );
  });
  it("requires 3–5 listing rows for C05 and slide indexes in photoOrder", () => {
    expect(() =>
      parsePlan(
        JSON.stringify({ ...good, cover: { ...cover, template: "C05-programme-listing" } }),
      ),
    ).toThrow(/C05 needs 3–5 rows/);
    expect(() =>
      parsePlan(JSON.stringify({ ...good, cover: { ...cover, photoOrder: [1, 9] } })),
    ).toThrow(/photoOrder: 9 is not a slide index/);
  });
  it("names a cover that is not an object rather than dying on it", () => {
    // `cover: null` passes a bare `!== undefined` check and then dies on
    // `COVERS[c.template]` with a raw TypeError, which is not the named
    // `_slides.json: …` error the agent is promised.
    expect(() => parsePlan(JSON.stringify({ ...good, cover: null }))).toThrow(
      /_slides\.json: cover must be an object/,
    );
    expect(() => parsePlan(JSON.stringify({ ...good, cover: 42 }))).toThrow(
      /_slides\.json: cover must be an object/,
    );
  });
  it("names a photoOrder that is not an array rather than dying on it", () => {
    // A non-array `photoOrder` reached `for (const n of c.photoOrder)` and threw
    // "c.photoOrder is not iterable".
    expect(() =>
      parsePlan(JSON.stringify({ ...good, cover: { ...cover, photoOrder: 3 } })),
    ).toThrow(/_slides\.json: cover.photoOrder must be an array of slide indexes/);
  });
  it("maps to CoverData with the carousel's count and the post's locale", () => {
    const plan = parsePlan(JSON.stringify({ ...good, cover }));
    const d = coverDataFor(plan, plan.cover!, [], {
      paper: "#fff",
      ink: "#000",
      brand: "#123456",
      accent: "#654321",
    });
    expect(d.count).toBe(1);
    expect(d.locale).toBe("zh");
    expect(d.listings).toEqual([]);
    expect(coverFileFor("rednote")).toBe("cover.jpg");
    expect(coverFileFor("instagram")).toBe("reel/00-cover.jpg");
  });
});
