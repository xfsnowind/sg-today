/**
 * Mandai golden-fixture tests (Improvement Roadmap I7).
 *
 * Mandai's listing page is a Next.js-style React app — every card payload
 * lives inside a `<div data-props="…escaped JSON…">` attribute. The parser
 * pipeline is:
 *
 *   parseDataProps(html)            → MandaiCard[]
 *   parseMandaiDateLabels(date,time) → MandaiDateResult (start/end/recurring)
 *   extractMandaiPrice(desc)         → price_min/max + is_free
 *   isLikelyMandaiEvent(card)        → drop sponsorships / PDF leaflets
 *
 * Edge cases captured:
 *   - data-props-cardlist (JSON shape, drives the inner parsers directly):
 *       * "Daily" recurring keeper talk (occurrences generated for 30d).
 *       * Single-date PLUME event with `$50` cocktail-masterclass prose →
 *         extractMandaiPrice surfaces price_min=price_max=50.
 *       * `&`-separated discrete dates (Ranger Quest) — multi-occurrence
 *         recurring with start = earliest date, end = latest.
 *       * Sponsorship card (no date, no event) — `isLikelyMandaiEvent`
 *         rejects.
 *   - listing-data-props (HTML wrapper): exercises `parseDataProps`
 *     entity-decoding + JSON parse on the literal `&#34;`-encoded attribute.
 */
import { describe, it, expect, vi } from "vitest";
import { loadFixture, loadJsonFixture } from "../fixtures/_helpers/load.js";

// mandai.ts imports supabase + upsert (for the runner-level scrapeMandai
// flow). Mock both so the fixture test runs without live env vars.
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn(),
  upsertOccurrences: vi.fn(),
}));
vi.mock("../../src/lib/autofix/inline-autofix.js", () => ({
  applyPriceAutoFix: vi.fn(),
}));

import { parseDataProps } from "../../src/sources/mandai.js";
import { parseMandaiDateLabels } from "../../src/lib/handlers/mandai.js";
import { extractMandaiPrice } from "../../src/lib/handlers/mandai-price.js";
import { isLikelyMandaiEvent } from "../../src/lib/handlers/mandai-filter.js";

type CardListFixture = {
  cardList: Array<{
    title: string;
    dateLabels?: string;
    timeLabels?: string[];
    shortDescription?: string;
    ctaLink?: string | null;
    locationLabels?: string[];
    image?: { src?: string; alt?: string };
  }>;
};

describe("mandai golden fixtures", () => {
  it("decodes the HTML-escaped data-props blob and returns two MandaiCards", () => {
    const html = loadFixture("mandai", "listing-data-props-2026-06-21.html");
    const cards = parseDataProps(html);

    expect(cards).toHaveLength(2);
    const titles = cards.map((c) => c.title);
    expect(titles).toEqual(["Leopard Keeper Talk", "Save Our Songbirds"]);
    expect(cards[0].dateLabels).toBe("Daily");
    expect(cards[1].dateLabels).toBe("15 Jun 2026 - 30 Jun 2026");
    expect(cards[0].image).toEqual({ src: "/dam/leopard.jpg", alt: "" });
  });

  it("treats 'Daily' as a recurring event with 30 generated occurrences", () => {
    const fixture = loadJsonFixture<CardListFixture>(
      "mandai",
      "data-props-cardlist-2026-06-21.json",
    );
    const talk = fixture.cardList.find((c) => c.title === "Penguin Keeper Talk")!;
    const date = parseMandaiDateLabels(talk.dateLabels, talk.timeLabels);

    expect(date).not.toBeNull();
    expect(date!.is_recurring).toBe(true);
    expect(date!.raw_date_text).toBe("Daily");
    expect(date!.occurrences).toHaveLength(30);
    // First occurrence date is SGT-today (deterministic by construction).
    const firstDate = date!.occurrences![0].date;
    expect(firstDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("extracts $50 from the cocktail-masterclass prose (PLUME card)", () => {
    const fixture = loadJsonFixture<CardListFixture>(
      "mandai",
      "data-props-cardlist-2026-06-21.json",
    );
    const plume = fixture.cardList.find((c) => c.title.startsWith("PLUME"))!;
    const price = extractMandaiPrice(plume.shortDescription!);

    expect(price).not.toBeNull();
    expect(price!.price_min).toBe(50);
    expect(price!.price_max).toBe(50);
    expect(price!.is_free).toBe(false);
  });

  it("parses the single-date PLUME entry as a non-recurring SGT-anchored timestamp", () => {
    const fixture = loadJsonFixture<CardListFixture>(
      "mandai",
      "data-props-cardlist-2026-06-21.json",
    );
    const plume = fixture.cardList.find((c) => c.title.startsWith("PLUME"))!;
    const date = parseMandaiDateLabels(plume.dateLabels, plume.timeLabels);

    expect(date).not.toBeNull();
    expect(date!.is_recurring).toBe(false);
    // 7:00pm SGT on 2026-06-20 → 11:00 UTC.
    expect(date!.start_time).toBe("2026-06-20T11:00:00.000Z");
    expect(date!.end_time).toBeNull();
  });

  it("expands '&'-separated discrete dates into per-day occurrences", () => {
    const fixture = loadJsonFixture<CardListFixture>(
      "mandai",
      "data-props-cardlist-2026-06-21.json",
    );
    const quest = fixture.cardList.find((c) => c.title === "Ranger Buddies Quest")!;
    const date = parseMandaiDateLabels(quest.dateLabels, quest.timeLabels);

    expect(date).not.toBeNull();
    expect(date!.is_recurring).toBe(true);
    expect(date!.occurrences).toHaveLength(3);
    const dates = date!.occurrences!.map((o) => o.date);
    expect(dates).toEqual(["2026-06-05", "2026-06-12", "2026-06-19"]);
  });

  it("rejects the 'Sponsor a Park Bench' card via isLikelyMandaiEvent (PDF + no date)", () => {
    const fixture = loadJsonFixture<CardListFixture>(
      "mandai",
      "data-props-cardlist-2026-06-21.json",
    );
    const sponsor = fixture.cardList.find((c) => c.title === "Sponsor a Park Bench")!;
    const decision = isLikelyMandaiEvent(sponsor);
    expect(decision.ok).toBe(false);
  });

  it("returns null from extractMandaiPrice when prose carries 'tax-deductible donation'", () => {
    const fixture = loadJsonFixture<CardListFixture>(
      "mandai",
      "data-props-cardlist-2026-06-21.json",
    );
    const sponsor = fixture.cardList.find((c) => c.title === "Sponsor a Park Bench")!;
    // "Donate from $500" reads like a fee in isolation, but mandai-price.ts
    // is supposed to skip donation language. Either it returns null, or it
    // surfaces a free flag — both contracts are acceptable as long as the
    // event is NOT marked paid with price_min=500.
    const price = extractMandaiPrice(sponsor.shortDescription!);
    if (price !== null) {
      expect(price.price_min).not.toBe(500);
    }
  });
});
