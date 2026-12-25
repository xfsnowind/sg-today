/**
 * What luma's listing gets wrong (#891): it calls a class free whose fee is paid at the door, it
 * says nothing of the price of a sold-out event, and it dates a page that only collects names. The
 * titles, tickets and texts are those that luma served on 2026-12-25, without the hosts' numbers.
 */
import { describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { scrapeLuma } from "../../src/sources/luma.js";
import { renderHealthDigest } from "../lib/render-digest.js";
import { BAD_ANSWERS, visit, type Answer } from "../helpers/stub-site.js";
import { jsonLd, LUMA, lumaEntry, nextData, siteWith, type Body } from "../helpers/source-pages.js";

const FREE = { is_free: true, price: null, max_price: null, is_sold_out: false };
/** What luma says of an event whose every ticket is gone. */
const SOLD_OUT = { is_free: false, price: null, max_price: null, is_sold_out: true };
/** The same with places left: the host approves each guest, and nobody pays. */
const APPROVED = { ...SOLD_OUT, is_sold_out: false, require_approval: true };

const FREE_TICKET = { type: "free", cents: null, currency: null, is_hidden: false };
const ticket = (cents: number, more: object = {}) => ({
  type: "fiat-price",
  cents,
  currency: "sgd",
  is_hidden: false,
  ...more,
});

interface Listed {
  name?: string;
  tickets?: object;
  /** What its own page answers. */
  page?: Body | Answer;
}

/** An event page: its text, its tickets when it names them, and whether one can be had. */
const eventPage = (
  description: string,
  ticket_types: object[] | undefined = [FREE_TICKET],
  availability: string | null = "InStock",
) =>
  jsonLd({
    startDate: "2027-01-01T11:00:00.000Z",
    description,
    ...(availability && {
      offers: [{ "@type": "Offer", availability: `https://schema.org/${availability}` }],
    }),
  }) + nextData({ initialData: { data: { ticket_types } } });

const entry = (n: number, { name, tickets = FREE }: Listed) => {
  const { event, ...rest } = lumaEntry(n);
  return { ...rest, ticket_info: tickets, event: { ...event, name: name ?? event.name } };
};

/** A run over a listing of these events, whose pages say nothing of money unless they are given. */
async function scrape(listed: Listed[], more: Record<string, Body | Answer> = {}) {
  const pages = listed.map(({ page: body }, i): [string, Body | Answer] => [
    `${LUMA}/meetup-${i + 1}`,
    body ?? eventPage("Meet people."),
  ]);
  return await visit(
    scrapeLuma,
    siteWith({
      [`${LUMA}/singapore`]: nextData({
        initialData: { data: { events: listed.map((event, i) => entry(i + 1, event)) } },
      }),
      [`${LUMA}/discover/singapore/`]: nextData({ initialEvents: [] }),
      ...Object.fromEntries(pages),
      ...more,
    }),
  );
}

const feeOf = ({ is_free, price_min, price_max, currency, _feeUnread }: ScraperEvent) => ({
  is_free,
  price: [price_min, price_max],
  currency,
  ...(_feeUnread && { unread: _feeUnread }),
});
/** Of an event whose page was read and does not tell. */
const NOT_CLEAR = { is_free: false, price: [null, null], currency: "SGD", unread: "unclear" };
const NOTHING_KNOWN = { is_free: false, price: [null, null], currency: "SGD", unread: true };
const IS_FREE = { is_free: true, price: [null, null], currency: "SGD" };
const costs = (from: number, to = from) => ({ is_free: false, price: [from, to], currency: "SGD" });

describe("luma: a page that only collects names is no event (#891)", () => {
  /** Each with the first lines of its own page. */
  const NO_EVENTS = [
    [
      "Waitlist: Get Better Results from AI Agents in One Day (For Non-Technical Professionals)",
      "Interested in the next workshop? Register here to hear when new dates are announced...\n" +
        "You've been using AI chat for a while now.",
    ],
    [
      "Creative Building with Meng To Waitlist",
      "Unable to attend the upcoming session, but still interested to keep updated on the next?\n" +
        "RSVP to leave your details here.",
    ],
    [
      "Founders Co-working Monday - Call For Interest",
      "this is an interest check. sign up if you'd actually show up.\nthe format\nmondays, 10am to 6pm.",
    ],
  ];
  const [WAITLIST] = NO_EVENTS;

  it("does not write it when its page says so, and the digest names each", async () => {
    const run = await scrape([
      {},
      ...NO_EVENTS.map(([name, text]) => ({ name, page: eventPage(text) })),
    ]);

    expect(run.rows.map(({ title }) => title)).toEqual(["Meetup 1"]);
    // Their pages come first: without them the site would show all three.
    expect(run.asked.filter((asked) => asked.includes("/meetup-"))).toEqual(
      [2, 3, 4, 1].map((n) => `GET ${LUMA}/meetup-${n}`),
    );
    const { text, subject } = await renderHealthDigest({ structureWarnings: run.warnings });
    expect(text).toContain(
      "✅ No action needed (1):\n" +
        "  - luma: 3 pages that only collect names for a later event are not on the site, by " +
        `choice: ${NO_EVENTS.map(([name]) => name).join("; ")}.\n`,
    );
    expect(text).not.toContain("Watch");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it.each([
    "From Waitlist to Paying Customers: a GTM workshop",
    "Building a Waitlist That Converts",
    "How we got 10,000 people on our waitlist",
    "Founders Dinner | FULL, join waitlist",
    "SOLD OUT - join the waitlist: Founders Dinner",
    "Founders Dinner (FULL) - waitlist available",
    "Founders Dinner - Waitlist",
    "Founders Dinner [Waitlist]",
    "Waitlist: Founders Dinner",
    "Call for Interest Groups: Community Fair",
    "Interest Check: Run Club",
  ])("keeps %j, whose page does not say so, and the digest asks for a look", async (name) => {
    const run = await scrape([{ name, page: eventPage("Dinner with other founders, at 7pm.") }]);

    expect(run.rows.map(({ title }) => title)).toEqual([name]);
    const { text, subject } = await renderHealthDigest({ structureWarnings: run.warnings });
    expect(text).toContain(
      "⚠️ Watch (1):\n  - luma: evt-1 may only collect names for a later event, but its page did " +
        `not say so, so it is on the site: ${name}.`,
    );
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it.each<[string, Listed]>([
    ["is not read", { page: BAD_ANSWERS["HTTP 500"] }],
    ["does not say whether one can register", { page: eventPage(WAITLIST[1], undefined, null) }],
    ["says it far below", { page: eventPage(`${"A dinner. ".repeat(40)}${WAITLIST[1]}`) }],
  ])("keeps one whose page %s, and the digest asks for a look", async (_what, more) => {
    const run = await scrape([{ name: WAITLIST[0], ...more }]);

    expect(run.rows).toHaveLength(1);
    expect(run.warnings).toContainEqual(
      expect.objectContaining({ subject: "evt-1", sample: WAITLIST[0], kind: "unwritten" }),
    );
  });

  const full = (text: string) => eventPage(text, [FREE_TICKET], "SoldOut");
  it.each<[string, Listed]>([
    ["that is full and has a waitlist", { name: "Founders Dinner - Waitlist", page: full("7pm.") }],
    [
      "that is full, whose text asks for a name",
      { name: "Waitlist: Founders Dinner", page: full("Leave your details here for a seat.") },
    ],
    [
      "that has a price",
      {
        name: WAITLIST[0],
        tickets: { ...FREE, is_free: false, price: { cents: 2000, currency: "sgd" } },
        page: eventPage(WAITLIST[1]),
      },
    ],
    ["whose text says that it has a waitlist", { page: eventPage("If full, join the waitlist.") }],
    ["whose text asks for a name", { page: eventPage("Cannot come? Leave your details here.") }],
    ["of an interest group", { name: "AI Interest Group: Agents" }],
  ])("keeps an event %s", async (_what, event) => {
    const run = await scrape([event]);

    expect(run.rows).toHaveLength(1);
    expect(run.warnings).toEqual([]);
  });
});

describe("luma: what an event costs that the listing does not price (#891)", () => {
  it.each([
    [
      "a class whose fee goes to the host",
      { page: eventPage("Sneakers are required!\nClass Fee: $45 per class\nPayment via PayNow") },
      costs(45),
    ],
    [
      "a class that is cheaper for several sessions",
      { page: eventPage("Class fee:\n$45 for 1 session\n$85 for 2 sessions\nPayment via PayNow") },
      costs(45),
    ],
    [
      "a sold-out event",
      { tickets: SOLD_OUT, page: eventPage("A lecture.", [ticket(3500), ticket(6000)]) },
      costs(35, 60),
    ],
    [
      "a sold-out event with a ticket that its page hides",
      {
        tickets: SOLD_OUT,
        page: eventPage("A lecture.", [ticket(3500), ticket(500, { is_hidden: true })]),
      },
      costs(35),
    ],
    [
      "a sold-out event in another currency",
      { tickets: SOLD_OUT, page: eventPage("A lecture.", [ticket(1800, { currency: "usd" })]) },
      { ...costs(18), currency: "USD" },
    ],
    [
      "a sold-out event that had a free ticket too",
      { tickets: SOLD_OUT, page: eventPage("A lecture.", [FREE_TICKET, ticket(3500)]) },
      IS_FREE,
    ],
    [
      "a sold-out event whose text has the fee and whose tickets have none",
      { tickets: SOLD_OUT, page: eventPage("Class fee: $45", []) },
      costs(45),
    ],
    ["a free event", { page: eventPage("Meet people. Free entry.") }, IS_FREE],
    ["a meetup whose host approves each guest", { tickets: APPROVED }, IS_FREE],
    [
      "a free event that names other money",
      { page: eventPage("Bring a gift of value under $10. The victim left $2 million behind.") },
      IS_FREE,
    ],
  ] satisfies [string, Listed, object][])("%s", async (_what, event, fee) => {
    const run = await scrape([event]);

    expect(run.rows.map(feeOf)).toEqual([fee]);
    expect(run.warnings).toEqual([]);
  });

  it.each([
    "Free event. No-show fee: $20 if you do not turn up.",
    "RSVP and come.\nNo-show fee: $20",
    "Late cancellation fee: $15",
    "Entry: free. Drinks from $12.",
    "Drinks price: $12",
    "Admission: Free\n$15 for a drink if you want one",
    "Tickets to the main conference cost $499; this side event is free.",
    "Bring cash.\nThe entry fee of the museum next door: $25",
    "Our group raised $5,000 for charity.\nMoney raised: $5,000",
    "Cost: Free (worth $80)",
  ])("%j is no price of a free event", async (text) => {
    const run = await scrape([{ page: eventPage(text) }]);

    expect(run.rows.map(feeOf)).toEqual([IS_FREE]);
    expect(run.warnings).toEqual([]);
  });

  it.each([
    ["💰 Class Fee: S$45 per class, no refund for a no-show", costs(45)],
    ["**Course fee:** SGD 120 - SGD 150", costs(120, 150)],
    ["Entry fee: $10\nDrinks: $12", costs(10)],
    ["Tickets: $26 at the door", costs(26)],
    ["Class Fee: SGD $45 per class", costs(45)],
    ["Class Fee: SGD$45", costs(45)],
    ["Class Fee: 45 SGD", costs(45)],
    ["Class Fee - $45", costs(45)],
    ["Class Fee $45", costs(45)],
    ["Fees (per pax): $45", costs(45)],
    ["Price per class: $45", costs(45)],
  ])("%j is one, though the ticket of luma is free", async (text, fee) => {
    const run = await scrape([{ page: eventPage(`Come and dance.\n${text}`) }]);

    expect(run.rows.map(feeOf)).toEqual([fee]);
  });

  it.each([
    "Free event for members of the club.\nTickets: $499 for the conference on the next day",
    "Fee: $10 deposit, returned at the door",
    "Drop-in fee: $25",
    "Entrance fee is S$20, pay at the door.",
  ])("%j is unclear, so nothing is written and the digest says so", async (text) => {
    const run = await scrape([{ page: eventPage(text) }, {}, {}]);

    expect(run.rows.map(feeOf)).toEqual([NOT_CLEAR, IS_FREE, IS_FREE]);
    expect(run.warnings).toEqual([
      expect.objectContaining({ selector: "event pages fee", kind: "unwritten" }),
    ]);
  });

  it.each<[string, object[]]>([
    ["no ticket", []],
    ["only a ticket that the page hides", [ticket(3500, { is_hidden: true })]],
    ["a ticket for money without an amount", [ticket(0, { cents: null })]],
  ])("an event that is not free by the listing, with %s, is not called free", async (_what, types) => {
    const run = await scrape([{ tickets: SOLD_OUT, page: eventPage("A lecture.", types) }, {}, {}]);

    expect(run.rows.map(feeOf)).toEqual([NOT_CLEAR, IS_FREE, IS_FREE]);
    expect(run.warnings).toEqual([
      expect.objectContaining({ selector: "event pages fee", kind: "unwritten" }),
    ]);
  });

  it("keeps the price of the listing", async () => {
    const tickets = { ...FREE, is_free: false, price: { cents: 2000, currency: "sgd" } };
    const run = await scrape([{ tickets, page: eventPage("Fee: $45", [ticket(4500)]) }]);

    expect(run.rows.map(feeOf)).toEqual([costs(20)]);
  });
});

describe("luma: an event whose page was not read is not called free (#891)", () => {
  it("one whose page fails", async () => {
    const run = await scrape([{ page: BAD_ANSWERS["HTTP 500"] }, {}]);

    expect(run.rows.map(feeOf)).toEqual([NOTHING_KNOWN, IS_FREE]);
    expect(run.failures.map(({ urls }) => urls)).toEqual([[`${LUMA}/meetup-1`]]);
  });

  it("the ones after a page that the site refuses", async () => {
    const run = await scrape([{}, { page: BAD_ANSWERS["HTTP 429"] }, {}]);

    expect(run.rows.map(feeOf)).toEqual([IS_FREE, NOTHING_KNOWN, NOTHING_KNOWN]);
    expect(run.warnings.map(({ detail }) => detail)).toEqual([
      "read 1 of 3 event pages before the site refused one, so the start times and the fees of " +
        "the rest are not checked this run",
    ]);
  });

  it("all of them, when the site refuses a listing page", async () => {
    const run = await scrape([{}], {
      [`${LUMA}/discover/singapore/family`]: BAD_ANSWERS["HTTP 403"],
    });

    expect(run.rows.map(feeOf)).toEqual([NOTHING_KNOWN]);
  });

  it("one whose page has no text, and the digest says so", async () => {
    const run = await scrape([{ page: "<html></html>" }, {}, {}]);

    expect(run.rows.map(feeOf)).toEqual([NOTHING_KNOWN, IS_FREE, IS_FREE]);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "luma",
        detail: "1 of 3 listed events have no usable fee, so this run wrote no fee for them",
        sample: "Meetup 1",
        kind: "unwritten",
      }),
    ]);
  });

  it("one that is not called free by the listing and whose page has no tickets", async () => {
    const run = await scrape([{ tickets: SOLD_OUT, page: jsonLd({ description: "A lecture." }) }]);

    expect(run.rows.map(feeOf)).toEqual([NOTHING_KNOWN]);
    // Every page of the run, so luma has changed them.
    expect(run.warnings.map(({ kind }) => kind)).toEqual([undefined]);
  });
});
