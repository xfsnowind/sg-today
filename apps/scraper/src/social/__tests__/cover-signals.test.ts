import { describe, it, expect } from "vitest";
import type { Event } from "@sg-today/types";
import { coverSignalsFor } from "../cover-signals.js";
import { assignCoverTemplates, pickCoverTemplate, rankCoverTemplates } from "../ps/covers.js";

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

describe("rankCoverTemplates / assignCoverTemplates", () => {
  const base = {
    nDistinct: 8,
    nSimilar: 0,
    hasMarqueeHero: false,
    lowPhotoAppeal: false,
    countHeadline: false,
  };
  it("ranks the catalog's rules in order, first choice = pickCoverTemplate", () => {
    const s = { ...base, nDistinct: 5, nSimilar: 3, countHeadline: true };
    expect(rankCoverTemplates(s).slice(0, 3)).toEqual([
      "C06-photo-grid-stacked",
      "C07-swiss-color-block",
      "C04-editorial-masthead",
    ]);
    expect(pickCoverTemplate(s)).toBe("C06-photo-grid-stacked");
    expect(new Set(rankCoverTemplates(base)).size).toBe(rankCoverTemplates(base).length);
  });
  it("keeps a photo-poor post off the photo grids", () => {
    const r = rankCoverTemplates({ ...base, nDistinct: 1, lowPhotoAppeal: true });
    expect(r[0]).toBe("C03-duotone-type");
    expect(r).not.toContain("C02-grid-overlay");
  });
  it("no two consecutive themes share a template", () => {
    const r = rankCoverTemplates(base); // C02 first for all three
    expect(assignCoverTemplates([r, r, r])).toEqual([
      "C02-grid-overlay",
      "C06-photo-grid-stacked",
      "C02-grid-overlay",
    ]);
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
