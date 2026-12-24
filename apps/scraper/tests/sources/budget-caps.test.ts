import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What a run says when a cap of ours on its requests left something unread: the line in
 * the digest, word for word, and the same words on the console. The health history counts
 * the days of a line by its selector and its detail, so a changed word starts at day 1.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import type { ScraperFn } from "../../src/runner.js";
import { scrapeEsplanade } from "../../src/sources/esplanade.js";
import { scrapeMeetup } from "../../src/sources/meetup.js";
import { scrapeSentosa } from "../../src/sources/sentosa.js";
import { EVENTS_URL as KALLANG_LISTING, scrapeSportsHub } from "../../src/sources/sports-hub.js";
import { scrapeVisitSG } from "../../src/sources/stb.js";
import {
  ESPLANADE,
  KALLANG,
  MEETUP_API,
  SENTOSA_API,
  VISITSG,
  day,
  esplanadePage,
  esplanadeUrl,
  kallangPage,
  kallangShows,
  meetupList,
  numbers,
  sentosaEvent,
  siteWith,
  sitemap,
  visitsgCard,
  type Body,
} from "../helpers/source-pages.js";
import { visit } from "../helpers/stub-site.js";

afterAll(() => vi.unstubAllEnvs());
beforeEach(() => clearRuleCache());

interface Cap {
  name: string;
  run: ScraperFn;
  /** The most that a run reads. */
  most: number;
  site: (listed: number) => Record<string, Body>;
  /** How many of `asked` are requests that the cap counts. */
  read: (asked: string[]) => number;
  selector: string;
  url: string;
  /** The line for `most` + 2. */
  details: string[];
}

const MEETUP_PAGE = "https://www.meetup.com/sg/events/";
const VENUE = `${ESPLANADE}/whats-on/`;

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
    selector: "online event detail pages (ONLINE_TZ_FETCH_LIMIT)",
    url: MEETUP_API,
    details: [
      "52 online event pages to read but the fetch budget is 50 — 2 not read this run, " +
        "so their timezones are not checked",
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
    // Two months, each of at most 10 pages of 9.
    name: "sentosa",
    run: scrapeSentosa,
    most: 90,
    site: (listed) => ({
      [SENTOSA_API]: {
        success: true,
        data: {
          resultCount: listed,
          events: numbers(9).map((n) => ({ ...sentosaEvent, id: `sen-${n}` })),
        },
      },
    }),
    read: (asked) => (asked.length / 2) * 9,
    selector: "eventlisting API pages (MAX_PAGES_PER_MONTH)",
    url: SENTOSA_API,
    details: [12, 1].map(
      (month) =>
        `month ${month} lists 92 events but the fetch budget is 10 pages of 9 — 2 not read this run`,
    ),
  },
];

describe.each(CAPS)("$name: a cap on its requests", (cap) => {
  const errors = (log: string[]) => log.filter((line) => line.startsWith("error:"));

  it("reads no more than the cap, and says what it left unread", async () => {
    const { asked, warnings, log } = await visit(cap.run, siteWith(cap.site(cap.most + 2)));
    expect(cap.read(asked)).toBe(cap.most);
    expect(warnings).toEqual(
      cap.details.map((detail) => ({
        source: cap.name,
        selector: cap.selector,
        detail,
        url: cap.url,
        truncation: "budget",
        count: 1,
      })),
    );
    expect(errors(log)).toEqual(cap.details.map((detail) => `error: [${cap.name}] ${detail}`));
  });

  it("says nothing when the cap is just enough", async () => {
    const { asked, warnings, log } = await visit(cap.run, siteWith(cap.site(cap.most)));
    expect(cap.read(asked)).toBe(cap.most);
    expect(warnings).toEqual([]);
    expect(errors(log)).toEqual([]);
  });
});
