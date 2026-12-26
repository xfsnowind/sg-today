/**
 * What a sportshub row says is about its own event (#836). Each event page ends with cards
 * of other events. On 2026-12-25 one of them was ENHYPEN's, with its prices, and every row
 * of the source was stored at S$168 to S$388. The pages are those of that day.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OccurrenceInsert } from "@sg-today/types";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: { deepseek_onsale_cache: { unique: [["source", "raw_text_hash"]] } },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import { planUpsert, type StoredRow } from "../../src/lib/store/upsert-plan.js";
import { EVENTS_URL, scrapeSportsHub } from "../../src/sources/sports-hub.js";
import { loadFixture } from "../fixtures/_helpers/load.js";
import { BAD_ANSWERS, page, visit, type Answer } from "../helpers/stub-site.js";
import { renderHealthDigest } from "../lib/render-digest.js";

const NOW = new Date("2026-12-25T03:00:00+08:00");

const recorded = (shape: string) => loadFixture("sportshub", `detail-${shape}-2026-12-25.html`);

const bruno = { dates: ["2027-04-13", "2027-04-14", "2027-04-17", "2027-04-18"] };
const jayChou = { dates: ["2027-01-08", "2027-01-09", "2027-01-10"] };
const disney = { dates: ["2027-03-13"] };
const fanSwap = { dates: ["2026-12-20", "2026-12-22"], priceType: "Free" };
const cheers = { dates: ["2026-12-14", "2026-12-15"] };

/** The row of a listing with this one card, whose page is `event`. */
async function scrape(card: { dates: string[]; priceType?: string }, event: string | Answer) {
  const props = JSON.stringify({
    cardList: [
      {
        title: "The Show",
        displayDate: "",
        venue: "National Stadium",
        priceType: "Payable",
        tag: { name: "Entertainment" },
        webDetailPath: "/en/things-to-do/events/the-show.html",
        ...card,
      },
    ],
  }).replaceAll('"', "&quot;");
  const listing = `<div data-cmp-is="cardListing" data-component="cardListing" data-props="${props}"></div>`;
  const run = await visit(
    scrapeSportsHub,
    (url, limit) => {
      if (url === EVENTS_URL) return page(listing, url);
      return typeof event === "string" ? page(event, url) : event(url, limit);
    },
    NOW,
  );
  expect(run.rows).toHaveLength(1);
  return { row: run.rows[0], warnings: run.warnings };
}

/** What a run writes over a row that an earlier one stored with the price of ENHYPEN. */
function writtenOver(row: Awaited<ReturnType<typeof scrape>>["row"]) {
  const stored: StoredRow = {
    start_time: row.start_time,
    end_time: null,
    raw_date_text: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    image_url: null,
    review_status: null,
    reviewed_at: null,
    is_free: false,
    price_min: 168,
    price_max: 388,
    currency: "SGD",
    on_sale_at: null,
    is_sold_out: false,
    is_sold_out_known: false,
  };
  const { requests } = planUpsert([row], {
    source: "sportshub",
    stored: new Map([[row.source_id, stored]]),
    keywords: [],
    nowMs: NOW.getTime(),
  });
  return requests[0][0];
}

beforeEach(() => {
  db.reset();
  clearRuleCache();
  clearScrapeSessionDedup();
});
afterAll(() => vi.unstubAllEnvs());

describe("the price of a sportshub event", () => {
  it.each([
    ["that its page starts from (Bruno Mars)", bruno, "price-from", 148, 148],
    ["of its own table (Jay Chou)", jayChou, "price-table", 238, 398],
  ])("is the one %s", async (_which, card, shape, price_min, price_max) => {
    const { row, warnings } = await scrape(card, recorded(shape));

    expect(row).toMatchObject({ price_min, price_max, currency: "SGD", is_free: false });
    expect(writtenOver(row)).toMatchObject({ price_min, price_max, is_free: false });
    expect(warnings).toEqual([]);
  });

  it.each(["$238", "S$238"])(
    "is the one of its table, also when a sentence says that prices start from %s",
    async (floor) => {
      const both = recorded("price-table").replace(
        "<table",
        `<p>Ticket prices starting from ${floor}.</p><table`,
      );

      const { row } = await scrape(jayChou, both);

      expect(row).toMatchObject({ price_min: 238, price_max: 398 });
    },
  );

  // Until #836 such a row had no price keys, and a stored price stayed for good.
  it.each([
    ["names only the booking fees (Disney On Ice)", disney, "price-fees-only", false],
    ["names no amount, and is free by its card (Fan Swap Zone)", fanSwap, "free", true],
  ])("is taken away when its page %s", async (_what, card, shape, is_free) => {
    const { row, warnings } = await scrape(card, recorded(shape));

    expect(writtenOver(row)).toMatchObject({ price_min: null, price_max: null, is_free });
    expect(warnings).toEqual([]);
  });

  it("stays as stored when its page is not read", async () => {
    const { row } = await scrape(bruno, BAD_ANSWERS["HTTP 403"]);

    expect(writtenOver(row)).not.toHaveProperty("price_min");
    expect(writtenOver(row)).not.toHaveProperty("price_max");
  });

  // The site has answered 200 with a shell before: for 60 days, at the old listing address.
  it.each([
    ["is a shell", "<html><body><main>The Kallang</main></body></html>"],
    ["is empty", ""],
  ])("stays as stored when its page %s, and the digest says so", async (_what, event) => {
    const { row, warnings } = await scrape(bruno, event);

    expect(writtenOver(row)).not.toHaveProperty("price_min");
    expect(warnings).toContainEqual(
      expect.objectContaining({ source: "sportshub", selector: "div.cardcarousel" }),
    );
  });

  it("stays as stored when its page has prices that we cannot read, and the digest says so", async () => {
    const rebuilt = recorded("price-table").replaceAll(/<(\/?)td\b/g, "<$1div");

    const { row, warnings } = await scrape(jayChou, rebuilt);

    expect(writtenOver(row)).not.toHaveProperty("price_min");
    expect(warnings).toEqual([
      expect.objectContaining({ source: "sportshub", selector: "Ticket Prices" }),
    ]);
  });
});

describe("the hours of a sportshub event", () => {
  // ENHYPEN "will be held at National Stadium (…) at 7pm!", and the site said 7pm for this one.
  it("are those of its own panel (Cheers to 2027)", async () => {
    const { row, warnings } = await scrape(cheers, recorded("hours-till"));

    expect(row.start_time).toBe("2026-12-14T11:00:00+08:00");
    const sessions = row._pendingOccurrences as OccurrenceInsert[];
    expect(sessions).toHaveLength(21);
    expect(sessions.at(-1)).toEqual({ date: "2027-01-03", start_time: "11:00", end_time: "21:00" });
    // "Extended to 12AM on 17, 19, 20, 22, 31 Dec" (#868).
    expect(sessions.filter((o) => o.end_time !== "21:00")).toEqual(
      ["12-17", "12-19", "12-20", "12-22", "12-31"].map((day) => ({
        date: `2026-${day}`,
        start_time: "11:00",
        end_time: "00:00",
      })),
    );
    expect(row.end_time).toBe("2027-01-03T21:00:00+08:00");
    expect(warnings).toEqual([]);
  });

  it("end the event after midnight when its last day closes later", async () => {
    const page = recorded("hours-till").replace("17, 19, 20, 22, 31 Dec", "2 &amp; 3 Jan");

    const { row } = await scrape(cheers, page);

    expect(Date.parse(row.end_time as string)).toBe(Date.parse("2027-01-04T00:00:00+08:00"));
  });

  it("are none when only the card of another event has one", async () => {
    const noHour = recorded("hours-till").replace(/11AM till 9PM[^<]*/, "All day");

    const { row } = await scrape(cheers, noHour);

    expect(row).toMatchObject({
      start_time: "2026-12-14T00:00:00+08:00",
      end_time: "2027-01-03T00:00:00+08:00",
    });
  });
});

/**
 * The class of the block is renamed, so the cards of other events are still on the page. A
 * card is sentences: it never has a table, a Dates panel or an "Event Time" card.
 */
describe("a page on which the cards of other events are not found", () => {
  const renamed = (page: string) => page.replaceAll("cardcarousel", "eventcarousel");

  it("gives the price of its table, and the digest asks for action", async () => {
    const { row, warnings } = await scrape(jayChou, renamed(recorded("price-table")));

    expect(row).toMatchObject({
      price_min: 238,
      price_max: 398,
      start_time: "2027-01-08T20:00:00+08:00",
    });
    expect(warnings).toEqual([
      expect.objectContaining({ source: "sportshub", selector: "div.cardcarousel" }),
    ]);
    expect((await renderHealthDigest({ structureWarnings: warnings })).subject).toMatch(
      /ACTION REQUIRED/,
    );
  });

  it.each([
    ["in a sentence (Bruno Mars)", bruno, "price-from"],
    ["nowhere (Disney On Ice)", disney, "price-fees-only"],
  ])("leaves the stored price when its own is %s", async (_where, card, shape) => {
    const { row, warnings } = await scrape(card, renamed(recorded(shape)));

    expect(writtenOver(row)).not.toHaveProperty("price_min");
    expect(writtenOver(row)).not.toHaveProperty("price_max");
    expect(warnings).toHaveLength(1);
  });

  it("gives no hour from a sentence", async () => {
    const noHour = recorded("hours-till").replace(/11AM till 9PM[^<]*/, "All day");

    const { row } = await scrape(cheers, renamed(noHour));

    expect(row.start_time).toBe("2026-12-14T00:00:00+08:00");
  });

  // In August a card had the presale of LANY, and this page would give it to Bruno Mars.
  it("leaves the stored ticket release", async () => {
    const august = loadFixture("kallang", "brunomars-detail.html");

    const { row } = await scrape(bruno, renamed(august));

    expect(row).not.toHaveProperty("on_sale_at");
    expect(row).not.toHaveProperty("on_sale_tiers");
  });
});
