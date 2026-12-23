/**
 * Cross-page on-sale bleed guard (#61 Task 2) — the highest-risk defect in
 * this issue, because it writes WRONG data confidently rather than leaving a
 * field empty.
 *
 * 🚨 MEASURED on the 8 captured fixtures: LANY's release prose
 * ("Mastercard Presale starts 25 March (Wed), 12pm…") appears on 8 of 8
 * pages — including a Pokémon fun run, a pickleball series and the Anirudh
 * tour, none of which carry a ticket ladder of their own. A naive extractor
 * stamps LANY's release times onto every one of them, and every test plus the
 * whole digest stays green, because the field HAS a value.
 *
 * WHY THE CUT IS AT THE HTML LEVEL AND NOT THE TEXT LEVEL. An earlier design
 * cut on text markers (`You may also like`, `Related Events`, …). Those
 * markers match ZERO of the live pages, so that function was an identity
 * function and its tests passed only because the assertions were written
 * against the same non-existent markers. The bleed prose is preceded directly
 * by each page's own copy with no stable delimiter. The container hierarchy is
 * the only thing that separates them:
 *
 *   div.cardcarousel                <- exactly 1 per page, wraps all cards
 *     div.cmp-carousel
 *       div.swiper-slide  xN
 *         div.cardcontentfragment   <- another event's content fragment
 *
 * Verified by execution over all 8 fixtures: 10 360 bytes removed from each,
 * bleed gone from 8/8, and own-tier `Start:` counts unchanged —
 * BTS 8→8, The Weeknd 10→10, Bruno Mars 4→4, Jay Chou 4→4, BIGBANG 8→8,
 * and 0→0 on the three genuinely ticket-less pages. Not one real tier lost.
 */
import { describe, it, expect } from "vitest";
import { detailToText, dropPromoCarousels } from "../../src/lib/handlers/kallang-detail.js";
import { loadFixture } from "../fixtures/_helpers/load.js";

const fx = (name: string) => loadFixture("kallang", name);
const POKEMON = fx("pokemon-detail.html");
const BTS = fx("bts-detail.html");
const WEEKND = fx("weeknd-detail.html");
const PICKLEBALL = fx("pickleball-detail.html");

const clean = (html: string) => detailToText(dropPromoCarousels(html));
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe("dropPromoCarousels — cross-page bleed guard", () => {
  it("drops another event's release prose from an unrelated page", () => {
    const text = clean(POKEMON);
    expect(text).not.toContain("Mastercard Presale starts");
    expect(text).not.toContain("Live Nation presale");
  });

  it("leaves a genuinely ticket-less page with zero release markers", () => {
    // A fun run has no ladder. After the cut it must have NO release wording
    // at all — not "some other event's".
    expect(count(clean(POKEMON), /Start:/g)).toBe(0);
    expect(count(clean(PICKLEBALL), /Start:/g)).toBe(0);
  });

  it("keeps the page's own release ladder intact", () => {
    // 🚨 The cut must not be so eager that it eats the real thing.
    const own = clean(BTS);
    expect(own).not.toContain("Mastercard Presale starts");
    expect(count(own, /Start:/g)).toBe(8);
  });

  it("keeps every tier on the page with the most of them", () => {
    const own = clean(WEEKND);
    expect(own).not.toContain("Mastercard Presale starts");
    expect(count(own, /Start:/g)).toBe(10);
  });

  // 🚨 Anti-dead-code guard. The predecessor was an identity function for
  // exactly this reason: its markers stopped matching and every assertion
  // still passed, because "no marker found" and "nothing to cut" are
  // indistinguishable when you only assert on the OUTPUT. thekallang was
  // rebuilt onto AEM once already — every selector changed at once while the
  // old URLs kept answering 200 for 60 days. So assert the cut FIRED.
  it("actually removes a carousel container from every fixture", () => {
    const fixtures = {
      pokemon: POKEMON,
      bts: BTS,
      weeknd: WEEKND,
      pickleball: PICKLEBALL,
    };
    for (const [name, html] of Object.entries(fixtures)) {
      expect(html, `${name}: fixture must contain a promo carousel`).toMatch(
        /class="[^"]*\bcardcarousel\b/,
      );
      const cut = dropPromoCarousels(html);
      expect(cut.length, `${name}: cut must remove bytes`).toBeLessThan(html.length);
      // And it must remove the WHOLE container, not stop at the first inner
      // </div> — a non-greedy match would leave most of the carousel behind.
      expect(cut, `${name}: no carousel may survive`).not.toMatch(/\bcardcarousel\b/);
    }
  });

  it("is a no-op on markup with no carousel, rather than eating the page", () => {
    const html = `<div class="tkg-detail"><p>General Sale Start: 5 Jun 2026 : 12PM</p></div>`;
    expect(dropPromoCarousels(html)).toBe(html);
  });

  it("returns an empty string for empty input", () => {
    expect(dropPromoCarousels("")).toBe("");
  });
});
