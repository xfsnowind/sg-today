import { describe, expect, it } from "vitest";
import type { EventInsert } from "@sg-today/types";
import {
  applyVenuePatch,
  readVenuePage,
  type VenuePatch,
} from "../../../src/lib/handlers/visitsg-venue.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../../src/lib/health/structure-warnings.js";

const page = (ld: object | null, body = "") =>
  `<html>${ld ? `<script type="application/ld+json">${JSON.stringify(ld)}</script>` : ""}` +
  `<body>${body}</body></html>`;

const START = "2027-03-05T20:00:00+08:00";
const END = "2027-03-05T22:00:00+08:00";
const sgd = (min: number, max = min) => ({ price_min: min, price_max: max, currency: "SGD" });

describe("readVenuePage", () => {
  const nothing: VenuePatch = { start_time: null, end_time: null, price: null };

  it.each<[string, Parameters<typeof readVenuePage>[1], string, Partial<VenuePatch>]>([
    [
      "the dates and offers of the page's Event",
      "gbtb",
      page({
        "@type": "Event",
        startDate: START,
        endDate: END,
        offers: { "@type": "AggregateOffer", lowPrice: 20, highPrice: 45, priceCurrency: "SGD" },
      }),
      { start_time: START, end_time: END, price: sgd(20, 45) },
    ],
    [
      "an Esplanade page's US-format dates",
      "esplanade",
      page({
        "@type": "Event",
        startDate: "3/5/2027 8:00:00 PM +08:00",
        endDate: "3/5/2027 10:00:00 PM +08:00",
      }),
      { start_time: "2027-03-05T20:00:00.000+08:00", end_time: "2027-03-05T22:00:00.000+08:00" },
    ],
    [
      "no date from an Esplanade day that does not exist",
      "esplanade",
      page({ "@type": "Event", startDate: "4/31/2027 8:00:00 PM +08:00" }),
      {},
    ],
    [
      "a placeholder end as no end",
      "natgallery",
      page({ "@type": "Event", startDate: START, endDate: "2099-12-31T00:00:00+08:00" }),
      { start_time: START },
    ],
    [
      "a placeholder start as no start",
      "natgallery",
      page({ "@type": "Event", startDate: "2099-12-31T00:00:00+08:00", endDate: END }),
      { end_time: END },
    ],
    [
      "the offers before the body text",
      "nhb",
      page({ "@type": "Event", offers: { price: "25", priceCurrency: "SGD" } }, "Tickets from $48"),
      { price: sgd(25) },
    ],
    [
      "the body text of an Event with no offers",
      "nhb",
      page(
        { "@type": "Event", startDate: START },
        "$12 for Singaporeans; $25 for Foreign Residents",
      ),
      { start_time: START, price: sgd(12, 25) },
    ],
    [
      "the body text of a page with no JSON-LD",
      "lamc",
      page(null, "Standard: S$158. Priority Entry Add-On: S$30."),
      { price: sgd(158) },
    ],
    [
      "the Singapore leg of a tour",
      "biglive",
      page({
        "@type": "EventSeries",
        startDate: "2027-01-01T19:00:00-07:00",
        subEvent: [
          {
            "@type": "DanceEvent",
            startDate: "2027-01-01T19:00:00-07:00",
            location: { address: { addressLocality: "San Francisco" } },
            offers: { price: 50, priceCurrency: "USD" },
          },
          {
            "@type": "DanceEvent",
            startDate: START,
            endDate: END,
            location: { address: { addressLocality: "Singapore" } },
            offers: { price: 69, priceCurrency: "SGD" },
          },
        ],
      }),
      { start_time: START, end_time: END, price: sgd(69) },
    ],
    [
      "the page's own Event before a tour that it also lists",
      "biglive",
      page({
        "@graph": [
          {
            "@type": "EventSeries",
            subEvent: [
              {
                "@type": "DanceEvent",
                startDate: "2027-08-01T20:00:00+08:00",
                location: { address: { addressLocality: "Singapore" } },
                offers: { price: 69, priceCurrency: "SGD" },
              },
            ],
          },
          { "@type": "Event", startDate: START, offers: { price: 25, priceCurrency: "SGD" } },
        ],
      }),
      { start_time: START, price: sgd(25) },
    ],
    ["nothing from a page that says nothing", "sistic", page(null, "Loading"), {}],
  ])("reads %s", (_what, venue, html, expected) => {
    expect(readVenuePage(html, venue, "A Show")).toEqual({ ...nothing, ...expected });
  });

  it("names the event in the digest when its page gives a day that does not exist", () => {
    resetStructureWarnings();

    readVenuePage(
      page({ "@type": "Event", startDate: "4/31/2027 8:00:00 PM +08:00" }),
      "esplanade",
      "A Show",
    );

    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ source: "visitsg", sample: expect.stringContaining("A Show") }),
    ]);
  });
});

describe("applyVenuePatch", () => {
  const event = (over: Partial<EventInsert> = {}): EventInsert => ({
    title: "A Show",
    category: ["arts"],
    source: "visitsg",
    source_id: "a-show",
    start_time: "2027-03-01T00:00:00.000Z",
    end_time: "2027-03-31T00:00:00.000Z",
    is_free: false,
    ...over,
  });
  const patch = (over: Partial<VenuePatch>): VenuePatch => ({
    start_time: null,
    end_time: null,
    price: null,
    ...over,
  });

  it.each<[string, Partial<EventInsert>, Partial<VenuePatch>, Partial<EventInsert>]>([
    [
      "replaces the card's dates",
      {},
      { start_time: START, end_time: END },
      { start_time: START, end_time: END },
    ],
    [
      "keeps a card's end that is after the page's start",
      {},
      { start_time: START },
      { start_time: START },
    ],
    [
      "drops a card's end that is before the page's start",
      { end_time: "2027-03-05T00:00:00.000Z" },
      { start_time: START },
      { start_time: START, end_time: null },
    ],
    [
      "drops a card's end that is the page's start",
      { end_time: new Date(START).toISOString() },
      { start_time: START },
      { start_time: START, end_time: null },
    ],
    ["writes an end alone", {}, { end_time: END }, { end_time: END }],
    [
      "fills a missing price, and an event with a price is not free",
      { is_free: true },
      { price: sgd(12, 25) },
      { price_min: 12, price_max: 25, currency: "SGD", is_free: false },
    ],
    [
      "keeps a free event free at price 0",
      { is_free: true },
      { price: sgd(0) },
      { price_min: 0, price_max: 0, currency: "SGD", is_free: true },
    ],
  ])("%s", (_what, card, venue, expected) => {
    const ev = event(card);

    expect(applyVenuePatch(ev, patch(venue))).toBe(true);
    expect(ev).toEqual(event({ ...card, ...expected }));
  });

  it.each<[string, Partial<EventInsert>, Partial<VenuePatch>]>([
    ["the page says nothing", {}, {}],
    ["the event has its price", { price_min: 30, price_max: 30 }, { price: sgd(12) }],
    ["the event has the price 0", { price_min: 0, price_max: 0 }, { price: sgd(12) }],
  ])("writes nothing when %s", (_what, card, venue) => {
    const ev = event(card);

    expect(applyVenuePatch(ev, patch(venue))).toBe(false);
    expect(ev).toEqual(event(card));
  });
});
