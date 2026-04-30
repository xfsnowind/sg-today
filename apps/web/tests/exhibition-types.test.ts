import { describe, it, expect } from "vitest";
import { classify, EXHIBITION_TYPE_META } from "@/lib/exhibition-types";

const base = { title: "", source: "", category: [] as string[] };

describe("classify", () => {
  it("natgallery → art_galleries / indoor", () => {
    expect(classify({ ...base, source: "natgallery", title: "Tang Da Wu" })).toEqual({
      type: "art_galleries",
      indoorOutdoor: "indoor",
    });
  });

  it("esplanade → performances / indoor", () => {
    expect(classify({ ...base, source: "esplanade", title: "Mosaic Music" })).toEqual({
      type: "performances",
      indoorOutdoor: "indoor",
    });
  });

  it("mandai → wildlife_nature / outdoor", () => {
    expect(classify({ ...base, source: "mandai", title: "Night Safari" })).toEqual({
      type: "wildlife_nature",
      indoorOutdoor: "outdoor",
    });
  });

  it("gbtb default → gardens_outdoors / outdoor", () => {
    expect(classify({ ...base, source: "gbtb", title: "Supertree Grove" })).toEqual({
      type: "gardens_outdoors",
      indoorOutdoor: "outdoor",
    });
  });

  it("gbtb domes → gardens_outdoors / indoor", () => {
    expect(classify({ ...base, source: "gbtb", title: "Cloud Forest Dome" })).toEqual({
      type: "gardens_outdoors",
      indoorOutdoor: "indoor",
    });
  });

  it("gbtb light trail → light_immersive / outdoor", () => {
    expect(classify({ ...base, source: "gbtb", title: "Light Trail at GBTB" })).toEqual({
      type: "light_immersive",
      indoorOutdoor: "outdoor",
    });
  });

  it("sentosa with family category → family_theme_parks / mixed", () => {
    expect(
      classify({ ...base, source: "sentosa", title: "Adventure Cove", category: ["family"] }),
    ).toEqual({ type: "family_theme_parks", indoorOutdoor: "mixed" });
  });

  it("gbtb heritage trail (no light) → gardens_outdoors / outdoor", () => {
    expect(classify({ ...base, source: "gbtb", title: "Heritage Trail at GBTB" })).toEqual({
      type: "gardens_outdoors",
      indoorOutdoor: "outdoor",
    });
  });

  it("visitsg with museum keyword → art_galleries / indoor", () => {
    expect(classify({ ...base, source: "visitsg", title: "Singapore Art Museum" })).toEqual({
      type: "art_galleries",
      indoorOutdoor: "indoor",
    });
  });

  it("visitsg with heritage keyword → heritage_culture / mixed", () => {
    expect(classify({ ...base, source: "visitsg", title: "Peranakan Heritage Trail" })).toEqual({
      type: "heritage_culture",
      indoorOutdoor: "mixed",
    });
  });

  it("title fallback exhibition keyword → art_galleries / indoor", () => {
    expect(classify({ ...base, source: "unknown", title: "Photography Exhibition" })).toEqual({
      type: "art_galleries",
      indoorOutdoor: "indoor",
    });
  });

  it("unmatched → other_experiences / mixed", () => {
    expect(classify({ ...base, source: "unknown", title: "Random Thing" })).toEqual({
      type: "other_experiences",
      indoorOutdoor: "mixed",
    });
  });

  it("EXHIBITION_TYPE_META covers every type", () => {
    const types = [
      "art_galleries",
      "performances",
      "gardens_outdoors",
      "wildlife_nature",
      "heritage_culture",
      "light_immersive",
      "family_theme_parks",
      "other_experiences",
    ] as const;
    for (const t of types) {
      expect(EXHIBITION_TYPE_META[t]).toMatchObject({
        label: expect.any(String),
        emoji: expect.any(String),
        slug: expect.any(String),
      });
    }
  });
});
