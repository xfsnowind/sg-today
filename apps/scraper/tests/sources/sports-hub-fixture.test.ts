/**
 * Sports Hub (Kallang) golden-fixture tests (Improvement Roadmap I7).
 *
 * Two parsers of a detail page, on its markup before the site was rebuilt:
 *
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
import { describe, it, expect } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";
import { extractKallangJsonLdInstant } from "../../src/lib/handlers/sportshub.js";
import { extractKallangPrice } from "../../src/lib/handlers/sportshub-price.js";

describe("sportshub golden fixtures", () => {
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
