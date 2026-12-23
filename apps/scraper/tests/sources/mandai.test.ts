import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The real card parsers, parseMandaiDateLabels, event filter and
// categorisation run; only the database (the in-memory fake) and the write are
// stood in for.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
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
import { hasEscalatedHealth } from "../../src/lib/digest/health-summary.js";
import type { ScrapeDigest } from "../../src/lib/digest/report.js";
import {
  scrapeMandai,
  slugify,
  extractImageUrl,
  parseDataProps,
} from "../../src/sources/mandai.js";

function makeMandaiCard(overrides: Record<string, unknown> = {}) {
  return {
    title: "Night Safari Experience",
    dateLabels: "20 Apr 2026",
    image: { src: "/content/dam/mandai/night-safari.jpg", alt: "Night Safari" },
    ctaLink: "/en/night-safari/events/night-experience",
    shortDescription: "<p>An exciting nighttime adventure</p>",
    ...overrides,
  };
}

/**
 * The live listing's markup (`<li class="card-item">`, 2026-10-22 on), one
 * card per entry, padded past the short-body guard.
 */
function makeCardsHtml(cards: Record<string, unknown>[]) {
  const li = (c: Record<string, unknown>) => {
    const title = c.title as string | undefined;
    const image = c.image as { src: string; alt?: string } | undefined;
    return `
      <li class="card-item col-md-4"${title ? ` data-sort-title="${title}"` : ""}>
        <article class="card-item__wrapper">
          ${image ? `<div class="card-item__image"><img src="${image.src}" alt="${image.alt ?? ""}"/></div>` : ""}
          <div class="card-item__content">
            <p class="card-item__title">${title ?? ""}</p>
            <div class="card-item__info">
              <div class="card-item__info-date"><span class="sr-only">Date:</span>${c.dateLabels}</div>
            </div>
            <div class="card-item__info-description body-text3">${c.shortDescription ?? ""}</div>
            ${c.ctaLink ? `<div class="card-item__info-link"><a href="${c.ctaLink}">Find out more</a></div>` : ""}
          </div>
        </article>
      </li>`;
  };
  return `<html><body><ul class="md-dining-outlet-cards-listing row">${cards.map(li).join("")}</ul>
    ${"<p>padding</p>".repeat(50)}
  </body></html>`;
}

function makeMandaiHtml(cards: Record<string, unknown>[], useCardList = true) {
  const props = useCardList ? { cardList: cards } : { items: cards };
  // Encode & first, then " — matching what a real HTML page produces.
  // parseDataProps decodes &quot; → " and &amp; → & in that order.
  const encoded = JSON.stringify(props).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return `<html><body>
    <div data-props="${encoded}"></div>
    <p>Some more content to make the response long enough</p>
    ${"<p>padding</p>".repeat(50)}
  </body></html>`;
}

describe("scrapeMandai", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.reset();
    // Before every card's date below.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-04-01T04:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("decodes numeric HTML entities like '&#34;' (real-world Mandai output)", async () => {
    // Live mandai.com output uses the numeric entity &#34; for double-quote
    // instead of the named &quot;. Audit 2026-04-29 found JSON.parse failed
    // silently on this input, leaving 0 events in the DB. parseDataProps
    // must decode numeric entities too.
    const card = makeMandaiCard();
    const props = { cardList: [card] };
    const encoded = JSON.stringify(props).replace(/&/g, "&amp;").replace(/"/g, "&#34;"); // numeric, not named
    const html = `<html><body>
      <div data-props="${encoded}"></div>
      ${"<p>padding</p>".repeat(50)}
    </body></html>`;

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeMandai();
    expect(result.found).toBe(1);
    const inserted = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(inserted[0].title).toBe("Night Safari Experience");
  });

  it("scrapes events from the card listing", async () => {
    const card1 = makeMandaiCard();
    const card2 = makeMandaiCard({
      title: "Zoo Day Out",
      dateLabels: "1 May 2026",
      image: { src: "/content/dam/mandai/zoo.jpg" },
      ctaLink: "/en/zoo/events/zoo-day",
      shortDescription: "Fun day at the zoo",
    });

    const html = makeCardsHtml([card1, card2]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeMandai();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(2);

    // Verify first event
    const evt1 = insertedEvents[0];
    expect(evt1.title).toBe("Night Safari Experience");
    expect(evt1.source).toBe("mandai");
    expect(evt1.source_id).toBe("night-safari-experience");
    expect(evt1.is_free).toBe(false);
    expect(evt1.image_url).toBe("https://www.mandai.com/content/dam/mandai/night-safari.jpg");
    expect(evt1.source_url).toBe("https://www.mandai.com/en/night-safari/events/night-experience");
    // The real date parser reads the card's label.
    expect(evt1.raw_date_text).toBe("20 Apr 2026");
    expect(evt1.start_time).toBe("2026-04-19T16:00:00.000Z");
    expect(evt1.end_time).toBeNull();
    expect(evt1.description).toBe("An exciting nighttime adventure");

    // Verify second event
    const evt2 = insertedEvents[1];
    expect(evt2.title).toBe("Zoo Day Out");
    expect(evt2.source_id).toBe("zoo-day-out");
  });

  it("supports data-props with items key", async () => {
    const card = makeMandaiCard({ title: "Bird Paradise Tour" });
    const html = makeMandaiHtml([card], false);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeMandai();

    expect(result.found).toBe(1);
  });

  it("handles image as string instead of object", async () => {
    const card = makeMandaiCard({
      title: "River Wonders",
      image: "https://cdn.mandai.com/river.jpg",
    });
    const html = makeMandaiHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeMandai();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].image_url).toBe("https://cdn.mandai.com/river.jpg");
  });

  it("resolves relative ctaLink to full URL", async () => {
    const card = makeMandaiCard({
      ctaLink: "/en/zoo/events/special",
    });
    const html = makeCardsHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeMandai();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].source_url).toBe("https://www.mandai.com/en/zoo/events/special");
  });

  it("handles absolute ctaLink correctly", async () => {
    const card = makeMandaiCard({
      ctaLink: "https://tickets.mandai.com/event/123",
    });
    const html = makeCardsHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeMandai();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].source_url).toBe("https://tickets.mandai.com/event/123");
  });

  // BEHAVIOUR CHANGE (2026-08-24), deliberate — was "returns zeros when no
  // cards found in data-props". Returning `{found: 0}` here is the bug that
  // hid Mandai's 39-day outage: the 2026-07 AEM template swap emptied the
  // data-props blob, both extraction paths came up empty, and the scraper
  // reported `status: success, found: 0` every night. A substantial listing
  // page with no parseable card is a broken parser, never a Mandai with
  // nothing on, so it must THROW and let runScraper record it.
  it("throws when neither extraction path finds a card (template break)", async () => {
    const html = `<html><body>
      <p>No events available</p>
      ${"<p>padding</p>".repeat(50)}
    </body></html>`;

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await expect(scrapeMandai()).rejects.toThrow(/Listing parse failed/);
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  // BEHAVIOUR CHANGE (2026-08-24), deliberate — was "returns zeros on HTTP
  // error". A 5xx is a real failure; swallowing it made it indistinguishable
  // from an empty listing. The 403/429 bot-protection case below is
  // deliberately NOT changed and still returns zeros.
  it("throws on a non-Cloudflare HTTP error", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
    });

    await expect(scrapeMandai()).rejects.toThrow(/HTTP 500/);
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  // A blocked listing must still reach the digest: heritage's CloudFront 403
  // read as "0 events" for 41 days. Still a zero, not a throw.
  for (const status of [403, 429]) {
    it(`records a listing HTTP ${status} as a fetch failure`, async () => {
      resetFetchFailures();
      mockFetch.mockResolvedValueOnce({ ok: false, status });

      const result = await scrapeMandai();

      expect(result).toEqual({ found: 0, created: 0, updated: 0 });
      expect(upsertEvents).not.toHaveBeenCalled();
      expect(drainFetchFailures()).toEqual([
        expect.objectContaining({ source: "mandai", status, count: 1 }),
      ]);
    });

    it(`escalates the digest subject on a listing HTTP ${status}, even once`, async () => {
      resetFetchFailures();
      mockFetch.mockResolvedValueOnce({ ok: false, status });

      await scrapeMandai();

      const health = { failedSources: [], fetchFailures: drainFetchFailures() };
      expect(hasEscalatedHealth(health as unknown as ScrapeDigest["health"])).toBe(true);
    });
  }

  // BEHAVIOUR CHANGE (2026-08-24), deliberate — was "returns zeros on network
  // failure". Rethrown for the same reason: a swallowed network error reads
  // as "no events" in the digest.
  it("rethrows a network failure instead of reporting zero events", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Connection timeout"));

    await expect(scrapeMandai()).rejects.toThrow("Connection timeout");
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  // BEHAVIOUR CHANGE (2026-08-24), deliberate — was "returns zeros when
  // response is too short". A truncated body is a fetch failure, not a
  // listing with no events.
  it("throws when the response body is implausibly short", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve("<html></html>"),
    });

    await expect(scrapeMandai()).rejects.toThrow(/too-short/);
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("skips cards without a title", async () => {
    const noTitle = makeMandaiCard({ title: undefined });
    const valid = makeMandaiCard({ title: "Valid Event" });
    const html = makeCardsHtml([noTitle, valid]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeMandai();

    expect(result.found).toBe(1);
    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].title).toBe("Valid Event");
  });

  // #594: one bad day must not cost the event its other sessions, nor put a
  // card on a day its label does not name, and the digest names each bad day.
  it("writes only the days of a date label that are on the calendar", async () => {
    resetStructureWarnings();
    const html = makeCardsHtml([
      makeMandaiCard({ title: "Keeper Talk", dateLabels: "28, 29 &amp; 30 Feb 2027" }),
      makeMandaiCard({ title: "Night Walk", dateLabels: "31 Feb 2027" }),
    ]);
    mockFetch.mockResolvedValueOnce({ ok: true, text: () => Promise.resolve(html) });

    expect((await scrapeMandai()).found).toBe(1);

    expect(vi.mocked(upsertEvents).mock.calls[0][0]).toEqual([
      expect.objectContaining({
        title: "Keeper Talk",
        start_time: "2027-02-27T16:00:00.000Z",
        end_time: "2027-02-27T16:00:00.000Z",
        _pendingOccurrences: [{ date: "2027-02-28" }],
      }),
    ]);
    const structureWarnings = drainStructureWarnings();
    expect(structureWarnings.map((w) => `${w.detail.split(",")[0]} | ${w.sample}`)).toEqual([
      '"29 Feb 2027" is not on the calendar | 28, 29 & 30 Feb 2027',
      '"30 Feb 2027" is not on the calendar | 28, 29 & 30 Feb 2027',
      '1 of 2 cards have no readable date label | Night Walk: "31 Feb 2027"',
    ]);
    const health = { failedSources: [], structureWarnings };
    expect(hasEscalatedHealth(health as unknown as ScrapeDigest["health"])).toBe(false);
  });

  const undatedLines = async (labels: Array<string | undefined>) => {
    resetStructureWarnings();
    const cards = labels.map((dateLabels, i) =>
      makeMandaiCard({ title: `Show ${i + 1}`, ...(dateLabels ? { dateLabels } : {}) }),
    );
    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(makeCardsHtml(cards)),
    });
    await scrapeMandai();
    const structureWarnings = drainStructureWarnings();
    const health = { failedSources: [], structureWarnings } as unknown as ScrapeDigest["health"];
    return { lines: structureWarnings, escalated: hasEscalatedHealth(health) };
  };

  // The parser cannot tell the digest which card it was, and two cards with the
  // same bad day were one line that named the first.
  it("names every card it does not write because its date label cannot be read", async () => {
    const good = "1 May 2027";
    const { lines, escalated } = await undatedLines([
      good,
      "31 Apr 2027",
      good,
      "3rd May 2027",
      good,
    ]);
    expect(lines).toEqual([
      expect.objectContaining({
        source: "mandai",
        detail: "2 of 5 cards have no readable date label, so this run did not write them",
        sample: 'Show 2: "31 Apr 2027"; Show 4: "3rd May 2027"',
      }),
    ]);
    expect(escalated).toBe(false);
  });

  it("escalates when more than half of the cards have no readable date label", async () => {
    const { lines, escalated } = await undatedLines([
      "1 May 2027",
      "May 2nd, 2027",
      "May 3rd, 2027",
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0].detail).toMatch(/^2 of 3 cards .* more than half, so the date format likely/);
    expect(escalated).toBe(true);
  });

  it("handles cards without ctaLink — falls back to events listing page", async () => {
    const card = makeMandaiCard({ title: "No Link Event", ctaLink: undefined });
    const html = makeCardsHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeMandai();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const fallback = "https://www.mandai.com/en/discover-mandai/events.html";
    expect(insertedEvents[0].source_url).toBe(fallback);
    expect(insertedEvents[0].ticket_url).toBe(fallback);
  });

  // data-props only: on the card template a card with no title is no card, and
  // a page of them is a parse failure (thrown above).
  it("returns zeros when all cards have no title (inserts empty after loop)", async () => {
    const noTitle1 = makeMandaiCard({ title: undefined });
    const noTitle2 = makeMandaiCard({ title: undefined });
    const html = makeMandaiHtml([noTitle1, noTitle2]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    const result = await scrapeMandai();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
    expect(upsertEvents).not.toHaveBeenCalled();
  });

  it("fetches from the correct URL with browser headers", async () => {
    // Uses a real card payload: a stub body short enough to trip the
    // length guard now throws (see the behaviour-change tests above).
    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(makeCardsHtml([makeMandaiCard()])),
    });

    await scrapeMandai();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe("https://www.mandai.com/en/discover-mandai/events.html");
    expect(options.headers["User-Agent"]).toContain("SGToday");
  });

  it("strips HTML from descriptions", async () => {
    const card = makeMandaiCard({
      title: "Event With HTML",
      shortDescription: "<p>This is <strong>bold</strong> text</p>",
    });
    const html = makeCardsHtml([card]);

    mockFetch.mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve(html),
    });

    await scrapeMandai();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].description).toBe("This is bold text");
  });
});

describe("slugify", () => {
  it("lowercases and replaces spaces with dashes", () => {
    expect(slugify("Night Safari Experience")).toBe("night-safari-experience");
  });

  it("replaces non-alphanumeric characters with dashes and collapses them", () => {
    expect(slugify("Event! @ #123")).toBe("event-123");
  });

  it("strips leading and trailing dashes", () => {
    expect(slugify("  --Hello World--  ")).toBe("hello-world");
  });
});

describe("extractImageUrl", () => {
  it("absolutises a root-relative src against the Mandai origin", () => {
    expect(extractImageUrl({ src: "/img.jpg" })).toBe("https://www.mandai.com/img.jpg");
  });

  it("returns the string directly when image is an absolute URL", () => {
    expect(extractImageUrl("https://cdn.example.com/img.jpg")).toBe(
      "https://cdn.example.com/img.jpg",
    );
  });

  it("absolutises a root-relative string image", () => {
    expect(extractImageUrl("/dam/foo.jpg")).toBe("https://www.mandai.com/dam/foo.jpg");
  });

  it("returns null for non-rooted relative paths to avoid bad URLs", () => {
    expect(extractImageUrl("img/foo.jpg")).toBeNull();
  });

  it("returns null for object without src property", () => {
    expect(extractImageUrl({ alt: "no src here" } as unknown as { src: string })).toBeNull();
  });

  it("returns null for null input", () => {
    expect(extractImageUrl(null as unknown as undefined)).toBeNull();
  });

  it("returns null for undefined input", () => {
    expect(extractImageUrl(undefined)).toBeNull();
  });
});

describe("parseDataProps", () => {
  it("returns cards from data-props with cardList key", () => {
    const cards = [{ title: "Event A" }, { title: "Event B" }];
    const props = { cardList: cards };
    const encoded = JSON.stringify(props).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const html = `<div data-props="${encoded}"></div>`;

    const result = parseDataProps(html);
    expect(result).toHaveLength(2);
    expect(result[0].title).toBe("Event A");
    expect(result[1].title).toBe("Event B");
  });

  it("returns cards from data-props with items key", () => {
    const items = [{ title: "Item X" }];
    const props = { items };
    const encoded = JSON.stringify(props).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
    const html = `<div data-props="${encoded}"></div>`;

    const result = parseDataProps(html);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Item X");
  });

  it("returns empty array when no data-props attribute exists", () => {
    const html = `<div class="no-props">Hello</div>`;
    expect(parseDataProps(html)).toEqual([]);
  });

  it("handles single-quoted data-props variant", () => {
    const cards = [{ title: "Single Quote Event" }];
    const props = { cardList: cards };
    const encoded = JSON.stringify(props).replace(/&/g, "&amp;").replace(/'/g, "&#39;");
    const html = `<div data-props='${encoded}'></div>`;

    const result = parseDataProps(html);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Single Quote Event");
  });

  it("returns empty array for invalid JSON in data-props", () => {
    const html = `<div data-props="not-valid-json"></div>`;
    expect(parseDataProps(html)).toEqual([]);
  });

  it("returns empty array for invalid JSON in single-quoted data-props", () => {
    const html = `<div data-props='not-valid-json-single-quote'></div>`;
    expect(parseDataProps(html)).toEqual([]);
  });
});
