/**
 * Sports Hub (Kallang) golden-fixture tests (Improvement Roadmap I7).
 *
 * Three parsers cover the SportsHub pipeline:
 *
 *   - `parseEventCards` (sources/sports-hub.ts)             — listing HTML →
 *     EventInsert[]. The card-level parser surfaces start_time as a
 *     date-only UTC midnight ISO; SGT time enrichment happens later in
 *     `scrapeSportsHub` via the detail-page lift.
 *   - `extractKallangJsonLdInstant` (lib/handlers/sportshub.ts)
 *                                                            — detail-page
 *     JSON-LD lift. Returns null on placeholder ISOs (`0001-01-01`,
 *     year >= 2099, far-future SGT midnight) — see `looksLikePlaceholderInstant`.
 *   - `extractKallangPrice` (lib/handlers/sportshub-price.ts)
 *                                                            — labelled-prose
 *     price with fee-context noise filter (skips "non-refundable fee of S$10"
 *     credit-card lines).
 *
 * Edge cases captured:
 *   - listing-multi-card: 3 cards covering single-time, multi-day range,
 *     and time-range. Pins title + slug + raw_date_text.
 *   - detail-jsonld-real-time: proper 8pm startDate is lifted; the
 *     labelled-price "S$88 - S$288" parses while the credit-card
 *     "non-refundable fee of S$10" line is correctly ignored.
 *   - detail-jsonld-t-plus-one-trap: the audit's documented
 *     `T00:00:00+08:00` SGT-midnight shape used to produce a `T16:00:00.000Z`
 *     UTC row under naive `new Date(...)` arithmetic. After the Luxon
 *     migration (commit b52b8e1a) the ISO survives lift-through unchanged —
 *     no T+1 shift, no UTC reinterpretation. The test pins this contract
 *     so a future regression at the JSON-LD lifter or scraper-side
 *     enrichment fails loud.
 */
import { describe, it, expect, vi } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn(),
  upsertOccurrences: vi.fn(),
}));

import { parseEventCards } from "../../src/sources/sports-hub.js";
import { extractKallangJsonLdInstant } from "../../src/lib/handlers/sportshub.js";
import { extractKallangPrice } from "../../src/lib/handlers/sportshub-price.js";

describe("sportshub golden fixtures", () => {
  it("parses 3 listing cards with title + slug + raw date prose", () => {
    const html = loadFixture("sportshub", "listing-multi-card-2026-06-21.html");
    const cards = parseEventCards(html);

    // All 3 cards have parseable date prose ("Fri, 12 Jun 2026, 8:00pm" etc.).
    expect(cards).toHaveLength(3);
    const titles = cards.map((c) => c.title).sort();
    expect(titles).toEqual(["Futsal Finals 2026", "Major Concert Night", "Sports Day Out"]);

    const concert = cards.find((c) => c.title === "Major Concert Night")!;
    expect(concert.source).toBe("sportshub");
    expect(concert.source_id).toBe("major-concert-night");
    expect(concert.raw_date_text).toBe("12 Jun 2026");
    // Card-level parser surfaces date-only UTC midnight; time enrichment
    // (8:00pm SGT → 12:00 UTC) is the detail-page lifter's responsibility.
    expect(concert.start_time).toBe("2026-06-12T00:00:00.000Z");
    expect(concert.image_url).toContain("concert.jpg");

    const futsal = cards.find((c) => c.title === "Futsal Finals 2026")!;
    expect(futsal.raw_date_text).toBe("13 Jun 2026 - 14 Jun 2026");
    expect(futsal.start_time).toBe("2026-06-13T00:00:00.000Z");
    expect(futsal.end_time).toBe("2026-06-14T00:00:00.000Z");

    const sportsDay = cards.find((c) => c.title === "Sports Day Out")!;
    expect(sportsDay.raw_date_text).toBe("21 Jun 2026");
    expect(sportsDay.end_time).toBeNull();
  });

  it("lifts a real JSON-LD startDate from the concert detail page", () => {
    const html = loadFixture("sportshub", "detail-jsonld-real-time-2026-06-21.html");
    const instant = extractKallangJsonLdInstant(html);
    expect(instant).not.toBeNull();
    expect(instant!.start).toBe("2026-06-12T20:00:00+08:00");
    expect(instant!.end).toBe("2026-06-12T23:00:00+08:00");
  });

  it("extracts the S$88-S$288 price and IGNORES the S$10 credit-card fee noise", () => {
    const html = loadFixture("sportshub", "detail-jsonld-real-time-2026-06-21.html");
    const price = extractKallangPrice(html);
    expect(price).not.toBeNull();
    expect(price!.min).toBe(88);
    expect(price!.max).toBe(288);
    expect(price!.currency).toBe("SGD");
  });

  it("preserves the SGT-midnight startDate verbatim — no T+1 / UTC shift", () => {
    const html = loadFixture("sportshub", "detail-jsonld-t-plus-one-trap-2026-06-21.html");
    const instant = extractKallangJsonLdInstant(html);
    // Post-Luxon-migration: the lifter returns the ISO unchanged. The
    // contract here is "no arithmetic on the string" — the SGT midnight
    // stays an SGT midnight in the output and is NOT re-encoded as a
    // UTC-16:00 instant. A regression here resurrects the audited T+1 bug.
    expect(instant).not.toBeNull();
    expect(instant!.start).toBe("2026-06-21T00:00:00+08:00");
  });

  it("returns null when detail prose carries no labelled price", () => {
    const html = loadFixture("sportshub", "detail-jsonld-t-plus-one-trap-2026-06-21.html");
    // "Free admission. No registration required." is NOT labelled as a
    // price line — the extractor correctly returns null. (Free-admission
    // detection is upstream of this extractor.)
    expect(extractKallangPrice(html)).toBeNull();
  });
});
