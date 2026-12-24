/**
 * What a run of the visitsg source hands over to be written, for a page of cards and
 * venue pages that the test writes. The cards, the dates, the prices, the ids and the
 * digest records are the real modules. The sites are answers of `fetch`, and the
 * database is the in-memory one.
 *
 * The recorded page of the site is in `visitsg-recorded.test.ts`.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { isEventOver, isSGTMidnight } from "@sg-today/types";
import type { StructureWarning } from "../../src/lib/health/structure-warnings.js";
import { scrapeVisitSG } from "../../src/sources/stb.js";
import { VISITSG } from "../helpers/source-pages.js";
import { page, visit, type Answer } from "../helpers/stub-site.js";
import { renderHealthDigest } from "../lib/render-digest.js";

type Card = Record<string, unknown>;

const SITE = "https://www.visitsingapore.com";
const NHB = "https://www.nhb.gov.sg/acm/whats-on/x";
const SISTIC = "https://www.sistic.com.sg/events/princes0627";

const foodFestival: Card = {
  cardTitle_t: "Singapore Food Festival",
  cardDescription_t: "<p>A celebration of local cuisine</p>",
  cardImageUrl: "/content/dam/img/food-fest.jpg",
  eventStartDate: "04-15-2027",
  eventEndDate: "04-30-2027",
  ctaUrl: "/festivals-events/singapore-food-festival",
  cardPillCategory: ["Food & Drink"],
};
const card = (overrides: Card = {}): Card => ({ ...foodFestival, ...overrides });
/** The page as the site writes it: each card is JSON in an attribute. */
const listing = (cards: Card[]) => {
  const attribute = (c: Card) =>
    JSON.stringify(c)
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&#34;")
      .replaceAll("'", "&#39;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  return `<html><body>${cards.map((c) => `<div data-props="${attribute(c)}"></div>`).join("")}</body></html>`;
};
const jsonLd = (node: object) =>
  `<script type="application/ld+json">${JSON.stringify(node)}</script>`;
const event = (fields: object) => jsonLd({ "@type": "Event", ...fields });

const refused =
  (status: number): Answer =>
  () =>
    new Response("<html>refused</html>", { status });
const unreachable: Answer = () => {
  throw new Error("socket hang up");
};
/** Venue pages, each by its address, or one page for all of them. */
const says =
  (pages: string | Record<string, string>): Answer =>
  (url) =>
    page(typeof pages === "string" ? pages : pages[url], url);

const scrapePage = (answer: Answer, venue: Answer = refused(404)) =>
  visit(scrapeVisitSG, (url, limit) => (url === VISITSG ? answer : venue)(url, limit));
const scrape = (cards: Card[], venue?: Answer) => scrapePage(says(listing(cards)), venue);

/** The row of a page with one card. */
async function rowOf(only: Card, venue?: Answer) {
  const { rows } = await scrape([only], venue);
  expect(rows).toHaveLength(1);
  return rows[0];
}
/** The price a venue page gives the card that links to it. */
async function priceOn(html: string, ctaUrl = NHB) {
  const { price_min, price_max } = await rowOf(card({ ctaUrl }), says(html));
  return [price_min ?? null, price_max ?? null];
}
const digestOf = ({ warnings }: { warnings: StructureWarning[] }) =>
  renderHealthDigest({ expectedEmptySources: ["activesg"], structureWarnings: warnings });

beforeEach(() => {
  db.reset();
  vi.stubEnv("DEEPSEEK_API_KEY", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("scrapeVisitSG", () => {
  it("hands over a row per card of the page", async () => {
    const run = await scrape([
      card(),
      card({
        cardTitle_t: "Night Festival: Art & Lights",
        cardDescription_t: "An evening of art and lights",
        cardImageUrl: "https://cdn.example.com/night.jpg",
        eventStartDate: "08-01-2027",
        eventEndDate: "08-31-2027",
        ctaUrl: "https://www.example.com/festivals-events/night-festival",
        cardPillCategory: ["Arts & Culture", "Family"],
      }),
    ]);

    expect(run.asked).toEqual([`GET ${VISITSG}`]);
    expect(run.outcome).toEqual({ found: 2, created: 2, updated: 0 });
    expect(run.rows).toEqual([
      {
        title: "Singapore Food Festival",
        description: "A celebration of local cuisine",
        // A card gives days without a time: SGT midnight of each (#261; it was
        // UTC midnight, 08:00 SGT).
        start_time: "2027-04-15T00:00:00+08:00",
        end_time: "2027-04-30T00:00:00+08:00",
        // #86: upsertEvents computes the category, so the pills have to reach it.
        _categoryHint: "Food & Drink",
        is_free: false,
        is_sold_out: false,
        ticket_url: "/festivals-events/singapore-food-festival",
        image_url: `${SITE}/content/dam/img/food-fest.jpg`,
        source: "visitsg",
        raw_date_text: null,
        source_id: "festivals-events-singapore-food-festival",
        source_url: "/festivals-events/singapore-food-festival",
      },
      {
        title: "Night Festival: Art & Lights",
        description: "An evening of art and lights",
        start_time: "2027-08-01T00:00:00+08:00",
        end_time: "2027-08-31T00:00:00+08:00",
        _categoryHint: "Arts & Culture Family",
        is_free: false,
        is_sold_out: false,
        ticket_url: "https://www.example.com/festivals-events/night-festival",
        image_url: "https://cdn.example.com/night.jpg",
        source: "visitsg",
        raw_date_text: null,
        source_id: "festivals-events-night-festival",
        source_url: "https://www.example.com/festivals-events/night-festival",
      },
    ]);
  });

  // #636: the page is an attribute, and the description inside it is HTML of its own.
  it("decodes the entities of a description, which the page holds encoded twice", async () => {
    const row = await rowOf(
      card({
        cardTitle_t: 'Pán\'s "Bowls" <live>',
        cardDescription_t:
          "<p>Neil Chua (Ruan &amp; singing bowls)&nbsp;plays &ldquo;ILYSB&rdquo; by P&aacute;n.&nbsp;</p>",
      }),
    );

    expect(row.title).toBe('Pán\'s "Bowls" <live>');
    expect(row.description).toBe("Neil Chua (Ruan & singing bowls) plays “ILYSB” by Pán.");
  });

  it("reads the cards beside one that is not JSON", async () => {
    const broken = '<div data-props="{ broken &#34;cardTitle_t&#34;: &#34;oops&#34;, }"></div>';
    const { rows } = await scrapePage(says(broken + listing([card()])));

    expect(rows.map((row) => row.title)).toEqual(["Singapore Food Festival"]);
  });

  // #120: a full page with no readable card returned `{found: 0}` and read like a quiet
  // day. The page always lists events, so it is a redesign, and the run must fail.
  it.each([
    ["no event card", "<html><body><p>No events right now</p></body></html>", 0],
    [
      "60 KB and no event card",
      `<div data-props="{&quot;items&quot;:[]}">${"x".repeat(60_000)}`,
      0,
    ],
    ["a card marker with no brace before it", '"cardTitle_t": "orphan"', 1],
    ["a card that never closes", '{"cardTitle_t": "unclosed', 1],
    [
      "only cards without a title or in broken JSON",
      `${listing([{ cardTitle_t: "" }])}<div data-props="{&#34;cardTitle_t&#34;: &#34;Light Festival&#34; oops}">`,
      2,
    ],
  ])("fails the run on a page with %s", async (_what, html, markers) => {
    const run = await scrapePage(says(html));

    expect(run.outcome).toEqual({
      throws: expect.stringMatching(
        new RegExp(`\\[visitsg\\] 0 of ${markers} cards read .*"cardTitle_t":`),
      ),
    });
    expect(run.rows).toEqual([]);
  });

  // #71: a refused listing was only a console line, and an outage read like a quiet day.
  it.each<[string, Answer, object]>([
    ["answers HTTP 500", refused(500), { status: 500 }],
    ["cannot be reached", unreachable, { error: expect.stringContaining("socket hang up") }],
  ])("tells the digest when the page %s", async (_what, answer, failure) => {
    const run = await scrapePage(answer);

    expect(run.outcome).toEqual({ found: 0, created: 0, updated: 0 });
    expect(run.rows).toEqual([]);
    expect(run.failures).toEqual([
      expect.objectContaining({ source: "visitsg", urls: [VISITSG], ...failure }),
    ]);
  });
});

// #261, #182: the row says "no time" and is on until its last day has passed.
describe("scrapeVisitSG, how long the event of a card is on", () => {
  it.each([
    ["one day", "12-25-2026", "12-25-2026", "2026-12-25", "2026-12-26"],
    ["two days", "12-31-2026", "01-01-2027", "2027-01-01", "2027-01-02"],
  ])("a card of %s, %s to %s, is on through %s", async (_, from, to, lastDay, dayAfter) => {
    const row = await rowOf(card({ eventStartDate: from, eventEndDate: to }));
    const overAt = (sgt: string) => isEventOver(row, Date.parse(`${sgt}:00+08:00`));

    expect(isSGTMidnight(row.start_time)).toBe(true);
    const clocks = ["00:01", "08:00", "11:01", "23:59"];
    expect(clocks.filter((clock) => overAt(`${lastDay}T${clock}`))).toEqual([]);
    expect(overAt(`${dayAfter}T00:01`)).toBe(true);
  });
});

// The page often gives the weeks it features an event, not the run of the event itself.
describe("scrapeVisitSG, the dates of a card that links to a venue", () => {
  it.each([
    {
      site: "Esplanade, which writes US dates",
      ctaUrl: "https://www.esplanade.com/TheBFG",
      html: event({
        startDate: "4/22/2027 7:30:00 PM +08:00",
        endDate: "5/9/2027 12:00:00 AM +08:00",
      }),
      start: "2027-04-22T19:30:00.000+08:00",
      end: "2027-05-09T00:00:00.000+08:00",
    },
    {
      site: "Gardens by the Bay",
      ctaUrl: "https://www.gardensbythebay.com.sg/whats-on/lilytopia",
      html: event({ startDate: "2027-05-05T10:00:00+08:00", endDate: "2027-05-25T22:00:00+08:00" }),
      start: "2027-05-05T10:00:00+08:00",
      end: "2027-05-25T22:00:00+08:00",
    },
    {
      site: "the National Gallery, whose event is one of a list",
      ctaUrl: "https://www.nationalgallery.sg/exhibitions/special",
      html: jsonLd([
        { "@type": "Organization", name: "NGS" },
        {
          "@type": "Event",
          startDate: "2027-06-15T10:00:00+08:00",
          endDate: "2027-08-30T19:00:00+08:00",
        },
      ]),
      start: "2027-06-15T10:00:00+08:00",
      end: "2027-08-30T19:00:00+08:00",
    },
    {
      site: "Eventbrite",
      ctaUrl: "https://www.eventbrite.sg/e/kidpreneurs-tickets-1986781332448",
      html: event({ startDate: "2027-05-09T11:00:00+08:00", endDate: "2027-05-09T18:00:00+08:00" }),
      start: "2027-05-09T11:00:00+08:00",
      end: "2027-05-09T18:00:00+08:00",
    },
    {
      site: "SISTIC",
      ctaUrl: SISTIC,
      html: event({ startDate: "2027-06-20T14:00:00+08:00", endDate: "2027-06-20T16:30:00+08:00" }),
      start: "2027-06-20T14:00:00+08:00",
      end: "2027-06-20T16:30:00+08:00",
    },
  ])("are those of the page of $site", async ({ ctaUrl, html, start, end }) => {
    const run = await scrape([card({ ctaUrl: `${ctaUrl}?utm_source=visitsg` })], says(html));

    expect(run.asked).toEqual([`GET ${VISITSG}`, `GET ${ctaUrl}`]);
    expect(run.rows).toEqual([expect.objectContaining({ start_time: start, end_time: end })]);
  });

  it("stay as they are for a site that we do not read", async () => {
    const run = await scrape([card({ ctaUrl: "https://www.example.com/some/event" })]);

    expect(run.asked).toEqual([`GET ${VISITSG}`]);
  });

  it("stay as they are when the venue's page cannot be read", async () => {
    const ctaUrl = "https://www.esplanade.com/SomeShow";
    const run = await scrape([card({ ctaUrl })], unreachable);

    expect(run.rows).toEqual([
      expect.objectContaining({
        start_time: "2027-04-15T00:00:00+08:00",
        end_time: "2027-04-30T00:00:00+08:00",
      }),
    ]);
    expect(run.failures).toEqual([
      expect.objectContaining({ source: "visitsg", urls: [ctaUrl], error: "socket hang up" }),
    ]);
  });

  // #598: it was written as "2027-02-30T…", which Postgres refuses with the batch.
  it("stay as they are when the page names a day that does not exist", async () => {
    const run = await scrape(
      [card({ ctaUrl: "https://www.esplanade.com/SomeShow" })],
      says(
        event({
          startDate: "2/30/2027 7:30:00 PM +08:00",
          endDate: "2/31/2027 10:00:00 PM +08:00",
        }),
      ),
    );

    expect(run.rows).toEqual([
      expect.objectContaining({
        start_time: "2027-04-15T00:00:00+08:00",
        end_time: "2027-04-30T00:00:00+08:00",
      }),
    ]);
    expect(run.warnings.map((w) => [w.source, w.kind, w.detail])).toEqual([
      ["visitsg", "unwritten", expect.stringMatching(/^"30 Feb 2027".*no date was read/)],
      ["visitsg", "unwritten", expect.stringMatching(/^"31 Feb 2027".*no date was read/)],
    ]);
  });

  it("are read for the next card when a page will not parse", async () => {
    const pages = {
      "https://www.esplanade.com/broken": event({ startDate: 20270305 }),
      "https://www.esplanade.com/good": event({ startDate: "4/16/2027 8:00:00 PM +08:00" }),
    };
    const { rows } = await scrape(
      Object.keys(pages).map((ctaUrl) => card({ ctaUrl })),
      says(pages),
    );

    expect(rows.map((row) => row.start_time)).toEqual([
      "2027-04-15T00:00:00+08:00",
      "2027-04-16T20:00:00.000+08:00",
    ]);
  });

  // #448 review: pages whose event is an Event subtype were only read since #448.
  it.each([
    {
      // The card's end is midnight of its day: kept next to a 21:00 start, it
      // ends the event before it begins.
      what: "no end, when the page gives a start on the card's last day and no end",
      page: { "@type": "SocialEvent", startDate: "2027-04-30T21:00:00+08:00" },
      start: "2027-04-30T21:00:00+08:00",
      end: null,
    },
    {
      // Not ISO 8601, but it names one instant, and it was read before #448.
      what: "the start as the page writes it, in another format",
      page: { "@type": "Event", startDate: "Fri, 30 Apr 2027 20:00:00 +0800" },
      start: "Fri, 30 Apr 2027 20:00:00 +0800",
      end: null,
    },
    {
      what: "the card's end, when the page's is a placeholder",
      page: {
        "@type": "DanceEvent",
        startDate: "2027-04-20T20:00:00+08:00",
        endDate: "2099-12-31T00:00:00+08:00",
      },
      start: "2027-04-20T20:00:00+08:00",
      end: "2027-04-30T00:00:00+08:00",
    },
  ])("have $what", async ({ page: node, start, end }) => {
    const row = await rowOf(card({ ctaUrl: NHB }), says(jsonLd(node)));

    expect(row).toMatchObject({ start_time: start, end_time: end });
  });
});

describe("scrapeVisitSG, the price of a card that links to a venue", () => {
  const dates = {
    startDate: "2027-05-03T19:30:00+08:00",
    endDate: "2027-05-03T21:30:00+08:00",
  };
  // Audits of 2026-05-03 and 2026-06-21: each of these pages was not read, or its price
  // was not found on it, and the row was stored without one.
  it.each([
    {
      what: "the offer of its structured data",
      ctaUrl: "https://www.gardensbythebay.com.sg/whats-on/lilytopia",
      html: event({ ...dates, offers: { "@type": "Offer", price: "12", priceCurrency: "SGD" } }),
      price: [12, 12],
    },
    {
      what: "the range of its structured data",
      ctaUrl: "https://www.kempinski.com/en/capitol-singapore/events/classics-at-capitol",
      html: event({
        ...dates,
        offers: {
          "@type": "AggregateOffer",
          lowPrice: "45",
          highPrice: "120",
          priceCurrency: "SGD",
        },
      }),
      price: [45, 120],
    },
    {
      what: "the offer, and not the amount in the text",
      ctaUrl: "https://www.kempinski.com/some-event",
      html:
        event({ ...dates, offers: { "@type": "Offer", price: "50", priceCurrency: "SGD" } }) +
        "<p>Tickets from $999. Special VIP packages available.</p>",
      price: [50, 50],
    },
    {
      what: "the Singapore leg of a tour (Dracula)",
      ctaUrl: "https://bigliveco.com/performances/dracula/",
      html: jsonLd({
        "@type": "EventSeries",
        name: "Dracula",
        startDate: "2027-07-03T19:00:00-07:00",
        subEvent: [
          {
            "@type": "DanceEvent",
            startDate: "2027-07-03T19:00:00-07:00",
            location: {
              name: "Orpheum Theatre",
              address: { addressLocality: "San Francisco", addressCountry: "USA" },
            },
            offers: {
              "@type": "AggregateOffer",
              lowPrice: 50,
              highPrice: 59.78,
              priceCurrency: "USD",
            },
          },
          {
            "@type": "DanceEvent",
            startDate: "2027-07-15T20:00:00+08:00",
            location: { address: { addressLocality: "Singapore", addressCountry: "Singapore" } },
            offers: {
              "@type": "AggregateOffer",
              lowPrice: 69,
              highPrice: 79,
              priceCurrency: "SGD",
            },
          },
        ],
      }),
      price: [69, 79],
    },
    {
      what: "the tiers of an NHB museum (Let's Play)",
      ctaUrl: NHB,
      html:
        event(dates) +
        "<p>Asian Civilisations Museum $12 for Singaporeans and Permanent Residents; $25 for " +
        "Foreign Residents / Tourists. Includes admission to all special exhibitions.</p>",
      price: [12, 25],
    },
    {
      what: "the labelled tiers of SAM (Hiroshi Sugimoto)",
      ctaUrl: "https://www.singaporeartmuseum.sg/art-events/exhibitions/hiroshi-sugimoto",
      html:
        event(dates) +
        "<p>Plan Your Visit. Singapore Citizens &amp; PRs: $15 | Tourists and Foreign Residents: $20.</p>",
      price: [15, 20],
    },
    {
      what: "the standard tier, and not the add-ons (Ash 1977)",
      ctaUrl: "https://lamcpresents.com/ash-live-in-singapore/",
      html:
        "<p>Standard: S$158 (Free Standing). Priority Entry Add On: S$30. Meet &amp; Greet " +
        "Add-On: S$150.</p>",
      price: [158, 158],
    },
    {
      what: "the standard tier, and not an add-on for members",
      ctaUrl: "https://lamcpresents.com/ash-live-in-singapore/",
      html: "<p>Standard: S$158. Members Priority Entry Add-On: S$30.</p>",
      price: [158, 158],
    },
    {
      what: "adult and child (Minecraft Experience)",
      ctaUrl: "https://www.minecraftexperience.com/singapore/",
      html: "<p>Price: From $46 for adult and $40 for child.</p>",
      price: [40, 46],
    },
  ])("is $what", async ({ ctaUrl, html, price }) => {
    const row = await rowOf(card({ ctaUrl }), says(html));

    expect(row).toMatchObject({
      price_min: price[0],
      price_max: price[1],
      currency: "SGD",
      is_free: false,
    });
  });

  // #345: a SISTIC event page is a client-rendered Next.js page with no price in it; the
  // rows of its flight payload are named "$1" and "$17".
  const FLIGHT_SCRIPT =
    '<script nonce="x">self.__next_f.push([1,"3:[[\\"$\\",\\"$1\\",\\"c\\",{\\"error\\":\\"$17\\"}]]"])</script>';

  it("is not the $1 and $17 of an inline script", async () => {
    const html = `<html><body><h1>Handel's Messiah</h1>${FLIGHT_SCRIPT}</body></html>`;

    expect(await priceOn(html, SISTIC)).toEqual([null, null]);
  });

  it("is the one a page shows next to such a script", async () => {
    const html = `${FLIGHT_SCRIPT}<p>Standard seats S$88, box seats S$128.</p>`;

    expect(await priceOn(html, SISTIC)).toEqual([88, 128]);
  });

  // A Sentosa page shows no text of its own (20 characters on the recorded events page):
  // its content is the JSON in `__JSS_STATE__`, so that is where its price is.
  it.each([
    'type="application/json"',
    'type = "application/json"',
    "type='application/ld+json'",
    'type="application/vnd.api+json"',
  ])("is read from a JSON data script: %s", async (type) => {
    const state = { fields: { content: { value: "<p>Tickets from $30 per pax.</p>" } } };
    const html = `<div id="root"></div><script ${type} id="__JSS_STATE__">${JSON.stringify(state)}</script>`;

    expect(
      await priceOn(html, "https://www.sentosa.com.sg/en/things-to-do/events/a-party/"),
    ).toEqual([30, 30]);
  });

  // #449: a page that says "free" and also sells a ticket.
  describe("on a page with free admission wording", () => {
    const gallery = readFileSync(
      new URL(
        "../fixtures/recorded/visitsg/003-www-nationalgallery-sg-sg-en-exhibitions-Lai-Foong-Moi-Crossings-html.html",
        import.meta.url,
      ),
      "utf8",
    );
    // The booking-widget config of the live page, which the recording dropped.
    const widget =
      "<script>window.cfg = { selectionFamilyDescription: ' We charge $436 per group of 8 people (including GST). ' };</script>";

    // The page sells a General Admission ticket and names no amount, so there
    // is no price to read instead of the 0. #449 stays open for it.
    it.each([
      ["the recorded National Gallery page", gallery],
      ["that page with its booking-widget script", gallery + widget],
    ])("is still 0 on %s", async (_what, html) => {
      const ctaUrl =
        "https://www.nationalgallery.sg/sg/en/exhibitions/Lai-Foong-Moi-Crossings.html";
      expect(await priceOn(html, ctaUrl)).toEqual([0, 0]);
    });

    it.each([
      "Free admission to most programmes during the festival.",
      "Free admission for all visitors.",
      // Free for everybody, though the sentence starts like the ones below.
      "Free admission for children and their guardians.",
      "Free entry for Kids Carnival 2027. Ride tickets $5 each.",
      // These sell a ticket and are wrong at 0. #449 stays open for them.
      "Tickets $25. Free entry for children under 3.",
      "Entry $15. Complimentary parking after 5pm.",
    ])("is 0 for: %s", async (text) => {
      expect(await priceOn(`<div>${text}</div>`)).toEqual([0, 0]);
    });
  });

  // #449 review: `FROM_PRICE_RE` kept its `lastIndex` between pages, so the
  // second page of a run was read from where the first one matched.
  it("is read from every venue page of one run", async () => {
    const pages = {
      "https://www.nhb.gov.sg/acm/whats-on/a": "<p>Cost: From $10</p>",
      "https://www.nhb.gov.sg/acm/whats-on/b": "<p>Tickets from $30</p>",
    };
    const { rows } = await scrape(
      Object.keys(pages).map((ctaUrl) => card({ ctaUrl })),
      says(pages),
    );

    expect(rows.map((row) => row.price_min)).toEqual([10, 30]);
  });

  it.each<[html: string, min: number | null, max?: number | null]>([
    ["<p>Adults $20. Concession rate of $5 off for seniors.</p>", 20],
    ["<p>Concession rates of $5 off apply to all pass types. Pass $20.</p>", 20],
    ["<p>Tickets $20. Get $5 off your second ticket.</p>", 20],
    ["<p>Early bird $40 ($10 off), door $50.</p>", 40, 50],
    ["<p>Adults $20.</p><p>Members: $5 off</p>", 20],
    // "off" with a place, a time or a menu after it is not a discount.
    ["<p>Entry $20 off-peak, $25 peak.</p>", 20, 25],
    ["<p>Entry $20 off peak, $25 peak.</p>", 20, 25],
    ["<p>Weekday $18 off peak hours.</p>", 18],
    ["<p>$20 off season, $30 in season.</p>", 20, 30],
    ["<p>Tickets $15 Off-Broadway show.</p>", 15],
    ["<p>Tickets $15 off Broadway style show.</p>", 15],
    ["<p>Lunch set $30 off the menu.</p>", 30],
    ["<p>Entry $20 off-site, $25 at the door.</p>", 20, 25],
    ["<p>Tickets $20.</p><p>Minimum spending of $50++ per person at the bar.</p>", null],
    // A `++` price is a restaurant's, so it is not the event's ticket tier.
    ["<p>Set menu S$88++ per person. Corkage S$30.</p>", 30, 88],
    ["<p>Free entry to the light-up. Festive buffet at S$88++ per person.</p>", 0],
    ["<p>Show ticket $45. Dinner and show S$88++ per person.</p>", 45, 88],
    // Amounts that are not a ticket price, and hide the ones beside them.
    ["<p>Minimum order $30 at the bar.</p>", null],
    ["<p>Gift card $50.</p>", null],
    ["<p>Free shipping on orders over $50.</p>", null],
    ["<p>Festival pass US$80.</p>", null],
    ["<p>Festival pass USD $80.</p>", null],
    ["<p>Win S$1000 worth of vouchers. Pass $20.</p>", null],
    // The audit verifier skips these two (`price-verify-generic.test.ts`).
    ["<p>A prize pool of $500.</p>", 500],
    ["<p>PLUS$ card accepted. Pass $20.</p>", 20],
  ])("is the ticket's in %s", async (html, min, max = min) => {
    expect(await priceOn(html)).toEqual([min, max]);
  });
});

describe("scrapeVisitSG, whether a card is free", () => {
  const isFree = async (fields: Card) => {
    const { cardPillCategory: _, ...unlabelled } = card({ cardTitle_t: "X" });
    return (await rowOf({ ...unlabelled, ...fields })).is_free;
  };

  it.each(["Free Programmes", " free events ", "FREE PROGRAMME"])(
    "is said by its pill '%s'",
    async (pill) => {
      expect(await isFree({ cardPillCategory: ["Family", pill] })).toBe(true);
    },
  );

  it("is said by its title", async () => {
    expect(await isFree({ cardTitle_t: "Free Entry Weekend" })).toBe(true);
  });

  it.each([
    "<p>Free admission for all visitors.</p>",
    "<p>Tours, trails, talks. No charge.</p>",
    "Join the orchestra for free pop-up performances at the Botanic Gardens",
    "this free programme blends contemporary dance with pop culture",
    "raising funds for the Breast Cancer Foundation. Free entry.",
    "homegrown brand booths. Free admission, fun for all ages!",
    "a vibrant programme of free live performances.",
    "a series of talks, workshops, and free public programmes.",
    "Free four-day event to explore Singapore's history",
    "Free admission, with free-flow popcorn",
    "Free entry to the fair, with free and ticketed workshops",
    "Admission is free and open to all",
    "A free-admission concert on the lawn",
    "This is a free-of-charge event",
    "Talks that are free-to-attend",
    "Admission is free and ticketed",
    "Admission is free and paid parking is available",
    "The event is ticketed and free to attend",
    "Ticketed and free of charge",
    "This is a free and ticketed event",
    // An amount that nobody pays to come.
    "Free admission. $2 off drinks.",
    "Free admission. S$2 off drinks.",
    "Free admission. Win $1,000 in prizes!",
    "Free admission. Win up to $1,000 in vouchers",
  ])("is said by: %s", async (cardDescription_t) => {
    expect(await isFree({ cardDescription_t })).toBe(true);
  });

  // #478: 3 of the 10 stored rows marked free were ticketed events.
  it.each([
    "360° spatial projection, free-roaming VR adventure and hands-on wow moments",
    "An evening of free-flow drinks and canapés",
    "An exciting range of free and ticketed programmes for families",
    "This includes free and ticketed family-friendly programmes",
    "A mix of ticketed and free performances",
    "Free & paid workshops all weekend",
    "Free &amp; paid workshops all weekend",
    "Free shipping with our SGD 50 voucher. <p>Tickets from S$50.</p>",
    // #511: a "$" with a space or a bracket in front of it was no price.
    "Free gift with every $50 ticket.",
    "Kids enter free. Adults: $25.",
    "Kids enter free ($25 for adults)",
    "$25, free for children under 7",
    "Free admission. Donation of $10 welcome.",
    "Kids enter free. Adults: $25, $5 off for members",
  ])("is not said by: %s", async (cardDescription_t) => {
    expect(await isFree({ cardDescription_t })).toBe(false);
  });
});

/**
 * #96: ENRICH_FETCH_LIMIT counted the venue pages that changed an event, not
 * the pages fetched, so a run of failing venue pages had no bound: 120
 * venue-linked cards meant 120 serial requests of up to 10 s each. The cap is
 * our own budget, so cutting the list must reach the digest as a budget
 * truncation (CLAUDE.md: our own fetch caps still escalate).
 */
describe("scrapeVisitSG, the budget for venue pages", () => {
  const shows = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      card({ ctaUrl: `https://www.esplanade.com/whats-on/2027/show-${i}` }),
    );
  const venuesAsked = (run: { asked: string[] }) =>
    run.asked.filter((r) => r.includes("esplanade.com")).length;

  it("is 50 pages, and the digest hears of the rest", async () => {
    const run = await scrape(shows(120), refused(500));

    expect(venuesAsked(run)).toBe(50);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "visitsg",
        truncation: "budget",
        detail: expect.stringContaining("70 not read"),
      }),
    ]);
  });

  it("is enough for 50 pages, and the digest hears nothing", async () => {
    const run = await scrape(shows(50), refused(500));

    expect(venuesAsked(run)).toBe(50);
    expect(run.warnings).toEqual([]);
  });
});

describe("scrapeVisitSG, the id of a card", () => {
  const idsOf = async (cards: Card[]) =>
    (await scrape(cards)).rows.map((row) => [row.title, row.source_id]);

  it.each([
    ["a link", { ctaUrl: "https://example.com/events/my-event" }, "events-my-event"],
    ["no link", { ctaUrl: undefined, cardTitle_t: "My Great Event!" }, "my-great-event"],
    ["an empty link", { ctaUrl: "", cardTitle_t: "Special Event 2026!" }, "special-event-2026"],
    ["a long link", { ctaUrl: `/${"a".repeat(200)}` }, "a".repeat(120)],
  ])("is made from its path or its title: %s", async (_what, fields, id) => {
    expect((await rowOf(card(fields))).source_id).toBe(id);
  });

  // #263: a home page has no path, so every one of them had the id "". So had
  // a link whose path has no ASCII letter or digit.
  it.each([
    ["https://christmaswonderland.sg/", "christmaswonderland-sg"],
    ["https://www.d23asia.com", "d23asia-com"],
    ["http://d23asia.com/", "d23asia-com"],
    ["https://www.catch.sg/?utm_source=visitsingapore", "catch-sg-utm-source-visitsingapore"],
    ["https://www.example.sg/#tickets", "example-sg-tickets"],
    ["https://a.sg//", "a-sg"],
    ["https://www.a.sg/活动/", "a-sg"],
    ["https://a.sg/活动/?page=2", "a-sg-page-2"],
  ])("names the site of a link whose path names nothing: %s", async (ctaUrl, id) => {
    expect((await rowOf(card({ ctaUrl }))).source_id).toBe(id);
  });

  // Stored rows (2026-12-23). A changed id would leave the stored row behind
  // and write a second one, so a path that names anything keeps its bare slug.
  it.each([
    ["https://www.d23asia.com/sg", "sg"],
    ["https://singaporen.sg/ce", "ce"],
    ["https://afcc.com.sg/2026", "2026"],
    ["https://www.minecraftexperience.com/singapore/", "singapore"],
    ["https://destinations.visa.com/singapore/#discover", "singapore-discover"],
    [
      "https://sg.mofa.go.kr/sg-en/brd/m_2435/view.do?seq=761601",
      "sg-en-brd-m-2435-view-do-seq-761601",
    ],
  ])("is the stored one of %s", async (ctaUrl, id) => {
    expect((await rowOf(card({ ctaUrl }))).source_id).toBe(id);
  });

  /**
   * #263: cards linking to two sites' home pages, or to the same path on two sites, got
   * one id, and upsert's batch dedupe kept the first card and dropped the other without
   * a word. On 2026-12-22 Christmas Wonderland was written and D23 Asia was not.
   */
  const festival = (cardTitle_t: string, ctaUrl: string, overrides: Card = {}) =>
    card({ cardTitle_t, ctaUrl, ...overrides });

  it("is another one on another site: two home pages", async () => {
    expect(
      await idsOf([
        festival("Christmas Wonderland", "https://christmaswonderland.sg/"),
        festival("D23 Asia", "https://www.d23asia.com/"),
      ]),
    ).toEqual([
      ["Christmas Wonderland", "christmaswonderland-sg"],
      ["D23 Asia", "d23asia-com"],
    ]);
  });

  it("is another one on another site: of the same path, the first card keeps the bare id", async () => {
    expect(
      await idsOf([
        festival("A Festival", "https://a-festival.sg/events/"),
        festival("Another Festival", "https://www.another-festival.com/events/"),
      ]),
    ).toEqual([
      ["A Festival", "events"],
      ["Another Festival", "another-festival-com-events"],
    ]);
  });

  it("is held by an undated card too, which is not written", async () => {
    expect(
      await idsOf([
        festival("A Festival", "https://a-festival.sg/events/", { eventStartDate: "" }),
        festival("Another Festival", "https://www.another-festival.com/events/"),
      ]),
    ).toEqual([["Another Festival", "another-festival-com-events"]]);
  });

  it("is one for a page that is linked twice", async () => {
    expect(
      await idsOf([
        festival("A Festival", "https://a-festival.sg/events/"),
        festival("A Festival", "https://www.a-festival.sg/events"),
      ]),
    ).toEqual([
      ["A Festival", "events"],
      ["A Festival", "events"],
    ]);
  });
});

/** A card with a title and its own link. */
const show = (title: string, overrides: Card = {}) =>
  card({
    cardTitle_t: title,
    ctaUrl: `/festivals-events/${title.toLowerCase().replaceAll(" ", "-")}`,
    ...overrides,
  });
const venueShow = (overrides: Card = {}) =>
  card({ cardTitle_t: "Princes of the Night", ctaUrl: SISTIC, ...overrides });
const venueEvent = event({
  startDate: "2027-06-20T14:00:00+08:00",
  endDate: "2027-06-20T16:30:00+08:00",
});

/**
 * #264: a card whose `eventStartDate` was missing or not MM-DD-YYYY was stored
 * as starting at scrape time, so it showed as starting today on every run and
 * the digest said nothing. Such a card is not written and the digest names it
 * under Watch; a page where no card has a readable start (a format change at
 * STB) fails the run.
 */
describe("scrapeVisitSG, a card with no readable start date (#264)", () => {
  const ISO = "2027-01-10";

  it.each([
    ["no eventStartDate", undefined, "none"],
    // The shape the hand-written fixture listing-embedded-cards-2026-06-21 carries.
    ["an ISO eventStartDate", "2027-07-26T00:00:00+08:00", '"2027-07-26T00:00:00+08:00"'],
  ])("is not written, and the digest watches it: %s", async (_what, eventStartDate, shown) => {
    const run = await scrape([show("Dated Show"), show("Open House", { eventStartDate })]);

    expect(run.rows.map((row) => row.title)).toEqual(["Dated Show"]);
    const { subject, text } = await digestOf(run);
    expect(text).toContain(
      "⚠️ Watch (1):\n" +
        "  - visitsg: 1 of 2 cards have no readable eventStartDate (expected MM-DD-YYYY), so " +
        `this run did not write them: Open House (eventStartDate: ${shown}).\n`,
    );
    expect(text).not.toContain("Needs action");
    expect(subject).toBe("[SG Today] Scrape: 0 events, 0 auto-fixed, 0 need review");
  });

  it("fails the run when no card on the page has a readable one", async () => {
    const run = await scrape([
      show("A", { eventStartDate: ISO }),
      show("B", { eventStartDate: "" }),
    ]);

    expect(run.outcome).toEqual({
      throws: expect.stringMatching(
        /0 of 2 cards have a readable eventStartDate \(expected MM-DD-YYYY\).*A \(eventStartDate: "2027-01-10"\)/,
      ),
    });
    expect(run.rows).toEqual([]);
  });

  // PR #391 review: a format change at STB that leaves one MM-DD-YYYY card read
  // `found: 1` and a Watch line, so the subject stayed calm while the source
  // was all but gone. More than half the cards undated is a parse break.
  it("is watched when it is one of half the cards", async () => {
    const run = await scrape([
      show("Dated A"),
      show("Iso A", { eventStartDate: ISO }),
      show("Dated B"),
      show("Iso B", { eventStartDate: ISO }),
    ]);

    expect(run.rows.map((row) => row.title)).toEqual(["Dated A", "Dated B"]);
    const { subject, text } = await digestOf(run);
    expect(text).toContain(
      "⚠️ Watch (1):\n" +
        "  - visitsg: 2 of 4 cards have no readable eventStartDate (expected MM-DD-YYYY), so " +
        'this run did not write them: Iso A (eventStartDate: "2027-01-10"); ' +
        'Iso B (eventStartDate: "2027-01-10").\n',
    );
    expect(text).not.toContain("Needs action");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it("escalates as a date format change when it is one of more than half", async () => {
    const run = await scrape([
      show("Dated A"),
      show("Iso A", { eventStartDate: ISO }),
      show("Iso B", { eventStartDate: ISO }),
    ]);

    expect(run.rows.map((row) => row.title)).toEqual(["Dated A"]);
    const { subject, text } = await digestOf(run);
    expect(text).toContain(
      "⛔ Needs action (1):\n" +
        "  - visitsg: the page loaded, but the parser could not read it (2 of 3 cards have no " +
        "readable eventStartDate (expected MM-DD-YYYY), more than half, so the date format " +
        'likely changed at STB and this run did not write them). Saw "Iso A ' +
        '(eventStartDate: "2027-01-10"); Iso B (eventStartDate: "2027-01-10")".',
    );
    expect(text).not.toContain("⚠️ Watch");
    expect(subject).toContain("ACTION REQUIRED");
  });

  // PR #391 review: before #264 the venue page's JSON-LD replaced the made-up
  // start of a card that links to an allow-listed venue. Such a card is read
  // from its venue page first, and left out only if that page has no date.
  it("is written when its venue page gives the start", async () => {
    const run = await scrape(
      [show("Dated Show"), venueShow({ eventStartDate: "" })],
      says(venueEvent),
    );

    expect(run.rows.map((r) => [r.title, r.start_time, r.end_time])).toEqual([
      ["Dated Show", "2027-04-15T00:00:00+08:00", "2027-04-30T00:00:00+08:00"],
      ["Princes of the Night", "2027-06-20T14:00:00+08:00", "2027-06-20T16:30:00+08:00"],
    ]);
    expect(run.warnings).toEqual([]);
  });

  it("is not written when its venue page has no date either", async () => {
    const run = await scrape(
      [show("Dated Show"), venueShow({ eventStartDate: "" })],
      says("<html><body>No JSON-LD here</body></html>"),
    );

    expect(run.asked).toEqual([`GET ${VISITSG}`, `GET ${SISTIC}`]);
    expect(run.rows.map((row) => row.title)).toEqual(["Dated Show"]);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        selector: "eventStartDate",
        detail:
          "1 of 2 cards have no readable eventStartDate (expected MM-DD-YYYY), so this run did " +
          "not write them",
        sample: 'Princes of the Night (eventStartDate: "")',
        kind: "unwritten",
      }),
    ]);
  });
});

// PR #475 review: an end date the calendar does not have used to roll over a
// day ("04-31-2026" read 1 May). Read as nothing, it left a months-long show
// listed on its first day only, and no line in the digest said so.
describe("scrapeVisitSG, a card with an unreadable end date (#269)", () => {
  const ending = (title: string, eventEndDate: string) =>
    show(title, { eventStartDate: "01-10-2027", eventEndDate });
  const endsOf = (run: { rows: { title: string; end_time?: string | null }[] }) =>
    Object.fromEntries(run.rows.map((row) => [row.title, row.end_time]));

  it("keeps the show on until that month's last day, and names it in the digest", async () => {
    const run = await scrape([
      ending("Good Show", "04-30-2027"),
      ending("Long Show", "04-31-2027"),
      ending("Leap Show", "02-29-2027"),
      ending("Fine Show", "06-20-2027"),
    ]);

    expect(endsOf(run)).toEqual({
      "Good Show": "2027-04-30T00:00:00+08:00",
      "Long Show": "2027-04-30T00:00:00+08:00",
      "Leap Show": "2027-02-28T00:00:00+08:00",
      "Fine Show": "2027-06-20T00:00:00+08:00",
    });
    const { subject, text } = await digestOf(run);
    expect(text).toContain(
      "⚠️ Watch (1):\n" +
        "  - visitsg: 2 of 4 cards have no readable eventEndDate (expected MM-DD-YYYY), so they " +
        "end on the last day of that month, or have no end: " +
        'Long Show (eventEndDate: "04-31-2027"); Leap Show (eventEndDate: "02-29-2027").\n',
    );
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it("stores no end for one that names no month, and escalates when most cards do", async () => {
    const run = await scrape([
      ending("A", "15-04-2027"),
      ending("B", "2027-04-15T00:00:00+08:00"),
      ending("C", "06-20-2027"),
    ]);

    expect(endsOf(run)).toEqual({ A: null, B: null, C: "2027-06-20T00:00:00+08:00" });
    const { subject, text } = await digestOf(run);
    expect(text).toContain("2 of 3 cards have no readable eventEndDate");
    expect(subject).toContain("ACTION REQUIRED");
  });

  it("says nothing about a card with no end date, or one the venue page ends", async () => {
    const run = await scrape(
      [ending("No End", ""), venueShow({ eventEndDate: "06-31-2027" })],
      says(venueEvent),
    );

    expect(endsOf(run)).toEqual({
      "No End": null,
      "Princes of the Night": "2027-06-20T16:30:00+08:00",
    });
    expect(run.warnings).toEqual([]);
  });
});
