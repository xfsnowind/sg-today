/**
 * What `upsertEvents` decides to write, as values: scraped events and stored
 * rows in, rows to send out. No database, not even a fake one, so each rule has
 * its whole table of cases here. That the rows reach the tables, and in which
 * order the requests go, is `upsert.test.ts`.
 */
import { describe, expect, it } from "vitest";
import type { ScraperEvent } from "@sg-today/types";
import {
  countWritten,
  keepFirstPerSourceId,
  planUpsert,
  selectBackstopTargets,
  type StoredRow,
  type UpsertContext,
} from "../../src/lib/store/upsert-plan.js";
import { takesCachedAnswer } from "../../src/lib/category/categorize.js";

const NOW = Date.parse("2026-04-10T00:00:00.000Z");

/** A scraped event that says nothing about price, sale or review. Stored as `others`. */
function event(over: Partial<ScraperEvent> = {}): ScraperEvent {
  return {
    title: "Random Mystery Gathering",
    start_time: "2026-04-13T12:00:00.000Z",
    is_free: false,
    source: "sistic",
    source_id: "a",
    ...over,
  };
}

function stored(over: Partial<StoredRow> = {}): StoredRow {
  return {
    start_time: "2026-04-13T12:00:00+00:00",
    end_time: null,
    raw_date_text: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    image_url: null,
    review_status: null,
    reviewed_at: null,
    is_free: false,
    price_min: null,
    price_max: null,
    currency: "SGD",
    on_sale_at: null,
    is_sold_out: false,
    is_sold_out_known: false,
    ...over,
  };
}

function plan(
  events: ScraperEvent[],
  rows: Record<string, StoredRow> = {},
  over: Partial<UpsertContext> = {},
) {
  return planUpsert(events, {
    source: events[0].source,
    stored: new Map(Object.entries(rows)),
    keywords: [],
    nowMs: NOW,
    ...over,
  });
}

/** The row planned for one event, over the row stored under its id, if any. */
function rowFor(over: Partial<ScraperEvent>, before?: Partial<StoredRow>) {
  const { requests } = plan([event(over)], before ? { a: stored(before) } : {});
  expect(requests).toHaveLength(1);
  expect(requests[0]).toHaveLength(1);
  return requests[0][0];
}

describe("planUpsert: the row of a new event", () => {
  it("carries what the source sent, and the columns every row states", () => {
    expect(rowFor({ language: "en", _pendingOnSaleText: "5 Jun 2026" })).toEqual({
      title: "Random Mystery Gathering",
      start_time: "2026-04-13T12:00:00.000Z",
      language: "en",
      source: "sistic",
      source_id: "a",
      category: ["others"],
      is_free: false,
      is_recurring: false,
      schedule_pattern: null,
      is_sold_out: false,
      is_sold_out_known: false,
      source_url: null,
      ticket_url: null,
    });
  });

  it("leaves the scraped events and the stored rows as they were", () => {
    const events = [
      event({ _feeUnread: true, image_url: null, review_status: null }),
      event({ source_id: "b", is_recurring: true, raw_date_text: "Every Saturday" }),
    ];
    const rows = {
      a: stored({ image_url: "https://x.sg/a.jpg", review_status: "confirmed", price_min: 5 }),
    };
    const before = structuredClone({ events, rows });

    plan(events, rows);

    expect({ events, rows }).toEqual(before);
  });
});

describe("planUpsert: what a row keeps from the stored one", () => {
  const OLD = "https://cdn.example.com/old.jpg";
  const NEW = "https://cdn.example.com/new.jpg";
  const JUNE = "2026-06-01T02:00:00.000Z";
  const JULY = "2026-07-01T02:00:00.000Z";
  const SOLD_OUT = { is_sold_out: true, is_sold_out_known: true };
  const ON_SALE = { is_sold_out: false, is_sold_out_known: true };
  const UNKNOWN = { is_sold_out: false, is_sold_out_known: false };

  it.each<[string, Partial<ScraperEvent>, Partial<StoredRow>, object]>([
    ["image: none this run", { image_url: null }, { image_url: OLD }, { image_url: OLD }],
    ["image: an empty one", { image_url: "" }, { image_url: OLD }, { image_url: OLD }],
    ["image: not mentioned", {}, { image_url: OLD }, { image_url: OLD }],
    ["image: a new one", { image_url: NEW }, { image_url: OLD }, { image_url: NEW }],
    ["image: none ever", { image_url: null }, {}, { image_url: null }],
    [
      "review: null over confirmed",
      { review_status: null },
      { review_status: "confirmed" },
      { review_status: "confirmed" },
    ],
    [
      "review: null over a flag",
      { review_status: null },
      { review_status: "needs_review" },
      { review_status: null },
    ],
    // Until #401 a verdict replaced the operator's confirmation, and the time with it.
    [
      "review: a date from DeepSeek over confirmed",
      { review_status: "auto_resolved" },
      { review_status: "confirmed" },
      { review_status: "confirmed" },
    ],
    [
      "review: a flag over confirmed",
      { review_status: "needs_review" },
      { review_status: "confirmed" },
      { review_status: "confirmed" },
    ],
    ["release: none this run", { on_sale_at: null }, { on_sale_at: JUNE }, { on_sale_at: JUNE }],
    ["release: not mentioned", {}, { on_sale_at: JUNE }, { on_sale_at: JUNE }],
    ["release: moved", { on_sale_at: JULY }, { on_sale_at: JUNE }, { on_sale_at: JULY }],
    ["sold out: not known this run", { is_sold_out: false }, SOLD_OUT, SOLD_OUT],
    ["sold out: on sale again", ON_SALE, SOLD_OUT, ON_SALE],
    [
      "sold out: looked and found nothing",
      { is_sold_out: false, _soldOutObserved: true },
      SOLD_OUT,
      UNKNOWN,
    ],
    ["sold out: never known", {}, { is_sold_out: true, is_sold_out_known: false }, UNKNOWN],
  ])("%s", (_, sent, before, written) => {
    expect(rowFor(sent, before)).toMatchObject(written);
  });

  // Naming the column would put the row in a request of its own.
  it("does not name review_status or an end on a confirmed row the source is silent about", () => {
    const row = rowFor({}, { review_status: "confirmed", end_time: "2026-04-13T14:00:00+00:00" });

    expect(row).not.toHaveProperty("review_status");
    expect(row).not.toHaveProperty("end_time");
  });

  it("keeps nothing for an event stored under another id", () => {
    const { requests } = plan([event({ source_id: "b" })], { a: stored({ image_url: OLD }) });

    expect(requests[0][0]).not.toHaveProperty("image_url");
  });
});

// #827. The run through the source and the database is eventbrite-unread-description.test.ts.
describe("planUpsert: an event whose description was not read", () => {
  const LISTED = {
    source: "eventbrite",
    start_time: "2026-04-20T00:00:00.000Z",
    end_time: "2026-04-20T04:00:00.000Z",
    raw_date_text: "2026-04-20 08:00",
  } as const;
  const DESCRIBED = {
    start_time: "2026-04-13T11:00:00+00:00",
    end_time: "2026-04-13T13:00:00+00:00",
    raw_date_text: "2026-04-20 08:00 | to 2026-04-20 12:00 | desc: Doors open on 13 April at 7pm",
    review_status: "auto_resolved",
  };
  const unread = (over: Partial<ScraperEvent>, before: Partial<StoredRow>) => {
    const listedAs = "2026-04-20 08:00 | to 2026-04-20 12:00";
    const ev = event({ ...LISTED, _descriptionUnread: listedAs, ...over });
    const { requests, drifts, keepSessionsOf } = plan([ev], { a: stored(before) });
    return { row: requests[0][0], drifts, keepsSessions: keepSessionsOf.has("a") };
  };
  const times = ({ start_time, end_time, raw_date_text }: Partial<StoredRow>) => ({
    start_time,
    end_time,
    raw_date_text,
  });

  it("keeps the times read before, and names no column that it did not have", () => {
    const { row, keepsSessions } = unread({}, DESCRIBED);

    expect(row).toMatchObject(times(DESCRIBED));
    expect(keepsSessions).toBe(true);
    expect(row).not.toHaveProperty("_descriptionUnread");
    expect(row).not.toHaveProperty("review_status");
    expect(row).not.toHaveProperty("recurrence_pattern");
  });

  it.each<[string, Partial<ScraperEvent>, Partial<StoredRow>]>([
    ["the description was read", { _descriptionUnread: undefined }, DESCRIBED],
    [
      "the listing has another start now",
      { _descriptionUnread: "2026-04-19 08:00 | to 2026-04-20 12:00" },
      DESCRIBED,
    ],
    [
      "the listing has another end now",
      { _descriptionUnread: "2026-04-20 08:00 | to 2026-04-20 13:00" },
      DESCRIBED,
    ],
    [
      "the stored time is that of the listing",
      {},
      { ...DESCRIBED, raw_date_text: "2026-04-20 08:00" },
    ],
    ["nothing says where the stored time is from", {}, { ...DESCRIBED, raw_date_text: null }],
    [
      "the stored time is over",
      {},
      {
        ...DESCRIBED,
        start_time: "2026-04-08T11:00:00+00:00",
        end_time: "2026-04-08T13:00:00+00:00",
      },
    ],
  ])("takes the times of the listing when %s", (_, over, before) => {
    const { row, keepsSessions } = unread(over, before);

    expect(row).toMatchObject(times(LISTED));
    expect(keepsSessions).toBe(false);
  });

  it("does not report an event that the operator confirmed as moved", () => {
    const { row, drifts, keepsSessions } = unread({}, { ...DESCRIBED, review_status: "confirmed" });

    expect(row).toMatchObject(times(DESCRIBED));
    expect(drifts).toEqual([]);
    expect(keepsSessions).toBe(true);
  });
});

describe("planUpsert: fee, currency and free", () => {
  const NO_PRICE_KEYS = { price_min: undefined, price_max: undefined, currency: undefined };
  const pick = (row: object) => {
    const { is_free, price_min, price_max, currency } = row as ScraperEvent;
    return { is_free, price_min, price_max, currency };
  };

  it.each<[string, Partial<ScraperEvent>, object]>([
    ["silent about the price", {}, { is_free: false, ...NO_PRICE_KEYS }],
    [
      "free",
      { is_free: true },
      { is_free: true, price_min: null, price_max: null, currency: "SGD" },
    ],
    [
      "free, and says 0",
      { is_free: true, price_min: 0, price_max: 0 },
      { is_free: true, price_min: 0, price_max: 0, currency: "SGD" },
    ],
    [
      "called free, with a fee",
      { is_free: true, price_min: 0, price_max: 12 },
      { is_free: false, price_min: 0, price_max: 12, currency: "SGD" },
    ],
    [
      "priced in another currency",
      { price_min: 20, currency: "USD" },
      { is_free: false, price_min: 20, price_max: undefined, currency: "USD" },
    ],
    [
      "priced, with a null currency",
      { price_max: 20, currency: null as never },
      { is_free: false, price_min: undefined, price_max: 20, currency: "SGD" },
    ],
  ])("an event that is %s", (_, sent, written) => {
    expect(pick(rowFor(sent))).toEqual(written);
  });

  // #346, #441: the page that names the fee was not read this run.
  it.each<[string, Partial<ScraperEvent>, Partial<StoredRow> | undefined, object]>([
    [
      "takes the stored fee over the card's free",
      { is_free: true, price_min: 0, price_max: 0, currency: "SGD" },
      { price_min: 50, price_max: 80, currency: "USD" },
      { is_free: false, price_min: 50, price_max: 80, currency: "USD" },
    ],
    [
      "takes a stored fee with only an upper bound",
      {},
      { price_max: 12 },
      { is_free: false, price_min: null, price_max: 12, currency: "SGD" },
    ],
    [
      "takes the stored free",
      {},
      { is_free: true },
      { is_free: true, price_min: null, price_max: null, currency: "SGD" },
    ],
    [
      "is the card's word when nothing is stored",
      { is_free: true },
      undefined,
      { is_free: true, price_min: null, price_max: null, currency: "SGD" },
    ],
  ])("a row marked _feeUnread %s", (_, sent, before, written) => {
    expect(pick(rowFor({ ...sent, _feeUnread: true }, before))).toEqual(written);
  });

  // #891: luma says "free", and the text of the page names a fee that cannot be read.
  it.each<[string, Partial<StoredRow>, object]>([
    [
      "keeps a stored fee",
      { price_min: 45, price_max: 45, currency: "SGD" },
      { is_free: false, price_min: 45, price_max: 45, currency: "SGD" },
    ],
    ["does not keep a stored free", { is_free: true }, { is_free: false, ...NO_PRICE_KEYS }],
  ])("a row whose page is unclear about the fee %s", (_, before, written) => {
    expect(pick(rowFor({ is_free: false, _feeUnread: "unclear" }, before))).toEqual(written);
  });

  it("does not read the stored fee for a row whose fee was read", () => {
    const row = rowFor({ is_free: true }, { price_min: 50, price_max: 80, currency: "USD" });

    expect(pick(row)).toEqual({ is_free: true, price_min: null, price_max: null, currency: "SGD" });
  });

  // Owner, 2026-12-24 (#511). Whatever the source, for the text a reader sees.
  it.each<[string, Partial<ScraperEvent>]>([
    ["title", { title: "Donation of $10 per tree: Plant-A-Tree Programme" }],
    ["description", { description: "Free admission. Donation of $10 welcome." }],
  ])("asks the donation that the %s of a free event names", (_, text) => {
    const row = rowFor({ ...text, is_free: true });

    expect(pick(row)).toEqual({ is_free: false, price_min: 10, price_max: 10, currency: "SGD" });
    expect(row.category).not.toContain("free");
  });

  it.each<[string, Partial<ScraperEvent>, object]>([
    [
      "keeps an event free when the donation has no amount",
      { is_free: true, description: "Free admission. Donations are welcome." },
      { is_free: true, price_min: null, price_max: null, currency: "SGD" },
    ],
    [
      "keeps the fee of an event that also takes donations",
      { price_min: 20, price_max: 40, currency: "SGD", description: "Suggested donation $5" },
      { is_free: false, price_min: 20, price_max: 40, currency: "SGD" },
    ],
    [
      "takes no donation for the price of a ticket that no page gave",
      { description: "A suggested donation of $20 supports the elephants" },
      { is_free: false, ...NO_PRICE_KEYS },
    ],
  ])("%s", (_, sent, written) => {
    expect(pick(rowFor(sent))).toEqual(written);
  });

  it("takes the category's free tag from the corrected flag", () => {
    expect(rowFor({ title: "Jazz Concert", is_free: true }).category).toEqual(["music", "free"]);
    expect(rowFor({ title: "Jazz Concert", is_free: true, price_min: 9 }).category).toEqual([
      "music",
    ]);
  });
});

describe("planUpsert: category", () => {
  const YOGA = {
    keyword: "mystery gathering",
    category: "sports",
    source: null,
    match_scope: "both" as const,
    priority: 5,
  };

  it.each<[string, Partial<ScraperEvent>, string[], boolean]>([
    ["no label", {}, ["others"], false],
    ["a blank label", { _categoryHint: "  " }, ["others"], false],
    ["a label no rule knows", { _categoryHint: "Something Unnamed" }, ["others"], false],
    ["a label that names a category", { _categoryHint: "Workshop" }, ["workshops"], true],
    [
      "a label beside a title that names one",
      { title: "Jazz Concert", _categoryHint: "Workshop" },
      ["music", "workshops"],
      false,
    ],
  ])("with %s", (_, sent, category, lifted) => {
    const { requests, hintLifted } = plan([event(sent)]);

    expect(requests[0][0].category).toEqual(category);
    expect([...hintLifted]).toEqual(lifted ? ["a"] : []);
  });

  it("goes by the learned keywords, and names those that fired once per batch", () => {
    const { requests, firedKeywords } = plan(
      [event(), event({ source_id: "b" }), event({ source_id: "c", title: "Jazz Concert" })],
      {},
      { keywords: [YOGA, { ...YOGA, keyword: "never seen" }] },
    );

    expect(requests.flat().map((r) => r.category)).toEqual([["sports"], ["sports"], ["music"]]);
    expect([...firedKeywords]).toEqual(["mystery gathering"]);
  });

  it.each<[string, string[] | null, boolean, boolean]>([
    ["suspicious", ["others"], false, true],
    ["fine", ["music"], false, false],
    ["lifted by its label", ["workshops"], true, true],
    ["without a category", null, false, false],
  ])("a cached answer about a row that is %s", (_, category, lifted, taken) => {
    expect(takesCachedAnswer({ source: "nlb", category }, lifted)).toBe(taken);
  });
});

describe("planUpsert: requests", () => {
  // onepa's whole listing is ~1,850 rows. The database stops a statement after 8 s, and the
  // largest one that ever went through held 964.
  it("sends at most 500 rows in one request, each row once and in order", () => {
    const ids = Array.from({ length: 1_201 }, (_, i) => `e${i}`);
    const { requests } = plan(ids.map((source_id) => event({ source_id })));

    expect(requests.map((rows) => rows.length)).toEqual([500, 500, 201]);
    expect(requests.flat().map((r) => r.source_id)).toEqual(ids);
  });

  it("puts rows with the same columns in one request, in batch order", () => {
    const { title, ...rest } = event({ source_id: "d" });
    const { requests } = plan(
      [
        event({ source_id: "a" }),
        event({ source_id: "b", price_min: 5 }),
        event({ source_id: "c", image_url: null }),
        { ...rest, title },
        event({ source_id: "e", price_min: 7 }),
      ],
      // The image `a` keeps gives it the columns of `c`.
      { a: stored({ image_url: "https://x.sg/a.jpg" }) },
    );

    expect(requests.map((rows) => rows.map((r) => r.source_id))).toEqual([
      ["a", "c"],
      ["b", "e"],
      ["d"],
    ]);
  });
});

describe("selectBackstopTargets", () => {
  const WEEKLY = { is_recurring: true, raw_date_text: "Every Saturday" };
  const ENDED = { start_time: "2026-01-30T01:30:00.000Z", end_time: "2026-02-15T10:00:00.000Z" };
  const SESSION = [{ date: "2026-04-18" }];

  it.each<[string, Partial<ScraperEvent>, "asked" | "skipped" | "left alone"]>([
    ["recurring, with no sessions", {}, "asked"],
    ["with an empty session list", { _pendingOccurrences: [] }, "asked"],
    ["with sessions", { _pendingOccurrences: SESSION }, "left alone"],
    ["not recurring", { is_recurring: false }, "left alone"],
    ["without date text", { raw_date_text: null }, "left alone"],
    ["over for more than a week", ENDED, "skipped"],
    ["over, with sessions", { ...ENDED, _pendingOccurrences: SESSION }, "left alone"],
    ["over since yesterday", { end_time: "2026-04-09T00:00:00.000Z" }, "asked"],
  ])("an event that is %s", (_, over, outcome) => {
    const ev = event({ ...WEEKLY, ...over });

    const { targets, skippedEnded } = selectBackstopTargets([ev], NOW);

    // The event itself, not a copy: the backstop writes its answer onto it.
    expect(targets[0]).toBe(outcome === "asked" ? ev : undefined);
    expect(skippedEnded).toBe(outcome === "skipped" ? 1 : 0);
  });
});

describe("keepFirstPerSourceId", () => {
  it("keeps the first of each id in batch order, and tells a repeat from another event", () => {
    const [first, same, other, moved] = [
      event(),
      event({ description: "Listed again" }),
      event({ source_id: "b", raw_date_text: "13 Apr" }),
      event({ start_time: "2026-04-14T12:00:00.000Z" }),
    ];

    const { kept, repeats } = keepFirstPerSourceId([first, same, other, moved]);

    expect(kept).toEqual([first, other]);
    const named = '"Random Mystery Gathering" 2026-04-13 20:00';
    expect(repeats).toEqual([
      { source_id: "a", kept: named, dropped: named, identical: true },
      {
        source_id: "a",
        kept: named,
        dropped: '"Random Mystery Gathering" 2026-04-14 20:00',
        identical: false,
      },
    ]);
  });
});

describe("countWritten", () => {
  it("counts a written row as created only when none was stored under its id", () => {
    const before = new Map([
      ["a", stored()],
      ["not written", stored()],
    ]);

    expect(countWritten(new Set(["a", "b", "c"]), before)).toEqual({ created: 2, updated: 1 });
    expect(countWritten(new Set(), before)).toEqual({ created: 0, updated: 0 });
  });
});
