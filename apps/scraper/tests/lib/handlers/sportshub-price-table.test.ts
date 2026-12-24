/**
 * Ticket prices from the detail page's category TABLE (#61 follow-up).
 *
 * 🚨 A PURE ADD, not a change to `extractKallangPrice`. That extractor is
 * prose-based ("Price S$248 - S$388", "Tickets from S$50") and carries a
 * 2026-04-29 audit behind it — a fee-context filter that stops the Stadium's
 * "non-refundable fee of S$10" credit-card policy being read as a ticket
 * price. Loosening it to reach a table would put that audited guard at risk
 * for no reason, so the table gets its own reader and the prose reader is not
 * touched (CLAUDE.md: ADD without ceremony, MODIFY needs the four-step audit).
 *
 * WHY IT IS NEEDED. Measured: `extractKallangPrice` returns null on BTS,
 * BIGBANG, Jay Chou, The Weeknd and Anirudh, and 0 of the 10 nearest future
 * sportshub music events has a `price_min` — while the BTS page plainly lists
 * seven categories from S$148 to S$388. The prices are in an HTML table:
 *
 *   <tr><td><p>CAT 2</p></td><td><p>S$288</p></td></tr>
 *
 * which no prose pattern can read. Zero new upstream requests: this is the
 * same html already fetched for date enrichment.
 */
import { describe, it, expect } from "vitest";
import {
  extractKallangPriceTable,
  namesTicketPrices,
} from "../../../src/lib/handlers/sportshub-price-table.js";
import { loadFixture } from "../../fixtures/_helpers/load.js";

const fx = (name: string) => loadFixture("kallang", `${name}-detail.html`);

describe("extractKallangPriceTable", () => {
  it("reads the full category range from the BTS page", () => {
    // VIP 388 down to CAT 6 148 — seven rows.
    expect(extractKallangPriceTable(fx("bts"))).toEqual({ min: 148, max: 388, currency: "SGD" });
  });

  it("handles named tiers, not just CAT N (BIGBANG)", () => {
    // "BIGBANG VIP ULTIMATE (Standing) S$498" — the label is free text, so the
    // reader anchors on the PRICE cell, never on a label pattern.
    expect(extractKallangPriceTable(fx("bigbang"))).toEqual({
      min: 158,
      max: 498,
      currency: "SGD",
    });
  });

  it("reads a page whose labels have no space (CAT2)", () => {
    expect(extractKallangPriceTable(fx("jaychou"))).toEqual({
      min: 238,
      max: 398,
      currency: "SGD",
    });
  });

  it("reads a non-concert price table too", () => {
    // Pickleball: Adults 15 / Youths 10 / Multi-Generation 28. Nothing about
    // this reader is concert-specific.
    expect(extractKallangPriceTable(fx("pickleball"))).toEqual({
      min: 10,
      max: 28,
      currency: "SGD",
    });
  });

  // 🚨 The three honest nulls. Each is "the page does not say", NOT a parse
  // failure, and returning a number for any of them would be fabrication.
  it("returns null when the page states prices are not announced", () => {
    // Bruno Mars: "Ticket Prices — To be announced".
    expect(extractKallangPriceTable(fx("brunomars"))).toBeNull();
  });

  it("returns null when the page has no price section at all", () => {
    // The Weeknd carries a release ladder but no Ticket Prices block.
    expect(extractKallangPriceTable(fx("weeknd"))).toBeNull();
    expect(extractKallangPriceTable(fx("pokemon"))).toBeNull();
  });

  it("returns null for empty input rather than throwing", () => {
    expect(extractKallangPriceTable("")).toBeNull();
  });

  // The defect the prose extractor's 2026-04-29 audit exists to prevent: a
  // booking or credit-card fee is not a ticket price. Every fixture states a
  // "$10 booking fee per ticket" right beside its table.
  //
  // ⚠️ This passes by SHAPE, not by a guard I wrote: those fees are prose in
  // `<ul><li>`, never table cells, so `PRICE_ROW` cannot reach them. Verified
  // by setting MIN_PLAUSIBLE_PRICE to 0 — still green. Kept as a standing
  // check on the OUTCOME, since a future page could put a fee in a table.
  it("never reads a booking fee as a ticket price", () => {
    const bruno = extractKallangPriceTable(fx("brunomars"));
    expect(bruno).toBeNull(); // the page's only "$10" is the booking fee
    const bts = extractKallangPriceTable(fx("bts"));
    expect(bts!.min).toBeGreaterThan(100); // not the $10 fee
  });

  it("ignores a single-column table that carries no price", () => {
    const html = `<table><tr><td><p>Doors open</p></td><td><p>6PM</p></td></tr></table>`;
    expect(extractKallangPriceTable(html)).toBeNull();
  });

  it("reads a lone price row as both min and max", () => {
    const html = `<table><tr><td><p>General</p></td><td><p>S$88</p></td></tr></table>`;
    expect(extractKallangPriceTable(html)).toEqual({ min: 88, max: 88, currency: "SGD" });
  });

  it("handles thousands separators", () => {
    const html = `<table><tr><td><p>VIP</p></td><td><p>S$1,288</p></td></tr>
      <tr><td><p>CAT 1</p></td><td><p>S$288</p></td></tr></table>`;
    expect(extractKallangPriceTable(html)).toEqual({ min: 288, max: 1288, currency: "SGD" });
  });
});

describe("namesTicketPrices", () => {
  it("finds an amount below the heading, in whatever markup", () => {
    expect(namesTicketPrices(`<h2>Ticket Prices</h2><div>CAT 1</div><div>S$398</div>`)).toBe(true);
  });

  // The note of The Kallang Waterfront (2026-12-25), and the one of the concerts.
  it.each([
    "Note: Tables are assigned on a best-effort basis. Ticket prices exclude booking fees, as " +
      "follows: S$6 booking fee per ticket for tickets above S$60",
    "NOTE: Booking Fee $4 booking fee per ticket for tickets $40 and below",
  ])("does not count the booking fees of a page without prices: '%s'", (note) => {
    const html = `<h2>Ticket Prices</h2><p>To be announced</p><p>${note}</p>`;
    expect(namesTicketPrices(html)).toBe(false);
  });
});
