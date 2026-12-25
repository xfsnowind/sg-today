import { describe, expect, it } from "vitest";
import {
  classifyPrice,
  observeEventbriteApi,
  observeMeetupHtml,
  observeNatGalleryHtml,
  observeNparksHtml,
  observeSisticHtml,
  type Observed,
} from "../../src/lib/audit/price-verify.js";

const jsonLd = (offers: unknown) =>
  `<script type="application/ld+json">${JSON.stringify({ "@type": "Event", offers })}</script>`;

/** The prices and the free flag, without the note. */
const read = (o: Observed | null) => o && [o.priceMin, o.priceMax, o.currency, o.isFree];

describe("the source's own price format comes before the generic reading", () => {
  // "S$99" is what the generic reading would find in each of these pages.
  const decoy = "<p>Price S$99</p>";

  it.each([
    ["JSON-LD offers", jsonLd({ price: 12, priceCurrency: "SGD" }), [12, 12, "SGD", null]],
    ["zero offers", jsonLd({ price: 0, priceCurrency: "SGD" }), [0, 0, "SGD", true]],
    [
      "the organiser's fee",
      `<script>{"feeSettings":{"accepts":"PAYPAL","amount":"5.5","currency":"MYR"}}</script>`,
      [5.5, 5.5, "MYR", false],
    ],
    ["neither", "", [99, 99, "SGD", false]],
  ])("meetup: %s", (_, html, expected) => {
    expect(read(observeMeetupHtml(html + decoy))).toEqual(expected);
  });

  it.each([
    [
      "the product meta tag",
      `<meta property="product:price:amount" content="38"><meta property="product:price:currency" content="USD">`,
      [38, 38, "USD", false],
    ],
    ["a From price, with no top price", "<b>From SGD 48.50</b>", [48.5, null, "SGD", false]],
    ["inline JSON", `<script>{"minPrice":"58"}</script>`, [58, 58, "SGD", false]],
    ["inline JSON that says 0", `<script>{"minPrice":0}</script>`, [99, 99, "SGD", false]],
    ["neither", "", [99, 99, "SGD", false]],
  ])("sistic: %s", (_, html, expected) => {
    expect(read(observeSisticHtml(html + decoy))).toEqual(expected);
  });

  it.each([
    ["one price", "<span>$18</span>", [18, 18, "SGD", false]],
    ["a range", "<span>$10 - $25.50</span>", [10, 25.5, "SGD", false]],
    ["free", "<span>Free</span>", [0, 0, "SGD", true]],
    ["free, right beside another word", "<span>Free</span><br>Donation", [0, 0, "SGD", true]],
    ["neither", "<span>Donation</span>", [99, 99, "SGD", false]],
  ])("nparks: the first cost pill, %s", (_, pill, expected) => {
    const html =
      `<div class="event-card-type-cost"><p>${pill}</p></div>` +
      `<div class="event-card-type-cost"><p>$77</p></div>`;
    expect(read(observeNparksHtml(html + decoy))).toEqual(expected);
  });

  it("natgallery: the ticket block, else the generic reading", () => {
    const block = (text: string) =>
      `<div class="c-event__info"><h4>Ticket Information:</h4><p>${text}</p></div>`;
    expect(read(observeNatGalleryHtml(block("S$20 per person") + decoy))?.slice(0, 2)).toEqual([
      20, 20,
    ]);
    expect(read(observeNatGalleryHtml(decoy))).toEqual([99, 99, "SGD", false]);
    // Free for some is not a free event.
    expect(read(observeNatGalleryHtml(block("Members $0, public $20")))).toEqual([
      0,
      20,
      "SGD",
      false,
    ]);
  });
});

describe("observeEventbriteApi", () => {
  it("answers nothing for an event without ticket classes or availability, so the page is read", () => {
    expect(observeEventbriteApi({})).toBeNull();
    expect(observeEventbriteApi({ is_free: false, ticket_classes: [] })).toBeNull();
    expect(observeEventbriteApi({ ticket_availability: {} })).toBeNull();
  });
});

describe("classifyPrice", () => {
  type Db = [min: number | null, max: number | null, isFree: boolean | null];
  type Page = [min: number | null, max: number | null, isFree: boolean | null] | null;

  it.each<[string, Db, Page, string]>([
    ["same prices", [20, 40, false], [20, 40, false], "MATCH"],
    ["a dollar apart at both ends", [20, 40, false], [21, 39, false], "MATCH"],
    ["more than a dollar apart at one end", [20, 40, false], [20, 41.5, false], "DB_WRONG"],
    ["one stored price stands for both ends", [20, null, false], [20, 20, false], "MATCH"],
    ["a From price stands for both ends", [20, 60, false], [20, null, false], "DB_WRONG"],
    ["the page has a price, the row none", [null, null, false], [20, 20, false], "DB_MISSING"],
    ["the row is free, the page charges", [null, null, true], [20, 20, false], "IS_FREE_MISMATCH"],
    ["the row charges, the page is free", [20, 20, false], [0, 0, true], "IS_FREE_MISMATCH"],
    ["both free, no stored price", [null, null, true], [0, 0, true], "MATCH"],
    ["both free, stored as 0", [0, 0, true], [0, 0, true], "MATCH"],
    ["the row is free, the page is silent", [null, null, true], [null, null, null], "MATCH"],
    ["free and stored as 0, the page is silent", [0, 0, true], [null, null, null], "UNKNOWN"],
    ["neither says anything", [null, null, false], [null, null, null], "UNKNOWN"],
    ["the row has a price, the page is silent", [20, 20, false], [null, null, null], "UNKNOWN"],
    [
      "the page is free, the row not and has no price",
      [null, null, false],
      [0, 0, true],
      "IS_FREE_MISMATCH",
    ],
    [
      "the page is free, the row not and stored as 0",
      [0, 0, false],
      [0, 0, true],
      "IS_FREE_MISMATCH",
    ],
    ["both free, the page from 0", [null, null, true], [0, null, true], "MATCH"],
    ["free for some, no stored price", [null, null, false], [0, 20, false], "DB_MISSING"],
    ["the page could not be read", [20, 20, false], null, "UNKNOWN"],
  ])("%s", (_, [price_min, price_max, is_free], page, verdict) => {
    const observed = page && {
      priceMin: page[0],
      priceMax: page[1],
      isFree: page[2],
      currency: "SGD",
      notes: "",
    };
    expect(classifyPrice({ price_min, price_max, is_free }, observed)).toBe(verdict);
  });

  // #883: such a row is stored with the amount it asks (#511), while the page still says "Free".
  const freePage = observeNparksHtml(
    `<div class="event-card-type-cost"><p><span>Free</span></p></div>`,
  );
  it.each<[string, string, Db, string]>([
    ["asks $10", "Suggested donation of $10.", [10, 10, false], "MATCH"],
    ["asks another amount", "Suggested donation of $10.", [25, 25, false], "DB_WRONG"],
    [
      "asks $10 of a row that is free",
      "Suggested donation of $10.",
      [null, null, true],
      "IS_FREE_MISMATCH",
    ],
    ["names no amount", "Donations are welcome.", [10, 10, false], "IS_FREE_MISMATCH"],
  ])(
    "a free page of an event that %s",
    (_, description, [price_min, price_max, is_free], verdict) => {
      const row = { title: "Night walk", description, price_min, price_max, is_free };
      expect(classifyPrice(row, freePage)).toBe(verdict);
    },
  );
});
