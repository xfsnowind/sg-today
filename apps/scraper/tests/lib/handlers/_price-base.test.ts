import { describe, it, expect } from "vitest";
import {
  FEE_CONTEXT_RE,
  FREE_ADMISSION_RE,
  asNumber,
  extractJsonLdOffers,
  hasFeeContextBefore,
  readDonation,
  stripPriceHtml,
  toNumber,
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

// Owner, 2026-12-24 (#511): an event that names an amount to donate is not free.
describe("readDonation", () => {
  it.each([
    ["Donation of $300 per tree: Plant-A-Tree Programme at Bulim Park", 300],
    ["Free admission. Donation of $10 welcome.", 10],
    ["Entry by donation: S$5", 5],
    ["Suggested donation $10", 10],
    ["A minimum donation of SGD 20 goes to the shelter", 20],
    ["Donations start at $12.50", 12.5],
    ["$10 donation at the door", 10],
    ["S$15 suggested donation", 15],
    ["Free, but please donate at least $5", 5],
    ["$1,200 per tree", 1200],
    ["免费入场，捐款 $300", 300],
    ["Suggested donation: from $10", 10],
    ["Entry is by donation ($10 suggested)", 10],
    ["donations (min. $5) appreciated", 5],
    ["We welcome a donation of $10", 10],
    ["Payment is made at the door, donation $10", 10],
    ["You make a donation of $10 at the door", 10],
    // "Minimum" and "suggested" are asked of the visitor, whatever comes behind.
    ["Admission by a minimum donation of S$10 for every participant", 10],
    ["Suggested donation: $5 for every adult", 5],
    ["Donation: minimum $5 from every visitor", 5],
    // The first amount is not asked of the visitor, the second is.
    ["The bank will donate $1 for every photo. Suggested donation: $8", 8],
  ])("reads the amount: %s", (text, amount) => {
    expect(readDonation(text)).toBe(amount);
  });

  // The third to the fifth are stored rows of 2026-12-23, and all of them are free.
  it.each([
    ["Free admission. Donations are welcome."],
    ["Instead of a fixed price, simply donate whatever the evening was worth"],
    ["Each donor will receive a $10 McDonald’s gift voucher after completing the blood donation."],
    ["Raffles founded the Institution and donated 2000 Spanish dollars for its inception"],
    ["we don’t involve sales, investments or donations of any kind. $5 for the bus."],
    ["Blood Donation: $10 voucher for every donor"],
    ["We will donate $1 for every photo you post"],
    ["Last year's gala raised a donation of $50,000"],
    // What somebody else gives, or gave.
    ["Last year's event raised donations of $4,000 for children in need."],
    ["For every visitor, the sponsor makes a donation of $5 to the Community Chest."],
    ["The sponsor will make a donation of $5 to the Community Chest."],
    ["A donation of S$2 from every book sold goes to the library fund."],
    ["We'll donate $1 for every photo"],
    ["We’ll donate $1 to the shelter"],
    ["The bank pledges to donate $10 for every sign-up"],
    ["Our sponsors donate $10 to the shelter"],
    ["Built with a donation of $5 million from the family"],
    ["Total donations: $3,200"],
    ["Our sponsor will match every $10 donation"],
    ["The bank matches each $10 donation"],
    ["The bank makes a minimum donation of $10 for every sign-up"],
    // Nothing tells whether the visitor pays it or the organiser gives it.
    ["A donation of $10 for every participant"],
    ["Free admission"],
    [""],
  ])("finds none: %s", (text) => {
    expect(readDonation(text)).toBeNull();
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

describe("FEE_CONTEXT_RE — booking-fee schedules (2026-09-04)", () => {
  // Avenged Sevenfold shipped a visible "S$20" on the live site while the real
  // range was $128–$258. The Kallang detail page carries SISTIC's booking-fee
  // TABLE, and the parser lifted a threshold out of it:
  //
  //   "$6 per ticket for tickets above $60.01; $4 per ticket for tickets
  //    between $40.01 - $60; $3 per ticket for tickets between $20.01 - $40;
  //    $1 per ticket for tickets $20 & below"
  //
  // These are fee TIERS, not ticket prices. `hasFeeContextBefore` missed them
  // because "booking fee" sits ~320 chars earlier — the phrase immediately
  // before the match is only "$1 per ticket for tickets ", which carried no
  // fee token at all. Widening the window was rejected: it would suppress
  // legitimate prices in any long paragraph. Matching the schedule's own
  // phrasing is the narrow fix.
  const SCHEDULE =
    "Booking fees are as follows: $6 per ticket for tickets above $60.01; " +
    "$4 per ticket for tickets between $40.01 - $60; $3 per ticket for tickets " +
    "between $20.01 - $40; $1 per ticket for tickets $20 & below";

  it("treats every threshold in the schedule as fee context", () => {
    // Each "$N" in the tail half of the schedule must be recognised, since any
    // one of them could be the first match a parser lands on.
    for (const needle of ["$60.01", "$40.01", "$20.01", "$20 & below"]) {
      const idx = SCHEDULE.indexOf(needle);
      expect(idx, `"${needle}" not in fixture`).toBeGreaterThan(-1);
      expect(hasFeeContextBefore(SCHEDULE, idx), `missed fee context before ${needle}`).toBe(true);
    }
  });

  it("matches the bare per-ticket phrasing without the word fee nearby", () => {
    const t = "$1 per ticket for tickets $20 & below";
    expect(hasFeeContextBefore(t, t.indexOf("$20"))).toBe(true);
  });

  it("still does NOT suppress a genuine price in a neighbouring sentence", () => {
    // The guard that keeps this ADD narrow: a fee mention in the PREVIOUS
    // sentence must not contaminate a real price.
    const t = "A booking fee applies per ticket. Tickets from $128";
    expect(hasFeeContextBefore(t, t.indexOf("$128"))).toBe(false);
  });

  it("still does NOT suppress a plain ticket price", () => {
    const t = "Tickets $128 - $258";
    expect(hasFeeContextBefore(t, t.indexOf("$128"))).toBe(false);
    expect(hasFeeContextBefore(t, t.indexOf("$258"))).toBe(false);
  });
});

describe("stripPriceHtml", () => {
  it("drops tags, scripts and styles and decodes the entities prices are written with", () => {
    const html =
      "<style>.a{width:$1}</style><p>Price&nbsp;<b>S$20</b>\n &amp; up</p><script>x='S$1'</script>";
    expect(stripPriceHtml(html)).toBe("Price S$20 & up");
  });

  it.each(["&#36;", "&#x24;", "&#X24;", "&dollar;"])("decodes %s, a dollar sign", (entity) => {
    expect(stripPriceHtml(`<p>S${entity}20</p>`)).toBe("S$20");
  });

  it("leaves every other entity as it is", () => {
    expect(stripPriceHtml("<p>S$20 &ndash; S$30</p>")).toBe("S$20 &ndash; S$30");
  });
});

describe("toNumber and asNumber", () => {
  it("reads an amount with thousands separators", () => {
    expect(toNumber("1,288.50")).toBe(1288.5);
  });

  it.each([
    ["1,288", 1288],
    ["1,288.50", 1288.5],
    ["12,345,678", 12345678],
    // The decimal comma of other countries keeps its old reading.
    ["12,50", 12],
    ["1.288,50", 1.288],
    ["1,2885", 1],
  ])("reads the JSON-LD price %s as %d", (raw, amount) => {
    expect(asNumber(raw)).toBe(amount);
  });

  it("reads the thousands comma of an offer", () => {
    const event = { "@type": "Event", offers: { price: "1,288", priceCurrency: "SGD" } };
    const html = `<script type="application/ld+json">${JSON.stringify(event)}</script>`;
    expect(extractJsonLdOffers(html)).toMatchObject({ min: 1288, max: 1288, isFree: false });
  });

  it("reads a JSON-LD price from a number or a string, and nothing else", () => {
    expect(asNumber(38)).toBe(38);
    expect(asNumber("38.50 SGD")).toBe(38.5);
    expect([asNumber("Free"), asNumber(NaN), asNumber(null), asNumber([38])]).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});
