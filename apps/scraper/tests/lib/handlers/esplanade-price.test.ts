import { describe, it, expect } from "vitest";
import { extractEsplanadePrice } from "../../../src/lib/handlers/esplanade-price.js";

describe("extractEsplanadePrice", () => {
  it("returns null on empty input", () => {
    expect(extractEsplanadePrice("")).toBeNull();
  });

  it("returns null on a page with no price signal", () => {
    expect(extractEsplanadePrice("<p>just an event blurb</p>")).toBeNull();
  });

  // --- JSON-LD offers branch -------------------------------------------------

  it("lifts JSON-LD Event offers.lowPrice / highPrice (Cat 1 – Cat 5 tiers)", () => {
    const html = `
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "Event",
          "name": "Sample Show",
          "offers": {
            "@type": "AggregateOffer",
            "lowPrice": "4.20",
            "highPrice": "34.20",
            "priceCurrency": "SGD"
          }
        }
      </script>
    `;
    expect(extractEsplanadePrice(html)).toEqual({
      min: 4.2,
      max: 34.2,
      currency: "SGD",
      isFree: false,
    });
  });

  it("lifts JSON-LD Event single-tier offers.price as min == max", () => {
    const html = `
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "Event",
          "offers": { "@type": "Offer", "price": "8", "priceCurrency": "SGD" }
        }
      </script>
    `;
    expect(extractEsplanadePrice(html)).toEqual({
      min: 8,
      max: 8,
      currency: "SGD",
      isFree: false,
    });
  });

  // --- Multi-tier "Price" table (Esplanade's canonical layout) --------------

  it("parses the multi-tier <th>Price</th> + <td>$NN</td>… table (audit sample: UNDERTALE)", () => {
    // Stripped form of the actual UNDERTALE Symphony price table:
    //   <tr><th>Price</th><td>$158</td><td>$138</td>...<td>$78</td></tr>
    const html = `
      <table>
        <tr><th>Price</th><td>$158</td><td>$138</td><td>$118</td><td>$108</td><td>$98</td><td>$78</td></tr>
      </table>
    `;
    expect(extractEsplanadePrice(html)).toEqual({
      min: 78,
      max: 158,
      currency: "SGD",
      isFree: false,
    });
  });

  it("parses the two-tier 'Price $18 $15' table (audit sample: Time Out with Friends)", () => {
    // Standard + concession tiers.
    const html = `<table><tr><th>Price</th><td>$18</td><td>$15</td></tr></table>`;
    expect(extractEsplanadePrice(html)).toEqual({
      min: 15,
      max: 18,
      currency: "SGD",
      isFree: false,
    });
  });

  it("parses the single-tier 'Price $158' table (audit sample: LACUNA COIL)", () => {
    const html = `<table><tr><th>Price</th><td>$158</td></tr></table>`;
    expect(extractEsplanadePrice(html)).toEqual({
      min: 158,
      max: 158,
      currency: "SGD",
      isFree: false,
    });
  });

  // --- "Tickets from $X" labelled prose (current behaviour, fallback) -------

  it("falls back to 'Tickets from $X' prose when no Price table is present", () => {
    const html = `<p><a href="#tickets-and-prices">Tickets from $52.20</a></p>`;
    expect(extractEsplanadePrice(html)).toEqual({
      min: 52.2,
      max: 52.2,
      currency: "SGD",
      isFree: false,
    });
  });

  it("prefers the full Price table over 'Tickets from $X' when both are present", () => {
    // The "Tickets from $78" anchor at the top of the page reflects the
    // CHEAPEST tier — the table below carries the full range.
    const html = `
      <a href="#tickets-and-prices">Tickets from $78</a>
      <table><tr><th>Price</th><td>$158</td><td>$78</td></tr></table>
    `;
    const got = extractEsplanadePrice(html);
    expect(got?.min).toBe(78);
    expect(got?.max).toBe(158);
  });

  // --- Free admission --------------------------------------------------------

  it("detects 'Free admission' prose → isFree=true, 0/0", () => {
    const html = `<p>Free admission. No tickets required.</p>`;
    expect(extractEsplanadePrice(html)).toEqual({
      min: 0,
      max: 0,
      currency: "SGD",
      isFree: true,
    });
  });

  it("detects 'Complimentary' prose → isFree=true", () => {
    expect(extractEsplanadePrice("<p>Complimentary entry.</p>")?.isFree).toBe(true);
  });

  it("does NOT flag 'Free Programmes' nav text alone as free (no admission verb)", () => {
    // The site-wide nav has "Free Programmes" as a section link; this should
    // not trip free-admission detection on a paid event's page.
    const html = `<a href="/free-programmes">Free Programmes</a><table><tr><th>Price</th><td>$158</td></tr></table>`;
    expect(extractEsplanadePrice(html)?.isFree).toBe(false);
  });

  // --- Robustness ------------------------------------------------------------

  it("ignores 'Ticket purchase limit 6 per customer' (false-positive trap)", () => {
    expect(extractEsplanadePrice("<p>Ticket purchase limit 6 per customer</p>")).toBeNull();
  });

  it("ignores out-of-range single amounts (sentinel/typo guard)", () => {
    expect(extractEsplanadePrice("<p>Tickets from $99999</p>")).toBeNull();
  });
});
