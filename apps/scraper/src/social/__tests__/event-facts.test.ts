import { describe, it, expect } from "vitest";
import { priceFact, isNonSingapore, localizeVenueZh, VENUE_ZH } from "../event-facts.js";

// ─────────────────────────────────────────────────────────────────────────────
// priceFact — a free claim requires BOTH fields to agree.
//
// The defect this closes: a stadium tour arrived with price "Free" and
// is_free false, and a slide printed 免费 on it. Either field alone is
// untrustworthy, so only agreement licenses the claim; anything else
// degrades to "unknown" and the renderer prints 详情见官网.
// ─────────────────────────────────────────────────────────────────────────────
describe("priceFact", () => {
  it("claims free only when both fields agree", () => {
    expect(priceFact({ price: "Free", is_free: true }).kind).toBe("free");
    expect(priceFact({ price: "免费", is_free: true }).kind).toBe("free");
    expect(priceFact({ price: "$0", is_free: true }).kind).toBe("free");
  });

  it("refuses the free claim when price says free but is_free is false", () => {
    const f = priceFact({ price: "Free", is_free: false });
    expect(f.kind).toBe("unknown");
    expect(f.text).toBe("");
  });

  it("refuses the free claim when is_free is true but a price is quoted", () => {
    expect(priceFact({ price: "$188 - $288", is_free: true }).kind).toBe("unknown");
  });

  it("passes a paid price through verbatim", () => {
    const f = priceFact({ price: "$188 - $288", is_free: false });
    expect(f.kind).toBe("paid");
    expect(f.text).toBe("$188 - $288");
  });

  it("treats a missing or blank price as unknown, never as free", () => {
    expect(priceFact({ price: "", is_free: false }).kind).toBe("unknown");
    expect(priceFact({ price: null, is_free: false }).kind).toBe("unknown");
    expect(priceFact({}).kind).toBe("unknown");
  });

  // "TBC" / "See website" are not amounts; quoting them as a price reads as a
  // number that isn't there.
  it("treats a non-numeric placeholder price as unknown", () => {
    expect(priceFact({ price: "TBC", is_free: false }).kind).toBe("unknown");
    expect(priceFact({ price: "See website", is_free: false }).kind).toBe("unknown");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// isNonSingapore — matches on VENUE only, deliberately.
//
// Two SISTIC resale listings for Yokohama and Tokyo shows reached the render
// stage. A title match would be wrong: Japanese and Korean acts playing
// Singapore are the norm for the live-music theme, and matching their names
// or nationalities would drop real events.
// ─────────────────────────────────────────────────────────────────────────────
describe("isNonSingapore", () => {
  it("drops an event whose venue is in another country", () => {
    expect(isNonSingapore({ venue: "Yokohama Arena", title: "Mone Kamishiraishi Live" })).toBe(
      true,
    );
    expect(isNonSingapore({ venue: "Tokyo Dome City Hall", title: "AKIBA BOYZ" })).toBe(true);
    expect(isNonSingapore({ venue: "Kuala Lumpur Convention Centre", title: "Expo" })).toBe(true);
  });

  it("keeps a Singapore show by a foreign act — the title is NOT a signal", () => {
    expect(isNonSingapore({ venue: "Singapore Indoor Stadium", title: "YOASOBI Asia Tour" })).toBe(
      false,
    );
    expect(isNonSingapore({ venue: "Esplanade Concert Hall", title: "Tokyo Ska Paradise" })).toBe(
      false,
    );
    // The trap in full: a Tokyo-named act at a Singapore venue.
    expect(
      isNonSingapore({ venue: "The Star Theatre", title: "Live in Yokohama — Tour Film" }),
    ).toBe(false);
  });

  it("keeps an event with no venue rather than guessing", () => {
    expect(isNonSingapore({ venue: "", title: "Something" })).toBe(false);
    expect(isNonSingapore({ title: "Something" })).toBe(false);
    expect(isNonSingapore({ venue: null })).toBe(false);
  });

  // Two call sites, two shapes. `narrowCandidates` runs on the raw `Event`,
  // where `venue` is the joined `venues` row; anything downstream of
  // `toSelectedEvent` has a flat string. Both must work or the filter silently
  // reads "[object Object]" and never matches.
  it("accepts the joined venue row as well as a flat string", () => {
    expect(isNonSingapore({ venue: { name: "Yokohama Arena" } })).toBe(true);
    expect(isNonSingapore({ venue: { name: "Singapore Indoor Stadium" } })).toBe(false);
    expect(isNonSingapore({ venue: { name: null } })).toBe(false);
    expect(isNonSingapore({ venue: {} })).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// localizeVenueZh — a lookup, because free-hand translation got it wrong three
// times in one run (Geylang East → 后港东 then 加冷东; Pasir Ris → 白沙浮 then
// 白沙; Woodlands → 伍德兰). A fixer's own "correction" was also wrong.
// ─────────────────────────────────────────────────────────────────────────────
describe("localizeVenueZh", () => {
  it("translates the three names that shipped wrong", () => {
    expect(localizeVenueZh("Geylang East Public Library")).toBe("芽笼东公共图书馆");
    expect(localizeVenueZh("Pasir Ris Public Library")).toBe("巴西立公共图书馆");
    expect(localizeVenueZh("Woodlands Regional Library")).toBe("兀兰区域图书馆");
  });

  it("prefers the longer town name when one is a prefix of another", () => {
    // "Geylang" is a prefix of "Geylang East"; the longer match must win or
    // the result reads 芽笼东 as "芽笼 East".
    expect(localizeVenueZh("Geylang East")).toBe("芽笼东");
    expect(localizeVenueZh("Geylang Serai")).toBe("芽笼士乃");
  });

  it("leaves an unknown venue untouched rather than inventing a translation", () => {
    expect(localizeVenueZh("The Projector at Golden Mile")).toBe("The Projector at Golden Mile");
  });

  it("handles a blank venue", () => {
    expect(localizeVenueZh("")).toBe("");
  });

  it("exposes the table so an auditor can check a rendered string against it", () => {
    expect(VENUE_ZH["Pasir Ris"]).toBe("巴西立");
    expect(VENUE_ZH["Geylang East"]).toBe("芽笼东");
  });
});
