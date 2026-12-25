import { afterAll, describe, expect, it, vi } from "vitest";

/**
 * What a source sends, and what it does with each answer its site can give.
 *
 * PLACES has one row per request. A row runs once for every answer: the page, an
 * empty page, a refusal (403, 404, 429, 500), no connection, no answer in time, a
 * body that stops halfway, and for JSON a page that is not JSON and a null. The
 * result is `__golden__/requests/<name>.txt`: the request with all its headers,
 * then per answer what was asked, the log, what the digest gets, the rows and the
 * return value.
 *
 * A NEW SOURCE ADDS A ROW: how to run it, where the address starts, a small page
 * with one event. The first run writes the file, so read it. The test itself says
 * when an answer that is not the page reaches nobody: no fetch failure, no
 * structure warning and no error (CLAUDE.md, "Scraper failures must never be
 * silent"). `fetchTextRecorded` and `fetchJsonRecorded` hold that by themselves.
 *
 * LOOPS has one row per list of pages read a few at a time: how many at once, and
 * that it does not matter which page answers first (what still hangs on it is named
 * at `outputOf`).
 */
const db = await vi.hoisted(async () => {
  // eventbrite reads its key at import, and refuses to run without one.
  vi.stubEnv("EVENTBRITE_API_KEY", "eb_test_key");
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import type { ScraperEvent } from "@sg-today/types";
import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import { pruneCancelledEventbriteEvents } from "../../src/lib/store/cleanup-eventbrite.js";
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
import { scrapeSentosa } from "../../src/sources/sentosa.js";
import { scrapeSistic } from "../../src/sources/sistic.js";
import { readSportsHubLiveListing, scrapeSportsHub } from "../../src/sources/sports-hub.js";
import { scrapeVisitSG } from "../../src/sources/stb.js";
import { stableJson } from "../helpers/recorded-pages.js";
import {
  numbers,
  day,
  jsonLd,
  nextData,
  sitemap,
  HERITAGE,
  museumCard,
  festCard,
  ESPLANADE,
  esplanadeUrl,
  esplanadePage,
  NATGALLERY,
  natgalleryUrl,
  natgalleryPage,
  LUMA,
  lumaEntry,
  ONEPA,
  onepaList,
  onepaItem,
  SISTIC,
  sisticEvent,
  sisticDetail,
  KALLANG,
  kallangUrl,
  kallangListing,
  kallangCard,
  kallangPage,
  NLB_API,
  nlbList,
  GBTB,
  gbtbItem,
  SENTOSA_API,
  SENTOSA_PAGE,
  SENTOSA_SITEMAP,
  sentosaEvent,
  sentosaEventPage,
  sentosaListing,
  sentosaRefuses,
  sentosaUrl,
  VISITSG,
  visitsgCard,
  NPARKS,
  nparksUrl,
  nparksCard,
  nparksPage,
  nparksPager,
  MANDAI,
  mandaiPage,
  MEETUP,
  MEETUP_API,
  meetupList,
  EVENTBRITE,
  eventbriteEvent,
  siteWith,
  type Body,
} from "../helpers/source-pages.js";
import { BAD_ANSWERS, page, visit, type Answer, type Visit } from "../helpers/stub-site.js";

/** natgallery asks again after a pause when the site refuses it; a test does not wait. */
const natgallery = () => scrapeNatGallery({ sleep: async () => {} });

/** A run as the first one of the process: no stored rows but `events`, nothing remembered. */
function freshRun(source: () => Promise<unknown>, site: Answer, events: Row[] = []) {
  db.reset({ events });
  clearRuleCache();
  clearScrapeSessionDedup();
  return visit(source, site);
}
type Row = Record<string, unknown>;

afterAll(() => vi.unstubAllEnvs());

/**
 * A page whose text the parser cannot take: it throws on the first thing done
 * with it, in the same words whichever call that is.
 */
const brokenPage: Answer = (url) => {
  const unreadable: unknown = new Proxy(
    {},
    {
      get(_, key) {
        if (key === "then") return undefined; // `await` asks for it
        throw new Error("the parser cannot take this page");
      },
    },
  );
  const res = page("", url);
  vi.spyOn(res, "text").mockResolvedValue(unreadable as string);
  return res;
};

// ---------------------------------------------------------------------------
// Each request, against each answer.
// ---------------------------------------------------------------------------

interface Place {
  /** The name of its file in `__golden__/requests/`. */
  name: string;
  run: () => Promise<unknown>;
  /** The request this row is about: the start of its address. */
  asks: string;
  /** What the site answers when all is well: one event. */
  good: Body;
  /** Where a redirect ends, for a source that reads `Response.url`. */
  endsAt?: string;
  /** The other requests of the run, by the start of their address. */
  rest?: Record<`https://${string}`, Body>;
  /** Answers that only this site gives. The digest must hear of each one that is not `fine`. */
  also?: Record<string, Answer>;
  /** Why the digest hears nothing of a bad answer here. */
  silent?: string;
  /** The odd answers that are normal here, so that the digest must hear nothing of them. */
  fine?: string[];
}

const PLACES: Place[] = [
  {
    name: "heritage-museum listing",
    run: () => scrapeHeritageMuseum(),
    asks: `${HERITAGE}/changichapelmuseum/whats-on/exhibitions`,
    good: museumCard,
    rest: { [HERITAGE]: "<html></html>" },
  },
  {
    name: "heritage-fest listing, page 2",
    run: () => scrapeHeritageFest(),
    asks: `${HERITAGE}/sgheritagefest/programmes?page=2`,
    good: festCard(2),
    rest: { [HERITAGE]: `${festCard(1)}<a href="?page=2">2</a>` },
  },
  {
    name: "esplanade sitemap",
    run: scrapeEsplanade,
    asks: `${ESPLANADE}/sitemap.xml`,
    good: sitemap([esplanadeUrl(1)]),
    rest: { [esplanadeUrl(1)]: esplanadePage(1) },
  },
  {
    name: "esplanade event page",
    run: scrapeEsplanade,
    asks: esplanadeUrl(1),
    good: esplanadePage(1),
    endsAt: `${ESPLANADE}/whats-on/2027/show-one`,
    rest: { [ESPLANADE]: sitemap([esplanadeUrl(1)]) },
    also: { "200, and the parser throws": brokenPage },
  },
  {
    name: "natgallery sitemap",
    run: natgallery,
    asks: `${NATGALLERY}/sitemap.xml`,
    good: sitemap([natgalleryUrl(1)]),
    rest: { [natgalleryUrl(1)]: natgalleryPage(1) },
  },
  {
    name: "natgallery event page",
    run: natgallery,
    asks: natgalleryUrl(1),
    good: natgalleryPage(1),
    endsAt: `${NATGALLERY}/sg/en/exhibitions/show-one.html`,
    rest: {
      [NATGALLERY]: sitemap([natgalleryUrl(1), natgalleryUrl(2)]),
      [natgalleryUrl(2)]: natgalleryPage(2),
    },
    also: { "200, and the parser throws": brokenPage },
  },
  {
    name: "luma category page",
    run: scrapeLuma,
    asks: `${LUMA}/discover/singapore/family`,
    good: nextData({ initialEvents: [lumaEntry(2)] }),
    rest: {
      [`${LUMA}/singapore`]: nextData({ initialData: { data: { events: [lumaEntry(1)] } } }),
      [`${LUMA}/discover/singapore/`]: nextData({ initialEvents: [] }),
      [`${LUMA}/meetup-`]: "<html></html>",
    },
  },
  {
    name: "luma event page",
    run: scrapeLuma,
    asks: `${LUMA}/meetup-1`,
    good: jsonLd({ startDate: "2027-01-01T20:00:00+08:00", endDate: "2027-01-01T22:00:00+08:00" }),
    rest: {
      [`${LUMA}/singapore`]: nextData({ initialData: { data: { events: [lumaEntry(1)] } } }),
      [`${LUMA}/discover/singapore/`]: nextData({ initialEvents: [] }),
    },
  },
  {
    name: "onepa token",
    run: scrapeOnePA,
    asks: `${ONEPA}/auth/user/anonymous-token`,
    good: { access_token: "t" },
    rest: { [`${onepaList}1`]: { Items: [onepaItem] }, [`${onepaList}2`]: { Items: [] } },
  },
  {
    name: "onepa listing",
    run: scrapeOnePA,
    asks: `${onepaList}1`,
    good: { Items: [onepaItem] },
    rest: {
      [`${ONEPA}/auth/user/anonymous-token`]: { access_token: "t" },
      [`${onepaList}2`]: { Items: [] },
    },
    also: {
      "200, past the last page": (url) => page({ Meta: { TotalPages: 0 } }, url),
      "200, Items of another type": (url) => page({ Items: "x" }, url),
    },
    fine: ["200, past the last page"],
  },
  {
    name: "sistic listing",
    run: scrapeSistic,
    asks: `${SISTIC}/events?client=1&first=0`,
    good: { total_records: 1, data: [sisticEvent(1)] },
    rest: { [`${SISTIC}/event-detail`]: sisticDetail },
  },
  {
    name: "sistic listing, page 2",
    run: scrapeSistic,
    asks: `${SISTIC}/events?client=1&first=30`,
    good: { total_records: 31, data: [sisticEvent(2)] },
    rest: {
      [`${SISTIC}/events?client=1&first=0`]: { total_records: 31, data: [sisticEvent(1)] },
      [`${SISTIC}/event-detail`]: sisticDetail,
    },
  },
  {
    name: "sistic detail",
    run: scrapeSistic,
    asks: `${SISTIC}/event-detail`,
    good: sisticDetail,
    rest: { [`${SISTIC}/events`]: { total_records: 1, data: [sisticEvent(1)] } },
    also: {
      "200, a list": (url) => page([], url),
      "200, a text": (url) => page('"down"', url),
      "200, an error": (url) => page({ error: "down" }, url),
      "200, an event SISTIC no longer has": (url) => page({ data: [], header: [] }, url),
    },
  },
  {
    name: "sportshub listing",
    run: scrapeSportsHub,
    asks: `${KALLANG}/en/things-to-do/events.html`,
    good: kallangListing(1),
    rest: { [KALLANG]: "<html></html>", [kallangUrl(1)]: kallangPage },
  },
  {
    name: "sportshub listing, old address",
    run: scrapeSportsHub,
    asks: `${KALLANG}/events`,
    good: kallangCard,
    rest: { [KALLANG]: "<html></html>" },
  },
  {
    name: "sportshub event page",
    run: scrapeSportsHub,
    asks: kallangUrl(1),
    good: kallangPage,
    rest: { [KALLANG]: kallangListing(1) },
    also: { "200, and the parser throws": brokenPage },
  },
  {
    name: "sportshub listing, for the cleanup script",
    run: readSportsHubLiveListing,
    asks: `${KALLANG}/en/things-to-do/events.html`,
    good: kallangListing(1),
    rest: { [kallangUrl(1)]: kallangPage },
  },
  {
    name: "sportshub event page, for the cleanup script",
    run: readSportsHubLiveListing,
    asks: kallangUrl(1),
    good: kallangPage,
    rest: { [KALLANG]: kallangListing(1) },
    silent: "a script run by hand reads this, and keeps the row when the page fails",
  },
  {
    name: "nlb listing",
    run: scrapeNLB,
    asks: NLB_API,
    good: nlbList,
    also: {
      "200, no events": (url) => page({ Total: 0 }, url),
      "200, no events, and says so": (url) =>
        page({ Total: 0, Results: [], Message: "API call success" }, url),
      "200, a failed call": (url) => page({ Total: 0, Message: "API call failed" }, url),
      "200, a failed call with a list": (url) =>
        page({ Total: 0, Results: [], Message: "API call failed" }, url),
    },
    fine: ["200, no events", "200, no events, and says so"],
  },
  {
    name: "gbtb listing",
    run: scrapeGBTB,
    asks: `${GBTB}/_jcr_content`,
    good: { items: [gbtbItem(1)], totalPages: 1 },
    rest: { [`${GBTB}/flower-show-1.html`]: "<p>Admission From $12</p>" },
    also: {
      "200, no pages": (url) => page({ totalPages: 0 }, url),
      "200, no results": (url) => page({ totalPages: 1, resultTotal: 0 }, url),
      "200, items of another type": (url) => page({ items: {}, totalPages: 1 }, url),
    },
    fine: ["200, no pages", "200, no results"],
  },
  {
    name: "gbtb event page",
    run: scrapeGBTB,
    asks: `${GBTB}/flower-show-1.html`,
    good: "<p>Admission From $12</p>",
    rest: { [`${GBTB}/_jcr_content`]: { items: [gbtbItem(1)], totalPages: 1 } },
  },
  {
    name: "sentosa sitemap",
    run: scrapeSentosa,
    asks: SENTOSA_SITEMAP,
    good: sitemap([sentosaUrl(1)]),
    rest: {
      [sentosaUrl(1)]: sentosaEventPage(),
      [SENTOSA_PAGE]: sentosaListing,
      [SENTOSA_API]: sentosaRefuses,
    },
  },
  {
    name: "sentosa event page",
    run: scrapeSentosa,
    asks: sentosaUrl(1),
    good: sentosaEventPage(),
    rest: {
      [SENTOSA_SITEMAP]: sitemap([sentosaUrl(1)]),
      [SENTOSA_PAGE]: sentosaListing,
      [SENTOSA_API]: sentosaRefuses,
    },
  },
  {
    name: "sentosa listing",
    run: scrapeSentosa,
    asks: SENTOSA_API,
    good: { success: true, data: { resultCount: 1, events: [sentosaEvent] } },
    rest: { [SENTOSA_SITEMAP]: sitemap([]), [SENTOSA_PAGE]: "<html></html>" },
    also: {
      "200, and the API refuses": (url) => page(sentosaRefuses, url),
      "200, and no list": (url) => page({ success: true, data: {} }, url),
    },
  },
  {
    name: "sentosa page",
    run: scrapeSentosa,
    asks: SENTOSA_PAGE,
    good: sentosaListing,
    rest: { [SENTOSA_SITEMAP]: sitemap([]), [SENTOSA_API]: sentosaRefuses },
  },
  {
    name: "visitsg listing",
    run: scrapeVisitSG,
    asks: VISITSG,
    good: visitsgCard,
    rest: { [ESPLANADE]: esplanadePage(5) },
  },
  {
    name: "visitsg venue page",
    run: scrapeVisitSG,
    asks: `${ESPLANADE}/whats-on/light-festival`,
    good: esplanadePage(5),
    rest: { [VISITSG]: visitsgCard },
  },
  {
    name: "nparks listing",
    run: scrapeNParks,
    asks: `${NPARKS}/EventList/`,
    good: nparksCard(1) + nparksPager(1),
    rest: { [nparksUrl(1)]: nparksPage },
  },
  {
    name: "nparks event page",
    run: scrapeNParks,
    asks: nparksUrl(1),
    good: nparksPage,
    rest: { [`${NPARKS}/EventList/`]: nparksCard(1) + nparksPager(1) },
  },
  {
    name: "mandai listing",
    run: scrapeMandai,
    asks: MANDAI,
    good: mandaiPage,
  },
  {
    name: "meetup event page",
    run: scrapeMeetup,
    asks: MEETUP,
    good: jsonLd({ startDate: "2027-01-05T19:00:00+07:00", endDate: "2027-01-05T21:00:00+07:00" }),
    rest: { [MEETUP_API]: meetupList },
  },
];

/** A 200 that holds no list and no page of ours. */
const WRONG_BODIES = ["200, not JSON", "200, null", "200, {}"];

/** The site of a place, which gives `answer` to the request the row is about. */
const siteOf = (place: Place, answer: Answer): Answer =>
  siteWith({ ...place.rest, [place.asks]: answer });

const COLUMNS = ["source_id", "start_time", "end_time", "price_min", "price_max", "source_url"];
const short = (row: ScraperEvent) => JSON.stringify(row, COLUMNS).replaceAll('"', "");

function told(run: Visit): string[] {
  const thrown = (run.outcome as { throws?: string }).throws;
  return [
    ...run.failures.map(
      // `urls` names them already.
      ({ url: _url, allUrls: _all, urlCount: _count, ...f }) =>
        `digest, fetch failure: ${stableJson(f, 0)}`,
    ),
    ...run.warnings.map((w) => `digest, structure warning: ${stableJson(w, 0)}`),
    ...(thrown ? [`throws: ${thrown}`] : []),
  ];
}

function report(answer: string, run: Visit, usual: string[]): string {
  return [
    `=== ${answer}`,
    ...(run.asked.join() === usual.join() ? [] : run.asked),
    ...run.log.map((line) => line.replace(/\s+/g, " ").slice(0, 300)),
    ...told(run),
    ...run.rows.map((row) => `row: ${short(row)}`),
    ...("throws" in (run.outcome as object) ? [] : [`returns: ${listed(run.outcome)}`]),
  ].join("\n");
}

/** JSON in which a `Set` is a list. */
const listed = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) => (v instanceof Set ? [...v] : v));

describe("each request of a source, against each answer of its site", () => {
  it.each(PLACES)("$name", async (place) => {
    const answers: Record<string, Answer> = {
      "200, the page": (url) => page(place.good, place.endsAt ?? url),
      "200, an empty body": (url) => page("", url),
      ...(typeof place.good === "object" && {
        "200, not JSON": (url: string) => page("<html>Just a moment...</html>", url),
        "200, null": (url: string) => page("null", url),
        "200, {}": (url: string) => page("{}", url),
      }),
      ...BAD_ANSWERS,
      ...place.also,
    };
    const requests = new Set<string>();
    const reports: string[] = [];
    let usual: string[] = [];
    for (const [name, answer] of Object.entries(answers)) {
      const run = await freshRun(place.run, siteOf(place, answer));
      for (const request of run.requests) requests.add(request);
      reports.push(report(name, run, usual));
      // The first answer is the page. After it, the addresses are only shown when they differ.
      if (usual.length === 0) usual = run.asked;
      expect(run.asked.some((asked) => asked.includes(place.asks))).toBe(true);
      if (name in { ...BAD_ANSWERS, ...place.also } || WRONG_BODIES.includes(name)) {
        const silent = place.silent !== undefined || place.fine?.includes(name);
        expect(told(run).length > 0, `${name} reaches the digest`).toBe(!silent);
      }
      if (place.fine?.includes(name)) expect(told(run), name).toEqual([]);
    }
    const text = [`=== sends`, ...requests, ...reports, ""].join("\n\n");
    expect(text).not.toContain("the test has no page for");
    await expect(text).toMatchFileSnapshot(
      `./__golden__/requests/${place.name.replace(/\W+/g, "-")}.txt`,
    );
  });
});

// ---------------------------------------------------------------------------
// Lists of pages, a few at a time.
// ---------------------------------------------------------------------------

const PAGES = 12;
const all = numbers(PAGES);

interface Loop {
  name: string;
  run: () => Promise<unknown>;
  /** The most requests open at the same time. */
  atOnce: number;
  /** The address of page `n`. */
  url: (n: number) => string;
  page: Body;
  /** What is asked before the pages. */
  rest: Record<string, Body>;
  /** Rows in the database before the run. */
  stored?: Row[];
}

const eventbriteSearch = (event: (n: number) => object) => ({
  [`${EVENTBRITE}/destination/search/`]: { events: { results: all.map(event), pagination: {} } },
});

const LOOPS: Loop[] = [
  {
    name: "esplanade event pages",
    run: scrapeEsplanade,
    atOnce: 5,
    url: esplanadeUrl,
    page: esplanadePage(1),
    rest: { [ESPLANADE]: sitemap(all.map(esplanadeUrl)) },
  },
  {
    name: "natgallery event pages",
    run: natgallery,
    atOnce: 5,
    url: natgalleryUrl,
    page: natgalleryPage(1),
    rest: { [NATGALLERY]: sitemap(all.map(natgalleryUrl)) },
  },
  {
    name: "gbtb event pages",
    run: scrapeGBTB,
    atOnce: 5,
    url: (n) => `${GBTB}/flower-show-${n}.html`,
    page: "<p>Admission From $12</p>",
    rest: { [GBTB]: { items: all.map(gbtbItem), totalPages: 1 } },
  },
  {
    name: "sentosa event pages",
    run: scrapeSentosa,
    atOnce: 3,
    url: sentosaUrl,
    page: sentosaEventPage(),
    rest: { [SENTOSA_SITEMAP]: sitemap(all.map(sentosaUrl)), [SENTOSA_PAGE]: sentosaListing },
  },
  {
    name: "nparks event pages",
    run: scrapeNParks,
    atOnce: 5,
    url: nparksUrl,
    page: nparksPage,
    rest: { [NPARKS]: all.map(nparksCard).join("") + nparksPager(1) },
  },
  {
    name: "sportshub event pages",
    run: scrapeSportsHub,
    atOnce: 5,
    url: kallangUrl,
    page: kallangPage,
    rest: { [KALLANG]: kallangListing(PAGES) },
  },
  {
    name: "sportshub event pages, for the cleanup script",
    run: readSportsHubLiveListing,
    atOnce: 5,
    url: kallangUrl,
    page: kallangPage,
    rest: { [KALLANG]: kallangListing(PAGES) },
  },
  {
    name: "sistic details",
    run: scrapeSistic,
    atOnce: 5,
    url: (n) => `${SISTIC}/event-detail?client=1&code=musical-${n}`,
    page: { event_date: "Sat, 06 Mar 2027", event_date_notes: "<p>Sat, 6 Mar 2027, 8PM</p>" },
    rest: { [`${SISTIC}/events`]: { total_records: PAGES, data: all.map(sisticEvent) } },
  },
  {
    name: "eventbrite images",
    run: scrapeEventbrite,
    atOnce: 10,
    url: (n) => `${EVENTBRITE}/media/9${n}/`,
    page: { image_sizes: { large: "https://img.evbuc.com/large" } },
    rest: eventbriteSearch((n) => ({ ...eventbriteEvent(n), is_free: true })),
  },
  {
    name: "eventbrite prices",
    run: scrapeEventbrite,
    atOnce: 5,
    url: (n) => `${EVENTBRITE}/events/${n}/`,
    page: { is_free: false, ticket_classes: [{ cost: { value: 2500, currency: "SGD" } }] },
    rest: eventbriteSearch((n) => ({ ...eventbriteEvent(n), image_id: undefined })),
  },
  {
    name: "eventbrite pages of stored events",
    run: pruneCancelledEventbriteEvents,
    atOnce: 5,
    url: (n) => `https://www.eventbrite.sg/e/${n}`,
    page: "",
    rest: {},
    stored: all.map((n) => ({
      id: day(n),
      source: "eventbrite",
      status: "active",
      end_time: null,
      source_url: `https://www.eventbrite.sg/e/${n}`,
    })),
  },
];

const REFUSED = 2;
const GONE = [3, 9];
const DEAD = 8;

/** Pages 2, 3, 8 and 9 fail. The others answer, each after `delay(n)` ms. */
function slowSite(loop: Loop, delay: (n: number) => number): Answer {
  const numberOf = new Map(all.map((n) => [loop.url(n), n]));
  const starts = Object.keys(loop.rest).sort((a, b) => b.length - a.length);
  return async (asked, limit) => {
    const n = numberOf.get(asked.replace(/[?&](token=.*|expand=ticket_classes.*)$/, ""));
    if (n === undefined) {
      const start = starts.find((s) => asked.startsWith(s));
      if (!start) throw new Error(`the test has no page for ${asked}`);
      return page(loop.rest[start], asked);
    }
    await new Promise((done) => setTimeout(done, delay(n)));
    if (n === REFUSED) return BAD_ANSWERS["HTTP 500"](asked, limit);
    if (GONE.includes(n)) return BAD_ANSWERS["HTTP 404"](asked, limit);
    if (n === DEAD) return BAD_ANSWERS["no connection"](asked, limit);
    return page(loop.page, asked);
  };
}

const sorted = (items: unknown[]) => items.map((item) => stableJson(item, 0)).sort();

/**
 * What a run gives, without the two things that hang on which page answers first:
 * the order of the lines of one source in the digest and the log, and the order of
 * the addresses in one line (the digest lists the first five).
 */
const outputOf = (run: Visit) => ({
  asked: [...run.asked].sort(),
  rows: run.rows,
  outcome: run.outcome,
  failures: sorted(
    run.failures.map(({ url: _first, ...f }) => ({
      ...f,
      urls: [...(f.urls ?? [])].sort(),
      allUrls: [...(f.allUrls ?? [])].sort(),
    })),
  ),
  warnings: sorted(run.warnings),
  log: [...run.log].sort(),
});

describe("a list of pages, a few at a time", () => {
  it.each(LOOPS)("$name: $atOnce at once, in any order", async (loop) => {
    const scrape = async (delay: (n: number) => number) => {
      const run = await freshRun(loop.run, slowSite(loop, delay), loop.stored);
      const left = db.rows("events").map((row) => `${row.id} ${row.status}`);
      return { atOnce: run.atOnce, output: { ...outputOf(run), left } };
    };

    const inOrder = await scrape(() => 1);
    const firstPagesLast = await scrape((n) => (PAGES - n) * 3);

    expect(inOrder.atOnce).toBe(loop.atOnce);
    expect(firstPagesLast.atOnce).toBe(loop.atOnce);
    expect(all.every((n) => inOrder.output.asked.some((a) => a.includes(loop.url(n))))).toBe(true);
    expect(firstPagesLast.output).toEqual(inOrder.output);
  });
});
