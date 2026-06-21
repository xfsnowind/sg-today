import { describe, it, expect } from "vitest";
import {
  FEE_CONTEXT_RE,
  FREE_ADMISSION_RE,
  extractJsonLdOffers,
  hasFeeContextBefore,
} from "../../../src/lib/handlers/_price-base.js";

/**
 * Shared price-base module — contract test.
 *
 * Both the scraper handlers (sportshub-price / mandai-price / esplanade-price)
 * and the audit verifier (`apps/scraper/scripts/audit-prices.ts`) MUST import
 * these regexes / helpers from this module to keep scraper-side extraction
 * and audit-side verification in lock-step. See roadmap I3 + I5
 * (`docs/audits/event/2026-06-21-improvement-roadmap.md`).
 */
describe("FEE_CONTEXT_RE", () => {
  // Each test resets `lastIndex` because the source uses a global flag in
  // some call sites; tests prefer fresh regex evaluation per `.test()`.
  it.each([
    ["non-refundable", "non-refundable fee of S$10 per item applies"],
    ["non refundable", "non refundable deposit required"],
    ["booking fee", "booking fee of $5 charged"],
    ["service fee", "plus a service fee of $3"],
    ["service charge", "10% service charge"],
    ["admin fee", "admin fee $5"],
    ["administration fee", "administration fee $5"],
    ["processing fee", "processing fee $5"],
    ["handling fee", "handling fee $5"],
    ["cancellation fee", "cancellation fee $20"],
    ["fee of", "fee of $10"],
    ["deposit", "deposit of $20 required"],
    ["voucher", "Get a $10 voucher when you spend"],
    ["spend $", "when you spend $50 at participating outlets"],
    ["minimum spend", "minimum spend of $50"],
    ["opening special", "Enjoy opening special tickets from $50"],
  ])("matches fee-context phrase: %s", (_label, text) => {
    expect(FEE_CONTEXT_RE.test(text)).toBe(true);
  });

  it.each([
    ["Price: $5", "Price: $5"],
    ["Admission: $10", "Admission: $10"],
    ["Tickets from $8", "Tickets from $8"],
    ["From $20", "From $20"],
    ["plain event blurb with no fee words", "Welcome to our event, see you there"],
  ])("does NOT match plain price phrase: %s", (_label, text) => {
    expect(FEE_CONTEXT_RE.test(text)).toBe(false);
  });
});

describe("FREE_ADMISSION_RE", () => {
  it.each([
    ["free admission", "Free admission for all ages"],
    ["free entry", "Free entry, all welcome"],
    ["complimentary entry", "Complimentary entry to members"],
    ["complimentary admission", "Complimentary admission to the gallery"],
    ["no charge", "Enjoy the show at no charge"],
    ["no ticket required", "No ticket required to attend"],
    ["FOC", "Entry is FOC for residents"],
  ])("matches free-admission phrase: %s", (_label, text) => {
    expect(FREE_ADMISSION_RE.test(text)).toBe(true);
  });

  it.each([
    ["feel free", "feel free to drop by"],
    ["free shipping", "free shipping on orders over $50"],
    ["free membership sign up", "free membership sign up online"],
    ["stress-free", "Have a stress-free afternoon"],
    ["Free Programmes (nav)", "Free Programmes Concerts Festivals About"],
  ])("does NOT match incidental 'free' phrase: %s", (_label, text) => {
    expect(FREE_ADMISSION_RE.test(text)).toBe(false);
  });
});

describe("hasFeeContextBefore", () => {
  it("returns true when fee context appears in the 40-char window before the match", () => {
    const text = "A non-refundable fee of S$10 per item applies";
    const idx = text.indexOf("S$10");
    expect(hasFeeContextBefore(text, idx)).toBe(true);
  });

  it("returns false when fee context does not appear in the window", () => {
    const text = "Price S$50 - S$120 available";
    const idx = text.indexOf("S$50");
    expect(hasFeeContextBefore(text, idx)).toBe(false);
  });

  it("respects sentence-boundary so that prior-sentence fee mention does not contaminate next-sentence price", () => {
    // "A service fee of S$5 may apply." ENDS the sentence. The 40-char window
    // before "S$50" walks into the previous sentence; the helper must stop at
    // ". " and consider only the current-sentence prefix.
    const text = "A service fee of S$5 may apply. Price S$50";
    const idx = text.indexOf("S$50");
    expect(hasFeeContextBefore(text, idx)).toBe(false);
  });
});

describe("extractJsonLdOffers", () => {
  it("parses a single Event.offers.price (string number) as min==max", () => {
    const html = `
      <script type="application/ld+json">
        {"@context":"https://schema.org","@type":"Event","name":"Show",
         "offers":{"@type":"Offer","price":"50","priceCurrency":"SGD"}}
      </script>
    `;
    expect(extractJsonLdOffers(html)).toEqual({
      min: 50,
      max: 50,
      currency: "SGD",
      isFree: false,
    });
  });

  it("parses Event.offers.price=0 as isFree:true", () => {
    const html = `
      <script type="application/ld+json">
        {"@type":"Event","offers":{"@type":"Offer","price":"0","priceCurrency":"SGD"}}
      </script>
    `;
    expect(extractJsonLdOffers(html)).toEqual({
      min: 0,
      max: 0,
      currency: "SGD",
      isFree: true,
    });
  });

  it("parses AggregateOffer.lowPrice / highPrice", () => {
    const html = `
      <script type="application/ld+json">
        {"@type":"Event","offers":{"@type":"AggregateOffer",
         "lowPrice":"15","highPrice":"75","priceCurrency":"SGD"}}
      </script>
    `;
    expect(extractJsonLdOffers(html)).toEqual({
      min: 15,
      max: 75,
      currency: "SGD",
      isFree: false,
    });
  });

  it("supports an array of offers", () => {
    const html = `
      <script type="application/ld+json">
        {"@type":"Event","offers":[
          {"@type":"Offer","price":"20","priceCurrency":"SGD"},
          {"@type":"Offer","price":"80","priceCurrency":"SGD"}
        ]}
      </script>
    `;
    const got = extractJsonLdOffers(html);
    expect(got?.min).toBe(20);
    expect(got?.max).toBe(80);
    expect(got?.currency).toBe("SGD");
    expect(got?.isFree).toBe(false);
  });

  it("recurses into @graph", () => {
    const html = `
      <script type="application/ld+json">
        {"@graph":[
          {"@type":"WebSite"},
          {"@type":"Event","offers":{"price":"42","priceCurrency":"SGD"}}
        ]}
      </script>
    `;
    expect(extractJsonLdOffers(html)?.min).toBe(42);
  });

  it("returns null when no Event with offers is present", () => {
    const html = `
      <script type="application/ld+json">
        {"@type":"WebSite","name":"Acme"}
      </script>
    `;
    expect(extractJsonLdOffers(html)).toBeNull();
  });

  it("tolerates malformed JSON-LD blocks", () => {
    const html = `
      <script type="application/ld+json">{ not json }</script>
      <script type="application/ld+json">
        {"@type":"Event","offers":{"price":"30","priceCurrency":"SGD"}}
      </script>
    `;
    expect(extractJsonLdOffers(html)?.min).toBe(30);
  });
});
