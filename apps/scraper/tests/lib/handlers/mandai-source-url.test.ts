import { describe, it, expect } from "vitest";
import { resolveMandaiSourceUrl } from "../../../src/lib/handlers/mandai-source-url.js";

describe("resolveMandaiSourceUrl", () => {
  it("returns absolute http(s) ctaLink unchanged", () => {
    expect(
      resolveMandaiSourceUrl({
        title: "Minecraft",
        ctaLink: "https://www.minecraftexperience.com/singapore/",
      }),
    ).toBe("https://www.minecraftexperience.com/singapore/");
    expect(
      resolveMandaiSourceUrl({
        title: "PLUME",
        ctaLink: "https://forms.gle/d4oNGWJMGXyZpc518",
      }),
    ).toBe("https://forms.gle/d4oNGWJMGXyZpc518");
  });

  it("prefixes BASE_URL on path-style ctaLink (real detail page)", () => {
    expect(
      resolveMandaiSourceUrl({
        title: "Capy Celebration",
        ctaLink: "/en/discover-mandai/events/river-wonders/welcome-to-the-capy-crew.html",
      }),
    ).toBe(
      "https://www.mandai.com/en/discover-mandai/events/river-wonders/welcome-to-the-capy-crew.html",
    );
  });

  it("preserves anchors on path-style ctaLink", () => {
    expect(
      resolveMandaiSourceUrl({
        title: "Ranger Buddies Quest",
        ctaLink: "/en/ranger-buddies-at-mandai-wildlife-reserve/ranger-buddies-quest.html#missions",
      }),
    ).toBe(
      "https://www.mandai.com/en/ranger-buddies-at-mandai-wildlife-reserve/ranger-buddies-quest.html#missions",
    );
  });

  it("overrides /en/ticketing/* (generic purchase index) with venue landing", () => {
    expect(
      resolveMandaiSourceUrl({
        title: "AI Robodogs Now at Exploria & Curiosity Cove",
        ctaLink: "/en/ticketing/admission-and-rides/parks-selection.html#single",
        filterTagPropertiesList: [{ title: "Exploria" }, { title: "Curiosity Cove" }],
      }),
    ).toBe("https://www.mandai.com/en/see-and-do/exploria.html");
  });

  it("when ctaLink is null and a Bird Paradise tag is present, returns Bird Paradise landing", () => {
    expect(
      resolveMandaiSourceUrl({
        title: "Save Our Songbirds",
        ctaLink: null,
        filterTagPropertiesList: [{ title: "Bird Paradise" }],
      }),
    ).toBe("https://www.mandai.com/en/bird-paradise.html");
    expect(
      resolveMandaiSourceUrl({
        title: "Songbird Discovery Booth",
        filterTagPropertiesList: [{ title: "Bird Paradise" }],
      }),
    ).toBe("https://www.mandai.com/en/bird-paradise.html");
  });

  it("title containing 'Keeper Talk' overrides null ctaLink to keeper-talks index", () => {
    expect(
      resolveMandaiSourceUrl({
        title: "Leopard Keeper Talk",
        ctaLink: null,
        filterTagPropertiesList: [{ title: "Singapore Zoo" }],
      }),
    ).toBe("https://www.mandai.com/en/see-and-do/keeper-talks.html");
  });

  it("Keeper Talk override wins over generic /en/ticketing/* override too", () => {
    expect(
      resolveMandaiSourceUrl({
        title: "Tiger Keeper Talk",
        ctaLink: "/en/ticketing/admission-and-rides/parks-selection.html",
        filterTagPropertiesList: [{ title: "Singapore Zoo" }],
      }),
    ).toBe("https://www.mandai.com/en/see-and-do/keeper-talks.html");
  });

  it("falls back to events.html only when no ctaLink and no recognised tag", () => {
    expect(
      resolveMandaiSourceUrl({
        title: "Mystery Event",
        ctaLink: null,
        filterTagPropertiesList: [],
      }),
    ).toBe("https://www.mandai.com/en/discover-mandai/events.html");
    expect(
      resolveMandaiSourceUrl({
        title: "Mystery Event",
      }),
    ).toBe("https://www.mandai.com/en/discover-mandai/events.html");
  });

  it("tag priority is consistent: Bird Paradise > Exploria when both present", () => {
    expect(
      resolveMandaiSourceUrl({
        title: "Some hybrid event",
        ctaLink: null,
        filterTagPropertiesList: [{ title: "Exploria" }, { title: "Bird Paradise" }],
      }),
    ).toBe("https://www.mandai.com/en/bird-paradise.html");
  });

  it("recognises every documented Mandai location tag", () => {
    const cases: Array<[string, string]> = [
      ["Singapore Zoo", "https://www.mandai.com/en/singapore-zoo.html"],
      ["Bird Paradise", "https://www.mandai.com/en/bird-paradise.html"],
      ["Night Safari", "https://www.mandai.com/en/night-safari.html"],
      ["River Wonders", "https://www.mandai.com/en/river-wonders.html"],
      ["Rainforest Wild ASIA", "https://www.mandai.com/en/rainforest-wild-asia.html"],
      ["Curiosity Cove", "https://www.mandai.com/en/see-and-do/curiosity-cove.html"],
      ["Exploria", "https://www.mandai.com/en/see-and-do/exploria.html"],
      ["Green Canvas", "https://www.mandai.com/en/see-and-do/green-canvas.html"],
      ["Mandai Wildlife WEST", "https://www.mandai.com/en/mandai-wildlife-west.html"],
      ["Mandai Wildlife EAST", "https://www.mandai.com/en/mandai-wildlife-east.html"],
      ["Mandai Boardwalk", "https://www.mandai.com/en/mandai-boardwalk.html"],
      ["Mandai Rainforest Resort", "https://www.mandai.com/en/mandai-rainforest-resort.html"],
    ];
    for (const [tag, expected] of cases) {
      expect(
        resolveMandaiSourceUrl({
          title: "x",
          ctaLink: null,
          filterTagPropertiesList: [{ title: tag }],
        }),
        `tag ${tag} should map to ${expected}`,
      ).toBe(expected);
    }
  });
});
