import { describe, it, expect } from "vitest";
import { publicPriceFloor } from "../../../src/lib/handlers/sistic-price.js";

// Verbatim `ticket_pricing` from the SISTIC detail API (dino2026, 2026-09-30).
// The listing API's min_price is 38 — the wheelchair tier — so the site and the
// 2026-10-01 live-music posts printed "from $38" for a show whose cheapest
// ticket anyone can buy is $52 (restricted view).
const DINO =
  "<p>VIP Package: S$168<sup>*</sup><br>Standard: S$128, S$108, S$88, S$58<br>" +
  "Restricted View: S$52<br>Wheelchair : S$38<sup>#</sup><br><br>" +
  "<sup>*</sup>VIP Package includes a S$30 photo experience voucher</p>";

describe("publicPriceFloor", () => {
  it("lifts the floor past a wheelchair-only tier", () => {
    expect(publicPriceFloor(DINO, 38, 168)).toBe(52);
  });

  it("keeps restricted view — anyone can buy it", () => {
    expect(publicPriceFloor(DINO, 38, 168)).not.toBe(58);
  });

  it("ignores amounts in footnotes, which are not tier lines", () => {
    // "S$30 photo experience voucher" must not become the floor.
    expect(publicPriceFloor(DINO, 38, 168)).toBe(52);
  });

  it("leaves the API floor alone when the cheapest tier is public", () => {
    const html = "<p>Cat 1: S$188<br>Cat 2: S$128<br>Wheelchair: S$128</p>";
    expect(publicPriceFloor(html, 128, 188)).toBeNull();
  });

  it("reads 'onwards' dynamic-pricing lines", () => {
    const html =
      "<p><strong>*Dynamic pricing applies.</strong><br><br>VIP: S$218 onwards<br>" +
      "C Reserve: S$68 onwards<br>Wheelchair: S$48</p>";
    expect(publicPriceFloor(html, 48, 218)).toBe(68);
  });

  it("changes nothing when there is no pricing text", () => {
    expect(publicPriceFloor(null, 38, 168)).toBeNull();
    expect(publicPriceFloor("", 38, 168)).toBeNull();
  });

  it("changes nothing when every tier is an accessibility tier", () => {
    expect(publicPriceFloor("<p>Wheelchair: S$38</p>", 38, 38)).toBeNull();
  });

  // Never lower the API's floor, never exceed its ceiling: a parse that lands
  // outside [apiMin, apiMax] read something that is not a ticket price.
  it("never moves the floor down or past the API ceiling", () => {
    expect(publicPriceFloor("<p>Standard: S$20<br>Wheelchair: S$38</p>", 38, 168)).toBeNull();
    expect(publicPriceFloor("<p>Standard: S$300<br>Wheelchair: S$38</p>", 38, 168)).toBeNull();
  });

  // Verbatim mahalini1026 (2026-09-30): the cheapest tier is written "$58", not
  // "S$58". Missing it would have raised the floor to $78 — a public
  // restricted-view seat is the real floor.
  it("reads '$' amounts as well as 'S$', and keeps a public floor it would otherwise miss", () => {
    const html =
      "<p>VIP : S$198<br>Diamond : S$128<br>Platinum : S$108<br>Gold : S$98<br>" +
      "Silver : S$78<br>VIP (Box A and C): S$198<br>Bronze (Restricted View) : $58<br>" +
      "* Price excludes booking fee&nbsp;</p>";
    expect(publicPriceFloor(html, 58, 198)).toBeNull();
  });

  // The API floor is only replaced when it IS an accessibility tier's price, so
  // a public tier the parser cannot read can never lift the floor.
  it("only lifts the floor when the API floor is an accessibility tier's price", () => {
    const html = "<p>Gold: S$98<br>Silver: S$78<br>Bronze - see venue: 58 dollars</p>";
    expect(publicPriceFloor(html, 58, 98)).toBeNull();
  });

  it("needs a known API floor to compare against", () => {
    expect(publicPriceFloor(DINO, null, 168)).toBeNull();
  });
});
