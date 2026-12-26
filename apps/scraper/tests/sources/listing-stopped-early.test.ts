import { afterAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

/**
 * A run that stops before the last page: at a page that failed, or at our own cap when the
 * site does not say how many pages there are. The digest says how far it read. A site that
 * refuses us is not asked again: National Gallery answered 253 of 262 requests with a 429 on
 * 2026-12-24, because a refusal did not stop the crawl. A run that reads all of a listing is
 * long, so it waits between two pages. The caps are in `budget-caps.test.ts`.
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
import { scrapeEventbrite } from "../../src/sources/eventbrite.js";
import { enrichFromDetailJsonLd, scrapeLuma } from "../../src/sources/luma.js";
import { scrapeMeetup } from "../../src/sources/meetup.js";
import { scrapeNLB } from "../../src/sources/nlb.js";
import { scrapeNParks } from "../../src/sources/nparks.js";
import { scrapeOnePA } from "../../src/sources/onepa.js";
import {
  EVENTBRITE,
  LUMA,
  MEETUP_API,
  NLB_API,
  NPARKS,
  ONEPA,
  eventbriteEvent,
  jsonLd,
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
  siteWith,
} from "../helpers/source-pages.js";
import { BAD_ANSWERS, page, visit, type Answer, type Visit } from "../helpers/stub-site.js";
import { renderHealthDigest } from "../lib/render-digest.js";

afterAll(() => vi.unstubAllEnvs());
beforeEach(() => clearRuleCache());

const digestOf = ({ failures, warnings }: Visit) =>
  renderHealthDigest({ fetchFailures: failures, structureWarnings: warnings });

/** onepa's listing of `events` a page. `meta` is what a page says of the whole. */
const onepaSite = (meta: object, answers: Record<number, Answer> = {}, events = 1) =>
  siteWith({
    [ONEPA]: { access_token: "t" },
    [onepaList]: (url, limit) => {
      const n = Number(url.split("page=")[1]);
      if (answers[n]) return answers[n](url, limit);
      const Items = numbers(events).map((i) => ({
        ...onepaItem,
        ID: `pa-${n}${i > 1 ? `-${i}` : ""}`,
      }));
      return page({ ...meta, Items }, url);
    },
  });
const onepaPages = ({ asked }: Visit) => asked.filter((a) => a.includes(onepaList)).length;

/** nlb's months of one event a page. */
const nlbSite = (month: object, answers: Record<string, Answer> = {}) =>
  siteWith({
    [NLB_API]: (url, limit, sent) => {
      const { offset, filter } = JSON.parse(sent ?? "");
      const at = `${filter.FromDate} ${offset}`;
      if (answers[at]) return answers[at](url, limit);
      return page({ ...month, Results: [{ ...nlbList.Results[0], eventId: at }] }, url);
    },
  });

/** Two months of two pages. */
const nlbTwoPages = nlbSite(
  { Total: 40, hasNextPage: true },
  Object.fromEntries(
    ["2026-12-01 20", "2027-01-01 20"].map((at) => [
      at,
      (url: string) => page({ Total: 40, hasNextPage: false, Results: [] }, url),
    ]),
  ),
);

const lumaSite = (listed: number, answers: Record<number, Answer> = {}) =>
  siteWith({
    [`${LUMA}/singapore`]: nextData({
      initialData: { data: { events: numbers(listed).map(lumaEntry) } },
    }),
    [`${LUMA}/discover/singapore/`]: nextData({ initialEvents: [] }),
    [`${LUMA}/meetup-`]: (url, limit) => {
      const n = Number(url.split("meetup-")[1]);
      return answers[n] ? answers[n](url, limit) : page(jsonLd({}), url);
    },
  });

const MEETUP_PAGE = "https://www.meetup.com/g/events/";
const meetupPageOf = (asked: string) => Number(asked.split(MEETUP_PAGE)[1]?.replace("/", ""));
/**
 * meetup's listing of `events` online events a page, without an end. `answers` is by the page
 * of the listing, `eventAnswers` by the number of the event.
 */
const meetupSite = (
  answers: Record<number, Answer> = {},
  { events = 1, pages = Infinity, eventAnswers = {} as Record<number, Answer> } = {},
) =>
  siteWith({
    [MEETUP_API]: (url, limit, sent) => {
      const n = Number(JSON.parse(sent ?? "").variables.after ?? 0) + 1;
      if (answers[n]) return answers[n](url, limit);
      const [{ node }] = meetupList.data.recommendedEvents.edges;
      const edges = numbers(events).map((i) => {
        const id = `${(n - 1) * events + i}`;
        return { node: { ...node, id, eventUrl: `${MEETUP_PAGE}${id}/` } };
      });
      const pageInfo = { hasNextPage: n < pages, endCursor: `${n}` };
      return page({ data: { recommendedEvents: { pageInfo, edges } } }, url);
    },
    [MEETUP_PAGE]: (url, limit) => {
      const answer = eventAnswers[meetupPageOf(url)];
      return answer ? answer(url, limit) : page("<html></html>", url);
    },
  });
const meetupEventPages = ({ asked }: Visit) => asked.filter((a) => a.includes(MEETUP_PAGE)).length;

const NPARKS_LIST = `${NPARKS}/EventList/`;
const nparksSite = (list: Answer | string, eventPage: Answer | string = nparksPage) =>
  siteWith({ [NPARKS]: eventPage, [NPARKS_LIST]: list });

describe("a listing page that fails ends the walk, and the digest says how far it got", () => {
  it("onepa: the third page of five is refused", async () => {
    const run = await visit(
      scrapeOnePA,
      onepaSite({ Meta: { TotalPages: 5 } }, { 3: BAD_ANSWERS["HTTP 429"] }),
    );

    expect(onepaPages(run)).toBe(3);
    expect(run.rows.map((r) => r.source_id)).toEqual(["pa-1", "pa-2"]);
    const { subject, text } = await digestOf(run);
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("onepa: the site refused");
    expect(text).toContain(
      "onepa: read 2 of 5 listing pages before one failed, so the events on the rest are not " +
        "read this run.",
    );
  });

  it("nlb: the second page of three of this month fails, and next month is still read", async () => {
    const run = await visit(
      scrapeNLB,
      nlbSite(
        { Total: 60, hasNextPage: true },
        {
          "2026-12-01 20": BAD_ANSWERS["HTTP 500"],
          "2027-01-01 20": (url) => page({ Total: 60, Results: [], hasNextPage: false }, url),
        },
      ),
    );

    expect(run.rows.map((r) => r.source_id)).toEqual(["2026-12-01 0", "2027-01-01 0"]);
    const { text } = await digestOf(run);
    expect(text).toContain(
      "nlb: read 1 of 3 listing pages of 2026-12 before one failed, so the events on the rest " +
        "are not read this run.",
    );
    expect(text).not.toContain("listing pages of 2027-01");
  });

  it.each<[string, Answer, string]>([
    ["HTTP 500", BAD_ANSWERS["HTTP 500"], "HTTP 500"],
    ["no answer", BAD_ANSWERS["no answer in time"], "aborted due to timeout"],
    [
      "an error in the answer",
      (url) => page({ errors: [{ message: "Internal server error" }] }, url),
      "Internal server error",
    ],
  ])("meetup: the third page fails with %s, and what was read is kept", async (_no, no, says) => {
    const run = await visit(scrapeMeetup, meetupSite({ 3: no }));

    expect(run.rows.map((r) => r.source_id)).toEqual(["1", "2"]);
    expect(meetupEventPages(run)).toBe(2);
    const { subject, text } = await digestOf(run);
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain(says);
    expect(text).toContain(
      "meetup: read 2 listing pages before one failed, and the site does not say how many there " +
        "are, so the events on the rest are not read this run.",
    );
  });

  it("onepa: an empty page before the last one is a gap, not the end", async () => {
    const run = await visit(
      scrapeOnePA,
      onepaSite(
        { Meta: { TotalPages: 5 } },
        { 3: (url) => page({ Meta: { TotalPages: 5 }, Items: [] }, url) },
      ),
    );

    expect(onepaPages(run)).toBe(3);
    const { subject, text } = await digestOf(run);
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("page 3 of 5 came back empty, before the listing's last page");
  });

  it("says nothing of its own when the first page fails: nothing says what is missing", async () => {
    const run = await visit(scrapeOnePA, onepaSite({}, { 1: BAD_ANSWERS["HTTP 500"] }));
    expect(run.failures).toHaveLength(1);
    expect(run.warnings).toEqual([]);
  });
});

describe("a long walk waits between two pages", () => {
  it.each<[string, () => Promise<unknown>, Answer, number]>([
    ["onepa", scrapeOnePA, onepaSite({ Meta: { TotalPages: 3 } }), 2],
    ["nparks", scrapeNParks, nparksSite(nparksCard(1) + nparksPager(3)), 2],
    ["nlb", scrapeNLB, nlbTwoPages, 2],
    ["luma, for its event pages", scrapeLuma, lumaSite(3), 2],
    // Two between the three pages of the listing, two between the three event pages.
    ["meetup, for both", scrapeMeetup, meetupSite({}, { pages: 3 }), 4],
  ])("%s", async (_name, scrape, site, pauses) => {
    vi.stubEnv("SCRAPER_PAGE_PAUSE_MS", "40");
    const start = performance.now();
    await visit(scrape, site);
    vi.stubEnv("SCRAPER_PAGE_PAUSE_MS", "0");
    // A timer may fire up to a millisecond early.
    expect(performance.now() - start).toBeGreaterThanOrEqual(pauses * 39);
  });
});

// It refused the 98th page of a run that asked for more than one a second (2026-12-25, #835).
it("luma has a second and a half between two event pages", async () => {
  vi.stubEnv("SCRAPER_PAGE_PAUSE_MS", undefined);
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
    vi.stubEnv("SCRAPER_PAGE_PAUSE_MS", "0");
  });
  const asked: string[] = [];
  const rows = ["a", "b"].map((id) => ({ source_url: `https://luma.com/${id}`, start_time: "" }));
  const reading = enrichFromDetailJsonLd(rows as ScraperEvent[], async (url) => {
    asked.push(String(url));
    return new Response("<html></html>");
  });

  await vi.advanceTimersByTimeAsync(1_499);
  expect(asked).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(asked).toHaveLength(2);

  await reading;
});

describe("the walk ends at the last page that the listing names", () => {
  it("onepa", async () => {
    const run = await visit(scrapeOnePA, onepaSite({ Meta: { TotalPages: 2 } }));
    expect(onepaPages(run)).toBe(2);
    expect(run.warnings).toEqual([]);
  });

  it("nparks, whatever the site answers past it", async () => {
    const run = await visit(scrapeNParks, nparksSite(nparksCard(1) + nparksPager(2)));
    expect(run.asked.filter((a) => a.endsWith(NPARKS_LIST))).toHaveLength(2);
    expect(run.warnings).toEqual([]);
  });
});

// The owner of the free database plan chose it (#805 review).
describe("onepa's limit of 20 pages", () => {
  it("is in the digest every day, and does not escalate the subject", async () => {
    const run = await visit(scrapeOnePA, onepaSite({ Meta: { TotalPages: 39 } }));

    expect(onepaPages(run)).toBe(20);
    const { subject, text } = await digestOf(run);
    expect(subject).not.toContain("ACTION REQUIRED");
    const line =
      "onepa: read 20 of 39 listing pages, by choice: the rest closes for registration later " +
      "and comes into reach by itself";
    expect(text).toContain(line);
    expect(text.slice(text.indexOf("Listing truncated"))).toContain(line);
  });

  // It is right only while what closes later stands on the later pages.
  describe("needs the order of TicketEndDate", () => {
    /** 39 pages of two events, each event as `ofPage` gives it. */
    const inOrderOf = (ofPage: (page: number, n: number) => { ID: string; closes?: string }) =>
      siteWith({
        [ONEPA]: { access_token: "t" },
        [onepaList]: (url) => {
          const Items = [1, 2].map((n) => {
            const { ID, closes } = ofPage(Number(url.split("page=")[1]), n);
            return { ...onepaItem, ID, xp: { ...onepaItem.xp, TicketEndDate: closes } };
          });
          return page({ Meta: { TotalPages: 39 }, Items }, url);
        },
      });
    const january = (n: number) => `2027-01-${String(n).padStart(2, "0")}T12:00:00+00:00`;

    it.each<[string, Answer, string]>([
      [
        "it runs backwards",
        inOrderOf((p, n) => ({ ID: `${p}-${n}`, closes: january(30 - p) })),
        `"Durian Tour" on page 2 closes on ${january(28)}, before the one in front of it, ` +
          `${january(29)}`,
      ],
      [
        "the field is gone",
        inOrderOf((p, n) => ({ ID: `${p}-${n}` })),
        '"Durian Tour" on page 1 has no date in TicketEndDate',
      ],
      [
        "every page is the first one",
        inOrderOf((_, n) => ({ ID: `${n}`, closes: january(5) })),
        "page 2 has only events of the pages before it",
      ],
    ])("%s: the limit is a budget cap, and escalates", async (_name, site, seen) => {
      const { subject, text } = await digestOf(await visit(scrapeOnePA, site));
      expect(subject).toContain("ACTION REQUIRED");
      expect(text).toContain(
        "read 20 of 39 listing pages, so the events on the rest are not read this run. They may " +
          `never come into reach: ${seen}`,
      );
      expect(text).not.toContain("by choice");
    });

    it("takes no event for a break that a later page only repeats", async () => {
      // Two events came in while the run was between two pages, so page 2 starts with page 1.
      const site = inOrderOf((p, n) =>
        p === 2 && n === 1
          ? { ID: "1-1", closes: january(1) }
          : { ID: `${p}-${n}`, closes: january(p + n) },
      );
      const { subject, text } = await digestOf(await visit(scrapeOnePA, site));
      expect(subject).not.toContain("ACTION REQUIRED");
      expect(text).toContain("onepa: read 20 of 39 listing pages, by choice");
    });
  });

  it("does not cover a TotalPages that is too small", async () => {
    const last: Answer = (url) =>
      page({ Meta: { TotalPages: 2 }, Items: [{ ...onepaItem, ID: "last" }] }, url);
    const run = await visit(scrapeOnePA, onepaSite({ Meta: { TotalPages: 2 } }, { 3: last }, 48));

    expect(onepaPages(run)).toBe(3);
    expect(run.rows).toHaveLength(97);
    const { subject, text } = await digestOf(run);
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("page 3 still has events, and the listing says that it has 2 pages");
  });

  it("says nothing of a listing whose last page is full", async () => {
    const end: Answer = (url) => page({ Meta: { TotalPages: 2 }, Items: [] }, url);
    const run = await visit(scrapeOnePA, onepaSite({ Meta: { TotalPages: 2 } }, { 3: end }, 48));

    expect(run.rows).toHaveLength(96);
    expect(run.warnings).toEqual([]);
  });
});

describe("a limit we chose is in the digest every day, and does not escalate the subject", () => {
  const eventbriteSite = (pagination: object) => {
    let n = 0;
    return siteWith({
      [`${EVENTBRITE}/destination/search/`]: (url) => {
        const event = { ...eventbriteEvent(1), id: `${++n}`, is_free: true, image_id: undefined };
        const events = { results: [event], pagination: { continuation: "more", ...pagination } };
        return page({ events }, url);
      },
    });
  };

  it.each<[string, () => Promise<unknown>, Answer, string[]]>([
    [
      "meetup",
      scrapeMeetup,
      meetupSite(),
      ["meetup: read 5 of about 29 listing pages, by choice: two in three events on the rest are "],
    ],
    [
      "eventbrite",
      scrapeEventbrite,
      eventbriteSite({ object_count: 1728, page_size: 50 }),
      ["place", "keyword"].map(
        (s) => `eventbrite: read 5 of 35 listing pages of the ${s} search, `,
      ),
    ],
    [
      "eventbrite, without its count",
      scrapeEventbrite,
      eventbriteSite({}),
      ["place", "keyword"].map(
        (s) =>
          `eventbrite: read 5 listing pages of the ${s} search, and the site does not say how ` +
          "many there are, by choice: ",
      ),
    ],
  ])("%s", async (_name, scrape, site, lines) => {
    const { subject, text } = await digestOf(await visit(scrape, site));
    expect(subject).not.toContain("ACTION REQUIRED");
    for (const line of lines) expect(text.slice(text.indexOf("Listing truncated"))).toContain(line);
    // The key is in the address of every request.
    expect(text).not.toContain("eb_test_key");
  });
});

describe("a listing read by cursor that leads nowhere, although it says that it goes on", () => {
  interface Leaf {
    ids: number[];
    cursor?: string;
  }
  /** Each request gets the next one of `leaves`, and the last one again and again. */
  const inTurn = (leaves: Leaf[], write: (leaf: Leaf) => object): Answer => {
    let asked = 0;
    return (url) => page(write(leaves[Math.min(asked++, leaves.length - 1)]), url);
  };
  const [{ node }] = meetupList.data.recommendedEvents.edges;
  const SITES: Record<string, (leaves: Leaf[]) => [() => Promise<unknown>, Answer, string]> = {
    meetup: (leaves) => [
      scrapeMeetup,
      siteWith({
        [MEETUP_API]: inTurn(leaves, ({ ids, cursor = null }) => ({
          data: {
            recommendedEvents: {
              pageInfo: { hasNextPage: true, endCursor: cursor },
              edges: ids.map((id) => ({
                node: { ...node, id: `${id}`, eventType: "PHYSICAL", venue: { country: "sg" } },
              })),
            },
          },
        })),
      }),
      "listing pages, and the site does not say how many there are, so",
    ],
    eventbrite: (leaves) => {
      const placeSearch = inTurn(leaves, ({ ids, cursor }) => ({
        events: {
          results: ids.map((n) => ({ ...eventbriteEvent(n), is_free: true, image_id: undefined })),
          pagination: { page_size: 50, object_count: 1728, continuation: cursor },
        },
      }));
      return [
        scrapeEventbrite,
        siteWith({
          [`${EVENTBRITE}/destination/search/`]: (url, limit, sent) =>
            sent?.includes('"places"')
              ? placeSearch(url, limit, sent)
              : page({ events: { results: [], pagination: { object_count: 0 } } }, url),
        }),
        "of 35 listing pages of the place search, so",
      ];
    },
  };
  /** What the site gives, how many pages are read, what is wrong with the last one, the events. */
  const BREAKS: [string, Leaf[], number, string, string[]][] = [
    [
      "every page is the first one",
      [{ ids: [1, 2], cursor: "a" }],
      2,
      "page 2 has only events of the pages before it",
      ["1", "2"],
    ],
    [
      "a page gives the cursor to itself",
      [
        { ids: [1], cursor: "a" },
        { ids: [2], cursor: "a" },
      ],
      3,
      "page 3 has only events of the pages before it",
      ["1", "2"],
    ],
    [
      "a page gives no cursor",
      [{ ids: [1], cursor: "a" }, { ids: [1, 2] }],
      2,
      "page 2 gives no cursor to the next page",
      ["1", "2"],
    ],
    [
      "a page is empty",
      [
        { ids: [1], cursor: "a" },
        { ids: [], cursor: "b" },
      ],
      2,
      "page 2 is empty",
      ["1"],
    ],
  ];

  describe.each(Object.entries(SITES))("%s", (name, siteOf) => {
    it.each(BREAKS)("%s", async (_name, leaves, read, seen, ids) => {
      const [scrape, site, far] = siteOf(leaves);
      const run = await visit(scrape, site);

      // eventbrite asks for its other search as well.
      expect(run.asked).toHaveLength(name === "eventbrite" ? read + 1 : read);
      expect([...new Set(run.rows.map((r) => r.source_id))]).toEqual(ids);
      const { subject, text } = await digestOf(run);
      expect(subject).toContain("ACTION REQUIRED");
      expect(text).toContain(
        `${seen}, and the listing goes on: read ${read} ${far} the events on the rest`,
      );
      expect(text).not.toContain("by choice");
    });
  });

  it("some events that a page repeats are no break, nor is one cursor for the whole walk", async () => {
    const leaves = numbers(5).map((n) => ({ ids: [n, n + 1], cursor: "scroll" }));
    const [scrape, site] = SITES.meetup(leaves);
    const { subject, text } = await digestOf(await visit(scrape, site));
    expect(subject).not.toContain("ACTION REQUIRED");
    expect(text).toContain("meetup: read 5 of about 29 listing pages, by choice");
  });
});

describe("our own cap ends the walk of a listing that does not say how long it is", () => {
  const noTotal = (pages: string) =>
    `${pages}, and the site does not say how many there are, so the events on the rest are not ` +
    "read this run";

  it.each<[string, () => Promise<unknown>, Answer, string[]]>([
    ["onepa", scrapeOnePA, onepaSite({}), [noTotal("read 20 listing pages")]],
    [
      "onepa, with full pages past the last one that it names",
      scrapeOnePA,
      onepaSite({ Meta: { TotalPages: 10 } }, {}, 48),
      [noTotal("read 20 listing pages")],
    ],
    ["nparks", scrapeNParks, nparksSite(nparksCard(1)), [noTotal("read 30 listing pages")]],
    [
      "nlb",
      scrapeNLB,
      nlbSite({ hasNextPage: true }),
      ["2026-12", "2027-01"].map((month) => noTotal(`read 40 listing pages of ${month}`)),
    ],
    [
      "nlb, with a total that its own hasNextPage denies",
      scrapeNLB,
      nlbSite({ Total: 20, hasNextPage: true }),
      ["2026-12", "2027-01"].map((month) => noTotal(`read 40 listing pages of ${month}`)),
    ],
  ])("%s", async (_name, scrape, site, details) => {
    const { warnings } = await visit(scrape, site);
    const capped = warnings.filter((w) => w.truncation === "budget");
    expect(capped.map((w) => w.detail)).toEqual(details);
  });
});

describe.each(["HTTP 429", "HTTP 403"])(
  "%s on a page of the listing ends the run's requests",
  (no) => {
    it("nparks: no event page is asked for", async () => {
      let pages = 0;
      const list: Answer = (url, limit) =>
        ++pages === 3
          ? BAD_ANSWERS[no](url, limit)
          : page(nparksCard(pages) + nparksPager(17), url);
      const run = await visit(scrapeNParks, nparksSite(list));

      expect(run.asked).toHaveLength(3);
      expect(run.rows).toHaveLength(2);
      const { subject, text } = await digestOf(run);
      expect(subject).toContain("ACTION REQUIRED");
      expect(text).toContain(
        "nparks: the site refused a listing page, so none of the 2 event pages was asked for and " +
          "their prices are not checked this run.",
      );
    });

    it("luma: no other category and no event page is asked for", async () => {
      let categories = 0;
      const category: Answer = (url, limit) =>
        ++categories === 4
          ? BAD_ANSWERS[no](url, limit)
          : page(nextData({ initialEvents: [lumaEntry(categories)] }), url);
      const run = await visit(
        scrapeLuma,
        siteWith({
          [`${LUMA}/singapore`]: nextData({ initialData: { data: { events: [lumaEntry(9)] } } }),
          [`${LUMA}/discover/singapore/`]: category,
        }),
      );

      expect(run.asked).toHaveLength(5);
      expect(run.rows).toHaveLength(4);
      const { subject, text } = await digestOf(run);
      expect(subject).toContain("ACTION REQUIRED");
      expect(text).toContain(
        "luma: the site refused category page 4 of 12, so that one and the later ones are not read, " +
          "and no start time and no fee is checked this run.",
      );
    });

    it("meetup: no event page is asked for", async () => {
      const run = await visit(scrapeMeetup, meetupSite({ 3: BAD_ANSWERS[no] }));

      expect(run.asked).toHaveLength(3);
      expect(run.rows).toHaveLength(2);
      const { subject, text } = await digestOf(run);
      expect(subject).toContain("ACTION REQUIRED");
      expect(text).toContain(
        "meetup: the site refused a listing page, so none of the 2 event pages was asked for and " +
          "their timezones and countries are not checked this run.",
      );
    });

    it("nlb: next month is not asked for", async () => {
      const site = nlbSite({ Total: 60, hasNextPage: true }, { "2026-12-01 20": BAD_ANSWERS[no] });
      const run = await visit(scrapeNLB, site);

      expect(run.asked).toHaveLength(2);
      expect(run.rows).toHaveLength(1);
      const { subject, text } = await digestOf(run);
      expect(subject).toContain("ACTION REQUIRED");
      expect(text).toContain("nlb: read 1 of 3 listing pages of 2026-12 before one failed");
      expect(text).toContain(
        "nlb: the site refused a page of 2026-12, so 2027-01 is not read this run.",
      );
    });
  },
);

describe("luma: event pages that get no answer, each waited for until its time limit", () => {
  const silent = BAD_ANSWERS["no answer in time"];
  const eventPages = ({ asked }: Visit) => asked.filter((a) => a.includes(`${LUMA}/meetup-`));

  it("five in a row end the reading", async () => {
    const answers = Object.fromEntries(numbers(19).map((n) => [n, n < 4 ? undefined : silent]));
    const run = await visit(scrapeLuma, lumaSite(19, answers as Record<number, Answer>));

    expect(eventPages(run)).toHaveLength(8);
    expect(run.rows).toHaveLength(19);
    const { subject, text } = await digestOf(run);
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain(
      "luma: read 3 of 19 event pages before 5 in a row got no answer, so the start times and " +
        "the fees of the rest are not checked this run.",
    );
  });

  it("four in a row do not", async () => {
    const answers = Object.fromEntries([3, 4, 5, 6, 8, 9, 10, 11].map((n) => [n, silent]));
    const run = await visit(scrapeLuma, lumaSite(19, answers));

    expect(eventPages(run)).toHaveLength(19);
    expect(run.warnings).toEqual([]);
  });

  it("an HTTP error is an answer", async () => {
    const answers = Object.fromEntries([3, 4, 5, 6, 8, 9, 10, 11].map((n) => [n, silent]));
    const run = await visit(scrapeLuma, lumaSite(19, { ...answers, 7: BAD_ANSWERS["HTTP 500"] }));

    expect(eventPages(run)).toHaveLength(19);
    expect(run.warnings).toEqual([]);
  });

  it("meetup has no such limit, and asks for all of its 20", async () => {
    const eventAnswers = Object.fromEntries(numbers(20).map((n) => [n, silent]));
    const run = await visit(scrapeMeetup, meetupSite({}, { events: 20, pages: 1, eventAnswers }));

    expect(meetupEventPages(run)).toBe(20);
    expect(run.warnings).toEqual([]);
  });
});

describe("a refused event page ends the reading of event pages", () => {
  it.each(["HTTP 429", "HTTP 403"])("luma: %s on the fourth of ten", async (refusal) => {
    const run = await visit(scrapeLuma, lumaSite(10, { 4: BAD_ANSWERS[refusal] }));

    expect(run.asked.filter((a) => a.includes(`${LUMA}/meetup-`))).toHaveLength(4);
    expect(run.rows).toHaveLength(10);
    const { subject, text } = await digestOf(run);
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain(
      "luma: read 3 of 10 event pages before the site refused one, so the start times and the " +
        "fees of the rest are not checked this run.",
    );
  });

  it.each(["HTTP 429", "HTTP 403"])("meetup: %s on the 19th of 20", async (refusal) => {
    const site = meetupSite(
      {},
      { events: 20, pages: 1, eventAnswers: { 19: BAD_ANSWERS[refusal] } },
    );
    const run = await visit(scrapeMeetup, site);

    expect(meetupEventPages(run)).toBe(19);
    expect(run.rows).toHaveLength(20);
    const { subject, text } = await digestOf(run);
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain(
      "meetup: read 18 of 20 event pages before the site refused one, so the timezones and the " +
        "countries of the rest are not checked this run.",
    );
  });

  it("luma: a refusal late in a long list is not taken for a stray failure", async () => {
    const run = await visit(scrapeLuma, lumaSite(19, { 19: BAD_ANSWERS["HTTP 429"] }));
    const { subject } = await digestOf(run);
    expect(subject).toContain("ACTION REQUIRED");
  });

  it("luma: a page that fails for its own reason does not end it", async () => {
    const run = await visit(scrapeLuma, lumaSite(12, { 4: BAD_ANSWERS["HTTP 500"] }));
    expect(run.asked.filter((a) => a.includes(`${LUMA}/meetup-`))).toHaveLength(12);
    expect(run.warnings).toEqual([]);
  });

  it("nparks: 429 on every page, with 31 to read five at a time", async () => {
    const run = await visit(
      scrapeNParks,
      nparksSite(numbers(31).map(nparksCard).join("") + nparksPager(1), BAD_ANSWERS["HTTP 429"]),
    );

    expect(run.asked.filter((a) => a.includes("/event-detail/"))).toHaveLength(5);
    expect(run.rows).toHaveLength(31);
    const { subject, text } = await digestOf(run);
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain(
      "nparks: read 0 of 31 event pages before the site refused one, so the prices of the rest " +
        "are not checked this run.",
    );
  });
});
