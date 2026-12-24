/**
 * #593: "$1,288" was read as $1 by every reader that had its own copy of the amount
 * pattern. The scraper and the audit must read a price the same way: when only one of
 * them reads 1288, the audit calls a right price wrong.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../src/lib/store/supabase.js", () => ({ supabase: {} }));

import {
  observeGenericHtml,
  observeMeetupHtml,
  observeNatGalleryHtml,
  observeNparksHtml,
  observeSisticHtml,
} from "../../../src/lib/audit/price-verify.js";
import { extractEsplanadePrice } from "../../../src/lib/handlers/esplanade-price.js";
import { extractGbtbPrice } from "../../../src/lib/handlers/gbtb-price.js";
import { extractMandaiPrice } from "../../../src/lib/handlers/mandai-price.js";
import { extractMeetupPriceFromText } from "../../../src/lib/handlers/meetup-price.js";
import { parseTicketPrice } from "../../../src/lib/handlers/natgallery-ticket.js";
import {
  extractNparksCostPrice,
  extractNparksDetailPrice,
} from "../../../src/lib/handlers/nparks-price.js";
import { extractKallangPrice } from "../../../src/lib/handlers/sportshub-price.js";
import { safeParseEvent } from "../../../src/lib/jsonld/jsonld-event-safe.js";
import { enrichFromVenueJsonLd } from "../../../src/sources/stb.js";

const page = (text: string) => `<html><body><p>${text}</p></body></html>`;
type Range = { min?: number | null; max?: number | null } | null;
const mandai = (text: string): Range => {
  const price = extractMandaiPrice(text);
  return price && { min: price.price_min, max: price.price_max };
};
const seen = (o: { priceMin: number | null; priceMax: number | null } | null): Range =>
  o && { min: o.priceMin, max: o.priceMax };

/** The price that visitsg stores from the page of a venue it links to. */
async function visitsg(html: string): Promise<Range> {
  const event = {
    source: "visitsg",
    source_id: "x",
    source_url: "https://www.gardensbythebay.com.sg/en/things-to-do/x.html",
    title: "Flower show",
    start_time: "2026-12-24T02:00:00.000Z",
  };
  await enrichFromVenueJsonLd([event as never], async () => new Response(html));
  const { price_min: min, price_max: max } = event as { price_min?: number; price_max?: number };
  return { min, max };
}
const offer = (price: string) =>
  `<script type="application/ld+json">${JSON.stringify({
    "@type": "Event",
    name: "Flower show",
    startDate: "2026-12-24T10:00:00+08:00",
    offers: { "@type": "Offer", price, priceCurrency: "SGD" },
  })}</script>`;

const nparksPanel = (price: string) =>
  `<div class="events-header-parts"><img src="/ticket.png" alt="ticket"/><div><strong>${price}</strong></div></div>`;

describe.each<[string, (text: string) => Range, string]>([
  ["esplanade", (t) => extractEsplanadePrice(page(t)), "Price $1,288 $2,500"],
  ["gbtb", (t) => extractGbtbPrice(page(t)), "Adult: $2,500, Child: $1,288"],
  ["mandai", mandai, "Price: S$1,288 - S$2,500"],
  ["mandai without a label", mandai, "Adult $2,500, child $1,288"],
  ["meetup", extractMeetupPriceFromText, "Price: $1,288 - $2,500"],
  ["natgallery", parseTicketPrice, "S$1,288 - 2,500"],
  ["natgallery in SGD", parseTicketPrice, "SGD 1,288 or 2,500 SGD"],
  ["nparks card", extractNparksCostPrice, "WORKSHOP | ONE-OFF $1,288 - $2,500"],
  ["nparks page", (t) => extractNparksDetailPrice(nparksPanel(t)), "$1,288 - $2,500 per Adult"],
  ["sportshub", (t) => extractKallangPrice(page(t)), "Price: S$1,288 - S$2,500"],
  ["audit", (t) => seen(observeGenericHtml(page(t))), "Adult: S$1,288, group: S$2,500"],
  ["audit, a label", (t) => seen(observeGenericHtml(page(t))), "Price: $1,288 - $2,500"],
  [
    "audit, natgallery",
    (t) => seen(observeNatGalleryHtml(page(t))),
    "Admission: S$1,288 - S$2,500",
  ],
  [
    "audit, nparks",
    (t) => seen(observeNparksHtml(`<div class="event-card-type-cost"><p>${t}</p></div>`)),
    "$1,288 - $2,500",
  ],
])("%s", (_, read, text) => {
  it(`reads both ends of "${text}"`, () => {
    expect(read(text)).toMatchObject({ min: 1288, max: 2500 });
  });
});

describe("a single price", () => {
  it.each([
    ["Tickets from S$1,288"],
    ["Standard: S$1,288"],
    ["S$1,288 per adult"],
    ['<meta property="product:price:amount" content="1,288">'],
    [offer("1,288")],
  ])("visitsg reads %s", async (html) => {
    expect(await visitsg(page(html))).toEqual({ min: 1288, max: 1288 });
  });

  it.each([
    ['<meta property="product:price:amount" content="1,288">'],
    ["From SGD 1,288"],
    ['<script>{"minPrice":"1,288"}</script>'],
  ])("the sistic audit reads %s", (html) => {
    expect(observeSisticHtml(html)).toMatchObject({ priceMin: 1288 });
  });

  it("the meetup audit reads the fee settings", () => {
    const html = '<script>{"feeSettings":{"amount":"1,288","currency":"SGD"}}</script>';
    expect(observeMeetupHtml(html)).toMatchObject({ priceMin: 1288 });
  });

  it("JSON-LD offers", () => {
    const event = {
      "@type": "Event",
      name: "x",
      startDate: "2026-12-24",
      offers: { price: "1,288" },
    };
    expect(safeParseEvent(event)?.offers?.price).toBe(1288);
  });
});

/** The old copies of the pattern read "$20,2026" as 20202 or as no price. */
describe("a comma that is no thousands comma", () => {
  it.each<[string, (text: string) => Range]>([
    ["esplanade", (t) => extractEsplanadePrice(page(t))],
    ["sportshub", (t) => extractKallangPrice(page(t))],
    ["mandai", mandai],
    ["natgallery", parseTicketPrice],
    ["nparks", extractNparksCostPrice],
    ["audit", (t) => seen(observeGenericHtml(page(t)))],
  ])("%s reads 20 in a price that a date follows", (_, read) => {
    expect(read("Price: $20,2026-12-24")).toMatchObject({ min: 20, max: 20 });
  });
});

/** Read whole, a sum of money is far from a price. Cut at its comma it was taken for one. */
describe("an amount without a label that is no price", () => {
  it("mandai and natgallery take no price from it", () => {
    expect(extractMandaiPrice("The new habitat took $50,000 to build")).toBeNull();
    expect(parseTicketPrice("The work sold for S$50,000")).toBeNull();
  });
});

describe("meetup, an amount without a label", () => {
  // "$50,000" was cut to 50, and read whole it is no price either.
  it.each(["We raised $50,000 so far", "The hotel is $500,000 to build"])(
    "takes no price from %s",
    (text) => {
      expect(extractMeetupPriceFromText(text)).toBeNull();
    },
  );

  it("keeps the price beside it", () => {
    expect(extractMeetupPriceFromText("It is $20 a head. We raised $50,000 so far.")).toMatchObject(
      {
        min: 20,
        max: 20,
      },
    );
  });
});
