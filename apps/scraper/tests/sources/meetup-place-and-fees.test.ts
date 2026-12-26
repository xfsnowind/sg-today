/**
 * What a meetup group brings along from another country (#893): its clock, its currency, or the
 * whole meetup. And a fee that only the gentlemen pay. The nodes are those of 2026-12-25, without
 * the hosts' numbers.
 */
import { describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { scrapeMeetup } from "../../src/sources/meetup.js";
import { renderHealthDigest } from "../lib/render-digest.js";
import { jsonLd, MEETUP_API, siteWith, type Body } from "../helpers/source-pages.js";
import { BAD_ANSWERS, visit, type Answer } from "../helpers/stub-site.js";

const PAGES = "https://www.meetup.com/g/events/";

const MOGAMBO = {
  name: "Mogambo Bar & Restaurant",
  address: "3 Canton St, #01-01, Singapore 049745",
  city: "Singapore",
  country: "sg",
};
const SPORT_HALL = { name: "Punggol Team Sport Hall", city: "Singapore", country: "SG" };
/** Of an online event, as the listing has it. */
const ONLINE = { eventType: "ONLINE", venue: { name: "Online event", city: "", country: "" } };

const meetup = (more: object) => ({
  id: "1",
  title: "Asian Background Social: Lounge Asia Singapore (Easy English) @7pm",
  description: "Meet people.",
  dateTime: "2027-01-02T19:00:00+08:00",
  endTime: "2027-01-02T23:59:00+08:00",
  eventType: "PHYSICAL",
  venue: MOGAMBO,
  feeSettings: null,
  ...more,
});

/** A run over a listing of these meetups. The page of each is given by its number. */
async function scrape(nodes: object[], pages: Record<number, Body | Answer> = {}) {
  const edges = nodes.map((node, i) => ({
    node: { ...node, id: `${i + 1}`, eventUrl: `${PAGES}${i + 1}/` },
  }));
  const pageInfo = { hasNextPage: false, endCursor: null };
  return await visit(
    scrapeMeetup,
    siteWith({
      [MEETUP_API]: { data: { recommendedEvents: { pageInfo, edges } } },
      ...Object.fromEntries(Object.entries(pages).map(([n, body]) => [`${PAGES}${n}/`, body])),
    }),
  );
}

/** The page of a meetup, at a place in this country. */
const pageIn = (addressCountry: string, more: object = {}) =>
  jsonLd({
    location: {
      "@type": "Place",
      name: "A hall",
      address: { "@type": "PostalAddress", addressLocality: "A town", addressCountry },
    },
    ...more,
  });

const instants = ({ start_time, end_time }: ScraperEvent) =>
  [start_time, end_time].map((time) => new Date(time!).toISOString());
const digestOf = ({ failures, warnings }: Awaited<ReturnType<typeof scrape>>) =>
  renderHealthDigest({ fetchFailures: failures, structureWarnings: warnings });

describe("meetup: the clock of a group in another country (#893)", () => {
  it("is the clock on the wall, when the meetup is in Singapore", async () => {
    const run = await scrape([
      meetup({ dateTime: "2027-01-02T19:00:00+10:00", endTime: "2027-01-02T23:59:00+10:00" }),
      meetup({ dateTime: "2026-06-28T09:00:00+07:00", endTime: null }),
    ]);

    expect(instants(run.rows[0])).toEqual(["2027-01-02T11:00:00.000Z", "2027-01-02T15:59:00.000Z"]);
    expect(run.rows[1]).toMatchObject({ start_time: "2026-06-28T01:00:00.000Z", end_time: null });
    expect(run.asked).toHaveLength(1);
  });

  it("is an instant, when the meetup is online", async () => {
    const online = {
      ...ONLINE,
      dateTime: "2026-12-26T08:00:00+07:00",
      endTime: "2026-12-26T09:30:00+07:00",
    };
    const page = jsonLd({ startDate: online.dateTime, endDate: online.endTime });
    const run = await scrape([meetup(online)], { 1: page });

    expect(instants(run.rows[0])).toEqual(["2026-12-26T01:00:00.000Z", "2026-12-26T02:30:00.000Z"]);
  });

  it("is the clock on the wall, when only its page says that it is in Singapore", async () => {
    const times = { dateTime: "2027-01-02T19:00:00+10:00", endTime: "2027-01-02T23:59:00+10:00" };
    const run = await scrape([meetup({ ...times, venue: null })], {
      1: pageIn("sg", { startDate: times.dateTime, endDate: times.endTime }),
    });

    expect(instants(run.rows[0])).toEqual(["2027-01-02T11:00:00.000Z", "2027-01-02T15:59:00.000Z"]);
  });
});

describe("meetup: the currency of a group in another country (#893)", () => {
  const GAME = { venue: SPORT_HALL, feeSettings: { amount: 5.2, currency: "AUD" } };
  const PAY_NOW = "• Paynow $5.20 to the host.";

  it.each([
    ["is the Singapore dollar, for a fee by PayNow", { ...GAME, description: PAY_NOW }, "SGD"],
    [
      "is it too, when cash is refused",
      { ...GAME, description: "$5.20 a player. No cash, PayNow only." },
      "SGD",
    ],
    [
      "is it too, when nothing says where the meetup is",
      { ...GAME, venue: null, description: PAY_NOW },
      "SGD",
    ],
    ...["No cash - PayNow only.", "PayNow (cash not accepted)", "Don't forget to PayNow $5.20"].map(
      (text): [string, object, string] => [
        `is it too, for ${JSON.stringify(text)}`,
        { ...GAME, description: text },
        "SGD",
      ],
    ),
    ...["We do not accept PayNow.", "PayNow is unavailable today.", "Cash only, can't take PayNow."].map(
      (text): [string, object, string] => [
        `stays, for ${JSON.stringify(text)}`,
        { ...GAME, description: text },
        "AUD",
      ],
    ),
    ["stays, without a word on how to pay", GAME, "AUD"],
    [
      "stays, when the host takes no PayNow",
      { ...GAME, description: "$5.20 by card. Sorry, no PayNow." },
      "AUD",
    ],
    [
      "stays, when PayNow is not accepted",
      { ...GAME, description: "$5.20 by card, PayNow is not accepted." },
      "AUD",
    ],
    [
      "stays, when the text asks for it by name",
      { ...GAME, description: "Pay AUD 5.20 on Meetup, or PayNow S$4.80." },
      "AUD",
    ],
    ["stays, for a button to pay now", { ...GAME, description: "Pay now to save a seat!" }, "AUD"],
    [
      "stays, for an online meetup",
      { ...ONLINE, description: PAY_NOW, feeSettings: { amount: 6, currency: "EUR" } },
      "EUR",
    ],
  ])("%s", async (_what, more, currency) => {
    const run = await scrape([meetup(more)], { 1: jsonLd({}) });

    const { amount } = (more as typeof GAME).feeSettings;
    expect(run.rows).toEqual([
      expect.objectContaining({ price_min: amount, price_max: amount, currency, is_free: false }),
    ]);
  });
});

describe("meetup: a meetup that is free for the ladies (#893)", () => {
  it.each([
    [
      "👩 LADIES — FREE ENTRY (RSVP required)\n👨 GENTS — SGD 20 cash, payable to your host.",
      [20, 20],
    ],
    [
      "👩 Ladies: FREE (advance RSVP required)\n👨 Gents: SGD 20 cash\nFREE entry for ladies",
      [20, 20],
    ],
    ["Ladies: $10\nGents: $25", [10, 25]],
    ["Free entry for ladies and gents aged 21–45.", null],
    ["Women who raised SGD 5000 for charity share their story. Free entry.", null],
    ["Men: we raised SGD 500 last year. Free entry.", null],
    ["Women: SGD 5000 raised so far. Free entry.", null],
    ["Guys, SGD 10 for the first 20 who sing! Free entry.", null],
  ])("%s", async (description, price) => {
    const run = await scrape([meetup({ title: "Meet New Friends | Ladies FREE", description })]);

    const [price_min, price_max] = price ?? [null, null];
    expect(run.rows).toEqual([
      expect.objectContaining({ is_free: price === null, price_min, price_max }),
    ]);
  });
});

describe("meetup: a meetup in another country (#893)", () => {
  /** The one that was on the site: "HYBRID", without a venue in the listing. */
  const MANILA = { title: "From Copilot to Coding Agent", eventType: "HYBRID", venue: null };
  const manilaPage = jsonLd({
    startDate: "2027-01-02T20:00:00+08:00",
    location: [
      { "@type": "VirtualLocation", url: `${PAGES}1/` },
      {
        "@type": "Place",
        address: { "@type": "PostalAddress", addressLocality: "Manila", addressCountry: "ph" },
      },
    ],
  });

  it("is not on the site, and the digest names it", async () => {
    const run = await scrape(
      [
        meetup(MANILA),
        meetup({
          title: "Durian Night",
          venue: { name: "Hall", city: "Johor Bahru", country: "my" },
        }),
        meetup({ title: "Hike", venue: null }),
      ],
      { 1: manilaPage, 3: pageIn("SG") },
    );

    expect(run.rows.map(({ title }) => title)).toEqual(["Hike"]);
    const { subject, text } = await digestOf(run);
    expect(text).toContain(
      "✅ No action needed (1):\n" +
        "  - meetup: 2 shows outside Singapore are not on the site, by choice: " +
        "From Copilot to Coding Agent (Manila, ph); Durian Night (Hall, Johor Bahru, my).\n",
    );
    expect(text).not.toContain("Watch");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  const JOHOR = { name: "Mount Austin", city: "Johor Bahru", country: "my" };
  const DAY_TRIP =
    "Meet at Woodlands MRT, Singapore at 8am. We take the bus to Johor together, back by 9pm.";

  it("stays when it is a trip that starts in Singapore, and the digest asks for a look", async () => {
    const run = await scrape(
      [
        meetup({ title: "Durian Day", description: DAY_TRIP, venue: JOHOR }),
        meetup({ title: "Makan Day", description: `${"x".repeat(600)}\n${DAY_TRIP}`, venue: null }),
      ],
      { 2: pageIn("MY") },
    );

    expect(run.rows.map(({ title }) => title)).toEqual(["Durian Day", "Makan Day"]);
    const { subject, text } = await digestOf(run);
    expect(text).toContain(
      "⚠️ Watch (2):\n" +
        "  - meetup: 1 is in another country, but its text gives a place to meet in Singapore, so " +
        "it is on the site: Durian Day (Mount Austin, Johor Bahru, my).\n",
    );
    expect(text).not.toContain("No action needed");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it.each([
    ["**Meeting point:** Kranji MRT Exit B, 7.30am", true],
    ["Pick-up at 7.30am @ Tanah Merah Ferry Terminal", true],
    ["We gather at Jurong East and cross at Tuas", true],
    ["Departs from HarbourFront at 9am", true],
    ["Meet founders from Singapore and Johor", false],
    ["Meet the team in person. Our speaker joins from Singapore", false],
    ["Our meetup for friends of Singapore, held at the mall", false],
    ["Meet at the mall in Johor Bahru", false],
  ])("one in Johor whose text says %j is a trip: %s", async (description, isTrip) => {
    const run = await scrape([meetup({ description, venue: JOHOR })]);

    expect(run.rows).toHaveLength(isTrip ? 1 : 0);
  });

  it.each([
    ["Singapore written in full", { ...SPORT_HALL, country: "Singapore" }, undefined],
    ["Singapore by a code that we do not know", { ...SPORT_HALL, country: "SGP" }, 'code "sgp"'],
    ["a country written in full", { ...JOHOR, country: "Malaysia" }, 'code "malaysia"'],
    ["a town that the country contradicts", { ...SPORT_HALL, country: "us" }, "names Singapore"],
  ])("stays with %s", async (_what, venue, reported) => {
    const run = await scrape([meetup({ venue })]);

    expect(run.rows).toHaveLength(1);
    expect(run.warnings).toEqual(
      reported
        ? [
            expect.objectContaining({
              subject: "1",
              detail: expect.stringContaining(reported),
              kind: "unwritten",
            }),
          ]
        : [],
    );
  });

  it("has the clock on the wall with a page that writes Singapore in full", async () => {
    const times = { dateTime: "2027-01-02T19:00:00+10:00", endTime: null };
    const run = await scrape([meetup({ ...times, venue: null })], { 1: pageIn("Singapore") });

    expect(run.rows[0].start_time).toBe("2027-01-02T11:00:00.000Z");
    expect(run.warnings).toEqual([]);
  });

  describe("when Meetup changes how it writes the country", () => {
    const here = (country: string, count: number) =>
      Array.from({ length: count }, () => meetup({ venue: { ...SPORT_HALL, name: "", country } }));

    it.each(["SGP", "si", "my"])("to %j, all stay and the subject says so", async (country) => {
      const venue = { name: "A hall", country };
      const run = await scrape([
        ...here("sg", 2),
        ...[1, 2, 3, 4, 5, 6].map(() => meetup({ venue })),
      ]);

      expect(run.rows).toHaveLength(8);
      expect(run.warnings).toHaveLength(1);
      const { subject, text } = await digestOf(run);
      expect(subject).toContain("ACTION REQUIRED");
      expect(text).toContain(
        "6 of 8 meetups are not in Singapore by their country, more than 5, so Meetup has " +
          "probably changed how it writes the country — all are written, also those abroad",
      );
      expect(text).toContain(`Saw "countries: ${country.toLowerCase()}"`);
    });

    it("but trips that start in Singapore say nothing of that", async () => {
      const run = await scrape([
        ...here("sg", 2),
        ...[1, 2, 3, 4, 5, 6].map(() => meetup({ description: DAY_TRIP, venue: JOHOR })),
        meetup({ title: "Agents", venue: { name: "A hall", city: "Manila", country: "ph" } }),
      ]);

      expect(run.rows).toHaveLength(8);
      expect(run.rows.map(({ title }) => title)).not.toContain("Agents");
      expect((await digestOf(run)).subject).not.toContain("ACTION REQUIRED");
    });

    it("but five of them are only abroad", async () => {
      const run = await scrape([
        ...here("sg", 2),
        ...[1, 2, 3, 4, 5].map(() => meetup({ venue: JOHOR })),
      ]);

      expect(run.rows).toHaveLength(2);
      expect(run.warnings.map(({ kind }) => kind)).toEqual(Array(5).fill("overseas"));
    });
  });

  it("stays when it is online: anybody in Singapore can join", async () => {
    const run = await scrape([meetup(ONLINE)], { 1: manilaPage });

    expect(run.rows).toHaveLength(1);
    expect(run.warnings).toEqual([]);
  });

  it("stays when its page fails, which the digest reports", async () => {
    const run = await scrape([meetup(MANILA)], { 1: BAD_ANSWERS["HTTP 500"] });

    expect(run.rows).toHaveLength(1);
    expect(run.failures.map(({ urls }) => urls)).toEqual([[`${PAGES}1/`]]);
  });

  it("stays when its page names no country, which the digest reports", async () => {
    const pages = { 1: jsonLd({}), 2: pageIn("sg"), 3: pageIn("sg") };
    const run = await scrape(
      [1, 2, 3].map(() => meetup(MANILA)),
      pages,
    );

    expect(run.rows).toHaveLength(3);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "meetup",
        detail:
          "1 of 3 listed events have no usable country, so this run wrote no country for them",
        kind: "unwritten",
      }),
    ]);
  });
});
