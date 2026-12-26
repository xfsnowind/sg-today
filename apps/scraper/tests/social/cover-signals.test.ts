import { describe, it, expect } from "vitest";
import type { Event } from "@sg-today/types";
import { coverSignalsFor, rankCoverTemplates } from "../../src/social/cover-signals.js";
import { COVERS } from "../../src/social/ps/covers.js";
import { COVER_TEMPLATES } from "../../src/social/variety.js";

const ev = (
  source: string,
  title = "Event",
  image_url: string | null = `https://img/${source}/${title}.jpg`,
): Pick<Event, "title" | "source" | "image_url" | "category"> => ({
  title,
  source,
  image_url,
  category: ["family"],
});

describe("coverSignalsFor — proxies from what Phase A has", () => {
  it("counts one poster source as one look and every key-art photo as its own", () => {
    const s = coverSignalsFor(
      [
        ev("sistic", "Concert"),
        ev("nlb", "Storytime"),
        ev("nlb", "Read"),
        ev("nlb", "Craft"),
        ev("sportshub", "Match"),
      ],
      "family",
    );
    expect(s.nDistinct).toBe(3); // sistic + sportshub + the NLB look
    expect(s.nSimilar).toBe(3);
  });
  it("calls the hero marquee when it is key art or a marquee cluster", () => {
    expect(
      coverSignalsFor([ev("sistic", "Some Show"), ev("nlb")], "live-music").hasMarqueeHero,
    ).toBe(true);
    expect(
      coverSignalsFor([ev("eventbrite", "Jazz Concert at the Park"), ev("nlb")], "live-music")
        .hasMarqueeHero,
    ).toBe(true);
    expect(coverSignalsFor([ev("nlb", "Storytime"), ev("sistic")], "family").hasMarqueeHero).toBe(
      false,
    );
  });
  it("flags low photo appeal when posters dominate or photos are few", () => {
    expect(
      coverSignalsFor([ev("nlb"), ev("nlb"), ev("nlb"), ev("sistic")], "family").lowPhotoAppeal,
    ).toBe(true);
    expect(
      coverSignalsFor([ev("sistic"), ev("sportshub", "b", null)], "family").lowPhotoAppeal,
    ).toBe(true);
    expect(
      coverSignalsFor([ev("sistic"), ev("sportshub"), ev("esplanade"), ev("nlb")], "family")
        .lowPhotoAppeal,
    ).toBe(false);
  });
  it("a count headline needs a count theme and eight or more picks", () => {
    const eight = Array.from({ length: 8 }, (_, i) => ev("sistic", `e${i}`));
    expect(coverSignalsFor(eight, "weekend-essentials").countHeadline).toBe(true);
    expect(coverSignalsFor(eight, "tech").countHeadline).toBe(false);
    expect(coverSignalsFor(eight.slice(0, 6), "weekend-essentials").countHeadline).toBe(false);
  });
});

describe("rankCoverTemplates", () => {
  const base = {
    nDistinct: 8,
    nSimilar: 0,
    hasMarqueeHero: false,
    lowPhotoAppeal: false,
    countHeadline: false,
  };
  it("puts the first of the catalog's seven rules that applies first", () => {
    const first = (over: Partial<typeof base>) => rankCoverTemplates({ ...base, ...over })[0];
    expect(first({ nDistinct: 1 })).toBe("C03-duotone-type");
    expect(first({ nDistinct: 3, hasMarqueeHero: true })).toBe("C04-editorial-masthead");
    expect(first({ lowPhotoAppeal: true })).toBe("C05-programme-listing");
    expect(first({ nDistinct: 5, nSimilar: 3 })).toBe("C06-photo-grid-stacked");
    expect(first({ countHeadline: true })).toBe("C07-swiss-color-block");
    expect(first({})).toBe("C02-grid-overlay");
    expect(first({ nDistinct: 4 })).toBe("C06-photo-grid-stacked");
  });
  it("ranks the catalog's rules in order", () => {
    const s = { ...base, nDistinct: 5, nSimilar: 3, countHeadline: true };
    expect(rankCoverTemplates(s).slice(0, 3)).toEqual([
      "C06-photo-grid-stacked",
      "C07-swiss-color-block",
      "C04-editorial-masthead",
    ]);
    expect(new Set(rankCoverTemplates(base)).size).toBe(rankCoverTemplates(base).length);
  });
  it("keeps a photo-poor post off the photo grids", () => {
    const r = rankCoverTemplates({ ...base, nDistinct: 1, lowPhotoAppeal: true });
    expect(r[0]).toBe("C03-duotone-type");
    expect(r).not.toContain("C02-grid-overlay");
  });
  it.each([
    ["a varied week", base, ["C02", "C06", "C07", "C04", "C05", "C03"]],
    [
      "no photo at all",
      { ...base, nDistinct: 0, lowPhotoAppeal: true },
      ["C03", "C05", "C06", "C07"],
    ],
    [
      "two looks behind a marquee hero",
      { ...base, nDistinct: 2, hasMarqueeHero: true, countHeadline: true },
      ["C04", "C07", "C06", "C05", "C03"],
    ],
    [
      "one poster source among four looks",
      { ...base, nDistinct: 4, nSimilar: 3 },
      ["C06", "C07", "C04", "C02", "C05", "C03"],
    ],
  ])("ranks every cover %s allows", (_, signals, codes) => {
    expect(rankCoverTemplates(signals).map((t) => t.slice(0, 3))).toEqual(codes);
  });
  // Phase A plans with COVER_TEMPLATES; the -fixed renderer draws from COVERS.
  it("ranks only covers the variety plan and the renderer both know", () => {
    expect(Object.keys(COVERS)).toEqual([...COVER_TEMPLATES]);
    expect(rankCoverTemplates(base).filter((t) => !COVER_TEMPLATES.includes(t))).toEqual([]);
  });
});

describe("coverSignalsFor — posters dominating a varied week", () => {
  it("is not low appeal while the week still has more than three looks", () => {
    const many = [
      ev("nlb", "a"),
      ev("nlb", "b"),
      ev("nlb", "c"),
      ev("nlb", "d"),
      ev("sistic", "e"),
      ev("sportshub", "f"),
      ev("esplanade", "g"),
    ];
    expect(coverSignalsFor(many, "family").nDistinct).toBe(4);
    expect(coverSignalsFor(many, "family").lowPhotoAppeal).toBe(false);
  });
});
