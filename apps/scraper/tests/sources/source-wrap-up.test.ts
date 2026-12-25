import { afterAll, expect, it, vi } from "vitest";

/**
 * How every source ends its run: what it hands to `upsertEvents`,
 * `persistPendingOccurrences` and `reportAbandonedRows`, in which order, what it
 * writes to the database itself, and what it returns or throws.
 *
 * Four runs per source: its site as on a good day, a listing without an event we
 * can use, a listing read in part (a page, a card or the primary parser failed), and
 * the good day again with an upsert that fails after its first request. The result is
 * `__golden__/wrap-up/<source>.txt`.
 *
 * A NEW SOURCE ADDS A ROW. A source with sessions gets a recurring event first in
 * its good day, so that a lost `persistPendingOccurrences` shows.
 */
const db = await vi.hoisted(async () => {
  // eventbrite reads its key at import, and refuses to run without one.
  vi.stubEnv("EVENTBRITE_API_KEY", "eb_test_key");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/wrap-up-record.js"));
vi.mock(
  "../../src/lib/occurrences/persist-occurrences.js",
  () => import("../helpers/wrap-up-record.js"),
);
vi.mock("../../src/lib/store/abandoned-rows.js", () => import("../helpers/wrap-up-record.js"));

import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import { ALL_SOURCES } from "../../src/lib/run/orchestrator.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import type { ScraperFn } from "../../src/runner.js";
import { scrapeActiveSG } from "../../src/sources/activesg.js";
import { scrapeEsplanade } from "../../src/sources/esplanade.js";
import { scrapeEventbrite } from "../../src/sources/eventbrite.js";
import { scrapeGBTB } from "../../src/sources/gardens-by-the-bay.js";
import { scrapeHeritageFest, scrapeHeritageMuseum } from "../../src/sources/heritage.js";
import { scrapeLuma } from "../../src/sources/luma.js";
import { scrapeMandai } from "../../src/sources/mandai.js";
import { scrapeMeetup } from "../../src/sources/meetup.js";
import { scrapeNatGallery } from "../../src/sources/national-gallery.js";
import { scrapeNLB } from "../../src/sources/nlb.js";
import { scrapeNParks } from "../../src/sources/nparks.js";
import { scrapeOnePA } from "../../src/sources/onepa.js";
import { scrapeReddit } from "../../src/sources/reddit.js";
import { scrapeSentosa } from "../../src/sources/sentosa.js";
import { scrapeSistic } from "../../src/sources/sistic.js";
import { scrapeSportsHub } from "../../src/sources/sports-hub.js";
import { scrapeVisitSG } from "../../src/sources/stb.js";
import {
  ESPLANADE,
  EVENTBRITE,
  GBTB,
  HERITAGE,
  KALLANG,
  LUMA,
  MANDAI,
  MEETUP,
  MEETUP_API,
  NATGALLERY,
  NLB_API,
  NPARKS,
  ONEPA,
  SENTOSA_API,
  SENTOSA_PAGE,
  SENTOSA_SITEMAP,
  SISTIC,
  VISITSG,
  esplanadePage,
  esplanadeUrl,
  eventbriteEvent,
  festCard,
  gbtbItem,
  jsonLd,
  kallangCard,
  kallangShows,
  lumaEntry,
  meetupList,
  museumCard,
  natgalleryPage,
  natgalleryUrl,
  nextData,
  nlbList,
  nparksCard,
  nparksPager,
  onepaItem,
  onepaList,
  sentosaEvent,
  sentosaEventPage,
  sentosaListing,
  sentosaRefuses,
  sentosaUrl,
  sisticDetail,
  sisticEvent,
  siteWith,
  sitemap,
  visitsgCard,
  type Body,
} from "../helpers/source-pages.js";
import { BAD_ANSWERS, page, visit, type Answer } from "../helpers/stub-site.js";
import { wrapUp } from "../helpers/wrap-up-record.js";

afterAll(() => vi.unstubAllEnvs());

type Pages = Record<string, Body | Answer>;

interface Source {
  name: string;
  run: ScraperFn;
  goodDay: () => Pages;
  noEvent: () => Pages;
  readInPart: () => Pages;
  /** Runs that only this source has. */
  also?: Record<string, () => Pages>;
  /** Rows in the database before the run. */
  stored?: Array<Record<string, unknown>>;
}

const fails = BAD_ANSWERS["HTTP 500"];

/** The answers to one address, in turn. The last one stays. */
function inTurn(...answers: Array<Body | Answer>): Answer {
  let asked = 0;
  return (url, limit) => {
    const answer = answers[Math.min(asked++, answers.length - 1)];
    return typeof answer === "function" ? (answer as Answer)(url, limit) : page(answer, url);
  };
}

const mandaiListing = (...cards: Array<[title: string, date: string]>) =>
  `<ul>${cards
    .map(
      ([title, date]) =>
        `<li class="card-item" data-sort-title="${title}"><div class="card-item__info-date">` +
        `<span class="sr-only">Date:</span> ${date}</div></li>`,
    )
    .join("")}</ul><!-- ${"x".repeat(500)} -->`;
const NO_DATE = { cardTitle_t: "Food Festival", eventStartDate: "", ctaUrl: "/food" };
const visitsgCards = (...cards: string[]) => cards.join("\n");
// The `Run` events are weeks long, which a source takes for a series.
const eventbriteRun = { ...eventbriteEvent(1), end_date: "2027-03-28", is_free: true };
const search = (...results: object[]) => ({ events: { results, pagination: {} } });
const lumaListing = (...events: object[]) => nextData({ initialData: { data: { events } } });
const lumaRun = {
  ...lumaEntry(1),
  event: { ...lumaEntry(1).event, end_at: "2027-01-28T13:00:00.000Z" },
};
const meetups = (pageInfo: object, ...ids: string[]) => {
  const [{ node }] = meetupList.data.recommendedEvents.edges;
  const edges = ids.map((id) => ({
    node: {
      ...node,
      id,
      eventType: "PHYSICAL",
      ...(id === "1" && { endTime: "2027-01-28T21:00:00+08:00" }),
    },
  }));
  return { data: { recommendedEvents: { pageInfo, edges } } };
};
const LAST = { hasNextPage: false, endCursor: null };
const nlbPage = (hasNextPage: boolean, ...ids: string[]) => ({
  Total: ids.length,
  hasNextPage,
  Results: ids.map((eventId) => ({ ...nlbList.Results[0], eventId })),
});
const sentosaMonth = (...ids: string[]) => ({
  success: true,
  data: { resultCount: ids.length, events: ids.map((id) => ({ ...sentosaEvent, id })) },
});
const sisticPage = (total: number, ...data: object[]) => ({ total_records: total, data });
const sisticOver = (n: number) => ({
  ...sisticEvent(n),
  event_date: "Sat, 05 Dec 2026",
  start_date: "Sat, 5 Dec 2026",
  end_date: "Sat, 5 Dec 2026",
});
const redditPosts = (...ids: string[]) => ({
  data: {
    children: ids.map((id) => ({
      data: {
        id,
        title: `Post ${id}`,
        created_utc: Date.parse("2026-12-23T12:00:00Z") / 1000,
        permalink: `/r/singapore/${id}`,
      },
    })),
  },
});

const SOURCES: Source[] = [
  {
    name: "eventbrite",
    run: scrapeEventbrite,
    goodDay: () => ({
      [EVENTBRITE]: { image_sizes: {} },
      [`${EVENTBRITE}/destination/search/`]: search(eventbriteRun, {
        ...eventbriteEvent(2),
        is_free: true,
      }),
    }),
    noEvent: () => ({ [EVENTBRITE]: search() }),
    readInPart: () => ({
      [EVENTBRITE]: { image_sizes: {} },
      [`${EVENTBRITE}/destination/search/`]: inTurn(search(eventbriteRun), fails),
    }),
  },
  {
    name: "sistic",
    run: scrapeSistic,
    // The third show is over, and the site still lists its row: it is written, and not counted.
    goodDay: () => ({
      [`${SISTIC}/events`]: sisticPage(3, sisticEvent(1), sisticEvent(2), sisticOver(3)),
      [`${SISTIC}/event-detail`]: sisticDetail,
    }),
    noEvent: () => ({ [`${SISTIC}/events`]: sisticPage(0) }),
    readInPart: () => ({
      [`${SISTIC}/events`]: inTurn(sisticPage(31, sisticEvent(1)), fails),
      [`${SISTIC}/event-detail`]: sisticDetail,
    }),
    also: {
      "only a show that is over": () => ({
        [`${SISTIC}/events`]: sisticPage(1, sisticOver(4)),
        [`${SISTIC}/event-detail`]: sisticDetail,
      }),
    },
    stored: [
      {
        source: "sistic",
        source_id: "musical-3",
        status: "active",
        start_time: "2026-12-05T12:00:00+00:00",
        end_time: "2027-01-31T12:00:00+00:00",
      },
    ],
  },
  {
    name: "onepa",
    run: scrapeOnePA,
    goodDay: () => ({
      [ONEPA]: { access_token: "t" },
      [onepaList]: inTurn({ Items: [onepaItem, { ...onepaItem, ID: "pa-2" }] }, { Items: [] }),
    }),
    noEvent: () => ({ [ONEPA]: { access_token: "t" }, [onepaList]: { Items: [] } }),
    readInPart: () => ({
      [ONEPA]: { access_token: "t" },
      [onepaList]: inTurn({ Items: [onepaItem] }, fails),
    }),
  },
  {
    name: "luma",
    run: scrapeLuma,
    goodDay: () => ({
      [LUMA]: "<html></html>",
      [`${LUMA}/singapore`]: lumaListing(lumaRun, lumaEntry(2)),
      [`${LUMA}/discover/singapore/`]: nextData({ initialEvents: [] }),
    }),
    noEvent: () => ({
      [`${LUMA}/singapore`]: lumaListing(),
      [`${LUMA}/discover/singapore/`]: nextData({ initialEvents: [] }),
    }),
    readInPart: () => ({
      [LUMA]: "<html></html>",
      [`${LUMA}/singapore`]: lumaListing(lumaRun),
      [`${LUMA}/discover/singapore/`]: fails,
    }),
  },
  {
    name: "visitsg",
    run: scrapeVisitSG,
    goodDay: () => ({
      [VISITSG]: visitsgCards(visitsgCard, JSON.stringify(NO_DATE)),
      [ESPLANADE]: esplanadePage(5),
    }),
    noEvent: () => ({ [VISITSG]: JSON.stringify(NO_DATE) }),
    readInPart: () => ({
      [VISITSG]: visitsgCards(visitsgCard, '{"cardTitle_t": "Food Festival" oops}'),
      [ESPLANADE]: esplanadePage(5),
    }),
  },
  {
    name: "gbtb",
    run: scrapeGBTB,
    goodDay: () => ({
      [GBTB]: "",
      [`${GBTB}/_jcr_content`]: {
        items: [
          { ...gbtbItem(1), info: `<span class="gbb-event">1 Mar 2027 - 28 Mar 2027</span>` },
          gbtbItem(2),
        ],
        totalPages: 1,
      },
    }),
    noEvent: () => ({ [`${GBTB}/_jcr_content`]: { items: [], totalPages: 1 } }),
    readInPart: () => ({
      [GBTB]: "",
      [`${GBTB}/_jcr_content`]: inTurn({ items: [gbtbItem(2)], totalPages: 2 }, fails),
    }),
  },
  {
    name: "natgallery",
    // A refused page is asked for again after a pause, which a test does not wait out.
    run: () => scrapeNatGallery({ sleep: async () => {} }),
    // The third page loads and holds no event.
    goodDay: () => ({
      [NATGALLERY]: sitemap([1, 2, 3].map(natgalleryUrl)),
      [natgalleryUrl(1)]:
        jsonLd({
          name: "Tour",
          startDate: "2027-03-01T00:00:00+08:00",
          endDate: "2027-03-28T00:00:00+08:00",
        }) + "<span><b>When:</b> Every Saturday, 2pm - 3pm</span>",
      [natgalleryUrl(2)]: natgalleryPage(2),
      [natgalleryUrl(3)]: "<html></html>",
    }),
    noEvent: () => ({
      [NATGALLERY]: sitemap([natgalleryUrl(3)]),
      [natgalleryUrl(3)]: "<html></html>",
    }),
    readInPart: () => ({
      [NATGALLERY]: sitemap([1, 2].map(natgalleryUrl)),
      [natgalleryUrl(1)]: natgalleryPage(1),
      [natgalleryUrl(2)]: fails,
    }),
  },
  {
    name: "sentosa",
    run: scrapeSentosa,
    // The third page's event is over: the sitemap still names it, and no row is written.
    goodDay: () => ({
      [SENTOSA_SITEMAP]: sitemap([1, 2, 3].map(sentosaUrl)),
      [SENTOSA_PAGE]: sentosaListing,
      [sentosaUrl(1)]: sentosaEventPage({ endDate: "2027-03-28T10:00:00Z" }),
      [sentosaUrl(2)]: sentosaEventPage(),
      [sentosaUrl(3)]: sentosaEventPage({
        startDate: "2026-12-05T10:00:00Z",
        endDate: "2026-12-05T15:00:00Z",
      }),
    }),
    noEvent: () => ({
      [SENTOSA_SITEMAP]: sitemap([]),
      [SENTOSA_API]: sentosaRefuses,
      [SENTOSA_PAGE]: "<html></html>",
    }),
    readInPart: () => ({
      [SENTOSA_SITEMAP]: sitemap([1, 2].map(sentosaUrl)),
      [SENTOSA_PAGE]: sentosaListing,
      [sentosaUrl(1)]: sentosaEventPage(),
      [sentosaUrl(2)]: fails,
    }),
    also: {
      // The API's months stand in for the event pages, and ended rows are swept.
      "the sitemap fails and the API answers": () => ({
        [SENTOSA_SITEMAP]: fails,
        [SENTOSA_API]: inTurn(sentosaMonth("sen-1", "sen-2"), sentosaMonth("sen-2", "sen-3")),
      }),
      // The API refuses and the page stands in: no row of an ended event is swept.
      "the sitemap fails and the API refuses": () => ({
        [SENTOSA_SITEMAP]: fails,
        [SENTOSA_API]: sentosaRefuses,
        [SENTOSA_PAGE]: sentosaListing,
      }),
    },
  },
  {
    name: "nparks",
    run: scrapeNParks,
    goodDay: () => ({
      [NPARKS]: "",
      [`${NPARKS}/EventList/`]: inTurn(nparksCard(1) + nparksCard(2) + nparksPager(1), ""),
    }),
    noEvent: () => ({ [`${NPARKS}/EventList/`]: "" }),
    readInPart: () => ({
      [NPARKS]: "",
      [`${NPARKS}/EventList/`]: inTurn(nparksCard(1) + nparksPager(2), fails),
    }),
  },
  {
    name: "sportshub",
    run: scrapeSportsHub,
    // Two days with a gap are a series; the third card has no date yet.
    goodDay: () => ({
      [KALLANG]: "<html></html>",
      [`${KALLANG}/en/things-to-do/events.html`]: kallangShows(
        ["2027-03-01", "2027-03-08"],
        ["2027-03-02"],
        [],
      ),
    }),
    noEvent: () => ({ [KALLANG]: "<html></html>" }),
    // The blob is gone and only the old page names a show.
    readInPart: () => ({ [KALLANG]: "<html></html>", [`${KALLANG}/events`]: kallangCard }),
  },
  {
    name: "esplanade",
    run: scrapeEsplanade,
    goodDay: () => ({
      [ESPLANADE]: sitemap([1, 2].map(esplanadeUrl)),
      [esplanadeUrl(1)]: jsonLd({
        name: "Run",
        startDate: "3/1/2027 7:30:00 PM +08:00",
        endDate: "3/28/2027 9:30:00 PM +08:00",
      }),
      [esplanadeUrl(2)]: esplanadePage(2),
    }),
    noEvent: () => ({
      [ESPLANADE]: sitemap([esplanadeUrl(1)]),
      [esplanadeUrl(1)]: "<html></html>",
    }),
    readInPart: () => ({
      [ESPLANADE]: sitemap([1, 2].map(esplanadeUrl)),
      [esplanadeUrl(1)]: esplanadePage(1),
      [esplanadeUrl(2)]: fails,
    }),
  },
  {
    name: "nlb",
    run: scrapeNLB,
    goodDay: () => ({ [NLB_API]: inTurn(nlbPage(false, "nlb-1"), nlbPage(false, "nlb-2")) }),
    noEvent: () => ({ [NLB_API]: nlbPage(false) }),
    readInPart: () => ({ [NLB_API]: inTurn(nlbPage(true, "nlb-1"), fails) }),
  },
  {
    name: "mandai",
    run: scrapeMandai,
    goodDay: () => ({
      [MANDAI]: mandaiListing(["Feeding Time", "Daily"], ["Night Safari Run", "5 Mar 2027"]),
    }),
    noEvent: () => ({ [MANDAI]: mandaiListing(["Zoo Lights", "To be announced"]) }),
    // One page is the whole listing. The second card has a date we cannot read.
    readInPart: () => ({
      [MANDAI]: mandaiListing(
        ["Night Safari Run", "5 Mar 2027"],
        ["Zoo Lights", "To be announced"],
      ),
    }),
  },
  {
    name: "activesg",
    run: scrapeActiveSG,
    goodDay: () => ({}),
    noEvent: () => ({}),
    readInPart: () => ({}),
  },
  {
    name: "meetup",
    run: scrapeMeetup,
    goodDay: () => ({ [MEETUP_API]: meetups(LAST, "1", "2"), [MEETUP]: "<html></html>" }),
    noEvent: () => ({ [MEETUP_API]: meetups(LAST) }),
    readInPart: () => ({
      [MEETUP_API]: inTurn(meetups({ hasNextPage: true, endCursor: "c" }, "1"), fails),
    }),
  },
  {
    name: "heritage-museum",
    run: () => scrapeHeritageMuseum(),
    goodDay: () => ({
      [HERITAGE]: "<html></html>",
      [`${HERITAGE}/changichapelmuseum/`]: museumCard,
      [`${HERITAGE}/brasbasahbugis/`]: museumCard.replace("changichapelmuseum", "brasbasahbugis"),
    }),
    noEvent: () => ({ [HERITAGE]: "<html></html>" }),
    readInPart: () => ({ [HERITAGE]: fails, [`${HERITAGE}/changichapelmuseum/`]: museumCard }),
  },
  {
    name: "heritage-fest",
    run: () => scrapeHeritageFest(),
    goodDay: () => ({
      [HERITAGE]: festCard(1).replace("1 May 2027", "9, 16, 23 May 2027") + festCard(2),
    }),
    noEvent: () => ({ [HERITAGE]: "<html></html>" }),
    readInPart: () => ({
      [HERITAGE]: `${festCard(1)}<a href="?page=2">2</a>`,
      [`${HERITAGE}/sgheritagefest/programmes?page=2`]: fails,
    }),
  },
  {
    name: "reddit",
    run: scrapeReddit,
    goodDay: () => ({ "https://www.reddit.com": inTurn(redditPosts("a"), redditPosts("b")) }),
    noEvent: () => ({ "https://www.reddit.com": redditPosts() }),
    readInPart: () => ({ "https://www.reddit.com": inTurn(redditPosts("a"), fails) }),
  },
];

/** A run as the first one of the process, and the lines that say how it ended. */
async function endOf(source: Source, pages: Pages, upsertFails = false): Promise<string[]> {
  db.reset({ events: source.stored ?? [] });
  clearRuleCache();
  clearScrapeSessionDedup();
  wrapUp.calls = [];
  wrapUp.upsertFails = upsertFails;
  db.fault = ({ op, table }) => {
    if (op !== "select") wrapUp.calls.push(`database: ${op} ${table}`);
    return undefined;
  };
  const { outcome } = await visit(source.run, siteWith(pages));
  const { throws } = outcome as { throws?: string };
  return [...wrapUp.calls, throws ? `throws ${throws}` : `returns ${JSON.stringify(outcome)}`];
}

it("every scraped source has a row", () => {
  const missing = ALL_SOURCES.filter(({ source }) => !SOURCES.some(({ name }) => name === source));
  expect(missing).toEqual([]);
});

it.each(SOURCES)("$name ends its run as before", async (source) => {
  const runs: Array<[name: string, pages: Pages, upsertFails?: boolean]> = [
    ["a good day", source.goodDay()],
    ["no event in the listing", source.noEvent()],
    ["the listing read in part", source.readInPart()],
    ...Object.entries(source.also ?? {}).map(([name, pages]): [string, Pages] => [name, pages()]),
    ["the upsert fails", source.goodDay(), true],
  ];
  const parts: string[] = [];
  for (const [name, pages, upsertFails] of runs) {
    parts.push([`=== ${name}`, ...(await endOf(source, pages, upsertFails))].join("\n"));
  }
  const text = `${parts.join("\n\n")}\n`;
  expect(text).not.toContain("the test has no page for");
  await expect(text).toMatchFileSnapshot(`./__golden__/wrap-up/${source.name}.txt`);
});
