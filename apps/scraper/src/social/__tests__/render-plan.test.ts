import { describe, it, expect } from "vitest";
import { parsePlan, canvasFor, slideFileFor, slideDataFor } from "../render-plan.js";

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
