/**
 * The `tech` category.
 *
 * Keywords were tuned against 1,459 live events (2026-08-17): the final list
 * tags 91 (6.2%). Three false-positive classes were found and fixed during
 * tuning, and each has a regression test below — they are the reason the list
 * is split into "strong" (title+description) and title-only tiers:
 *
 *   - bare `code` matched `小书迷读书会 | Read Chinese` reading clubs and a
 *     `DIY Club` via their DESCRIPTIONS
 *   - bare `cloud` matched `Cloud Forest featuring Jurassic World` (gbtb) and
 *     an Esplanade dance show
 *   - bare `digital` matched `Digital Light Canvas by teamLab` and
 *     `Introduction to Digital Art Workshop` — art, not tech
 *
 * `startup` was dropped entirely: it pulled in pure business-networking and
 * investor-pitch events.
 */
import { describe, it, expect } from "vitest";
import { categorizeEvent } from "../../src/lib/category/categorize.js";

describe("categorizeEvent — tech", () => {
  it("tags unambiguous tech topics", () => {
    const cases: [string, string | null][] = [
      ["Python User Group Singapore Meet-up", null],
      ["AI Engineering Summit | Singapore | 2026", null],
      ["AWS Community Day Singapore 2026", null],
      ["Build with Gemini Hackathon 2026", null],
      ["Introduction to Data Engineering on Google Cloud", null],
      ["Robotics & Coding Starter Session", null],
      ["Artificial Intelligence 101 Series: AI for Everyday Life", null],
      ["Make Inclusive Tech Sunday @ Punggol Library", null],
      ["OWASP Singapore Chapter August Meetup", "A cybersecurity community meetup."],
    ];
    for (const [title, desc] of cases) {
      expect(
        categorizeEvent({ title, description: desc, isFree: false, source: "meetup" }).categories,
        title,
      ).toContain("tech");
    }
  });

  // The point of the multi-value design: a coding workshop is genuinely both,
  // so the Workshops tab keeps its content when Tech is introduced. 78 of the
  // 91 measured tech events are currently tagged `workshops`.
  it("ADDS tech alongside workshops rather than replacing it", () => {
    const cats = categorizeEvent({
      title: "Bishan YN x Project Byters: Python Coding Workshop for aged 9 - 16",
      isFree: true,
      source: "onepa",
      priceMin: 0,
      priceMax: 0,
    }).categories;
    expect(cats).toContain("tech");
    expect(cats).toContain("workshops");
  });

  it("does not tag art events that merely say 'digital'", () => {
    expect(
      categorizeEvent({ title: "Digital Light Canvas by teamLab", isFree: false, source: "sistic" })
        .categories,
    ).not.toContain("tech");
    expect(
      categorizeEvent({
        title: "Introduction to Digital Art Workshop",
        isFree: false,
        source: "sistic",
      }).categories,
    ).not.toContain("tech");
  });

  it("does not tag a nature attraction named 'Cloud Forest'", () => {
    expect(
      categorizeEvent({
        title: "Cloud Forest featuring Jurassic World: The Experience",
        isFree: false,
        source: "gbtb",
      }).categories,
    ).not.toContain("tech");
  });

  // `code`/`ai` in a DESCRIPTION is noise (dress code, QR code, incidental
  // prose), so the generic tokens are title-only.
  it("does not tag a reading club whose description happens to contain 'code'", () => {
    expect(
      categorizeEvent({
        title: "小书迷读书会@裕廊图书馆 | Read Chinese",
        description: "Please observe the library dress code. Scan the QR code to register.",
        isFree: true,
        source: "nlb",
        priceMin: 0,
        priceMax: 0,
      }).categories,
    ).not.toContain("tech");
  });

  it("does not tag business-networking events (startup was deliberately dropped)", () => {
    for (const title of [
      "Business Networking & Startup Pitch Night in Singapore",
      "GLOBAL STARTUPS CLUB l STARTUP NETWORKING SINGAPORE 2026",
      "Investor Connect: Pitch & Deal Flow Night in Singapore",
    ]) {
      expect(
        categorizeEvent({ title, isFree: false, source: "eventbrite" }).categories,
        title,
      ).not.toContain("tech");
    }
  });

  // Word boundaries: "ai" must not fire inside a longer word.
  it("respects word boundaries on short tokens", () => {
    for (const title of [
      "Thai Cooking Class",
      "Hair & Beauty Workshop",
      "Chair Yoga for Seniors",
    ]) {
      expect(
        categorizeEvent({ title, isFree: false, source: "onepa" }).categories,
        title,
      ).not.toContain("tech");
    }
  });
});
