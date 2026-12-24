import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A run that stops before the last page: at a page that failed, or at our own cap when the
 * site does not say how many pages there are. The digest says how far it read. A site that
 * refuses us is not asked again: National Gallery answered 253 of 262 requests with a 429 on
 * 2026-12-24, because a refusal did not stop the crawl. A run that reads all of a listing is
 * long, so it waits between two pages. The caps are in `budget-caps.test.ts`.
 */
const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import { scrapeLuma } from "../../src/sources/luma.js";
import { scrapeNLB } from "../../src/sources/nlb.js";
import { scrapeNParks } from "../../src/sources/nparks.js";
import { scrapeOnePA } from "../../src/sources/onepa.js";
import {
  LUMA,
  NLB_API,
  NPARKS,
  ONEPA,
  lumaEntry,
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

/** onepa's listing of one event a page. `meta` is what a page says of the whole. */
const onepaSite = (meta: object, answers: Record<number, Answer> = {}) =>
  siteWith({
    [ONEPA]: { access_token: "t" },
    [onepaList]: (url, limit) => {
      const n = Number(url.split("page=")[1]);
      if (answers[n]) return answers[n](url, limit);
      return page({ ...meta, Items: [{ ...onepaItem, ID: `pa-${n}` }] }, url);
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
      return answers[n] ? answers[n](url, limit) : page("<html></html>", url);
    },
  });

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
  ])("%s", async (_name, scrape, site, pauses) => {
    vi.stubEnv("SCRAPER_PAGE_PAUSE_MS", "40");
    const start = performance.now();
    await visit(scrape, site);
    vi.stubEnv("SCRAPER_PAGE_PAUSE_MS", "0");
    // A timer may fire up to a millisecond early.
    expect(performance.now() - start).toBeGreaterThanOrEqual(pauses * 39);
  });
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

describe("our own cap ends the walk of a listing that does not say how long it is", () => {
  const noTotal = (pages: string) =>
    `${pages}, and the site does not say how many there are, so the events on the rest are not ` +
    "read this run";

  it.each<[string, () => Promise<unknown>, Answer, string[]]>([
    ["onepa", scrapeOnePA, onepaSite({}), [noTotal("read 60 listing pages")]],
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

describe("a refused event page ends the reading of event pages", () => {
  it.each(["HTTP 429", "HTTP 403"])("luma: %s on the fourth of ten", async (refusal) => {
    const run = await visit(scrapeLuma, lumaSite(10, { 4: BAD_ANSWERS[refusal] }));

    expect(run.asked.filter((a) => a.includes(`${LUMA}/meetup-`))).toHaveLength(4);
    expect(run.rows).toHaveLength(10);
    const { subject, text } = await digestOf(run);
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain(
      "luma: read 3 of 10 event pages before the site refused one, so the start times of the " +
        "rest are not checked this run.",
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
