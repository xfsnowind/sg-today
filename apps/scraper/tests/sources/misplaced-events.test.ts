/**
 * Four events of the week of 28 December 2026 that were in the wrong place, or under the wrong
 * category or price (#895), each as its source gave it on 2026-12-25. Beside each is an event that
 * looks alike and is right as it is.
 */
import { describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { buildKeywordRules } from "../../src/lib/category/category-anchor.js";
import { categorizeEvent } from "../../src/lib/category/categorize.js";
import { readTicketClasses } from "../../src/lib/handlers/eventbrite.js";
import { normalizeEvent } from "../../src/sources/meetup.js";
import { scrapeNatGallery } from "../../src/sources/national-gallery.js";
import { renderHealthDigest } from "../lib/render-digest.js";
import { jsonLd, NATGALLERY, natgalleryUrl, sitemap, siteWith } from "../helpers/source-pages.js";
import { visit } from "../helpers/stub-site.js";

describe("the National Gallery's exhibition in Shanghai", () => {
  /** The gallery writes its own address on every page, also on that of a show elsewhere. */
  const page = (name: string, place: string) =>
    jsonLd({
      name,
      startDate: "2026-12-08T10:00:00+08:00",
      endDate: "2027-04-07T18:00:00+08:00",
      location: {
        "@type": "Place",
        name: place,
        address: {
          "@type": "PostalAddress",
          streetAddress: "1 St Andrew's Road",
          addressLocality: "Singapore",
          addressCountry: "SG",
        },
      },
    });

  it("is not on the site, and the digest names it", async () => {
    const run = await visit(
      () => scrapeNatGallery({ sleep: async () => {} }),
      siteWith({
        [NATGALLERY]: sitemap([1, 2, 3, 4, 5].map(natgalleryUrl)),
        [natgalleryUrl(1)]: page(
          "Lim Tze Peng: A Singapore Story in Ink",
          "Shanghai Art Museum, 205 Shangnan Road, Pudong New District, Shanghai, P. R. China",
        ),
        [natgalleryUrl(2)]: page(
          "Tokyo and Singapore",
          "National Gallery Singapore, City Hall Wing, Level 3, Tokyo Room",
        ),
        [natgalleryUrl(3)]: page("Ink", "City Hall Wing, Level 4, Wu Guanzhong Gallery"),
        // The gallery leaves its own name out of half of its places.
        [natgalleryUrl(4)]: page("Fans", "Supreme Court Wing, Level 3, Paris Room"),
        [natgalleryUrl(5)]: page("Sale", "Padang Atrium, London Counter"),
      }),
    );

    expect(run.rows.map(({ title }) => title)).toEqual([
      "Tokyo and Singapore",
      "Ink",
      "Fans",
      "Sale",
    ]);
    const { subject, text } = await renderHealthDigest({ structureWarnings: run.warnings });
    expect(text).toContain(
      "✅ No action needed (1):\n" +
        "  - natgallery: 1 show outside Singapore is not on the site, by choice: " +
        "Lim Tze Peng: A Singapore Story in Ink (Shanghai Art Museum, 205 Shangnan Road, " +
        "Pudong New District, Shanghai, P. R. China).\n",
    );
    expect(text).not.toContain("Watch");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it("is not on the site either when a hall abroad has the name of a wing (made up)", async () => {
    const run = await visit(
      () => scrapeNatGallery({ sleep: async () => {} }),
      siteWith({
        [NATGALLERY]: sitemap([1, 2].map(natgalleryUrl)),
        [natgalleryUrl(1)]: page("Ink abroad", "Hong Kong City Hall, Low Block"),
        [natgalleryUrl(2)]: page("Ink", "City Hall Wing, Level 4, Wu Guanzhong Gallery"),
      }),
    );

    expect(run.rows.map(({ title }) => title)).toEqual(["Ink"]);
  });
});

describe("a support group for adults, in a bar", () => {
  const categoriesOf = (title: string, description: string) => {
    const event = normalizeEvent({
      id: "1",
      title,
      description,
      dateTime: "2026-12-30T18:30:00+08:00",
      eventUrl: "https://www.meetup.com/g/events/1/",
      feeSettings: { amount: 10, currency: "SGD" },
    });
    // As `upsertEvents` reads the row and the label.
    const label = event._categoryHint ? `${event._categoryHint} ` : "";
    return categorizeEvent({
      title: label + event.title,
      description: event.description,
      source: "meetup",
      isFree: event.is_free,
      priceMin: event.price_min,
      priceMax: event.price_max,
    }).categories;
  };
  // The text that the site stores ends before the age.
  const LONG = "Maybe you wake up with your heart racing. ".repeat(12);

  it("is not for families", () => {
    const text =
      `You may have spoken to your friends and family countless times. ${LONG}` +
      "All participants must be at least 18 years old and agree to our participation guidelines.";
    expect(categoriesOf("Heartbreak Support – You're Not Alone", text)).toEqual(["others"]);
    expect(categoriesOf("Family Matters (Adults Only)", LONG)).toEqual(["others"]);
  });

  it.each([
    ["Merry Xmas - Annual Xmas Party", `Come with family and friends! ${LONG}`],
    [
      "Parents' Circle",
      `A support group for the whole family. ${LONG}Children under 18 must come with an adult.`,
    ],
    ["Family Day", "Kids welcome. The rooftop bar is adults only."],
    ["Family Picnic", "Kids welcome. All guests must be at least 18 years old to buy a drink."],
  ])("%s is", (title, text) => {
    expect(categoriesOf(title, text)).toEqual(["family"]);
  });
});

describe("a port management course", () => {
  const categoriesOf = (title: string, description: string) =>
    categorizeEvent({ title, description, source: "eventbrite", isFree: false, priceMin: 9795 })
      .categories;

  it.each([
    [
      "6th GPF Executive Prog on Global Ports Mgt, 4-8 Jan 2027,  Singapore",
      "Global Ports Forum presents the 6th GPF Global Ports Management Executive Program, 4-8 Jan 2027,  Singapore",
    ],
    [
      "4th GPF Exe Prog on Global Ports Adv Mgt, 4-13 Jan 27, Singapore",
      "Global Ports Forum presents the 4th Global Ports Advanced Management Executive Program, 4-13 Jan 27, Singapore",
    ],
    ["Leadership", "An executive programme for managers."],
  ])("%s is a workshop", (title, description) => {
    expect(categoriesOf(title, description)).toEqual(["workshops"]);
  });

  // The rule that made these courses `music`: learned on 2026-12-03 from one club night.
  it.each(["presents", "Presents:", "proudly presents", "presented by"])(
    'teaches no rule for "%s"',
    (anchor) => {
      const title = `Rabbit's Hole ${anchor} Mariah Xmas with Tackhey`;
      expect(buildKeywordRules({ title, source: "eventbrite" }, ["music"], anchor)).toEqual([]);
    },
  );

  it("still learns from the name behind that word", () => {
    const title = "GIVE. presents TRANCY aka TRANCEMASTER KRAUSE";
    expect(buildKeywordRules({ title, source: "eventbrite" }, ["music"], "give. presents")).toEqual(
      [expect.objectContaining({ keyword: "give. presents", category: "music" })],
    );
  });
});

describe("a summit whose only ticket registers an interest", () => {
  const free = { cost: undefined, free: true, category: "admission", on_sale_status: "AVAILABLE" };
  const priceOf = (...names: string[]) =>
    readTicketClasses({ is_free: true, ticket_classes: names.map((name) => ({ ...free, name })) })
      ?.price;

  it("is not free: its price is not known yet", () => {
    expect(priceOf("Interest Only")).toBeNull();
    expect(priceOf("Female (register your interest)", "Male (register your interest)")).toBeNull();
  });

  it.each([
    [["General Admission"]],
    [["Interest Only", "General Admission"]],
    [["Waitlist"]],
    [[]],
  ])("is free with the tickets %j", (names) => {
    expect(priceOf(...names)).toMatchObject({ isFree: true });
  });
});
