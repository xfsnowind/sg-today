import { describe, it, expect } from "vitest";
import {
  publicPriceFloor,
  regularFloorOverPromotion,
  floorWhenListingOmitsMin,
  regularFloorOverDealTier,
  sisticDetailPriceFloor,
} from "../../../src/lib/handlers/sistic-price.js";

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

  // Counted as the page writes it, "&amp;" included, this label is over the 60
  // characters that a tier line's label may have. Decoded first, it would be a tier.
  it("counts a label's length before it decodes &amp;", () => {
    const html =
      "<p>Wheelchair: S$38</p>" +
      "<p>Standard Seating at the Upper Circle, Rows A to F &amp; Boxes: S$52</p><p>VIP: S$90</p>";
    expect(publicPriceFloor(html, 38, 90)).toBe(90);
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

// Verbatim SISTIC detail payloads fetched 2026-11-06.
const KEICHAN =
  "<p>Standard: S$118, S$88, S$78<br>VIP: S$138</p><p>Refer to the Fan Benefits tab for more details</p>";
const WARCRAFT =
  "<p>Standard: S$178, S$158, S$138, S$118, S$98<br>Esplanade Box: S$178<br>Premier Box: S$178<br>" +
  "Restricted View: S$138, S$118, S$78</p>";
const CHASING_ABBEY =
  "<p>Standard: S$128<br>(Free Standing)<br><br>Standard + Meet &amp; Greet: S$238<br>Includes the following:<br>" +
  "- Exclusive meet &amp; greet session with Artiste.<br>- Photo opportunity with the Artiste.<br>- 1 x A3 poster.<br>" +
  "- Priority Entry. Priority Entry allows patrons to enter 30 mins earlier before doors open.<br><br>" +
  "<strong>Priority Entry Add On: S$30</strong><br>Priority Entry grants patron early access to the venue 30 mins " +
  "before doors open.<br>Includes - LAMC Limited Edition SG Chasing Abbey Laptop Sticker.<br><br>" +
  "- All add-ons <strong>DO NOT</strong> include a concert ticket.<br>- For patrons who have already bought a " +
  "ticket and&nbsp;would like to purchase add-ons, kindly&nbsp;contact SISTIC at 6348 5555.</p>";
const WOLF_ALICE =
  "<p>Standard: S$158<br>Group bundle of 3 or more: S$148<br>Group bundle of 5 or more: S$138<br>(Free Standing)<br><br>" +
  "<strong>Priority Entry Add On: S$30&nbsp;</strong><br>-Priority Entry grants patron early access<br><br>" +
  "<strong>Private Hospitality Suite Add On: S$200&nbsp;</strong><br>&nbsp;</p>";

// keichan1126: listing min_price 70 is a promotion (30% off Cat 3 for
// students/seniors/NSFs/PWDs, a 2-pax bundle) — no tier is sold at $70. The
// lowest regular tier anyone can buy is $78.
describe("regularFloorOverPromotion", () => {
  it("lifts a promotion-derived floor to the cheapest regular tier (keichan1126)", () => {
    expect(regularFloorOverPromotion(KEICHAN, 2, 70, 138)).toBe(78);
  });

  it("needs a promotion on the event to explain the missing floor", () => {
    // lite_gregniemczuk27: min 36 matches no tier, but nothing says why — keep it.
    const html = "<p>General : $45</p><p>Concession (Students/NSFs): $40</p>";
    expect(regularFloorOverPromotion(html, 0, 36, 45)).toBeNull();
  });

  // Old behaviour pinned: a floor that IS a listed tier stands, restricted
  // view included (Warcraft / Metaphor: Restricted View S$78 under Standard S$98).
  it("leaves the floor alone when it is a listed tier, restricted view included", () => {
    expect(regularFloorOverPromotion(WARCRAFT, 1, 78, 178)).toBeNull();
  });

  it("treats a rounded listing floor as the tier it rounds from", () => {
    // trapped2021 lists min 31 for a S$31.50 tier.
    expect(
      regularFloorOverPromotion("<p>Off-peak: S$31.50<br>Peak: S$38.05</p>", 1, 31, 38),
    ).toBeNull();
  });

  it("never touches a free floor", () => {
    // aaf1126: min 0 (Under 16s: Free) with a promotion — 0 is real.
    expect(
      regularFloorOverPromotion("<p>Standard: S$24<br>Under 16s: Free</p>", 1, 0, 60),
    ).toBeNull();
  });

  it("stays inside [apiMin, apiMax] and needs pricing text", () => {
    expect(regularFloorOverPromotion("<p>Standard: S$300</p>", 1, 70, 138)).toBeNull();
    expect(regularFloorOverPromotion(null, 1, 70, 138)).toBeNull();
    expect(regularFloorOverPromotion(KEICHAN, 2, null, 138)).toBeNull();
  });
});

// comfort1126: the listing returns min_price null, max_price "68" for a
// single-tier show, so price_min stayed null and the row read as unknown.
describe("floorWhenListingOmitsMin", () => {
  it("reads a single-tier show's floor from its tier (comfort1126)", () => {
    expect(floorWhenListingOmitsMin("<p>Standard: S$68</p>", 68)).toBe(68);
  });

  it("reads an unlabelled single price (lite_engtianghuat5)", () => {
    expect(floorWhenListingOmitsMin("<p>Community - $38</p>", 38)).toBe(38);
  });

  // ca1226: max_price 238 is the meet-and-greet tier; Standard is S$128.
  // Copying max into min would have priced it at $238.
  it("takes the cheapest ticket tier, not the listing max, and skips add-ons", () => {
    expect(floorWhenListingOmitsMin(CHASING_ABBEY, 238)).toBe(128);
  });

  it("skips group bundles and add-ons (wolf1226)", () => {
    expect(floorWhenListingOmitsMin(WOLF_ALICE, 158)).toBe(158);
  });

  it("skips wheelchair-only tiers", () => {
    expect(floorWhenListingOmitsMin("<p>Standard: S$68<br>Wheelchair: S$38</p>", 68)).toBe(68);
  });

  it("returns null when nothing can be read or the parse exceeds the ceiling", () => {
    expect(floorWhenListingOmitsMin(null, 68)).toBeNull();
    expect(floorWhenListingOmitsMin("<p>Standard: S$68</p>", null)).toBeNull();
    expect(floorWhenListingOmitsMin("<p>Standard: S$300</p>", 68)).toBeNull();
    expect(floorWhenListingOmitsMin("<p>Adults $20, children $30 at the door</p>", 68)).toBeNull();
  });
});

// Verbatim SISTIC detail payloads fetched 2026-11-28 (the 2026-12-03
// live-music audit). Each listing min_price IS a deal tier's price, so the
// site and both posts printed a floor a solo adult cannot buy.
const WOLF_ALICE_1128 =
  "<p>Standard: S$158<br>Group bundle of 3 or more: S$118<br>Group bundle of 5 or more: S$98<br>(Free Standing)<br><br>" +
  "<strong>Priority Entry Add On: S$30&nbsp;</strong><br>-Priority Entry grants patron early access to the venue 30 mins before doors open.<br><br>" +
  "<strong>Private Hospitality Suite Add On: S$200&nbsp;</strong><br>Inclusive of the following:<br>-Priority Entry</p>";
const TOSCA = "<p>General Admission - $30</p><p>Seniors &amp; Students - $15</p>";
const FF14 =
  "<p>Early Bird<br>- 2 Dec 2026, 10.00 am - 31 Dec 2026, 11.59 pm<br>- S$198, S$178, S$158, S$138, S$118, S$98, S$78<br><br>" +
  "Standard<br>- 01 Jan 2027, 12.00 am onwards<br>- S$208, S$188, S$168, S$148, S$128, S$98, S$78</p>";

describe("regularFloorOverDealTier", () => {
  // wolf1226: min_price 98 is "Group bundle of 5 or more"; one ticket is S$158.
  // regularFloorOverPromotion keeps it because 98 appears in the text.
  it("lifts a floor that is a group-bundle tier's price to the cheapest single ticket (wolf1226)", () => {
    expect(regularFloorOverPromotion(WOLF_ALICE_1128, 1, 98, 158)).toBeNull();
    expect(regularFloorOverDealTier(WOLF_ALICE_1128, 98, 158)).toBe(158);
  });

  // lite_tosca2026: min_price 15 is "Seniors & Students"; General Admission is
  // $30. Its lines are dash-separated, which the colon tier parser never read.
  it("lifts a floor that is a seniors/students tier, reading 'Label - $n' lines (lite_tosca2026)", () => {
    expect(regularFloorOverDealTier(TOSCA, 15, 30)).toBe(30);
  });

  it("leaves a floor that a regular tier also sells at", () => {
    expect(regularFloorOverDealTier("<p>Standard: S$40<br>Students: S$40</p>", 40, 60)).toBeNull();
  });

  // Old behaviour pinned (regularFloorOverPromotion's lite_gregniemczuk27): a
  // floor that matches no tier is unexplained, and stays.
  it("leaves a floor that is no tier's price", () => {
    const html = "<p>General : $45</p><p>Concession (Students/NSFs): $40</p>";
    expect(regularFloorOverDealTier(html, 36, 45)).toBeNull();
  });

  // finalfantasy0527: min_price 68 is on no tier (all start at S$78) and there
  // is no promotion to explain it — the same unexplained shape, kept.
  it("leaves FF XIV's unexplained 68 alone: it is no deal tier's price", () => {
    expect(regularFloorOverDealTier(FF14, 68, 198)).toBeNull();
  });

  it("keeps restricted view, wheelchair and free floors to the passes that own them", () => {
    expect(regularFloorOverDealTier(WARCRAFT, 78, 178)).toBeNull();
    expect(regularFloorOverDealTier(DINO, 38, 168)).toBeNull();
    expect(regularFloorOverDealTier("<p>Standard: S$24<br>Student: Free</p>", 0, 24)).toBeNull();
  });

  it("stays inside (apiMin, apiMax] and needs pricing text and a regular tier", () => {
    expect(regularFloorOverDealTier(TOSCA, 15, 20)).toBeNull();
    expect(regularFloorOverDealTier(null, 15, 30)).toBeNull();
    expect(regularFloorOverDealTier("<p>Students - $15</p>", 15, 30)).toBeNull();
    expect(regularFloorOverDealTier(TOSCA, null, 30)).toBeNull();
  });
});

describe("sisticDetailPriceFloor", () => {
  const PROMOTION = [{ title: "Duo bundle" }];
  const listing = (price_min: number | null, price_max: number | null, is_free = false) => ({
    source_id: "show1027",
    price_min,
    price_max,
    is_free,
  });

  it.each([
    [
      "a wheelchair tier, before the promotion that is there too",
      listing(38, 168),
      { ticket_pricing: DINO, promotions: PROMOTION },
      52,
    ],
    [
      "a promotion price",
      listing(70, 138),
      { ticket_pricing: "<p>Standard: S$118, S$88, S$78<br>VIP: S$138</p>", promotions: PROMOTION },
      78,
    ],
    [
      "a group bundle",
      listing(98, 158),
      { ticket_pricing: "<p>Standard: S$158<br>Group bundle of 5 or more: S$98</p>" },
      158,
    ],
    ["no minimum", listing(null, 68), { ticket_pricing: "<p>Standard: S$68</p>" }, 68],
  ])("replaces a listing floor that is %s", (_, event, detail, floor) => {
    expect(sisticDetailPriceFloor(event, detail)).toBe(floor);
  });

  it("keeps the listing's figure where it is right, free, or has no detail to check it", () => {
    const pricing = { ticket_pricing: "<p>Standard: S$68</p>" };
    expect(sisticDetailPriceFloor(listing(68, 68), pricing)).toBeNull();
    expect(sisticDetailPriceFloor(listing(null, 68, true), pricing)).toBeNull();
    expect(sisticDetailPriceFloor(listing(38, 168), undefined)).toBeNull();
  });
});
