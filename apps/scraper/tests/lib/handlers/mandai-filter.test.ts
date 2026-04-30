import { describe, it, expect } from "vitest";
import { isLikelyMandaiEvent } from "../../../src/lib/handlers/mandai-filter.js";

describe("isLikelyMandaiEvent", () => {
  it("rejects cards whose ctaLink ends in .pdf (Night Photography E-Guide)", () => {
    const card = {
      title: "Night Photography E-Guide",
      ctaLink:
        "https://www.mandai.com/content/dam/mandai/destination/campaign/discover-mandai/night-edition/night-photography-e-guide.pdf",
      dateLabels: undefined,
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });

  it("rejects ctaLinks containing /venues-for-hire/ (Curiosity Cove Birthday)", () => {
    const card = {
      title: "Curiosity Cove Birthday",
      ctaLink: "https://www.mandai.com/en/venues-for-hire/social-events/wild-birthday.html",
      dateLabels: undefined,
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });

  it("rejects /see-and-do/selfie- URLs (Selfie Stations)", () => {
    const card = {
      title: "Selfie Stations",
      ctaLink: "https://www.mandai.com/en/see-and-do/selfie-stations.html",
      dateLabels: undefined,
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });

  it("rejects ctaLinks pointing to external brand hosts (Ranger Buddies)", () => {
    const card = {
      title: "Ranger Buddies",
      ctaLink: "https://www.rangerbuddies.com/en/home",
      dateLabels: undefined,
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });

  it("accepts ctaLinks on the minecraftexperience.com partner host", () => {
    const card = {
      title: "Minecraft Experience: Villager Rescue",
      ctaLink: "https://www.minecraftexperience.com/singapore/",
      dateLabels: ["24 Apr – 13 Sep 2026"],
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: true });
  });
});
