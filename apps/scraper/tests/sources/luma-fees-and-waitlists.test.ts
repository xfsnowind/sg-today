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

/** An event page: its text, and its tickets when it names them. */
const eventPage = (description: string, ticket_types: object[] | undefined = [FREE_TICKET]) =>
  jsonLd({ startDate: "2027-01-01T11:00:00.000Z", description }) +
  nextData({ initialData: { data: { ticket_types } } });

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
  ...(_feeUnread && { unread: true }),
});
const NOTHING_KNOWN = { is_free: false, price: [null, null], currency: "SGD", unread: true };
const IS_FREE = { is_free: true, price: [null, null], currency: "SGD" };
const costs = (from: number, to = from) => ({ is_free: false, price: [from, to], currency: "SGD" });

describe("luma: a page that only collects names is no event (#891)", () => {
  const NO_EVENTS = [
    "Waitlist: Get Better Results from AI Agents in One Day (For Non-Technical Professionals)",
    "Creative Building with Meng To Waitlist",
    "Founders Co-working Monday - Call For Interest",
  ];

  it("does not write it, and the digest names each", async () => {
    const run = await scrape([
      { name: NO_EVENTS[0] },
      {},
      ...NO_EVENTS.slice(1).map((name) => ({ name })),
    ]);

    expect(run.rows.map(({ title }) => title)).toEqual(["Meetup 2"]);
    // Nothing on such a page is needed, so it is not asked for.
    expect(run.asked.filter((asked) => asked.includes("/meetup-"))).toEqual([
      `GET ${LUMA}/meetup-2`,
    ]);
    const { text, subject } = await renderHealthDigest({ structureWarnings: run.warnings });
    expect(text).toContain(
      "✅ No action needed (1):\n" +
        "  - luma: 3 pages that only collect names for a later event are not on the site, by " +
        `choice: ${NO_EVENTS.join("; ")}.\n`,
    );
    expect(text).not.toContain("Watch");
    expect(subject).not.toContain("ACTION REQUIRED");
  });

  it.each([
    ["whose text says that a full event has a waitlist", {}, "If it is full, join the waitlist."],
    ["that is full", { name: "Pottery Night [Waitlist]" }, "Meet people."],
    ["that is full, in other words", { name: "Pottery Night - waitlist only" }, "Meet people."],
    ["of an interest group", { name: "AI Interest Group: Agents" }, "Meet people."],
  ])("keeps an event %s", async (_what, event, text) => {
    const run = await scrape([{ ...event, page: eventPage(text) }]);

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
