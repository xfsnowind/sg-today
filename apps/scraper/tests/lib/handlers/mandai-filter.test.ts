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

  it("rejects cards without dateLabels (Contest 5 Worlds, internal mandai URL but no date)", () => {
    const card = {
      title: "Contest: 5 Worlds. Endless Exploration. Game On.",
      ctaLink:
        "https://www.mandai.com/en/discover-mandai/events/exploria/contest-5-worlds-endless-exploriation-game-on.html",
      dateLabels: undefined,
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });

  it("rejects cards with empty dateLabels array", () => {
    const card = { title: "X", ctaLink: "https://www.mandai.com/x.html", dateLabels: [] };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });

  it("rejects cards with empty-string dateLabels", () => {
    const card = { title: "X", ctaLink: "https://www.mandai.com/x.html", dateLabels: "" };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: false });
  });

  it("flags 'Stay tuned for the next contest' as needs_review when otherwise valid", () => {
    const card = {
      title: "Some Future Contest",
      ctaLink: "https://www.mandai.com/en/discover-mandai/events/contest.html",
      dateLabels: ["1 Jul 2026"],
      shortDescription: "Stay tuned for the next contest.",
    };
    expect(isLikelyMandaiEvent(card)).toEqual({ ok: true, review: "needs_review" });
  });

  describe("accepts all 9 valid cards from 2026-05-01 audit", () => {
    const valid = [
      {
        title: "It's a Capy Celebration",
        ctaLink:
          "https://www.mandai.com/en/discover-mandai/events/river-wonders/welcome-to-the-capy-crew.html",
        dateLabels: ["3 April - 3 May 2026"],
      },
      {
        title: "Meet Our Pango-pup!",
        ctaLink:
          "https://www.mandai.com/en/discover-mandai/events/night-safari/meet-our-pango-pup.html",
        dateLabels: ["1 Apr – 31 Jul 2026"],
      },
      {
        title: "Minecraft Experience: Villager Rescue",
        ctaLink: "https://www.minecraftexperience.com/singapore/",
        dateLabels: ["24 Apr – 13 Sep 2026"],
      },
      {
        title: "Ranger Buddies Quest",
        ctaLink:
          "https://www.mandai.com/en/ranger-buddies-at-mandai-wildlife-reserve/ranger-buddies-quest.html",
        dateLabels: ["Daily"],
      },
      {
        title: "AI Robodogs Now at Exploria & Curiosity Cove",
        ctaLink: "https://www.mandai.com/en/ticketing/admission-and-rides/parks-selection.html",
        dateLabels: ["18 Apr – 17 May 2026"],
      },
      {
        title: "Save Our Songbirds",
        ctaLink: "https://www.mandai.com/en/discover-mandai/events.html",
        dateLabels: ["2 – 31 May 2026"],
      },
      {
        title: "PLUME Cocktail Masterclass at Crimson",
        ctaLink: "https://forms.gle/d4oNGWJMGXyZpc518",
        dateLabels: ["20 Jun & 4 Jul 2026"],
      },
      {
        title: "Leopard Keeper Talk",
        ctaLink: "https://www.mandai.com/en/discover-mandai/events.html",
        dateLabels: ["3 May 2026"],
      },
      {
        title: "Songbird Discovery Booth",
        ctaLink: "https://www.mandai.com/en/discover-mandai/events.html",
        dateLabels: ["2 – 3 & 9 – 10 May 2026"],
      },
    ];
    valid.forEach((card) => {
      it(`accepts ${card.title}`, () => {
        expect(isLikelyMandaiEvent(card).ok).toBe(true);
      });
    });
  });
});
