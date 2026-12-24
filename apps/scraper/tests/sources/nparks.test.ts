import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";

// The real date pipeline runs (`extractDateTime`: DB rules from the fake, then
// the shared parsers and the nparks handler). DeepSeek stays out: the
// date-backstop boundary is mocked, and its behaviour is covered in
// tests/lib/backstops.test.ts.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/store/upsert.js";
import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import { categorizeEvent } from "../../src/lib/category/categorize.js";
import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import { slugFromPath, parseEventCards } from "../../src/lib/handlers/nparks-listing.js";
import { scrapeNParks } from "../../src/sources/nparks.js";

/** The categories that `upsertEvents` gives a parsed card. */
const storedCategories = (card: ReturnType<typeof parseEventCards>[number]) =>
  categorizeEvent({ ...card, isFree: card.is_free }).categories;

/**
 * Generates a realistic NParks event card HTML.
 * The cards use event-card-title class with href and title attributes.
 */
function makeNParksCard(opts: {
  href: string;
  title: string;
  date: string;
  imageUrl: string;
  isFree?: boolean;
  eventType?: string;
}): string {
  const freeTag = opts.isFree ? '<span class="badge">Free</span>' : "";
  const typeBlock = opts.eventType
    ? `<div class="event-card-type-cost"><p>${opts.eventType}${opts.isFree ? "<span>Free</span>" : ""}</p></div>`
    : "";
  return `
    <div class="card-wrapper event-card">
      <img class="event-card-img" src="${opts.imageUrl}" alt="${opts.title}">
      ${typeBlock}
      ${freeTag}
      <a class="event-card-title" href="${opts.href}" title="${opts.title}">
        ${opts.title}
      </a>
      <div class="event-card-particular">${opts.date}</div>
    </div>
  `;
}

function makeNParksPage(cards: string[]): string {
  // Add significant padding between cards to exceed the 1200-char context window
  // used by the parseEventCards indexOf approach
  const padding = "<!-- " + "x".repeat(1500) + " -->";
  return `<div class="event-list">${cards.join(padding)}</div>`;
}

const sampleCards = [
  makeNParksCard({
    href: "/visit/events/nature-walk-botanic-gardens",
    title: "Nature Walk at Botanic Gardens",
    date: "Sat, 18 Apr 2026 09:00AM - 11:00AM",
    imageUrl: "/images/events/nature-walk.jpg",
    isFree: true,
  }),
  makeNParksCard({
    href: "/visit/events/bird-watching-sungei-buloh",
    title: "Bird Watching at Sungei Buloh",
    date: "10 Apr 2026 - 30 Jun 2026 08:00AM - 06:00PM",
    imageUrl: "/images/events/bird-watching.jpg",
    isFree: false,
  }),
];

type Answer = string | { status: number };

/**
 * Answer the EventList POST by its `currentPage` (`pages[0]` is page 1) and a
 * detail GET by its path; a page or path not listed answers a page with no
 * cards. A `{ status }` answer is a failed response.
 */
function serve({
  pages = [],
  details = {},
}: {
  pages?: Answer[];
  details?: Record<string, Answer>;
}) {
  mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    const answer =
      init?.method === "POST"
        ? pages[Number(new URLSearchParams(String(init.body)).get("currentPage")) - 1]
        : details[new URL(url).pathname];
    if (answer === undefined) return { ok: true, text: async () => "<div>empty</div>" };
    if (typeof answer === "string") return { ok: true, text: async () => answer };
    return { ok: false, status: answer.status, text: async () => "" };
  });
}

function upserted() {
  return (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  // 12:00 SGT on 1 April 2026, before every date the cases below use.
  vi.setSystemTime(new Date("2026-04-01T04:00:00Z"));
  db.reset();
  clearRuleCache();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("scrapeNParks", () => {
  it("scrapes events successfully and calls upsertEvents with correct shape", async () => {
    serve({ pages: [makeNParksPage(sampleCards)] });

    const result = await scrapeNParks();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = upserted();
    expect(insertedEvents).toHaveLength(2);

    // Verify first event shape
    const ev1 = insertedEvents[0];
    expect(ev1.title).toBe("Nature Walk at Botanic Gardens");
    expect(ev1.source).toBe("nparks");
    expect(ev1.source_id).toBe("nature-walk-botanic-gardens");
    // The date pipeline reads the card's date and both times.
    expect(ev1.start_time).toBe("2026-04-18T09:00:00+08:00");
    expect(ev1.end_time).toBe("2026-04-18T11:00:00+08:00");
    expect(ev1.is_free).toBe(true);
    expect(ev1.is_sold_out).toBe(false);
    expect(ev1.image_url).toBe("https://www.nparks.gov.sg/images/events/nature-walk.jpg");
    expect(ev1.source_url).toBe(
      "https://www.nparks.gov.sg/visit/events/nature-walk-botanic-gardens",
    );
    expect(ev1.ticket_url).toBe(ev1.source_url);
    expect(ev1.raw_date_text).toBe("Sat, 18 Apr 2026 09:00AM - 11:00AM");

    // Verify second event — date range
    const ev2 = insertedEvents[1];
    expect(ev2.title).toBe("Bird Watching at Sungei Buloh");
    expect(ev2.source_id).toBe("bird-watching-sungei-buloh");
    expect(ev2.start_time).toBe("2026-04-10T08:00:00+08:00");
    expect(ev2.end_time).toBe("2026-06-30T18:00:00+08:00");
  });

  // #271: the nparks date handler took a start date equal to today's UTC date
  // for "no date read", so on the day a range opened the pipeline fell back
  // and the row started on the range's last day, 30 Jun 08:00.
  it("keeps the whole run of a range that opens today (#271)", async () => {
    vi.setSystemTime(new Date("2026-04-10T04:00:00Z"));
    serve({ pages: [makeNParksPage([sampleCards[1]])] }); // 10 Apr 2026 - 30 Jun 2026

    await scrapeNParks();

    const [ev] = upserted();
    expect(ev.start_time).toBe("2026-04-10T08:00:00+08:00");
    expect(ev.end_time).toBe("2026-06-30T18:00:00+08:00");
  });

  it("returns zeros when no events found", async () => {
    serve({ pages: ["<div>No events</div>"] });

    const result = await scrapeNParks();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("deduplicates events by source_id across pages", async () => {
    const duplicateCard = makeNParksCard({
      href: "/visit/events/duplicate-event",
      title: "Duplicate Event",
      date: "Sat, 18 Apr 2026",
      imageUrl: "/images/events/dup.jpg",
    });
    const pageHtml = makeNParksPage([duplicateCard, duplicateCard]);

    // The same card twice on page 1 and again on page 2.
    serve({ pages: [pageHtml, pageHtml] });

    const result = await scrapeNParks();

    // Should only have 1 event despite duplicate cards
    expect(result.found).toBe(1);
  });

  it("handles JSON-parsed non-string response (e.g. JSON object)", async () => {
    // fetchPage: JSON.parse succeeds but result is not a string → returns raw text
    // The raw text happens to be a JSON object stringified, which is valid JSON but not event HTML
    serve({ pages: [JSON.stringify({ status: "ok", html: "<div>no events</div>" })] });

    const result = await scrapeNParks();

    // No events found since the returned raw text doesn't contain event cards
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
  });

  it("handles JSON-encoded HTML response", async () => {
    const pageHtml = makeNParksPage(sampleCards);
    // NParks sometimes returns JSON-encoded HTML string
    serve({ pages: [JSON.stringify(pageHtml)] });

    const result = await scrapeNParks();

    expect(result.found).toBe(2);
  });

  // PR 3 — Inline autofix migration. Replaces the old `extraction_fallback`
  // flag-and-forget pattern (Issue #4 Solution A): instead of marking the
  // event for the 5:00 SGT cron, the scraper now invokes
  // `applyDateAutoFix(event, "nparks")` directly so DeepSeek runs (subject
  // to throttle + scrape-session dedup) during the scrape.
  //
  // "Every Saturday 08:30AM - 10:30AM" is a card text the date pipeline
  // reads nothing from (no date), while the card parser keeps the 08:30 on
  // the run's day.
  const undatedCard = makeNParksCard({
    href: "/visit/events/nature-walk-botanic-gardens",
    title: "Nature Walk at Botanic Gardens",
    date: "Every Saturday 08:30AM - 10:30AM",
    imageUrl: "/images/events/nature-walk.jpg",
    isFree: true,
  });

  it("calls applyDateAutoFix when the date pipeline reads nothing from a non-empty raw_date_text", async () => {
    serve({ pages: [makeNParksPage([undatedCard])] });

    await scrapeNParks();

    // The scraper hands the event over to applyDateAutoFix instead of
    // writing review_status="extraction_fallback".
    expect(applyDateAutoFix).toHaveBeenCalledTimes(1);
    const [event, source] = (applyDateAutoFix as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(source).toBe("nparks");
    expect(event.title).toBe("Nature Walk at Botanic Gardens");
    expect(event.raw_date_text).toBe("Every Saturday 08:30AM - 10:30AM");

    const inserted = upserted();
    // Default applyDateAutoFix mock is a no-op — review_status stays as
    // whatever the parsed card had (null), no fallback flag stamped, and the
    // card parser's start stands.
    expect(inserted[0].review_status ?? null).toBeNull();
    expect(inserted[0].start_time).toBe("2026-04-01T08:30:00+08:00");
  });

  it("propagates start_time / end_time / auto_resolved set by applyDateAutoFix", async () => {
    serve({ pages: [makeNParksPage([undatedCard])] });

    // Simulate a confident DeepSeek response: applyDateAutoFix mutates the
    // in-memory event before upsertEvents sees it.
    vi.mocked(applyDateAutoFix).mockImplementationOnce(async (ev) => {
      ev.start_time = "2026-04-18T09:00:00+08:00";
      ev.end_time = "2026-04-18T11:00:00+08:00";
      ev.review_status = "auto_resolved";
    });

    await scrapeNParks();

    const inserted = upserted();
    expect(inserted[0].start_time).toBe("2026-04-18T09:00:00+08:00");
    expect(inserted[0].end_time).toBe("2026-04-18T11:00:00+08:00");
    expect(inserted[0].review_status).toBe("auto_resolved");
  });

  // Audit 2026-06-21 — P0c: 3 NParks events (Fort Canning Heritage Tour,
  // Heritage Guided Walk Rail Corridor, Plants Sounds of Nature S2) landed
  // with `start_time` set to SGT midnight even though raw_date_text and the
  // card-parser HH:MM regex both matched a real morning time. Investigation
  // suggested a poisoned `date_format_rules` DB row whose extract_logic mis-
  // derived start while leaving end_time intact. The pipeline's overwrite in
  // scrapeNParks would replace the card-parser's good time with the
  // pipeline's bad time when the pipeline returned `start: "00:00"`.
  it("does not overwrite card-parser real time when pipeline returns midnight (audit P0c)", async () => {
    // The suspected poisoned rule: it reads the date right and the time as
    // midnight. DB rules are the pipeline's first layer, so it wins.
    db.reset({
      date_format_rules: [
        {
          id: "poisoned-rule",
          source: "nparks",
          pattern_name: "date only",
          regex_pattern: "\\d{2} Apr 2026",
          extract_logic:
            'return { start: "00:00", end: "00:00", date: "2026-04-18", endDate: null };',
          example_input: null,
          example_output: null,
          priority: 5,
          is_active: true,
          auto_generated: true,
          created_at: "2026-06-01T00:00:00Z",
        },
      ],
    });
    serve({ pages: [makeNParksPage([sampleCards[0]])] }); // card has "09:00AM - 11:00AM"

    await scrapeNParks();

    const inserted = upserted();
    // Card-parser's 09:00 must survive — pipeline's midnight must NOT
    // overwrite. Without the guard, start_time would become
    // "2026-04-18T00:00:00+08:00" (what the rule's answer converts to).
    // (end_time is null from the card-parser because parseDateRange returns
    // [startISO, null] for a single-date card; only multi-day ranges populate
    // end_time at the card-parser stage. Out of scope for P0c.)
    expect(inserted[0].start_time).toBe("2026-04-18T09:00:00+08:00");
    expect(inserted[0].end_time).toBeNull();
    // applyDateAutoFix should NOT fire — card-parser data is good.
    expect(applyDateAutoFix).not.toHaveBeenCalled();
  });

  it("skips applyDateAutoFix when extractDateTime pipeline succeeds", async () => {
    serve({ pages: [makeNParksPage([sampleCards[0]])] });

    await scrapeNParks();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
    const inserted = upserted();
    expect(inserted[0].review_status ?? null).toBeNull();
    expect(inserted[0].start_time).toBe("2026-04-18T09:00:00+08:00");
    expect(inserted[0].end_time).toBe("2026-04-18T11:00:00+08:00");
  });

  // I6 (audit 2026-06-21) — detail-page price enrichment loop.
  // The listing card for "June School Holiday Programmes" / "Cyanotype Printing"
  // genuinely says "Free" so the card-level isFree fallback fires; the real
  // fee lives in the event-detail page's <strong>$X</strong> ticket panel.
  // The scraper now fetches detail pages and overrides price_min/max + is_free
  // when the detail page reveals a numeric fee.
  it("enriches price from detail page when listing card says Free but detail says $60-$72 (I6)", async () => {
    const freeCard = makeNParksCard({
      href: "/visit/events/june-school-holiday-programmes",
      title: "June School Holiday Programmes",
      date: "Mon, 15 Jun 2026 09:00AM - 11:00AM",
      imageUrl: "/images/events/junior.jpg",
      isFree: true,
    });
    const listingHtml = makeNParksPage([freeCard]);
    const detailHtml = `
      <html><body>
        <div class="events-header-parts">
          <img src="/images/default-source/default-album/_system/icons/ticket.png" alt="ticket" />
          <div><strong>$60.00 - $72.00 per Child</strong></div>
        </div>
      </body></html>
    `;

    serve({
      pages: [listingHtml],
      details: { "/visit/events/june-school-holiday-programmes": detailHtml },
    });

    await scrapeNParks();

    const inserted = upserted();
    expect(inserted).toHaveLength(1);
    expect(inserted[0].title).toBe("June School Holiday Programmes");
    // Detail page overrides the listing card's optimistic free flag.
    expect(inserted[0].is_free).toBe(false);
    expect(inserted[0].price_min).toBe(60);
    expect(inserted[0].price_max).toBe(72);
    expect(inserted[0].currency).toBe("SGD");
  });

  it("preserves card is_free when detail page also confirms Free (I6 negative control)", async () => {
    const freeCard = makeNParksCard({
      href: "/visit/events/free-guided-walk",
      title: "Free Guided Walk",
      date: "Sat, 20 Jun 2026 09:00AM - 11:00AM",
      imageUrl: "/images/events/walk.jpg",
      isFree: true,
    });
    const listingHtml = makeNParksPage([freeCard]);
    const detailHtml = `
      <html><body>
        <div class="events-header-parts">
          <img src="/images/default-source/default-album/_system/icons/ticket.png" alt="ticket" />
          <div><strong>Free</strong></div>
        </div>
      </body></html>
    `;

    serve({
      pages: [listingHtml],
      details: { "/visit/events/free-guided-walk": detailHtml },
    });

    await scrapeNParks();

    const inserted = upserted();
    expect(inserted[0].is_free).toBe(true);
    // No price should be stamped on a confirmed-free event.
    expect(inserted[0].price_min ?? null).toBeNull();
    expect(inserted[0].price_max ?? null).toBeNull();
  });

  it("keeps the card's Free and records the failure when the detail fetch fails (I6, #346)", async () => {
    resetFetchFailures();
    const freeCard = makeNParksCard({
      href: "/visit/events/some-event",
      title: "Some Event",
      date: "Sat, 20 Jun 2026 09:00AM - 11:00AM",
      imageUrl: "/images/events/x.jpg",
      isFree: true,
    });
    const listingHtml = makeNParksPage([freeCard]);

    serve({ pages: [listingHtml] });
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" && String(init.body).includes("currentPage=1")) {
        return { ok: true, text: async () => listingHtml };
      }
      if (url.includes("/visit/events/some-event")) throw new Error("network down");
      return { ok: true, text: async () => "<div>empty</div>" };
    });

    // Should not throw: one bad detail page does not cost the scrape.
    await scrapeNParks();

    const inserted = upserted();
    expect(inserted).toHaveLength(1);
    // Card-level free preserved since enrichment failed.
    expect(inserted[0].is_free).toBe(true);
    expect(drainFetchFailures()).toEqual([
      expect.objectContaining({
        source: "nparks",
        url: "https://www.nparks.gov.sg/visit/events/some-event",
        error: "network down",
      }),
    ]);
  });

  it("skips applyDateAutoFix when raw_date_text is null", async () => {
    // parseEventCards normally populates raw_date_text from the
    // event-card-particular div. To simulate a card with NO date text, we
    // construct one with an empty particular div — the card parser puts it
    // on the run's clock and `raw_date_text` becomes null.
    const noDateCard = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="No Date">
        <a class="event-card-title" href="/visit/events/no-date-event" title="No Date Event">No Date Event</a>
        <div class="event-card-particular"></div>
      </div>
    `;
    serve({ pages: [makeNParksPage([noDateCard])] });

    await scrapeNParks();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
    const inserted = upserted();
    expect(inserted[0].raw_date_text ?? null).toBeNull();
    expect(inserted[0].review_status ?? null).toBeNull();
  });
});

// #271: the daily scrape runs at 03:00 SGT, when the UTC date is still
// yesterday.
describe("scrapeNParks at the 03:00 SGT scrape (#271)", () => {
  beforeEach(() => {
    vi.setSystemTime(new Date("2026-12-19T19:00:00Z")); // 03:00 SGT, Sun 20 Dec 2026
  });

  function winterWalk(date: string): string {
    return makeNParksPage([
      makeNParksCard({
        href: "/visit/events/winter-walk",
        title: "Winter Walk",
        date,
        imageUrl: "/images/events/winter-walk.jpg",
      }),
    ]);
  }

  // A run that began yesterday (SGT). The handler took its start for "no date
  // read", and the shared parser after it read the text as weekly, cut at the
  // first colon. A whole-hour start came out as 00:00 there, which the scraper
  // refuses, so that row stayed right only until #332 fixed the cut: it then
  // got the run's last day, 31 Jan 10:00 to 18:00.
  it.each([
    ["10:30AM - 12:00PM", "10:30", "12:00"], // was 20 Dec 23:00 to 20 Dec 12:00
    ["10:00AM - 06:00PM", "10:00", "18:00"], // the row #332 alone moves to 31 Jan
    ["07:00PM - 10:00PM", "19:00", "22:00"], // was 20 Dec 12:00 to 20 Dec 22:00
  ])(
    "keeps the whole run of 'Sat, 19 Dec 2026 - Sun, 31 Jan 2027 %s'",
    async (times, open, close) => {
      serve({ pages: [winterWalk(`Sat, 19 Dec 2026 - Sun, 31 Jan 2027 ${times}`)] });

      await scrapeNParks();

      const [ev] = upserted();
      expect(ev.start_time).toBe(`2026-12-19T${open}:00+08:00`);
      expect(ev.end_time).toBe(`2027-01-31T${close}:00+08:00`);
    },
  );

  // It was held on 19 Dec, already over, so the site hid it until the
  // backstop answered.
  it("holds a card with no readable date on today's SGT date for the backstop", async () => {
    serve({ pages: [winterWalk("Ongoing 09:00AM - 05:00PM")] });

    await scrapeNParks();

    expect(applyDateAutoFix).toHaveBeenCalledTimes(1);
    const [ev] = upserted();
    expect(ev.start_time).toBe("2026-12-20T09:00:00+08:00");
  });

  // #598: the shared parser read "Wed, 31 Feb 2027 09:00AM" as every Wednesday,
  // and the last day of a range as its start.
  it.each([
    ["Wed, 31 Feb 2027 09:00AM - 10:00AM", "31 Feb 2027"],
    ["Tue, 30 Feb 2027 - Fri, 05 Mar 2027 09:00AM - 10:00AM", "30 Feb 2027"],
  ])("holds '%s' for the backstop too, and names the day", async (date, day) => {
    resetStructureWarnings();
    serve({ pages: [winterWalk(date)] });

    await scrapeNParks();

    expect(applyDateAutoFix).toHaveBeenCalledTimes(1);
    const [ev] = upserted();
    expect(ev.start_time).toBe("2026-12-20T09:00:00+08:00");
    expect(ev.end_time).toBeNull();
    const named = drainStructureWarnings().filter((w) => w.selector === "a day on the calendar");
    expect(named).toEqual([
      expect.objectContaining({
        source: "nparks",
        kind: "unwritten",
        detail: `"${day}" is not on the calendar, so no date was read from it`,
        sample: `Winter Walk: ${date}`,
        count: 1,
      }),
    ]);
  });

  it("ends a run on the last day of a month that lacks its last day", async () => {
    resetStructureWarnings();
    serve({ pages: [winterWalk("Mon, 01 Mar 2027 - Sat, 31 Apr 2027 09:00AM - 06:00PM")] });

    await scrapeNParks();

    expect(applyDateAutoFix).not.toHaveBeenCalled();
    const [ev] = upserted();
    expect(ev.start_time).toBe("2027-03-01T09:00:00+08:00");
    expect(ev.end_time).toBe("2027-04-30T18:00:00+08:00");
    const named = drainStructureWarnings().filter((w) => w.selector === "a day on the calendar");
    expect(named).toEqual([
      expect.objectContaining({
        detail: '"31 Apr 2027" is not on the calendar, so the event ends on 2027-04-30',
      }),
    ]);
  });
});

describe("slugFromPath", () => {
  it("extracts the last path segment from a URL path", () => {
    expect(slugFromPath("/visit/events/nature-walk", "Fallback Title")).toBe("nature-walk");
  });

  it("falls back to title slugification when path is empty", () => {
    expect(slugFromPath("", "Nature Walk!")).toBe("nature-walk");
  });

  it("falls back to title slugification when path segment is too short", () => {
    expect(slugFromPath("/a/b", "My Event Title")).toBe("my-event-title");
  });

  it("truncates long slugs to 120 characters", () => {
    const longSegment = "a".repeat(200);
    expect(slugFromPath(`/visit/events/${longSegment}`, "Fallback")).toHaveLength(120);
  });

  it("truncates long title-based slugs to 120 characters", () => {
    const longTitle = "word ".repeat(50);
    const slug = slugFromPath("", longTitle);
    expect(slug.length).toBeLessThanOrEqual(120);
  });

  it("handles trailing slashes", () => {
    expect(slugFromPath("/visit/events/garden-tour/", "Fallback")).toBe("garden-tour");
  });

  it("falls back to title when href causes an exception in split", () => {
    // slugFromPath catch: when the path produces only short segments
    // and falls through to the title-based slug
    const result = slugFromPath("/a/", "My Fallback Title");
    expect(result).toBe("my-fallback-title");
  });
});

it("reads the date block of a card without its markup and line breaks", () => {
  const [event] = parseEventCards(`
    <div class="card-wrapper event-card">
      <a class="event-card-title" href="/visit/events/walk" title="Walk">x</a>
      <div class="event-card-particular">
        <p>Sat, 16 Jan 2027<br>09:00AM -
           11:00AM</p>
      </div>
    </div>`);
  expect(event.raw_date_text).toBe("Sat, 16 Jan 2027 09:00AM - 11:00AM");
  expect(event.start_time).toBe("2027-01-16T09:00:00+08:00");
});

// #636: the site showed "Coco &amp; Friends Programme" on the card.
describe("the attributes of a card, which are HTML (#636)", () => {
  const card = (href: string, title: string, src = "/images/a.jpg") => `
    <div class="card-wrapper event-card">
      <img class="event-card-img" src="${src}" alt="">
      <a class="event-card-title" href="${href}" title="${title}">x</a>
      <div class="event-card-particular">Sat, 16 Jan 2027 09:00AM - 11:00AM</div>
    </div>`;
  const only = (html: string) => {
    const events = parseEventCards(html);
    expect(events).toHaveLength(1);
    return events[0];
  };

  it.each([
    ["Coco &amp; Friends Programme", "Coco & Friends Programme"],
    ["Big Sister&#39;s Island Monthly Guided Walk", "Big Sister's Island Monthly Guided Walk"],
    ["Guided Tour of &quot;Hidden World&quot;", 'Guided Tour of "Hidden World"'],
    [
      "NParks Concert Series in the Park: Rockestra&#174;",
      "NParks Concert Series in the Park: Rockestra®",
    ],
    ["How to write &amp;lt; in a title", "How to write &lt; in a title"],
  ])("reads the title %s", (raw, title) => {
    expect(only(card("/visit/events/event-detail/CC27_01/4321_Coco", raw)).title).toBe(title);
  });

  // The id of a card without a path is made from its title. Made from the decoded one it
  // would be `big-sister-s-island`: a second row, with the first left on the site.
  it("still makes the id of a card without a path from the title as the page writes it", () => {
    const event = only(card("/", "Big Sister&#39;s Island"));
    expect(event.source_id).toBe("big-sister-39-s-island");
    expect(event.title).toBe("Big Sister's Island");
  });

  // In a url the "#" of "&#39;" starts the fragment, so the image was never found.
  it("reads the address of the image", () => {
    const src = "/images/default-source/events/btnr/children&#39;s-programmes/coco.jpg";
    expect(only(card("/visit/events/coco", "Coco and Friends", src)).image_url).toBe(
      "https://www.nparks.gov.sg/images/default-source/events/btnr/children's-programmes/coco.jpg",
    );
  });
});

// #659: 41 stored titles end where a curly apostrophe stood. "What’s in my sky?" was "What".
describe("a card title with quotes of its own (#659)", () => {
  const page = (attribute: string) => `
    <div class="card-wrapper event-card">
      <img class="event-card-img" src="/images/a.jpg" alt="">
      <a href=/visit/events/event-detail/SBBirds/4324_Sky class="event-card-title" ${attribute}>x</a>
      <div class="event-card-particular">Sat, 30 Jan 2027 09:00AM - 11:00AM</div>
    </div>`;
  const titles = (html: string) => parseEventCards(html).map((event) => event.title);

  it.each([
    ["a curly apostrophe", "What’s in my sky?"],
    ["curly single quotes", "West Marsh Visit with the ‘Kranji Marshals’"],
    ["curly double quotes", "Guided Tour of “Hidden World”"],
    ["a straight apostrophe", "Nature's Minimalists: Air Plants"],
  ])("reads to the end of the attribute past %s", (_, title) => {
    expect(titles(page(`title="${title}"`))).toEqual([title]);
  });

  it("keeps a card whose title has the apostrophe near its start", () => {
    expect(titles(page('title="It’s a Fig Tree"'))).toEqual(["It’s a Fig Tree"]);
  });

  it.each([
    ["single quotes", "title='Guided Walk'"],
    ["curly quotes", "title=“Guided Walk”"],
  ])("still reads an attribute written in %s", (_, attribute) => {
    expect(titles(page(attribute))).toEqual(["Guided Walk"]);
  });

  it("makes the id from the address, so a stored row keeps its id", () => {
    const [event] = parseEventCards(page('title="What’s in my sky?"'));
    expect(event.source_id).toBe("4324_Sky");
  });
});

describe("parseEventCards", () => {
  it("returns empty array for HTML without event cards", () => {
    const result = parseEventCards("<div>No events here</div>");
    expect(result).toEqual([]);
  });

  it("parses a single event card with title, href, image, and date", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Test">
        <a class="event-card-title" href="/visit/events/test-event" title="Test Event">Test Event</a>
        <div class="event-card-particular">18 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);

    const ev = result[0];
    expect(ev.title).toBe("Test Event");
    expect(ev.source).toBe("nparks");
    expect(ev.source_id).toBe("test-event");
    expect(ev.source_url).toContain("/visit/events/test-event");
    expect(ev.image_url).toContain("/img.jpg");
    expect(ev.raw_date_text).toBe("18 Apr 2026");
    expect(ev.start_time).toContain("2026-04-18");
  });

  it("parses a free event card", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img2.jpg" alt="Free Event">
        <span class="badge"> Free </span>
        <a class="event-card-title" href="/visit/events/free-walk" title="Free Walk">Free Walk</a>
        <div class="event-card-particular">20 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].is_free).toBe(true);
  });

  it("handles event card where href/title regex doesn't match", () => {
    // Card with event-card-title but without proper href/title attributes
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Broken">
        <span class="event-card-title">Broken Card No Attributes</span>
        <div class="event-card-particular">18 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    // Should not produce any events since the href/title extraction fails
    expect(result).toHaveLength(0);
  });

  it("handles event card with no date text — falls back to today's date", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="No Date">
        <a class="event-card-title" href="/visit/events/no-date-event" title="No Date Event">No Date Event</a>
        <div class="event-card-particular"></div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("No Date Event");
    // No date text: the run's clock stands in.
    expect(result[0].start_time).toBe("2026-04-01T04:00:00.000Z");
  });

  it("handles event card with absolute HTTP href and HTTP image URL", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="https://cdn.nparks.gov.sg/external-image.jpg" alt="Ext Event">
        <a class="event-card-title" href="https://www.nparks.gov.sg/visit/events/ext-event" title="External Event">External Event</a>
        <div class="event-card-particular">18 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].source_url).toBe("https://www.nparks.gov.sg/visit/events/ext-event");
    expect(result[0].image_url).toBe("https://cdn.nparks.gov.sg/external-image.jpg");
  });

  it("handles event card with relative image path without leading slash", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="images/noslash.jpg" alt="No Slash">
        <a class="event-card-title" href="/visit/events/no-slash-img" title="No Slash Image">No Slash Image</a>
        <div class="event-card-particular">18 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].image_url).toBe("https://www.nparks.gov.sg/images/noslash.jpg");
  });

  it("handles event card without an image", () => {
    const html = `
      <div class="card-wrapper event-card">
        <a class="event-card-title" href="/visit/events/no-img-event" title="No Image Event">No Image Event</a>
        <div class="event-card-particular">18 Apr 2026</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("No Image Event");
    expect(result[0].image_url).toBeNull();
  });

  it("handles event card with single time but no range", () => {
    // Date block has "Sat, 04 Apr 2026 09:00AM" (single time, no range)
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Morning Walk">
        <a class="event-card-title" href="/visit/events/morning-walk" title="Morning Walk">Morning Walk</a>
        <div class="event-card-particular">Sat, 04 Apr 2026 09:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Morning Walk");
    // Should set start_time with the single time applied
    expect(result[0].start_time).toContain("2026-04-04");
    expect(result[0].start_time).toContain("09:00:00+08:00");
    // No end_time range since there's only a single time
    expect(result[0].end_time).toBeNull();
  });

  it("extracts and normalizes the event type label so the categorizer fires", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Orchid Garden Tour">
        <div class="event-card-type-cost"><p>GUIDED TOURS | RECURRING<span>Free</span></p></div>
        <a class="event-card-title" href="/visit/events/orchid-tour" title="Orchid Garden Tour">Orchid Garden Tour</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    // Plural NParks taxonomy → singular Title Case so word-boundary keyword regex matches
    expect(result[0].description).toBe("Guided Tour | Recurring");
    expect(storedCategories(result[0])).toContain("arts");
    expect(storedCategories(result[0])).not.toContain("others");
  });

  it("falls back to null description when type label is missing", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Untyped Event">
        <a class="event-card-title" href="/visit/events/untyped" title="Untyped Event">Untyped Event</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].description).toBeNull();
  });

  it("strips trailing Free badge and inner span tags, keeps Limited Period qualifier", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Botanic Show">
        <div class="event-card-type-cost"><p>EXHIBITIONS | LIMITED PERIOD <span>Free</span></p></div>
        <a class="event-card-title" href="/visit/events/show" title="Botanic Show">Botanic Show</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result[0].description).toBe("Exhibition | Limited Period");
    expect(storedCategories(result[0])).toContain("arts");
  });

  it("normalizes WORKSHOP type to Workshop so categorizer assigns workshops", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Botany Class">
        <div class="event-card-type-cost"><p>WORKSHOP | ONE-OFF <span>Paid</span></p></div>
        <a class="event-card-title" href="/visit/events/botany" title="Botany Class">Botany Class</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result[0].description).toBe("Workshop | One-Off");
    expect(storedCategories(result[0])).toContain("workshops");
  });

  it("extracts price from cost pill wrapped in <p> (audit: Nature Keeper $55.05)", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Nature Keeper">
        <div class="event-card-type-cost"><p>WORKSHOP | ONE-OFF $55.05</p></div>
        <a class="event-card-title" href="/visit/events/nature-keeper" title="Nature Keeper">Nature Keeper</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].price_min).toBe(55.05);
    expect(result[0].price_max).toBe(55.05);
    expect(result[0].currency).toBe("SGD");
  });

  it("extracts price from cost pill wrapped in <span> (audit: Plant-A-Tree $22.94)", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Plant A Tree">
        <div class="event-card-type-cost"><span>WORKSHOP | RECURRING $22.94</span></div>
        <a class="event-card-title" href="/visit/events/plant-a-tree" title="Plant A Tree">Plant A Tree</a>
        <div class="event-card-particular">22 May 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].price_min).toBe(22.94);
    expect(result[0].price_max).toBe(22.94);
    expect(result[0].currency).toBe("SGD");
  });

  it("extracts price from cost pill with naked text (no inner tag)", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Naked Cost">
        <div class="event-card-type-cost">WORKSHOP | ONE-OFF $44.00</div>
        <a class="event-card-title" href="/visit/events/naked-cost" title="Naked Cost">Naked Cost</a>
        <div class="event-card-particular">22 May 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].price_min).toBe(44);
    expect(result[0].price_max).toBe(44);
    expect(result[0].currency).toBe("SGD");
    expect(result[0].description).toBe("Workshop | One-Off");
  });

  it("parses multiple event cards separated by padding", () => {
    const card1 = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img1.jpg" alt="Event A">
        <a class="event-card-title" href="/visit/events/event-a" title="Event A">Event A</a>
        <div class="event-card-particular">21 Apr 2026</div>
      </div>
    `;
    const card2 = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img2.jpg" alt="Event B">
        <a class="event-card-title" href="/visit/events/event-b" title="Event B">Event B</a>
        <div class="event-card-particular">22 Apr 2026</div>
      </div>
    `;
    const padding = "<!-- " + "x".repeat(1500) + " -->";
    const html = card1 + padding + card2;

    const result = parseEventCards(html);
    expect(result).toHaveLength(2);
    expect(result[0].title).toBe("Event A");
    expect(result[1].title).toBe("Event B");
  });

  // Audit 2026-06-21 — P2a Pattern A. NParks Plant-A-Tree donation events have
  // a "$300.00" cost pill on the listing card (the suggested donation amount),
  // but the event itself is FREE to attend / no fee charged — the $300 is a
  // tax-deductible contribution per tree planted, not a ticket price. The
  // event-detail page tags these as "Free Admission". Detect the literal
  // "Donation of $X" pattern in title (or "$X per tree" / "$X per donation"
  // in description) and force `is_free=true`, while preserving the donation
  // amount in `price_min`/`price_max` so the UI can still surface it.
  it("treats 'Donation of $X' titled card as free admission while preserving donation amount", () => {
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Plant A Tree">
        <div class="event-card-type-cost"><p>WORKSHOP | ONE-OFF <span>$300.00</span></p></div>
        <a class="event-card-title" href="/visit/events/event-detail/PAT_0013/1836_Donation-of-300-per-tree-Plant-A-Tree-Programme-at-Ang-Mo-Kio-Town-Garden-West-on-26-June-2026" title="Donation of $300 per tree: Plant-A-Tree Programme at Ang Mo Kio Town Garden West on 26 June 2026">Donation of $300 per tree: Plant-A-Tree Programme at Ang Mo Kio Town Garden West on 26 June 2026</a>
        <div class="event-card-particular">Fri, 26 Jun 2026 09:30AM - 10:30AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].is_free).toBe(true);
    // Preserve the donation amount so the UI can render "Donate $300" etc.
    expect(result[0].price_min).toBe(300);
    expect(result[0].price_max).toBe(300);
    expect(result[0].currency).toBe("SGD");
  });

  it("does not mark non-donation paid workshops as free", () => {
    // Regression guard: the donation override must not bleed into ordinary
    // priced events. A normal "$55.05" workshop card stays paid.
    const html = `
      <div class="card-wrapper event-card">
        <img class="event-card-img" src="/img.jpg" alt="Nature Keeper">
        <div class="event-card-type-cost"><p>WORKSHOP | ONE-OFF $55.05</p></div>
        <a class="event-card-title" href="/visit/events/nature-keeper" title="Nature Keeper Workshop">Nature Keeper Workshop</a>
        <div class="event-card-particular">19 Apr 2026 09:00AM - 10:00AM</div>
      </div>
    `;
    const result = parseEventCards(html);
    expect(result).toHaveLength(1);
    expect(result[0].is_free).toBe(false);
    expect(result[0].price_min).toBe(55.05);
  });
});

/**
 * NParks golden-fixture tests (Improvement Roadmap I7).
 *
 * `parseEventCards` (lib/handlers/nparks-listing.ts) is the pure listing-page parser:
 *   HTML → EventInsert[]. It anchors on `event-card-title`, walks back into
 *   a ~1200-char context window for image / cost-pill / date particulars,
 *   and surfaces price + free-flag from the `event-card-type-cost` pill.
 *
 * Edge cases captured (one fixture per card; padding holds the cards
 * outside each other's context window so the parser can isolate them):
 *   - listing-card-free: plain "Free" pill → is_free=true, no price.
 *   - listing-card-donation: "$300.00" pill but title carries
 *     "Donation of $300 per tree" — the audit-2026-06-21 P2a Pattern A
 *     short-circuit forces is_free=true while preserving the price
 *     fields so the UI can render "Donate $300".
 *   - listing-card-paid: regular paid workshop with "$55.05" pill →
 *     is_free=false, price_min=price_max=55.05.
 */
describe("nparks golden fixtures", () => {
  it("parses a 'Free' guided walk: title + 09:00 start + is_free=true", () => {
    const html = loadFixture("nparks", "listing-card-free-2026-06-21.html");
    const cards = parseEventCards(html);

    expect(cards).toHaveLength(1);
    const walk = cards[0];
    expect(walk.title).toBe("Free Guided Walk at Bukit Timah");
    expect(walk.source).toBe("nparks");
    expect(walk.source_id).toBe("free-guided-walk");
    expect(walk.is_free).toBe(true);
    // No $ in the pill → price fields left unset (not zero).
    expect(walk.price_min ?? null).toBeNull();
    expect(walk.price_max ?? null).toBeNull();
    // SGT 09:00 on 04 Jul 2026. The card-level parser anchors off the
    // opening-time text inside event-card-particular. The closing time
    // (10:00AM) lifts into the daily-hours branch — end_time is only
    // populated for date ranges, not single-day events.
    expect(walk.start_time).toBe("2026-07-04T09:00:00+08:00");
    expect(walk.raw_date_text).toContain("04 Jul 2026");
  });

  it("forces is_free=true on a 'Donation of $300 per tree' title while preserving price_min", () => {
    const html = loadFixture("nparks", "listing-card-donation-2026-06-21.html");
    const cards = parseEventCards(html);

    expect(cards).toHaveLength(1);
    const tree = cards[0];
    expect(tree.title).toContain("Donation of $300");
    // Audit 2026-06-21 P2a Pattern A — donation idiom short-circuit.
    expect(tree.is_free).toBe(true);
    // Price still captured from the $300 pill (UI can render "Donate $300").
    expect(tree.price_min).toBe(300);
    expect(tree.price_max).toBe(300);
    expect(tree.currency).toBe("SGD");
  });

  it("captures a regular paid workshop with $55.05 → is_free=false", () => {
    const html = loadFixture("nparks", "listing-card-paid-2026-06-21.html");
    const cards = parseEventCards(html);

    expect(cards).toHaveLength(1);
    const ws = cards[0];
    expect(ws.title).toBe("Cyanotype Printing Workshop");
    expect(ws.is_free).toBe(false);
    expect(ws.price_min).toBe(55.05);
    expect(ws.price_max).toBe(55.05);
    expect(ws.currency).toBe("SGD");
    // 14:00 SGT on 12 Jul 2026 (single-day event → end_time stays null).
    expect(ws.start_time).toBe("2026-07-12T14:00:00+08:00");
  });
});

/**
 * #71: a rejected listing request was thrown by `fetchPage` and swallowed by
 * the page loop after only a console line, so the digest's "Fetch failures"
 * block stayed empty and an outage read like a quiet day — the
 * `catch { return null }` shape CLAUDE.md rule 2 forbids.
 */
describe("scrapeNParks — listing fetch failures must reach the digest", () => {
  beforeEach(() => {
    resetFetchFailures();
  });

  it("records a non-OK listing response", async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });

    const result = await scrapeNParks();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();

    const [f, ...rest] = drainFetchFailures();
    expect(rest).toHaveLength(0);
    expect(f).toMatchObject({ source: "nparks", status: 500 });
    expect(f.url).toContain("EventList");
  });

  it("records a thrown listing error (timeout / DNS)", async () => {
    mockFetch.mockRejectedValue(new Error("socket hang up"));

    const result = await scrapeNParks();
    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();

    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: "nparks", error: expect.stringContaining("socket hang up") });
    expect(f.status).toBeUndefined();
  });

  it("records a later page's failure even though page 1 succeeded", async () => {
    serve({ pages: [makeNParksPage(sampleCards), { status: 503 }] });

    const result = await scrapeNParks();
    expect(result.found).toBe(2);

    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: "nparks", status: 503 });
  });
});
