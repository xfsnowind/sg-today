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
import { KALLANG, kallangOthers } from "../helpers/source-pages.js";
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
  /** What the page of every event says before the cards of other events, or its answer. */
  event?: Answer | string;
  /** The body DeepSeek answers with, to every question or to this one. */
  deepseek?: object | ((question: string) => object);
}

/** The body of an answer of DeepSeek that is sure of these dates. */
const deepseekSays = (extracted: Record<string, string | null>) => {
  const answer = {
    extracted,
    is_reusable: false,
    rule_feasible: false,
    confidence: 90,
    rule: null,
  };
  return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }] };
};

const notAnEventPage: Answer = (url) => page(NOTHING, url);

function scrape({ listing: current, event = notAnEventPage, deepseek = {} }: Site) {
  return visit(
    scrapeSportsHub,
    (url, limit, body = "") => {
      if (url === LLM_API_URL) {
        return page(typeof deepseek === "function" ? deepseek(body) : deepseek);
      }
      if (url === LISTING) return current(url, limit);
      if (url.split("?")[0] === OLD_LISTING) return page(NOTHING, url);
      return typeof event === "string" ? page(event + kallangOthers, url) : event(url, limit);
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

  it("takes the first of two cards with one id, and the log counts both", async () => {
    const moved = rugby.webDetailPath.replace("things-to-do", "sports");

    const run = await scrapeCards([rugby, { ...rugby, title: "Rugby", webDetailPath: moved }]);

    expect(run.rows.map((row) => row.title)).toEqual(["HSBC Singapore Rugby Sevens"]);
    expect(run.log[0]).toContain("AEM cardListing: 2 events");
  });

  it("keeps the order of the listing when a later page answers first", async () => {
    let answered = () => {};
    const second = new Promise<void>((resolve) => (answered = resolve));

    const run = await scrapeCards([rugby, concert], {
      event: async (url) => {
        if (url.includes("night-concert")) answered();
        else await second.then(() => new Promise((resolve) => setTimeout(resolve, 5)));
        return page(NOTHING, url);
      },
    });

    expect(run.rows.map((row) => row.source_id)).toEqual([
      "hsbc-rugby-sevens-2026",
      "night-concert",
    ]);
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
    ["It is happening at the Stadium at 7.30pm", "19:30"],
    ["It is held at the Stadium at 7:30pm", "19:30"],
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
    const { row, run } = await only(concert, {
      event: `<html><body>${panel}<p>no time here</p></body></html>`,
      deepseek: deepseekSays({
        start_date: "2026-05-15",
        start_time: "20:00",
        end_date: "2026-05-15",
        end_time: "22:30",
      }),
    });

    expect(questions(run)).toEqual([expect.stringContaining("15 May 2026")]);
    expect(row).toMatchObject({
      start_time: "2026-05-15T20:00:00+08:00",
      end_time: "2026-05-15T22:30:00+08:00",
      review_status: "auto_resolved",
    });
  });
});

describe("scrapeSportsHub, an hour on the Dates panel", () => {
  // 08:00 in Singapore is midnight in UTC, which `needsTimeEnrichment` takes for no hour.
  it("is not replaced by one in the text, not even 8 in the morning", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");

    const { row } = await only(concert, {
      event: `${datesPanel("15 May 2026, 8am")}<p>Show Time: 8PM</p>`,
    });

    expect(row.start_time).toBe("2026-05-15T08:00:00+08:00");
  });
});

describe("scrapeSportsHub, a page with an hour that no clock has", () => {
  const DAILY = "Open daily 11:00AM - 10:00PM.";

  it("goes on to the opening hours when the show time is one", async () => {
    const { row } = await only(concert, { event: `<p>Event Time: 45PM. ${DAILY}</p>` });

    expect(row.start_time).toBe("2026-05-15T11:00:00+08:00");
  });

  // Unlike after a show time, the search ends here.
  it("takes no other hour of the text when the second one after the doors is one", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");

    const { row } = await only(concert, {
      event: `<p>DOORS OPEN TIME: 6PM, show 45PM. ${DAILY}</p>`,
    });

    expect(row.start_time).toBe("2026-05-15T00:00:00+08:00");
  });

  it("goes on to the next place when the opening hours are one", async () => {
    const { row } = await only(concert, {
      event: "<p>Open 11.75AM - 10PM. It is held at the Stadium at 8pm.</p>",
    });

    expect(row.start_time).toBe("2026-05-15T20:00:00+08:00");
  });
});

// Each of these made a start that is no time. It ended the run, or the database refused the
// request with it and the other rows in it (#777).
describe("scrapeSportsHub, a show whose day or hour does not exist", () => {
  const RUGBY = "hsbc-rugby-sevens-2026 2026-05-09T00:00:00+08:00";
  const CONCERT = "night-concert 2026-05-15T00:00:00+08:00";
  const run = datesPanel("15 - 16 May 2026");

  beforeEach(() => vi.stubEnv("DEEPSEEK_API_KEY", ""));

  it.each<[string, Card, string, string[]]>([
    ["a run held at 45pm", {}, `${run}<p>It is held at the Stadium at 45pm</p>`, [CONCERT]],
    ["a run open from 11.75AM", {}, `${run}<p>Open 11.75AM - 10PM</p>`, [CONCERT]],
    ["one evening at 45pm", {}, "<p>It is held at the Stadium at 45pm</p>", [CONCERT]],
    ["a Dates panel with 7:75pm", {}, datesPanel("15 May 2026, 7:75pm"), [CONCERT]],
    [
      "a card for 45 of month 13, every Saturday",
      { dates: ["2026-13-45"], displayDate: "Every Saturday 2pm to 4pm" },
      NOTHING,
      [],
    ],
    ["a card for 45 of month 13", { dates: ["2026-13-45"] }, NOTHING, []],
  ])("does not cost the other shows their rows: %s", async (_what, card, event, rows) => {
    const visited = await scrapeCards([{ ...concert, ...card }, rugby], {
      event: (url) => page(url.includes("night-concert") ? event : NOTHING, url),
    });

    expect(visited.outcome).toMatchObject({ found: rows.length + 1 });
    expect(visited.rows.map((row) => `${row.source_id} ${row.start_time}`)).toEqual([
      ...rows,
      RUGBY,
    ]);
  });

  const unreal = (visited: { warnings: { selector: string }[] }) =>
    visited.warnings.filter((warning) => warning.selector === "a day on the calendar");

  it("keeps the real days of its card, and the digest names the other", async () => {
    const { row, run: visited } = await only({
      ...concert,
      dates: ["2026-05-15", "2026-02-30", "2026-13-45"],
    });

    expect(row).toMatchObject({ start_time: "2026-05-15T00:00:00+08:00", end_time: null });
    expect(unreal(visited)).toMatchObject([
      { detail: '"30 Feb 2026" is not on the calendar, so no date was read from it' },
      {
        detail: '"2026-13-45" is not on the calendar, so no date was read from it',
        sample: "Night Concert: 2026-02-30, 2026-05-15, 2026-13-45",
        kind: "unwritten",
      },
    ]);
  });

  it("counts as listed when it has no real day, and the digest says it was not written", async () => {
    const visited = await scrapeCards([{ ...concert, dates: ["2026-02-30"] }, rugby]);

    expect(unreal(visited)).toMatchObject([
      { detail: '"30 Feb 2026" is not on the calendar, so "Night Concert" was not written' },
    ]);
    expect(visited.log.join("\n")).toContain("1 events, 1 listed cards skipped");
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

  // The day is read first. The text for the ticket release is next, and no character has
  // this number.
  it("keeps the day of the page when a later part of it cannot be read", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");

    const { row, run } = await only(concert, {
      event: "<p>Date: 23 May 2026</p><p>Event Time: 8PM &#9999999999;</p>",
    });

    expect(row.start_time).toBe("2026-05-23T00:00:00+08:00");
    expect(run.failures).toEqual([
      expect.objectContaining({
        source: "sportshub",
        error: expect.stringContaining("Invalid code point"),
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

  it("is the one of the price line before that of the table with every category", async () => {
    const { row } = await only(concert, {
      event: `<table><tr><th>Category</th><th>Price</th></tr><tr><td>CAT 1</td><td>S$328</td></tr>
        <tr><td>Package</td><td>S$1,288</td></tr></table><div>Price S$248 - S$388 View Pricing</div>`,
    });

    expect(row).toMatchObject({ price_min: 248, price_max: 388 });
  });

  // Audit 2026-04-29: four events were stored at S$10, the fee of a refused bag. Until #836
  // the row had no price keys then, so a wrong stored price stayed. Now it is taken away.
  it("is not the fee of the venue's rules", async () => {
    const { row } = await only(concert, {
      event: "<html><body>For a non-refundable fee of S$10 per item, the Stadium ...</body></html>",
    });

    expect(row).toMatchObject({ price_min: null, price_max: null });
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

  // The card can still list evenings that are over or called off (#779).
  describe("of a card with three evenings", () => {
    const evenings = {
      ...concert,
      displayDate: "Multiple dates",
      dates: ["2026-05-06", "2026-05-13", "2026-05-20"],
    };
    beforeEach(() => vi.stubEnv("DEEPSEEK_API_KEY", ""));

    it.each([
      ["15 May 2026", "2026-05-15T00:00:00+08:00", null],
      ["15 May 2026, 12pm to 7pm", "2026-05-15T12:00:00+08:00", "2026-05-15T19:00:00+08:00"],
      ["6 May 2026, 8pm", "2026-05-06T20:00:00+08:00", null],
    ])("has none when the Dates panel has one day: %s", async (text, start_time, end_time) => {
      const { row } = await only(evenings, { event: datesPanel(text) });

      expect(row).toMatchObject({ start_time, end_time, is_recurring: false });
      expect(row).not.toHaveProperty("_pendingOccurrences");
    });

    const inARow = days("2026-05-18", "2026-05-20");

    // DeepSeek answered "24 & 26 Jul 2026" with the first day, and "Multiple dates" with none.
    it.each([
      ["6, 13 & 20 May 2026", evenings.dates, "2026-05-06"],
      ["Multiple dates", evenings.dates, null],
      ["Every Saturday 2pm to 4pm", evenings.dates, null],
      ["18 - 20 May 2026", inARow, "2026-05-18"],
      ["Multiple dates", inARow, null],
    ])("keeps the day of the panel: %s, %j", async (displayDate, dates, start_date) => {
      vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
      const { row } = await only(
        { ...evenings, displayDate, dates },
        {
          // The date line moves the show first, and takes the end of days in a row away.
          event: `${datesPanel("20 May 2026")}<p>Date: 20 May 2026</p>`,
          deepseek: (question) =>
            deepseekSays({
              start_date: question.includes(displayDate) ? start_date : "2026-05-20",
            }),
        },
      );

      expect(row).toMatchObject({
        start_time: "2026-05-20T00:00:00+08:00",
        end_time: null,
        is_recurring: false,
        raw_date_text: "20 May 2026",
      });
      expect(row.review_status).not.toBe("needs_review");
    });

    it.each([
      ["those of the card when the panel cannot be read", "To be announced", evenings.dates],
      ["those of the panel when it has several", "15 & 17 May 2026", ["2026-05-15", "2026-05-17"]],
    ])("has %s", async (_which, text, dates) => {
      const { row } = await only(evenings, { event: datesPanel(text) });

      expect(row.is_recurring).toBe(true);
      expect(sessionsOf(row)).toEqual(dates.map((date) => `${date} -`));
    });
  });
});

/** The listing before the site was rebuilt in June 2026, read when the current one has nothing. */
