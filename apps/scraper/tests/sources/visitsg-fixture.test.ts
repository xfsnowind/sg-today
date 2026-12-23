/**
 * VisitSG (STB) golden-fixture tests (Improvement Roadmap I7).
 *
 * The STB page embeds event cards as inline JSON inside `<script>` blocks;
 * `extractCards` walks the decoded HTML for every `"cardTitle_t":` marker
 * and parses the surrounding JSON object. `isVisitSgFree` then folds in
 * three signals — pill category, prose, and a negative price short-circuit
 * — to decide is_free.
 *
 * Edge cases captured:
 *   - listing-embedded-cards: 4 cards covering
 *       * "Free Programmes" pill → free (the CMS's official marker)
 *       * "Tickets from S\$25" → paid (price-text negative short-circuit)
 *       * "complimentary" + "no tickets required" → free (text-only path)
 *       * "Free shipping ... $80 ticket" decoy → paid (price negative
 *         short-circuit wins over a misleading "free" keyword)
 *   - detail-esplanade-jsonld: standalone Esplanade detail page that the
 *     `enrichFromVenueJsonLd` lift consumes. extractEventJsonLd must
 *     surface the real 7:30pm startDate + S\$45 offer.
 */
import { describe, it, expect, vi } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({ upsertEvents: vi.fn() }));

import { extractCards, isVisitSgFree, toSourceId } from "../../src/sources/stb.js";
import { extractEventJsonLd } from "../../src/lib/jsonld/jsonld-extractor.js";

describe("visitsg golden fixtures", () => {
  it("extractCards pulls all 4 inline JSON cards from the embedded blob", () => {
    const html = loadFixture("visitsg", "listing-embedded-cards-2026-06-21.html");
    const cards = extractCards(html);

    expect(cards).toHaveLength(4);
    const titles = cards.map((c) => c.cardTitle_t).sort();
    expect(titles).toEqual([
      "Bayfront Light Display",
      "Free Shipping Promo Storefront",
      "Heritage Open House",
      "Singapore Food Festival",
    ]);
  });

  it("isVisitSgFree returns true on the 'Free Programmes' pill (CMS marker)", () => {
    const html = loadFixture("visitsg", "listing-embedded-cards-2026-06-21.html");
    const cards = extractCards(html);
    const heritage = cards.find((c) => c.cardTitle_t === "Heritage Open House")!;
    expect(isVisitSgFree(heritage)).toBe(true);
  });

  it("isVisitSgFree returns false when prose carries 'S$25' (price short-circuit)", () => {
    const html = loadFixture("visitsg", "listing-embedded-cards-2026-06-21.html");
    const cards = extractCards(html);
    const food = cards.find((c) => c.cardTitle_t === "Singapore Food Festival")!;
    expect(isVisitSgFree(food)).toBe(false);
  });

  it("isVisitSgFree returns true on 'complimentary / no tickets required' prose", () => {
    const html = loadFixture("visitsg", "listing-embedded-cards-2026-06-21.html");
    const cards = extractCards(html);
    const light = cards.find((c) => c.cardTitle_t === "Bayfront Light Display")!;
    expect(isVisitSgFree(light)).toBe(true);
  });

  it("isVisitSgFree returns false on 'Free shipping with $80 ticket' decoy", () => {
    const html = loadFixture("visitsg", "listing-embedded-cards-2026-06-21.html");
    const cards = extractCards(html);
    const decoy = cards.find((c) => c.cardTitle_t === "Free Shipping Promo Storefront")!;
    // The phrase "Free shipping" + "$80 ticket" used to incorrectly flip
    // is_free=true. The PRICE_TEXT_RE negative short-circuit must win.
    expect(isVisitSgFree(decoy)).toBe(false);
  });

  it("toSourceId slugifies the ctaUrl deterministically", () => {
    expect(toSourceId("https://www.visitsingapore.com/see-do-singapore/heritage-open-house/")).toBe(
      "see-do-singapore-heritage-open-house",
    );
  });

  it("lifts the Esplanade venue JSON-LD Event (used by enrichFromVenueJsonLd)", () => {
    const html = loadFixture("visitsg", "detail-esplanade-jsonld-2026-06-21.html");
    const ev = extractEventJsonLd(html);
    expect(ev).not.toBeNull();
    expect(ev!.name).toBe("An Evening of Chamber Music");
    expect(ev!.startDate).toBe("2026-09-14T19:30:00+08:00");
    expect(ev!.endDate).toBe("2026-09-14T21:00:00+08:00");
  });
});
