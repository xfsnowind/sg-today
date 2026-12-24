/**
 * What a run of the sportshub source hands over to be written, for listing cards and
 * event pages that the test writes. The dates, the sessions, the price, the category and
 * the date backstop are the real modules. The site and DeepSeek are answers of `fetch`,
 * and the database is the in-memory one.
 *
 * The recorded pages of the site that is live now are in `sports-hub-aem.test.ts`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { LLM_API_URL } from "@sg-today/types";
import type { OccurrenceInsert, ScraperEvent } from "@sg-today/types";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: { deepseek_date_cache: { unique: [["source", "raw_text_hash"]] } },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import { scrapeSportsHub } from "../../src/sources/sports-hub.js";
import { loadFixture } from "../fixtures/_helpers/load.js";
import { KALLANG } from "../helpers/source-pages.js";
import { page, visit, type Answer } from "../helpers/stub-site.js";

type Card = Record<string, unknown>;

const LISTING = `${KALLANG}/en/things-to-do/events.html`;
const OLD_LISTING = `${KALLANG}/events`;
const NOTHING = "<html><body><p>No events available</p></body></html>";
const NOW = new Date("2026-05-01T03:00:00+08:00");

const pathOf = (slug: string) => `/en/things-to-do/events/${slug}.html`;
const listing = (cardList: Card[], featuredCardList: Card[] = []) => {
  const props = JSON.stringify({ cardList, featuredCardList }).replaceAll('"', "&quot;");
  return `<html><body><div data-cmp-is="cardListing" data-component="cardListing" data-props="${props}"></div></body></html>`;
};
/** Every day of a run. */
function days(from: string, to: string): string[] {
  const out: string[] = [];
  for (let at = Date.parse(from); at <= Date.parse(to); at += 24 * 60 * 60 * 1000) {
    out.push(new Date(at).toISOString().slice(0, 10));
  }
  return out;
}

interface Site {
  /** The listing that is live now. */
  listing: Answer;
  /** The pages of the listing before the site was rebuilt. */
  oldListing?: string[];
  /** The page of an event, or of every event. */
  event?: Answer | string;
  /** The body DeepSeek answers with. */
  deepseek?: object;
}

function scrape({ listing: current, oldListing = [], event = NOTHING, deepseek = {} }: Site) {
  return visit(
    scrapeSportsHub,
    (url, limit) => {
      if (url === LLM_API_URL) return page(deepseek);
      if (url === LISTING) return current(url, limit);
      if (url.split("?")[0] === OLD_LISTING) {
        const n = Number(new URL(url).searchParams.get("page") ?? 0);
        return page(oldListing[n] ?? NOTHING, url);
      }
      return typeof event === "string" ? page(event, url) : event(url, limit);
    },
    NOW,
  );
}
const scrapeCards = (cards: Card[], site: Partial<Site> = {}) =>
  scrape({ listing: (url) => page(listing(cards), url), ...site });

/** The row of a listing with one card, and the run that made it. */
async function only(card: Card, site: Partial<Site> = {}) {
  const run = await scrapeCards([card], site);
  expect(run.rows).toHaveLength(1);
  return { run, row: run.rows[0] };
}
const refused =
  (status: number): Answer =>
  () =>
    new Response("<html>refused</html>", { status });
const unreachable: Answer = () => {
  throw new Error("Connection reset");
};

const questions = (run: { requests: string[] }) =>
  run.requests.filter((r) => r.startsWith(`POST ${LLM_API_URL}`));
/** The sessions of a row as "2026-05-01 09:00-18:00". */
const sessionsOf = (row: ScraperEvent) =>
  (row._pendingOccurrences as OccurrenceInsert[] | undefined)?.map(
    (o) => `${o.date} ${o.start_time ?? ""}-${o.end_time ?? ""}`,
  );
const jsonLd = (dates: Record<string, string>) =>
  `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "MusicEvent", name: "Show", ...dates })}</script>`;
/** The panel of an event page that lists its days. */
const datesPanel = (text: string) => `<div class="tkg-detail-card__group-info">
  <p class="group-label">Date</p>
  <ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span><p>${text}</p></span></li></ul>
</div>`;

/** Stores a learned rule that reads `text` as `schedule`. */
const learnRule = (text: string, schedule: Record<string, string | null>) =>
  db.reset({
    date_format_rules: [
      {
        id: "rule-1",
        source: "sportshub",
        pattern_name: "test",
        regex_pattern: `^${text}$`,
        extract_logic: `return ${JSON.stringify({ start: null, end: null, endDate: null, ...schedule })};`,
        priority: 5,
        is_active: true,
      },
    ],
  });

const rugby = {
  title: "HSBC Singapore Rugby Sevens",
  description: "<p>World class rugby action returns to Singapore</p>",
  displayDate: "9 May 2026",
  dates: ["2026-05-09"],
  venue: "National Stadium",
  priceType: "Payable",
  tag: { name: "Sport" },
  image: "/content/dam/tkg/rugby-sevens.jpg",
  webDetailPath: pathOf("hsbc-rugby-sevens-2026"),
};
const concert = {
  title: "Night Concert",
  displayDate: "15 May 2026",
  dates: ["2026-05-15"],
  webDetailPath: pathOf("night-concert"),
};

beforeEach(() => {
  db.reset();
  clearRuleCache();
  clearScrapeSessionDedup();
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("scrapeSportsHub", () => {
  it("hands over a row per card of the listing", async () => {
    const coldplay = {
      title: "Coldplay: Music of the Spheres World Tour",
      description: "Coldplay returns to Singapore for 3 nights of music",
      displayDate: "30 May 2026 - 1 Jun 2026",
      dates: ["2026-05-30", "2026-05-31", "2026-06-01"],
      venue: "National Stadium",
      priceType: "Payable",
      tag: { name: "Entertainment" },
      image: "https://cdn.example.com/coldplay.jpg",
      webDetailPath: pathOf("coldplay-live-2026"),
    };

    const run = await scrapeCards([coldplay, rugby]);

    expect(run.outcome).toEqual({ found: 2, created: 2, updated: 0 });
    expect(run.rows).toEqual([
      {
        title: "Coldplay: Music of the Spheres World Tour",
        description: "Coldplay returns to Singapore for 3 nights of music (National Stadium)",
        start_time: "2026-05-30T00:00:00+08:00",
        end_time: "2026-06-01T00:00:00+08:00",
        category: ["music"],
        _categoryHint: "Entertainment",
        is_free: false,
        is_sold_out: false,
        ticket_url: `${KALLANG}${pathOf("coldplay-live-2026")}`,
        image_url: "https://cdn.example.com/coldplay.jpg",
        source: "sportshub",
        raw_date_text: "30 May 2026 - 1 Jun 2026",
        source_id: "coldplay-live-2026",
        source_url: `${KALLANG}${pathOf("coldplay-live-2026")}`,
      },
      {
        title: "HSBC Singapore Rugby Sevens",
        description: "World class rugby action returns to Singapore (National Stadium)",
        start_time: "2026-05-09T00:00:00+08:00",
        end_time: null,
        category: ["sports"],
        _categoryHint: "Sport",
        is_free: false,
        is_sold_out: false,
        ticket_url: `${KALLANG}${pathOf("hsbc-rugby-sevens-2026")}`,
        image_url: `${KALLANG}/content/dam/tkg/rugby-sevens.jpg`,
        source: "sportshub",
        raw_date_text: "9 May 2026",
        source_id: "hsbc-rugby-sevens-2026",
        source_url: `${KALLANG}${pathOf("hsbc-rugby-sevens-2026")}`,
      },
    ]);
  });

  it.each<[string, Answer]>([
    ["has no events", (url) => page(NOTHING, url)],
    ["answers HTTP 500", refused(500)],
    ["cannot be reached", unreachable],
  ])("hands over nothing when the listing %s", async (_what, answer) => {
    const run = await scrape({ listing: answer });

    expect(run.outcome).toEqual({ found: 0, created: 0, updated: 0 });
    expect(run.rows).toEqual([]);
    expect(run.asked).toEqual([`GET ${LISTING}`, `GET ${OLD_LISTING}`]);
  });

  it("takes a card once that the listing also features", async () => {
    const run = await scrape({ listing: (url) => page(listing([rugby], [rugby]), url) });

    expect(run.rows.map((row) => row.source_id)).toEqual(["hsbc-rugby-sevens-2026"]);
  });

  it("skips a card that has no day yet", async () => {
    const run = await scrapeCards([
      { ...concert, title: "Event Without Date", displayDate: "TBC", dates: [] },
      rugby,
    ]);

    expect(run.rows.map((row) => row.title)).toEqual(["HSBC Singapore Rugby Sevens"]);
  });

  it("names a row by its title when its address has no name", async () => {
    const { row } = await only({ ...concert, title: "My Great Event!", webDetailPath: "/" });

    expect(row.source_id).toBe("my-great-event");
  });
});

// The card has no hour. Its day reaches the page reader at midnight SGT, from the card
// (#183), a learned rule or the Dates panel. Read with the UTC clock, that is 16:00 of
// the day before: the show got no hour, or the hour of the wrong day (audit 2026-06-21, P0a).
describe.each<[string, string, () => void]>([
  ["the day of its card", "", () => {}],
  [
    "the midnight of a learned rule",
    "",
    () => learnRule("15 May 2026", { date: "2026-05-15", start: "00:00" }),
  ],
  ["the day of its Dates panel", datesPanel("15 May 2026"), () => {}],
])("scrapeSportsHub, the hour of an event that has %s", (_day, panel, setUp) => {
  beforeEach(setUp);

  it.each([
    ["Event Time: 8PM. Come early for the best seats!", "20:00"],
    ["Event Time: 8PM. Doors open at 7PM.", "20:00"],
    ["Show Time: 7.30PM. VIP doors open at 6PM.", "19:30"],
    ["DOORS OPEN TIME: 6:30 PM. Show starts at 7:30 PM", "19:30"],
    ["Open daily 11:00AM - 10:00PM. Come visit!", "11:00"],
    ["This event is happening at the National Stadium at 8pm. Don't miss it!", "20:00"],
  ])("reads it from: %s", async (text, hour) => {
    const { row, run } = await only(concert, {
      event: `<html><body>${panel}<p>${text}</p></body></html>`,
    });

    expect(row.start_time).toBe(`2026-05-15T${hour}:00+08:00`);
    expect(row.end_time).toBeNull();
    expect(questions(run)).toEqual([]);
  });

  // G.E.M. (audit 2026-05-21): the page said 7:30PM, the structured data and the ticket
  // schedule 20:00.
  it("reads it from the structured data before the text, and does not ask DeepSeek", async () => {
    const { row, run } = await only(concert, {
      event: `<html><head>${jsonLd({
        startDate: "2026-05-15T20:00:00+08:00",
        endDate: "2026-05-15T22:30:00+08:00",
      })}</head><body>${panel}<p>Doors Open Time: 5:30PM</p><p>Event time: 7:30PM</p></body></html>`,
    });

    expect(row).toMatchObject({
      start_time: "2026-05-15T20:00:00+08:00",
      end_time: "2026-05-15T22:30:00+08:00",
    });
    expect(questions(run)).toEqual([]);
  });

  it("asks DeepSeek with the text of the card when the page has none, and writes the answer", async () => {
    const extracted = {
      start_date: "2026-05-15",
      start_time: "20:00",
      end_date: "2026-05-15",
      end_time: "22:30",
    };
    const content = JSON.stringify({
      extracted,
      is_reusable: false,
      rule_feasible: false,
      confidence: 90,
      rule: null,
    });

    const { row, run } = await only(concert, {
      event: `<html><body>${panel}<p>no time here</p></body></html>`,
      deepseek: { choices: [{ finish_reason: "stop", message: { content } }] },
    });

    expect(questions(run)).toEqual([expect.stringContaining("15 May 2026")]);
    expect(row).toMatchObject({
      start_time: "2026-05-15T20:00:00+08:00",
      end_time: "2026-05-15T22:30:00+08:00",
      review_status: "auto_resolved",
    });
  });
});

describe("scrapeSportsHub, the hours of a run", () => {
  const fair = {
    ...concert,
    title: "Sports Fair",
    displayDate: "15 May 2026 - 20 May 2026",
    dates: days("2026-05-15", "2026-05-20"),
  };
  const HOURS = "<html><body>Operating Hours: 10:00AM - 9:00PM daily.</body></html>";

  it.each<[string, () => void]>([
    ["the days of its card", () => {}],
    [
      "the midnights of a learned rule",
      () =>
        learnRule("15 May 2026 - 20 May 2026", {
          date: "2026-05-15",
          start: "00:00",
          endDate: "2026-05-20",
        }),
    ],
  ])("opens on the first and closes on the last, with %s", async (_days, setUp) => {
    setUp();

    const { row } = await only(fair, { event: HOURS });

    expect(row).toMatchObject({
      start_time: "2026-05-15T10:00:00+08:00",
      end_time: "2026-05-20T21:00:00+08:00",
    });
  });
});

describe("scrapeSportsHub, an event page that fails", () => {
  it.each<[string, Answer, object]>([
    ["answers HTTP 404", refused(404), { status: 404 }],
    ["cannot be reached", unreachable, { error: expect.stringContaining("Connection reset") }],
  ])("keeps the day of the card when it %s", async (_what, event, failure) => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");

    const { row, run } = await only(concert, { event });

    expect(row.start_time).toBe("2026-05-15T00:00:00+08:00");
    expect(run.failures).toEqual([
      expect.objectContaining({
        source: "sportshub",
        urls: [`${KALLANG}${pathOf("night-concert")}`],
        ...failure,
      }),
    ]);
  });
});

describe("scrapeSportsHub, the price", () => {
  it("is the one of the price line", async () => {
    const { row } = await only(concert, {
      event: "<html><body><div>Price S$248 - S$388 View Pricing</div></body></html>",
    });

    expect(row).toMatchObject({ price_min: 248, price_max: 388, currency: "SGD" });
  });

  // Audit 2026-04-29: four events were stored at S$10, the fee of a refused bag.
  it("is not the fee of the venue's rules", async () => {
    const { row } = await only(concert, {
      event: "<html><body>For a non-refundable fee of S$10 per item, the Stadium ...</body></html>",
    });

    expect(row).not.toHaveProperty("price_min");
    expect(row).not.toHaveProperty("price_max");
  });

  it("is read too for an event whose text has its hours, and DeepSeek is not asked", async () => {
    const text = "15 May 2026, 7:30 PM - 10:00 PM";
    learnRule(text, { date: "2026-05-15", start: "19:30", end: "22:00" });

    const { row, run } = await only(
      { ...concert, displayDate: text },
      { event: "<html><body><div>Price S$50 - S$80</div></body></html>" },
    );

    expect(row).toMatchObject({
      start_time: "2026-05-15T19:30:00+08:00",
      end_time: "2026-05-15T22:00:00+08:00",
      price_min: 50,
      price_max: 80,
    });
    expect(questions(run)).toEqual([]);
  });
});

describe("scrapeSportsHub, a card with the wrong day", () => {
  // PGL Major (audit 2026-05-01): the card said 10 Dec, the page 13 Dec.
  const major = {
    ...concert,
    title: "PGL Major Singapore 2026",
    displayDate: "10 Dec 2026",
    dates: ["2026-12-10"],
  };

  beforeEach(() => vi.stubEnv("DEEPSEEK_API_KEY", ""));

  it("takes the days and hours of the structured data", async () => {
    const { row } = await only(major, {
      event: jsonLd({
        startDate: "2026-12-13T10:00:00+08:00",
        endDate: "2026-12-21T22:00:00+08:00",
      }),
    });

    expect(row).toMatchObject({
      start_time: "2026-12-13T10:00:00+08:00",
      end_time: "2026-12-21T22:00:00+08:00",
    });
  });

  it.each([
    ["the structured data", jsonLd({ startDate: "2026-12-13", endDate: "2026-12-21" })],
    ["the date line", "<p>Date: 13 Dec 2026 - 21 Dec 2026</p>"],
  ])("takes the days of %s when it has no hour", async (_what, event) => {
    const { row } = await only(major, { event });

    expect(row).toMatchObject({
      start_time: "2026-12-13T00:00:00+08:00",
      end_time: "2026-12-21T00:00:00+08:00",
    });
  });

  it("takes the single day of the date line for a card with a run", async () => {
    const run = {
      displayDate: "10 Dec 2026 - 12 Dec 2026",
      dates: days("2026-12-10", "2026-12-12"),
    };
    const { row } = await only(
      { ...major, ...run },
      {
        event: "<h2>Sunday, 13 Dec 2026</h2><p>Date: 13 Dec 2026</p>",
      },
    );

    expect(row).toMatchObject({ start_time: "2026-12-13T00:00:00+08:00", end_time: null });
  });

  it.each(["00:00", "19:30"])("moves an event that starts at %s SGT to that day", async (hour) => {
    learnRule("10 Dec 2026", { date: "2026-12-10", start: hour });

    const { row } = await only(major, { event: "<p>Date: 13 Dec 2026</p>" });

    expect(new Date(row.start_time)).toEqual(new Date(`2026-12-13T${hour}:00+08:00`));
    expect(row.end_time).toBeNull();
  });

  // Dragon Boat Sprint (audit 2026-05-01): the card said 22 May, the page 23 May.
  it("takes the day of the date line when the card is one day off", async () => {
    const { row } = await only(
      { ...major, displayDate: "22 May 2026", dates: ["2026-05-22"] },
      { event: "<p>Date: 23 May 2026</p>" },
    );

    expect(row.start_time).toBe("2026-05-23T00:00:00+08:00");
  });

  it("does not take a day that the text names in passing", async () => {
    const { row } = await only(major, {
      event: "<p>Past performances on 1 Jan 2024 were held here.</p>",
    });

    expect(row.start_time).toBe("2026-12-10T00:00:00+08:00");
  });
});

describe("scrapeSportsHub, the sessions of an event", () => {
  const swim = {
    ...concert,
    title: "Weekly Swim Sessions",
    dates: days("2026-05-02", "2026-05-30"),
  };
  const SATURDAYS = ["02", "09", "16", "23", "30"].map((day) => `2026-05-${day} 10:00-12:00`);

  it("has one on each weekday that the text names", async () => {
    const text = "Every Saturday, 10am - 12pm, 2 May 2026 - 30 May 2026";
    const { row } = await only({ ...swim, displayDate: text });

    expect(row).toMatchObject({ is_recurring: true, recurrence_pattern: text });
    expect(sessionsOf(row)).toEqual(SATURDAYS);
  });

  // The run starts and ends at midnight SGT, which is 16:00 UTC of the day before.
  it("has the SGT days of the run when the text names none", async () => {
    const text = "Every Saturday, 10am - 12pm";
    learnRule(text, { date: "2026-05-02", start: "00:00", endDate: "2026-05-30" });
    const { row } = await only({ ...swim, displayDate: text });

    expect(row).toMatchObject({
      start_time: "2026-05-02T00:00:00+08:00",
      end_time: "2026-05-30T00:00:00+08:00",
    });
    expect(sessionsOf(row)).toEqual(SATURDAYS);
  });

  it("has none for a single day", async () => {
    const { row } = await only(concert);

    expect(row).not.toHaveProperty("is_recurring");
    expect(row).not.toHaveProperty("_pendingOccurrences");
  });
});

/** The listing before the site was rebuilt in June 2026, read when the current one has nothing. */
describe("scrapeSportsHub, the old listing", () => {
  const oldCard = (href: string, title: string, date: string) => `
    <div class="event-card col-lg-4">
      <div class="event-card__banner">
        <a class="event-card__link" href="${href}"><img class="event-card__img" src="/sites/default/files/x.jpg"></a>
      </div>
      <div class="event-card__body">
        <a class="event-card__title" href="${href}">${title}</a>
        <div class="event-card__time">${date}</div>
      </div>
    </div>`;
  const RECORDED = loadFixture("sportshub", "listing-multi-card-2026-06-21.html");
  const none: Answer = (url) => page(NOTHING, url);

  it("gives the rows of its recorded page, with the hour and the price of their own pages", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    const run = await scrape({
      listing: none,
      oldListing: [RECORDED],
      event: (url) =>
        page(
          url.endsWith("/major-concert-night")
            ? loadFixture("sportshub", "detail-jsonld-real-time-2026-06-21.html")
            : url.endsWith("/sports-day-out")
              ? loadFixture("sportshub", "detail-jsonld-t-plus-one-trap-2026-06-21.html")
              : NOTHING,
          url,
        ),
    });

    expect(run.asked).toEqual([
      `GET ${LISTING}`,
      `GET ${OLD_LISTING}`,
      `GET ${OLD_LISTING}?page=1`,
      `GET ${OLD_LISTING}/major-concert-night`,
      `GET ${OLD_LISTING}/futsal-finals`,
      `GET ${OLD_LISTING}/sports-day-out`,
    ]);
    const [night, futsal, sportsDay] = run.rows;
    expect(night).toEqual({
      title: "Major Concert Night",
      description:
        "A spectacular night of live music featuring international acts. (National Stadium)",
      start_time: "2026-06-12T20:00:00+08:00",
      end_time: "2026-06-12T23:00:00+08:00",
      category: ["music"],
      _categoryHint: "Concert",
      is_free: false,
      is_sold_out: false,
      price_min: 88,
      price_max: 288,
      currency: "SGD",
      ticket_url: `${OLD_LISTING}/major-concert-night`,
      image_url: `${KALLANG}/sites/default/files/styles/card/concert.jpg`,
      source: "sportshub",
      raw_date_text: "12 Jun 2026",
      source_id: "major-concert-night",
      source_url: `${OLD_LISTING}/major-concert-night`,
    });
    expect(futsal).toMatchObject({
      title: "Futsal Finals 2026",
      start_time: "2026-06-13T00:00:00.000Z",
      end_time: "2026-06-14T00:00:00.000Z",
      raw_date_text: "13 Jun 2026 - 14 Jun 2026",
    });
    // Its structured data says midnight SGT, which once became 16:00 UTC read as a clock,
    // the next day.
    expect(sportsDay).toMatchObject({
      title: "Sports Day Out",
      start_time: "2026-06-21T00:00:00+08:00",
      raw_date_text: "21 Jun 2026",
    });
    expect(sportsDay).not.toHaveProperty("price_min");
  });

  it("asks for three pages at most, and takes a card once when several have it", async () => {
    const same = oldCard("/events/dup-event", "Duplicate Event", "10 May 2026");
    const run = await scrape({ listing: none, oldListing: [same, same, same, same] });

    expect(run.asked.filter((r) => r.includes(OLD_LISTING))).toEqual([
      `GET ${OLD_LISTING}`,
      `GET ${OLD_LISTING}?page=1`,
      `GET ${OLD_LISTING}?page=2`,
      `GET ${OLD_LISTING}/dup-event`,
    ]);
    expect(run.rows.map((row) => row.title)).toEqual(["Duplicate Event"]);
  });

  it.each([
    ["without a day", oldCard("/events/no-date", "Event Without Date", "TBC")],
    ["with a title of one letter", oldCard("/events/short-title", "X", "10 Jun 2026")],
    [
      "without a title",
      oldCard("/events/link-only", "Gone", "10 Jun 2026").replace(/<a [^>]*title[^]*?<\/a>/, ""),
    ],
  ])("skips a card %s", async (_what, card) => {
    const run = await scrape({
      listing: none,
      oldListing: [card + oldCard("/events/valid-event", "Valid Event", "15 May 2026")],
    });

    expect(run.rows.map((row) => row.title)).toEqual(["Valid Event"]);
  });
});
