/**
 * Tests for the generic HTML price observer of the audit verifier.
 *
 * Background (2026-06-21 audit re-run, P1a SportsHub investigation):
 *
 * Every thekallang.com.sg event page carries the Stadium's standard
 * boilerplate paragraph:
 *
 *   "For a non-refundable fee of S$10 per item, the Stadium ..."
 *
 * The scraper's `extractKallangPrice` (apps/scraper/src/lib/handlers/
 * sportshub-price.ts) already skips that `S$10` via a fee-context
 * filter, so DB rows store the correct tier range (e.g. 178-358 for
 * MAMAMOO).
 *
 * The audit verifier's `observeGenericHtml` did NOT have that
 * filter, so the same page yielded `min=10, max=358` and every
 * sportshub row got flagged DB_WRONG — all 19 plus 1 is_free mismatch
 * in the re-run report. This file fixes the verifier to mirror the
 * scraper's fee-context skip and tightens the free-keyword regex so
 * "free membership sign up" (Guns N' Roses page) no longer flips
 * `isFree=true`.
 */

import { describe, it, expect } from "vitest";
import { HTML_OBSERVERS, observeGenericHtml } from "../../src/lib/audit/price-verify.js";
import { loadFixture } from "../fixtures/_helpers/load.js";

describe("observeGenericHtml — fee-context filter (P1a sportshub fix)", () => {
  it("ignores the Stadium 'non-refundable fee of S$10 per item' boilerplate when Price range is present", () => {
    // Real-world structure from thekallang.com.sg/events/mamamoo-2026-world-tour-singapore:
    //   <div class="detail-block__box-title">Price</div>
    //   <div class="detail-block__box-text">S$178- S$358</div>
    //   ... later in body ...
    //   "non-refundable fee of S$10 per item"
    const html = `
      <div>
        <div>Price</div>
        <div>S$178 - S$358</div>
        <p>For a non-refundable fee of S$10 per item, the Stadium accepts items at the deposit counter.</p>
      </div>
    `;
    const result = observeGenericHtml(html);
    expect(result).not.toBeNull();
    expect(result?.priceMin).toBe(178);
    expect(result?.priceMax).toBe(358);
  });

  it("ignores '$8 booking fee' / '$10 booking fee' explanatory list when ticket Price range is present", () => {
    // From the EXO PLANET / F-FOREVER pages:
    //   "$10 booking fee per ticket for tickets $301 and above;
    //    $8 booking fee per ticket for tickets between $101 and $300;
    //    $6 booking fee per ticket for tickets priced between $1 and $100"
    const html = `
      <div>Price S$248 - S$388 View Pricing</div>
      <ul>
        <li>$10 booking fee per ticket for tickets $301 and above</li>
        <li>$8 booking fee per ticket for tickets between $101 and $300</li>
        <li>$6 booking fee per ticket for tickets priced between $1 and $100</li>
      </ul>
    `;
    const result = observeGenericHtml(html);
    expect(result?.priceMin).toBe(248);
    expect(result?.priceMax).toBe(388);
  });

  it("strips deposit/service-fee context but keeps the genuine Price range when both are present", () => {
    const html = `
      <p>A service fee of S$5 may apply.</p>
      <div>Price S$50 - S$90</div>
      <p>Deposit S$20 required at counter.</p>
    `;
    const result = observeGenericHtml(html);
    expect(result?.priceMin).toBe(50);
    expect(result?.priceMax).toBe(90);
  });

  it("returns the Price range even when the page also lists per-tier CAT prices that match it", () => {
    // Reflects the Xinyao detail page: panel "S$50 - S$90" plus a
    // CAT 1/2/3 table with S$90 / S$70 / S$50 individually.
    const html = `
      <div>Price S$50 - S$90 View Pricing</div>
      <table>
        <tr><td>CAT 1</td><td>S$90</td></tr>
        <tr><td>CAT 2</td><td>S$70</td></tr>
        <tr><td>CAT 3</td><td>S$50</td></tr>
      </table>
      <p>For a non-refundable fee of S$10 per item ...</p>
    `;
    const result = observeGenericHtml(html);
    expect(result?.priceMin).toBe(50);
    expect(result?.priceMax).toBe(90);
  });
});

describe("observeGenericHtml — free-keyword tightening (P1a Guns N' Roses fix)", () => {
  it("does NOT flag 'free membership sign up' as a free event", () => {
    // Guns N' Roses page body: "visit www.livenation.sg for free membership
    // sign up and pre-sale access." The 2026-06-21 audit re-run flipped this
    // event to isFree=true purely on the bare word "free". The DB correctly
    // has is_free=false (paid concert, tickets just not on sale yet).
    const html = `
      <html><body>
        <div>Price</div>
        <p>Visit www.livenation.sg for free membership sign up and pre-sale access.</p>
      </body></html>
    `;
    const result = observeGenericHtml(html);
    expect(result?.isFree).not.toBe(true);
  });

  it("does NOT flag 'free shipping' as a free event", () => {
    const html = `<html><body><p>Free shipping with orders over $50.</p></body></html>`;
    const result = observeGenericHtml(html);
    expect(result?.isFree).not.toBe(true);
  });

  it("does NOT flag 'feel free to ...' as a free event", () => {
    const html = `<html><body><p>Feel free to reach out with questions.</p></body></html>`;
    const result = observeGenericHtml(html);
    expect(result?.isFree).not.toBe(true);
  });

  it("still detects 'Free admission' as a free event", () => {
    const html = `<html><body><p>Free admission. No tickets required.</p></body></html>`;
    const result = observeGenericHtml(html);
    expect(result?.isFree).toBe(true);
  });

  it("still detects 'Complimentary' / 'No charge' / 'FOC' as free", () => {
    expect(observeGenericHtml(`<p>Complimentary entry for all.</p>`)?.isFree).toBe(true);
    expect(observeGenericHtml(`<p>No charge for residents.</p>`)?.isFree).toBe(true);
    expect(observeGenericHtml(`<p>FOC for the first 50 attendees.</p>`)?.isFree).toBe(true);
  });

  it("still detects 'free of charge' as a free event", () => {
    const html = `<p>Open to all, free of charge.</p>`;
    expect(observeGenericHtml(html)?.isFree).toBe(true);
  });

  it.each([
    "Buy a gift card for $50",
    "Pass $20. Minimum spending of $50 at the bar",
    "Minimum order $30 at the bar",
    "Free shipping on orders over $50",
    "Festival pass USD $80",
    "A US$ card is accepted. Pass $20",
    "Win up to S$10000. Pass $20",
    "A prize purse of $500",
    // The STB scraper reads a price in these two (`stb.test.ts`).
    "A prize pool of $500",
    "PLUS$ card accepted. Pass $20",
  ])("reads no price from a page that says: %s", (text) => {
    const result = observeGenericHtml(`<p>${text}</p>`);
    expect(result).toMatchObject({ priceMin: null, priceMax: null, isFree: null });
  });

  it("reads the thousands comma as the scraper does (#593)", () => {
    expect(observeGenericHtml(`<p>Adult: $1,288, Child: $980</p>`)).toMatchObject({
      priceMin: 980,
      priceMax: 1288,
    });
    expect(observeGenericHtml(`<p>Adult: S&#36;20</p>`)).toMatchObject({ priceMin: 20 });
  });
});

// With them, the audit agreed with the wrong price of every sportshub row (#836).
it("does not count the prices of the other events that end a sportshub page", () => {
  const jayChou = loadFixture("sportshub", "detail-price-table-2026-12-25.html");

  const observed = HTML_OBSERVERS.sportshub!(jayChou);

  expect(observed).toMatchObject({ priceMin: 238, priceMax: 398 });
});
