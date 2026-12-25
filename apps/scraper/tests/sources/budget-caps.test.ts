import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

/**
 * What a run says when a cap or a chosen limit of ours left something unread: the line in
 * the digest, word for word, and the same words on the console. The health history counts
 * the days of a line by its selector and its detail, so a changed word starts at day 1.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  // eventbrite reads its key at import, and refuses to run without one.
  vi.stubEnv("EVENTBRITE_API_KEY", "eb_test_key");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import type { ScraperFn } from "../../src/runner.js";
import { scrapeEsplanade } from "../../src/sources/esplanade.js";
import { scrapeEventbrite } from "../../src/sources/eventbrite.js";
import { scrapeGBTB } from "../../src/sources/gardens-by-the-bay.js";
import { enrichFromDetailJsonLd, scrapeLuma } from "../../src/sources/luma.js";
import { scrapeMeetup } from "../../src/sources/meetup.js";
import { scrapeNLB } from "../../src/sources/nlb.js";
import { scrapeNParks } from "../../src/sources/nparks.js";
import { scrapeOnePA } from "../../src/sources/onepa.js";
import { scrapeSentosa } from "../../src/sources/sentosa.js";
import { scrapeSistic } from "../../src/sources/sistic.js";
import { EVENTS_URL as KALLANG_LISTING, scrapeSportsHub } from "../../src/sources/sports-hub.js";
import { scrapeVisitSG } from "../../src/sources/stb.js";
import {
  ESPLANADE,
  EVENTBRITE,
  GBTB,
  KALLANG,
  LUMA,
  MEETUP_API,
  NLB_API,
  NPARKS,
  ONEPA,
  SENTOSA_API,
  SENTOSA_SITEMAP,
  SISTIC,
  VISITSG,
  day,
  esplanadePage,
  esplanadeUrl,
  eventbriteEvent,
  gbtbItem,
  jsonLd,
  kallangPage,
  kallangShows,
  lumaEntry,
  meetupList,
  nextData,
  nlbList,
  nparksCard,
  nparksPage,
  nparksPager,
  numbers,
  onepaItem,
  onepaList,
  sentosaEvent,
  siteWith,
  sisticDetail,
  sisticEvent,
  sitemap,
  visitsgCard,
  type Body,
} from "../helpers/source-pages.js";
import { BAD_ANSWERS, page, visit, type Answer } from "../helpers/stub-site.js";

afterAll(() => vi.unstubAllEnvs());
beforeEach(() => clearRuleCache());

interface Cap {
  name: string;
  run: ScraperFn;
  /** The most that a run reads. */
  most: number;
  site: (listed: number) => Record<string, Body | Answer>;
  /** How many of `asked` are requests that the cap counts. */
  read: (asked: string[]) => number;
  selector: string;
  url: string;
  /** The line for `most` + 2. */
  details: string[];
  /** A limit we chose, reached every day: reported, and no error. */
  chosen?: true;
  /**
   * The start of an error that every such run logs, for a listing that is only read when
   * another one failed. The run then also skips the abandoned-row check.
   */
  after?: string;
}

const MEETUP_PAGE = "https://www.meetup.com/sg/events/";
const VENUE = `${ESPLANADE}/whats-on/`;
const NPARKS_LIST = `${NPARKS}/EventList/`;
const EVENTBRITE_SEARCH = `${EVENTBRITE}/destination/search/`;
const EVENTBRITE_EVENTS = `${EVENTBRITE}/events`;

/** Event `n` of luma, on the `n`th day of 2027. */
const lumaEvent = (n: number) => {
  const { event, ...entry } = lumaEntry(5);
  const api_id = `evt-${n}`;
  const start_at = new Date(Date.UTC(2027, 0, n, 11)).toISOString();
  const end_at = new Date(Date.UTC(2027, 0, n, 13)).toISOString();
  const own = { api_id, name: `Meetup ${n}`, url: `meetup-${n}`, start_at, end_at };
  return { ...entry, api_id, start_at, event: { ...event, ...own } };
};
/** Luma lists the last event first, on as many of its 13 listing pages as that takes. */
const lumaSite = (listed: number): Record<string, Body | Answer> => {
  const events = numbers(listed).map(lumaEvent).reverse();
  const [popular, ...categories] = numbers(13).map((n) => events.slice((n - 1) * 19, n * 19));
  return {
    [`${LUMA}/singapore`]: nextData({ initialData: { data: { events: popular } } }),
    [`${LUMA}/discover/singapore/`]: (url) =>
      page(nextData({ initialEvents: categories.shift() }), url),
    [`${LUMA}/meetup-`]: jsonLd({}),
  };
};
/** Card `n` of nparks, on a day that exists whatever `n` is. */
const nparksWalk = (n: number) => nparksCard(n).replace(/\d+ Mar 2027/, "05 Mar 2027");
/**
 * Events of eventbrite at 08:00, where the API also puts one without a time. Event `n` is on the
 * `n`th day of 2027, and the search gives the last one first.
 */
const untimedEvents = (listed: number) => {
  const results = numbers(listed).map((n) => {
    const date = new Date(Date.UTC(2027, 0, n)).toISOString().slice(0, 10);
    const times = { start_date: date, start_time: "08:00", end_date: date, end_time: "09:00" };
    return { ...eventbriteEvent(n), ...times, is_free: true, image_id: undefined };
  });
  return {
    [EVENTBRITE_SEARCH]: { events: { results: results.reverse(), pagination: {} } },
    [EVENTBRITE_EVENTS]: { description: { text: "" } },
  };
};

const CAPS: Cap[] = [
  {
    name: "meetup",
    run: scrapeMeetup,
    most: 50,
    site: (listed) => {
      const { pageInfo, edges } = meetupList.data.recommendedEvents;
      const nodes = numbers(listed).map((n) => ({
        node: { ...edges[0].node, id: `${n}`, eventUrl: `${MEETUP_PAGE}${n}/` },
      }));
      return {
        [MEETUP_API]: { data: { recommendedEvents: { pageInfo, edges: nodes } } },
        [MEETUP_PAGE]: "<html></html>",
      };
    },
    read: (asked) => asked.filter((a) => a.includes(MEETUP_PAGE)).length,
    selector: "event pages (DETAIL_FETCH_LIMIT)",
    url: MEETUP_API,
    details: [
      "52 event pages to read but the fetch budget is 50 — 2 not read this run, " +
        "so their timezones and countries are not checked",
    ],
  },
  {
    name: "visitsg",
    run: scrapeVisitSG,
    most: 50,
    site: (listed) => ({
      [VISITSG]: numbers(listed)
        .map((n) =>
          JSON.stringify({
            ...JSON.parse(visitsgCard),
            cardTitle_t: `Show ${n}`,
            ctaUrl: `${VENUE}show-${n}`,
          }),
        )
        .join("\n"),
      [VENUE]: esplanadePage(5),
    }),
    read: (asked) => asked.filter((a) => a.includes(VENUE)).length,
    selector: "venue ctaUrl pages (ENRICH_FETCH_LIMIT)",
    url: VISITSG,
    details: [
      "52 venue pages to read but the fetch budget is 50 — 2 not read this run, " +
        "so those events are not enriched from their venue page",
    ],
  },
  {
    name: "esplanade",
    run: scrapeEsplanade,
    most: 1200,
    site: (listed) => ({
      [`${ESPLANADE}/sitemap.xml`]: sitemap(numbers(listed).map(esplanadeUrl)),
      [ESPLANADE]: esplanadePage(5),
    }),
    read: (asked) => asked.filter((a) => a.includes(VENUE)).length,
    selector: "sitemap event URLs (MAX_DETAIL_FETCHES)",
    url: `${ESPLANADE}/sitemap.xml`,
    details: [
      "listing truncated: 1202 detail pages to read (1202 in the sitemap, 0 skipped as ended) " +
        "but the fetch budget is 1200 — 2 not read this run, earliest year first",
    ],
  },
  {
    name: "sportshub",
    run: scrapeSportsHub,
    most: 100,
    site: (listed) => ({
      [KALLANG_LISTING]: kallangShows(
        ...numbers(listed).map((n) => [`2027-03-${day((n % 28) + 1)}`]),
      ),
      [KALLANG]: kallangPage,
    }),
    read: (asked) => asked.filter((a) => !a.endsWith(KALLANG_LISTING)).length,
    selector: "event detail pages (MAX_DETAIL_FETCHES)",
    url: KALLANG_LISTING,
    details: [
      "102 event pages to read but the fetch budget is 100 — 2 not read this run, " +
        "so those events get no date, time, price or ticket release from their page",
    ],
  },
  {
    // Two months, each of at most 10 pages of 9, on a day when the sitemap fails.
    name: "sentosa",
    after: "error: [sentosa] sitemap: HTTP 500",
    run: scrapeSentosa,
    most: 90,
    site: (listed) => ({
      [SENTOSA_SITEMAP]: BAD_ANSWERS["HTTP 500"],
      [SENTOSA_API]: {
        success: true,
        data: {
          resultCount: listed,
          events: numbers(9).map((n) => ({ ...sentosaEvent, id: `sen-${n}` })),
        },
      },
    }),
    read: (asked) => (asked.filter((a) => a.includes(SENTOSA_API)).length / 2) * 9,
    selector: "eventlisting API pages (MAX_PAGES_PER_MONTH)",
    url: SENTOSA_API,
    details: [12, 1].map(
      (month) =>
        `month ${month} lists 92 events but the fetch budget is 10 pages of 9 — 2 not read this run`,
    ),
  },
  {
    // 40 pages of 30.
    name: "sistic",
    run: scrapeSistic,
    most: 1200,
    site: (listed) => ({
      [`${SISTIC}/events`]: (url) => {
        const first = Number(new URL(url).searchParams.get("first"));
        const data = numbers(listed)
          .slice(first, first + 30)
          .map(sisticEvent);
        return page({ total_records: listed, data }, url);
      },
      [`${SISTIC}/event-detail`]: sisticDetail,
    }),
    read: (asked) => asked.filter((a) => a.includes(`${SISTIC}/events`)).length * 30,
    selector: "listingPagination",
    url: `${SISTIC}/events`,
    details: [
      "MAX_PAGES stops the listing walk at 1200 of 1202 events — 2 never reached. Raise MAX_PAGES.",
    ],
  },
  {
    // About 29 pages on 2026-12-24, counted once: the site never says how many.
    name: "meetup",
    run: scrapeMeetup,
    most: 5,
    chosen: true,
    site: (listed) => {
      const [{ node }] = meetupList.data.recommendedEvents.edges;
      return {
        [MEETUP_API]: (url, _limit, sent) => {
          const n = Number(JSON.parse(sent ?? "").variables.after ?? 0) + 1;
          const pageInfo = { hasNextPage: n < listed, endCursor: `${n}` };
          const venue = { name: "A hall", country: "sg" };
          const edges = [{ node: { ...node, id: `${n}`, eventType: "PHYSICAL", venue } }];
          return page({ data: { recommendedEvents: { pageInfo, edges } } }, url);
        },
      };
    },
    read: (asked) => asked.length,
    selector: "listing pages (MAX_PAGES)",
    url: MEETUP_API,
    details: [
      "read 5 of about 29 listing pages, by choice: two in three events on the rest are in " +
        "Singapore (counted on 2026-12-24), but more of meetup would change what the home page " +
        "shows first, and the owner decided against that",
    ],
  },
  {
    // Two searches of 50 events a page, each of at most 5 pages. On 2026-12-22 the place search
    // had 1,728 events, 35 pages.
    name: "eventbrite",
    run: scrapeEventbrite,
    most: 5,
    chosen: true,
    site: (listed) => ({
      [EVENTBRITE_SEARCH]: (url, _limit, sent) => {
        const { continuation, places } = JSON.parse(sent ?? "").event_search;
        const n = Number(continuation ?? 0) + 1;
        const event = { ...eventbriteEvent(n), id: `${places ? "p" : "k"}${n}`, is_free: true };
        const pagination = {
          page_size: 50,
          object_count: listed * 50 - 49,
          ...(n < listed && { continuation: `${n}` }),
        };
        return page({ events: { results: [{ ...event, image_id: undefined }], pagination } }, url);
      },
    }),
    read: (asked) => asked.length / 2,
    selector: "listing pages (MAX_PAGES)",
    url: EVENTBRITE_SEARCH,
    details: ["place", "keyword"].map(
      (search) =>
        `read 5 of 7 listing pages of the ${search} search, by choice: each event costs up to two ` +
        "more requests, and the API limits how many it answers an hour",
    ),
  },
  {
    // At most 18 a run up to 2026-12-24.
    name: "eventbrite",
    run: scrapeEventbrite,
    most: 50,
    site: untimedEvents,
    read: (asked) => asked.filter((a) => a.includes(EVENTBRITE_EVENTS)).length,
    selector: "event descriptions (MAX_DESC_FETCHES)",
    url: EVENTBRITE_EVENTS,
    details: [
      "read 50 of 52 event descriptions, so the events that start last, from 2027-02-20 on, " +
        "keep the times that are stored, and a new event has those of the listing",
    ],
  },
  {
    // Two pages on 2026-12-20.
    name: "gbtb",
    run: scrapeGBTB,
    most: 5,
    site: (listed) => ({
      [GBTB]: "<html></html>",
      [`${GBTB}/_jcr_content`]: (url) => {
        const n = Number(/\.page\.p(\d+)\./.exec(url)?.[1]);
        return page({ items: [gbtbItem(n)], totalPages: listed, currentPageNum: n }, url);
      },
    }),
    read: (asked) => asked.filter((a) => a.includes("_jcr_content")).length,
    selector: "listing pages (MAX_PAGES)",
    url: expect.stringContaining(".page.p1."),
    details: ["read 5 of 7 listing pages, so the events on the rest are not read this run"],
  },
  {
    // At most 30 events a run in December 2026.
    name: "gbtb",
    run: scrapeGBTB,
    most: 100,
    site: (listed) => ({
      [GBTB]: "<html></html>",
      [`${GBTB}/_jcr_content`]: {
        items: numbers(listed).map((n) => ({ ...gbtbItem(n), info: gbtbItem(5).info })),
        totalPages: 1,
        currentPageNum: 1,
      },
    }),
    read: (asked) => asked.filter((a) => a.includes("/flower-show-")).length,
    selector: "event pages (MAX_DETAIL_FETCHES)",
    url: expect.stringContaining(".page.p1."),
    details: ["read 100 of 102 event pages, so the prices of the other 2 are not checked this run"],
  },
  {
    // 17 pages on 2026-12-22.
    name: "nparks",
    run: scrapeNParks,
    most: 30,
    site: (listed) => ({
      [NPARKS]: nparksPage,
      [NPARKS_LIST]: (url, _limit, sent) => {
        const n = Number(new URLSearchParams(sent).get("currentPage"));
        return page(nparksWalk(n) + nparksPager(listed), url);
      },
    }),
    read: (asked) => asked.filter((a) => a.endsWith(NPARKS_LIST)).length,
    selector: "listing pages (MAX_PAGES)",
    url: NPARKS_LIST,
    details: ["read 30 of 32 listing pages, so the events on the rest are not read this run"],
  },
  {
    name: "nparks",
    run: scrapeNParks,
    most: 300,
    site: (listed) => ({
      [NPARKS]: nparksPage,
      [NPARKS_LIST]: numbers(listed).map(nparksWalk).join("") + nparksPager(1),
    }),
    read: (asked) => asked.filter((a) => a.includes("/event-detail/")).length,
    selector: "event pages (MAX_DETAIL_FETCHES)",
    url: NPARKS_LIST,
    details: ["read 300 of 302 event pages, so the prices of the other 2 are not checked this run"],
  },
  {
    // Two months, each of at most 40 pages. January 2027 had 15 on 2026-12-22.
    name: "nlb",
    run: scrapeNLB,
    most: 40,
    site: (listed) => ({
      [NLB_API]: (url, _limit, sent) => {
        const { offset, filter } = JSON.parse(sent ?? "");
        const eventId = `${filter.FromDate} ${offset}`;
        return page(
          {
            Total: listed * 20,
            hasNextPage: offset + 20 < listed * 20,
            Results: [{ ...nlbList.Results[0], eventId }],
          },
          url,
        );
      },
    }),
    read: (asked) => asked.length / 2,
    selector: "listing pages (MAX_PAGES)",
    url: NLB_API,
    details: ["2026-12", "2027-01"].map(
      (month) =>
        `read 40 of 42 listing pages of ${month}, so the events on the rest are not read this run`,
    ),
  },
  {
    // 39 pages on 2026-12-22.
    name: "onepa",
    run: scrapeOnePA,
    most: 20,
    chosen: true,
    site: (listed) => ({
      [ONEPA]: { access_token: "t" },
      [onepaList]: (url) => {
        const ID = `pa-${url.split("page=")[1]}`;
        return page({ Meta: { TotalPages: listed }, Items: [{ ...onepaItem, ID }] }, url);
      },
    }),
    read: (asked) => asked.filter((a) => a.includes(onepaList)).length,
    selector: "listing pages (MAX_PAGES)",
    url: `${onepaList}1`,
    details: [
      "read 20 of 22 listing pages, by choice: the rest closes for registration later and " +
        "comes into reach by itself",
    ],
  },
  {
    // 103 events on 2026-12-25. Each page of the listing stays below its page size.
    name: "luma",
    run: scrapeLuma,
    most: 80,
    chosen: true,
    site: lumaSite,
    read: (asked) => asked.filter((a) => a.includes(`${LUMA}/meetup-`)).length,
    selector: "event pages (DETAIL_FETCH_LIMIT)",
    url: `${LUMA}/singapore`,
    details: [
      "reads at most 80 of 82 event pages, by choice: the site refused the 98th of a run on 2026-12-25. " +
        "The pages of the events that start first are read. The others keep the times of the listing, " +
        "and a new one that it calls free is stored without a price",
    ],
  },
];

describe.each(CAPS)("$name: a cap on its $selector", (cap) => {
  const errors = (log: string[]) =>
    log.filter((line) => line.startsWith("error:") && line !== cap.after);

  it("reads no more than the cap, and says what it left unread", async () => {
    const { asked, warnings, log } = await visit(cap.run, siteWith(cap.site(cap.most + 2)));
    expect(cap.read(asked)).toBe(cap.most);
    // A listing read in part also skips the abandoned-row check, on a line of its own.
    expect(warnings.filter((w) => !w.skippedCheck)).toEqual(
      cap.details.map((detail) => ({
        source: cap.name,
        selector: cap.selector,
        detail,
        url: cap.url,
        truncation: cap.chosen ? "chosen" : "budget",
        count: 1,
      })),
    );
    const level = cap.chosen ? "log" : "error";
    for (const detail of cap.details) expect(log).toContain(`${level}: [${cap.name}] ${detail}`);
    expect(errors(log)).toHaveLength(cap.chosen ? 0 : cap.details.length);
  });

  it("says nothing when the cap is just enough", async () => {
    const { asked, warnings, log } = await visit(cap.run, siteWith(cap.site(cap.most)));
    expect(cap.read(asked)).toBe(cap.most);
    expect(warnings.filter((w) => !(cap.after && w.skippedCheck))).toEqual([]);
    expect(errors(log)).toEqual([]);
  });
});

it("eventbrite reads the descriptions of the events that start first", async () => {
  const { asked } = await visit(scrapeEventbrite, siteWith(untimedEvents(52)));

  const read = asked.flatMap((a) => /\/events\/(\d+)\//.exec(a)?.[1] ?? []);
  expect(read).toEqual(numbers(50).map(String));
});

describe("luma reads the pages of the events that start first", () => {
  const pagesRead = (asked: string[]) =>
    asked.flatMap((a) => /\/meetup-(\d+)$/.exec(a)?.[1] ?? []).map(Number);

  it("as many as the limit", async () => {
    const { asked } = await visit(scrapeLuma, siteWith(lumaSite(82)));
    expect(pagesRead(asked)).toEqual(numbers(80));
  });

  it("whatever a start says that is no date: that event is last", async () => {
    const asked: string[] = [];
    const rows = [3, 0, 2, 0, 1].map((n) => ({
      source_url: `${LUMA}/meetup-${n}`,
      start_time: n ? `2027-01-0${n}T11:00:00.000Z` : "TBA",
    }));
    await enrichFromDetailJsonLd(rows as ScraperEvent[], async (url) => {
      asked.push(String(url));
      return new Response("<html></html>");
    });
    expect(pagesRead(asked)).toEqual([1, 2, 3, 0, 0]);
  });
});
