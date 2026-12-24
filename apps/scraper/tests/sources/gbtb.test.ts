/**
 * What a run of the gbtb source hands over to be written, for a listing and event
 * pages that the test writes. The dates, the sessions, the prices, the digest records
 * and the date backstop are the real modules. The site and DeepSeek are answers of
 * `fetch`, and the database is the in-memory one.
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

import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import { scrapeGBTB } from "../../src/sources/gardens-by-the-bay.js";
import { page, visit, type Answer } from "../helpers/stub-site.js";

type Item = Record<string, unknown>;

const SITE = "https://www.gardensbythebay.com.sg";
const PATH = "/en/things-to-do/calendar-of-events";
const listingUrl = (n: number) =>
  `${SITE}${PATH}/_jcr_content/root/container/container_633597714/container/row_listing_multi.model.tag.ZjE=.ZjI=.ZjM=.page.p${n}.op.and.json?limit=20`;

const listing = (items: Item[], more: Item = {}) => ({
  items,
  totalPages: 1,
  currentPageNum: 1,
  resultTotal: items.length,
  ...more,
});
const info = (day: string, hours?: string, place?: string) =>
  [
    ["event", day],
    ["hours", hours],
    ["location", place],
  ]
    .filter(([, text]) => text)
    .map(([name, text]) => `<span class="gbb-${name}">${text}</span>`)
    .join(" ");

interface Site {
  /** The pages of the listing, in order. */
  pages: Answer[];
  /** Every event page. */
  event?: Answer;
  deepseek?: object;
}

/** Runs the source at `at`, 03:00 SGT on 24 December 2026 unless the test says when. */
function scrape({ pages, event, deepseek }: Site, at?: string) {
  const answer: Answer = (url, limit) => {
    if (url === LLM_API_URL) return page(deepseek ?? {});
    const n = pages.findIndex((_, i) => url === listingUrl(i + 1));
    if (n >= 0) return pages[n](url, limit);
    if (url.includes("_jcr_content")) throw new Error(`the test has no page for ${url}`);
    return event ? event(url, limit) : page("<html></html>", url);
  };
  return visit(scrapeGBTB, answer, at === undefined ? undefined : new Date(at));
}
const scrapeItems = (items: Item[], site: Partial<Site> = {}, at?: string) =>
  scrape({ pages: [() => page(listing(items))], ...site }, at);
const refused =
  (status: number): Answer =>
  () =>
    new Response("<html>refused</html>", { status });

/** The sessions of a row as "2026-05-01 09:00-18:00". */
const sessionsOf = (row: ScraperEvent) =>
  (row._pendingOccurrences as OccurrenceInsert[] | undefined)?.map(
    (o) => `${o.date} ${o.start_time ?? ""}-${o.end_time ?? ""}`,
  );
/** One session on each day of a run. */
function daily(from: string, to: string, hours: string): string[] {
  const days: string[] = [];
  for (let at = Date.parse(from); at <= Date.parse(to); at += 24 * 60 * 60 * 1000) {
    days.push(`${new Date(at).toISOString().slice(0, 10)} ${hours}`);
  }
  return days;
}

const sakura = {
  title: "Sakura Matsuri",
  detail: "Floral display celebrating cherry blossoms",
  info: info("Fri, 13 Mar - Wed, 15 Apr 2026", "9.00am - 9.00pm", "Flower Dome"),
  imagePath16x9: "/content/dam/gbtb/sakura-16x9.jpg",
  imagePath1x1: "/content/dam/gbtb/sakura-1x1.jpg",
  url: `${PATH}/sakura.html`,
  note: "Experience the beauty of cherry blossoms in Flower Dome",
  categoryLabel: "Floral Display",
};
const midAutumn = {
  title: "Mid-Autumn Festival",
  detail: "Lanterns and mooncakes",
  info: info("20 Sep 2026", "6.00pm - 10.00pm", "Supertree Grove"),
  imagePath16x9: "/content/dam/gbtb/mid-autumn-16x9.jpg",
  url: `${PATH}/mid-autumn.html`,
  note: "Celebrate with lantern displays at Supertree Grove. Free admission",
  categoryLabel: "Festival",
};

beforeEach(() => {
  db.reset();
  clearScrapeSessionDedup();
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("scrapeGBTB", () => {
  it("hands over a row per event of the listing", async () => {
    const run = await scrapeItems([sakura, midAutumn]);

    expect(run.outcome).toEqual({ found: 2, created: 2, updated: 0 });
    const [first, second] = run.rows.map(({ _pendingOccurrences: _, ...row }) => row);
    expect(first).toEqual({
      title: "Sakura Matsuri",
      description: "Experience the beauty of cherry blossoms in Flower Dome",
      start_time: "2026-03-13T09:00:00+08:00",
      end_time: "2026-04-15T21:00:00+08:00",
      is_free: false,
      is_sold_out: false,
      is_recurring: true,
      recurrence_pattern: first.raw_date_text,
      ticket_url: `${SITE}${PATH}/sakura.html`,
      image_url: `${SITE}/content/dam/gbtb/sakura-16x9.jpg`,
      source: "gbtb",
      raw_date_text: "Fri, 13 Mar - Wed, 15 Apr 2026   9.00am - 9.00pm   Flower Dome",
      source_id: "sakura",
      source_url: `${SITE}${PATH}/sakura.html`,
    });
    expect(sessionsOf(run.rows[0])).toEqual(daily("2026-03-13", "2026-04-15", "09:00-21:00"));
    expect(second).toEqual({
      title: "Mid-Autumn Festival",
      description: "Celebrate with lantern displays at Supertree Grove. Free admission",
      start_time: "2026-09-20T18:00:00+08:00",
      end_time: "2026-09-20T22:00:00+08:00",
      is_free: true,
      is_sold_out: false,
      ticket_url: `${SITE}${PATH}/mid-autumn.html`,
      image_url: `${SITE}/content/dam/gbtb/mid-autumn-16x9.jpg`,
      source: "gbtb",
      raw_date_text: "20 Sep 2026   6.00pm - 10.00pm   Supertree Grove",
      source_id: "mid-autumn",
      source_url: `${SITE}${PATH}/mid-autumn.html`,
    });
    expect(sessionsOf(run.rows[1])).toBeUndefined();
  });

  it.each([
    ["A complimentary tour of the dome", true],
    ["Join us at no charge", true],
    ["Songs of freedom in a carefree garden, no surcharge", false],
  ])("%s → is_free %s", async (note, isFree) => {
    const { rows } = await scrapeItems([{ ...sakura, note }]);

    expect(rows.map((row) => row.is_free)).toEqual([isFree]);
  });

  // GBTB's listing API has no fee field; the scraper reads the event page of a
  // non-free event for labelled fee prose ("Admission From $12").
  it("reads the price from the Admission/Activity Fee text of the event page", async () => {
    const { rows } = await scrapeItems([sakura], {
      event: () =>
        page(
          "<html><body><p>(Last admission 9.30pm) Admission From $12 Friends of the Gardens enjoy 35% off</p></body></html>",
        ),
    });

    expect(rows).toEqual([
      expect.objectContaining({ price_min: 12, price_max: 12, currency: "SGD" }),
    ]);
  });

  it("does NOT ask for the event page of a free event (saves bandwidth)", async () => {
    const { asked } = await scrapeItems([sakura, midAutumn]);

    expect(asked).toEqual([`GET ${listingUrl(1)}`, `GET ${SITE}${PATH}/sakura.html`]);
  });

  // A row without the key keeps the price in the database.
  it("leaves price unset when the event page has no labelled fee prose", async () => {
    const { rows } = await scrapeItems([sakura], {
      event: () => page("<html><body>nothing relevant</body></html>"),
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("price_min");
    expect(rows[0]).not.toHaveProperty("price_max");
  });

  it("returns zeros when the listing states that it has no events", async () => {
    const run = await scrapeItems([]);

    expect(run.outcome).toEqual({ found: 0, created: 0, updated: 0 });
    expect(run.rows).toEqual([]);
    expect(run.warnings).toEqual([]);
  });

  it("reads every page that the listing counts, and no more", async () => {
    const run = await scrape({
      pages: [
        () => page(listing([midAutumn], { totalPages: 2, currentPageNum: 1 })),
        () =>
          page(
            listing([{ ...midAutumn, url: `${PATH}/lanterns.html` }], {
              totalPages: 2,
              currentPageNum: 2,
            }),
          ),
      ],
    });

    expect(run.asked).toEqual([`GET ${listingUrl(1)}`, `GET ${listingUrl(2)}`]);
    expect(run.rows.map((row) => row.source_id)).toEqual(["mid-autumn", "lanterns"]);
  });

  it("falls back to searchResults when items is empty", async () => {
    const { rows } = await scrape({
      pages: [() => page(listing([], { searchResults: [sakura, midAutumn], resultTotal: 2 }))],
    });

    expect(rows.map((row) => row.source_id)).toEqual(["sakura", "mid-autumn"]);
  });

  it.each([
    [
      "the square image when there is no wide one",
      { imagePath1x1: "/content/dam/gbtb/sakura-1x1.jpg", image: "/content/dam/gbtb/other.jpg" },
      `${SITE}/content/dam/gbtb/sakura-1x1.jpg`,
    ],
    [
      "an absolute address in item.image",
      { image: "https://cdn.example.com/light-show.jpg" },
      "https://cdn.example.com/light-show.jpg",
    ],
    [
      "a path in item.image",
      { image: "/content/dam/gbtb/rhapsody.jpg" },
      `${SITE}/content/dam/gbtb/rhapsody.jpg`,
    ],
    ["no image", {}, null],
  ])("takes %s", async (_which, images, expected) => {
    const { title, note } = midAutumn;
    const { rows } = await scrapeItems([{ title, note, info: midAutumn.info, ...images }]);

    expect(rows.map((row) => row.image_url)).toEqual([expected]);
  });

  it.each([
    [`${PATH}/sakura.html`, "sakura"],
    ["/en/events/mid-autumn.html", "mid-autumn"],
    [`${PATH}/some-event`, "some-event"],
    ["/sakura.html", "sakura"],
    ["/en/events/night-lights/", "night-lights"],
    ["/", "-"],
  ])("names the row of %s %s", async (url, sourceId) => {
    const { rows } = await scrapeItems([{ ...midAutumn, url }]);

    expect(rows.map((row) => row.source_id)).toEqual([sourceId]);
  });

  it("names a row without a url by its title", async () => {
    const { rows } = await scrapeItems([
      { title: "Special Night Event", info: info("15 Apr 2026") },
    ]);

    expect(rows).toEqual([
      expect.objectContaining({
        source_id: "special-night-event",
        source_url: null,
        ticket_url: null,
      }),
    ]);
  });

  // GBTB cards drop the historical start once a long-running exhibition has
  // opened. A re-scrape must not write today over the start in the database.
  describe("'Until DD Mon YYYY'", () => {
    const until = {
      title: "Singapore Garden Festival",
      info: info("Until 30 Jun 2026"),
      url: `${PATH}/sgf.html`,
    };
    const STORED = {
      source: "gbtb",
      source_id: "sgf",
      start_time: "2026-02-13T01:00:00.000Z",
    };
    const END = "2026-06-30T00:00:00.000Z";

    it.each([
      ["keeps the stored start", [STORED], STORED.start_time],
      ["starts on the end date when no row is stored", [], END],
      ["does not take the start of another source", [{ ...STORED, source: "visitsg" }], END],
    ])("%s, and does not ask DeepSeek", async (_what, events, start) => {
      db.reset({ events });

      const { rows, asked } = await scrapeItems([until]);

      expect(rows.map((row) => [row.start_time, row.end_time])).toEqual([[start, END]]);
      expect(asked).not.toContain(`POST ${LLM_API_URL}`);
    });

    it("reads the stored starts of all of them in one request", async () => {
      // Two weeks or less, so that no run asks for the rows of its sessions.
      const starts = ["2026-06-20T01:00:00.000Z", "2026-06-25T01:00:00.000Z"];
      const [first, second] = ["sgf", "orchids"].map((id) => ({
        ...until,
        url: `${PATH}/${id}.html`,
      }));
      const run = async (...items: Item[]) => {
        db.reset({
          events: [
            { ...STORED, start_time: starts[0] },
            { ...STORED, source_id: "orchids", start_time: starts[1] },
          ],
        });
        const { rows } = await scrapeItems(items);
        const reads = db.requests.filter(({ table }) => table === "events").length;
        return { starts: rows.map((row) => row.start_time), reads };
      };

      const { reads } = await run(first);

      expect(await run(first, second)).toEqual({ starts, reads });
    });

    // #95: a failed read is not "no stored row". Collapsing to the end date would
    // write it over the real opening date, and the next run would keep it.
    it("fails the run and writes nothing when reading the stored start_time errors", async () => {
      db.reset({ events: [STORED] });
      db.fault = ({ table }) =>
        table === "events"
          ? {
              error: { message: "canceling statement due to statement timeout", code: "57014" },
            }
          : undefined;

      const { rows, outcome } = await scrapeItems([until]);

      expect(outcome).toEqual({
        throws: expect.stringContaining("canceling statement due to statement timeout"),
      });
      expect(rows).toEqual([]);
    });
  });
});

describe("scrapeGBTB, a day that the parsers cannot read", () => {
  const mystery = {
    title: "Mystery Event",
    info: info("Sat, 13 Mar", "10.00am - 12.00pm", "Flower Dome"),
    url: `${PATH}/mystery.html`,
  };
  const AT = "2026-12-20T03:00:00+08:00";
  const MIDNIGHT = "2026-12-19T16:00:00.000Z";
  const answer = (extracted: Record<string, string | null>) => ({
    choices: [
      {
        finish_reason: "stop",
        message: {
          content: JSON.stringify({
            extracted: {
              start_date: null,
              start_time: null,
              end_date: null,
              end_time: null,
              ...extracted,
            },
            is_reusable: false,
            rule_feasible: false,
            confidence: 90,
            rule: null,
          }),
        },
      },
    ],
  });

  it("asks DeepSeek with the text of the event, and writes the answer", async () => {
    const run = await scrapeItems(
      [mystery],
      {
        deepseek: answer({
          start_date: "2026-04-18",
          start_time: "19:45",
          end_date: "2026-04-18",
          end_time: "20:15",
        }),
      },
      AT,
    );

    const questions = run.requests.filter((r) => r.startsWith(`POST ${LLM_API_URL}`));
    expect(questions).toEqual([
      expect.stringContaining("Sat, 13 Mar   10.00am - 12.00pm   Flower Dome"),
    ]);
    expect(run.rows).toEqual([
      expect.objectContaining({
        title: "Mystery Event",
        start_time: "2026-04-18T19:45:00+08:00",
        end_time: "2026-04-18T20:15:00+08:00",
        review_status: "auto_resolved",
      }),
    ]);
  });

  // The date of the run in Singapore, not the UTC one of 03:00 SGT, which is the
  // day before.
  it("waits on the SGT date for a reviewer when the answer names no day", async () => {
    const { rows } = await scrapeItems([mystery], { deepseek: answer({}) }, AT);

    expect(rows).toEqual([
      expect.objectContaining({
        start_time: MIDNIGHT,
        end_time: null,
        review_status: "needs_review",
      }),
    ]);
  });

  it("waits on the SGT date without a verdict when nobody was asked", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");

    const { rows } = await scrapeItems([mystery], {}, AT);

    expect(rows).toEqual([expect.objectContaining({ start_time: MIDNIGHT, end_time: null })]);
    expect(rows[0]).not.toHaveProperty("review_status");
  });

  /**
   * #88: an `info` with hours and a location but no day ("Ongoing", "Daily")
   * was written as today's UTC date. The daily scrape runs at 03:00 SGT, when the
   * UTC date is still yesterday, so the row had ended before it was written. Live
   * row: "Cloud Forest featuring Jurassic World: The Experience", written
   * 2026-12-20 03:01 SGT as 19 Dec 09:00–21:00.
   *
   * DeepSeek could only answer this from the clock, and its answer is cached
   * for 60 days, so from day 2 the row would have ended again. A "no day"
   * answer would put the row in /admin/review on every run.
   */
  it("does not ask when the text names no day: the row is on the SGT date with its hours", async () => {
    const { rows, asked } = await scrapeItems(
      [
        {
          title: "Cloud Forest featuring Jurassic World: The Experience",
          info: info("Ongoing", "9.00am - 9.00pm", "Cloud Forest"),
          url: `${PATH}/jurassic-world.html`,
        },
      ],
      {},
      AT,
    );

    expect(asked).not.toContain(`POST ${LLM_API_URL}`);
    expect(rows).toEqual([
      expect.objectContaining({
        start_time: "2026-12-20T09:00:00+08:00",
        end_time: "2026-12-20T21:00:00+08:00",
      }),
    ]);
    expect(rows[0]).not.toHaveProperty("review_status");
  });

  it("does not ask when the parsers read the day", async () => {
    const { rows, asked } = await scrapeItems([
      {
        title: "Garden Rhapsody",
        info: info("Mon, 04 May 2026", "7.45pm - 8.15pm"),
        url: `${PATH}/garden-rhapsody.html`,
      },
    ]);

    expect(asked).not.toContain(`POST ${LLM_API_URL}`);
    expect(rows).toEqual([
      expect.objectContaining({
        start_time: "2026-05-04T19:45:00+08:00",
        end_time: "2026-05-04T20:15:00+08:00",
      }),
    ]);
    expect(rows[0]).not.toHaveProperty("review_status");
  });
});

// The classifier, the text parser and the generator read the info text (the
// row's raw_date_text); the note is not part of it.
describe("scrapeGBTB, the sessions of an event", () => {
  const show = (text: string, note?: string) => ({
    title: "Orchid Show",
    info: text,
    url: `${PATH}/orchid-show.html`,
    note,
  });
  const AT = "2026-04-01T12:00:00+08:00";
  const only = async (item: Item, at = AT) => {
    const { rows } = await scrapeItems([item], {}, at);
    expect(rows).toHaveLength(1);
    return rows[0];
  };

  it("has one on every day of a run", async () => {
    const row = await only(
      show(
        info("Fri, 1 May - Sun, 30 Jun 2026", "9.00am - 6.00pm"),
        "Every Friday to Sunday, Orchid exhibition",
      ),
    );

    expect(row.is_recurring).toBe(true);
    expect(row.recurrence_pattern).toBe("Fri, 1 May - Sun, 30 Jun 2026   9.00am - 6.00pm");
    expect(sessionsOf(row)).toEqual(daily("2026-05-01", "2026-06-30", "09:00-18:00"));
  });

  // Botero and four other IMBA Theatre shows: the weekend closes an hour later,
  // and showed the hours of Mon–Thu (#336).
  it("gives the weekend its own opening hours", async () => {
    const row = await only(
      show(
        info(
          "Thu, 2 Apr - Sat, 4 Apr 2026",
          "Mon–Thu: 10.00am - 7.00pm Fri–Sun &amp; PH: 10.00am - 08.00pm",
        ),
      ),
    );

    expect(sessionsOf(row)).toEqual([
      "2026-04-02 10:00-19:00",
      "2026-04-03 10:00-20:00",
      "2026-04-04 10:00-20:00",
    ]);
  });

  // PR #487 review: with "closed" in the text the run opened only on the day it
  // names, which is the day that is closed.
  it.each([
    ["Closed on the last Monday of the month"],
    ["Flower Dome is closed for maintenance on Monday"],
    ["Closed for a private event on Sunday"],
    ["Closed on Mondays"],
    ["Closed on 3 & 4 May 2026"],
  ])("keeps a run open every day beside: %s", async (sentence) => {
    const row = await only(
      show(info("Sat, 2 May - Tue, 5 May 2026", `10.00am - 6.00pm \n ${sentence}`)),
    );

    expect(sessionsOf(row)).toEqual(daily("2026-05-02", "2026-05-05", "10:00-18:00"));
  });

  // The text parser reads weekdays only with a time, so a weekday run with no
  // hours is marked recurring and gets no sessions (persistPendingOccurrences
  // then demotes it).
  it("marks a weekday run with no hours recurring but gives it no sessions", async () => {
    const row = await only(
      show(info("Every Sat & Sun, 1 - 30 Jun 2026"), "Every Saturday and Sunday"),
    );

    expect(row.is_recurring).toBe(true);
    expect(sessionsOf(row)).toBeUndefined();
  });

  // An ordinal is the one weekday that the parser reads without a time.
  it("gives an ordinal weekday with no hours its days of the run, without hours", async () => {
    const row = await only(
      show(`${info("Sat, 2 May - Sun, 31 May 2026")} every last Saturday of the month`),
    );

    expect(row.is_recurring).toBe(true);
    expect(row._pendingOccurrences).toEqual(
      ["02", "09", "16", "23", "30"].map((day) => ({
        date: `2026-05-${day}`,
        start_time: null,
        end_time: null,
      })),
    );
  });

  it("has none for a single evening", async () => {
    const row = await only(show(info("20 May 2026", "7.00pm - 9.00pm")));

    expect(row).not.toHaveProperty("is_recurring");
    expect(row).not.toHaveProperty("_pendingOccurrences");
  });

  // #121: on Sunday the Saturday session has ended, so the row is next week's.
  it("writes yesterday's weekday as next week's session, not one already over", async () => {
    const row = await only(
      show(info("Every Sat", "10.00am - 12.00pm", "Supertree Grove")),
      "2026-12-20T03:00:00+08:00",
    );

    expect([row.start_time, row.end_time]).toEqual([
      "2026-12-26T10:00:00+08:00",
      "2026-12-26T12:00:00+08:00",
    ]);
  });

  // 06:00 SGT is 22:00 UTC of the day before: read as UTC dates, the run began a
  // day early and lost its last day (#117).
  it("has the SGT days of a run that opens before 08:00", async () => {
    const row = await only(show(info("27 November 2026 - 3 January 2027", "6.00am - 7.30am")));

    expect(sessionsOf(row)).toEqual(daily("2026-11-27", "2027-01-03", "06:00-07:30"));
  });

  // The week has no end, so it goes on for 30 days (#689).
  it("starts a week on the SGT day of its first session", async () => {
    // 05:00 SGT on Saturday 4 April, still Friday in UTC: the next session is that morning.
    const row = await only(
      show(info("Every Fri &amp; Sat", "6.00am - 7.30am", "Flower Dome")),
      "2026-04-04T05:00:00+08:00",
    );

    expect([row.start_time, row.end_time]).toEqual([
      "2026-04-04T06:00:00+08:00",
      "2026-04-04T07:30:00+08:00",
    ]);
    expect(row.is_recurring).toBe(true);
    expect(sessionsOf(row)).toEqual(
      ["04-04", "04-10", "04-11", "04-17", "04-18", "04-24", "04-25", "05-01", "05-02"].map(
        (day) => `2026-${day} 06:00-07:30`,
      ),
    );
  });

  // #399: such a row ends at midnight after its last night, the day after it.
  it.each([
    [
      "Every Thurs",
      ["2026-04-02", "2026-04-09", "2026-04-16", "2026-04-23", "2026-04-30"].map(
        (day) => `${day} 18:30-00:00`,
      ),
    ],
    ["27 November 2026 - 3 January 2027", daily("2026-11-27", "2027-01-03", "18:30-00:00")],
  ])("gives '%s' open till midnight no session after its last night", async (day, sessions) => {
    const row = await only(show(info(day, "6.30pm - 12.00am", "Bayfront Plaza")));

    expect(sessionsOf(row)).toEqual(sessions);
  });
});

/**
 * #71: a rejected listing request returned `found: 0` (or kept the pages
 * already read) after only a console line, so the digest's "Fetch failures"
 * block stayed empty and an outage read like a quiet day, the
 * `catch { return null }` shape that CLAUDE.md rule 2 forbids.
 */
describe("scrapeGBTB, listing failures must reach the digest", () => {
  const NOTHING = { found: 0, created: 0, updated: 0 };

  it("records a non-OK listing response", async () => {
    const run = await scrape({ pages: [refused(500)] });

    expect(run.outcome).toEqual(NOTHING);
    expect(run.rows).toEqual([]);
    expect(run.failures).toEqual([
      expect.objectContaining({ source: "gbtb", status: 500, url: listingUrl(1), count: 1 }),
    ]);
  });

  it("records a thrown listing error (timeout / DNS)", async () => {
    const run = await scrape({
      pages: [
        () => {
          throw new Error("socket hang up");
        },
      ],
    });

    expect(run.outcome).toEqual(NOTHING);
    expect(run.rows).toEqual([]);
    expect(run.failures).toEqual([
      expect.objectContaining({
        source: "gbtb",
        error: expect.stringContaining("socket hang up"),
        count: 1,
      }),
    ]);
    expect(run.failures[0].status).toBeUndefined();
  });

  it("records a later page's failure and keeps the events of page 1", async () => {
    const run = await scrape({
      pages: [() => page(listing([sakura], { totalPages: 2, currentPageNum: 1 })), refused(503)],
    });

    expect(run.rows.map((row) => row.source_id)).toEqual(["sakura"]);
    expect(run.failures).toEqual([
      expect.objectContaining({ source: "gbtb", status: 503, url: listingUrl(2) }),
    ]);
  });

  /**
   * #71 review: the listing answering 200 with a body that is not JSON (a WAF or
   * challenge page, a maintenance page, a moved endpoint) is a parse break, not
   * an access failure. Filing it under "Fetch failures" told the operator the
   * site refused us, and the two need opposite fixes (CLAUDE.md rule 2).
   */
  it("records a structure warning and no fetch failure for a 200 that is not JSON", async () => {
    const body = "<!DOCTYPE html><html><body>Access Denied - Request blocked</body></html>";
    const run = await scrape({ pages: [() => page(body)] });

    expect(run.outcome).toEqual(NOTHING);
    expect(run.failures).toEqual([]);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "gbtb",
        detail: "listing answered 200 with a body that is not JSON",
        sample: expect.stringContaining("<!DOCTYPE"),
        count: 1,
      }),
    ]);
  });
});

/** #574: a failed event page was skipped without a word. */
describe("scrapeGBTB, an event page that fails to load", () => {
  it("is watched when it is one of many, and leaves the other prices and its own stored one alone", async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      title: `Flower Show ${i}`,
      info: info("Fri, 5 Mar 2027"),
      url: `${PATH}/flower-show-${i}.html`,
    }));
    const run = await scrapeItems(items, {
      event: (url, limit) =>
        url.endsWith("flower-show-3.html")
          ? refused(500)(url, limit)
          : page("<p>Admission From $12</p>"),
    });

    expect(run.failures).toMatchObject([
      { source: "gbtb", status: 500, count: 1, scattered: { checked: 12 } },
    ]);
    // A row without the key keeps the price in the database.
    expect(run.rows.map((row) => ("price_min" in row ? row.price_min : "none"))).toEqual(
      items.map((_, i) => (i === 3 ? "none" : 12)),
    );
  });
});
