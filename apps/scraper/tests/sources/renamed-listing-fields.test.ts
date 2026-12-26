/**
 * A site renames a field of its listing (#710). The page still answers 200 with a list
 * in it, so no fetch fails and no list is missing. The events were dropped without a word,
 * or written as starting at the moment of the run.
 *
 * The listings are the recorded ones with one key renamed. gbtb and the sentosa API have
 * no recorded answer, so theirs are the small ones of `source-pages.ts`. The event pages
 * of sentosa, read before its listings, are in `sentosa-event-pages.test.ts`.
 */
import { describe, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "");
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase();
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
vi.mock("../../src/lib/store/upsert.js", () => import("../helpers/upsert-capture.js"));

import { structureWarningSignal } from "../../src/lib/health/health-history.js";
import type { StructureWarning } from "../../src/lib/health/structure-warnings.js";
import { scrapeGBTB } from "../../src/sources/gardens-by-the-bay.js";
import { scrapeNLB } from "../../src/sources/nlb.js";
import { scrapeOnePA } from "../../src/sources/onepa.js";
import { scrapeSentosa } from "../../src/sources/sentosa.js";
import { replayRecording } from "../helpers/recorded-pages.js";
import {
  GBTB,
  gbtbItem,
  numbers,
  SENTOSA_API,
  SENTOSA_PAGE,
  SENTOSA_SITEMAP,
  sentosaEvent,
  sentosaRefuses,
  siteWith,
} from "../helpers/source-pages.js";
import { BAD_ANSWERS, visit as visitSite } from "../helpers/stub-site.js";
import { renderHealthDigest } from "../lib/render-digest.js";

type Edit = (body: string) => string;

/** The two sentosa listings are read when the sitemap gives no event page. */
const RECORDED = {
  nlb: { recording: "nlb", scrape: scrapeNLB },
  onepa: { recording: "onepa", scrape: scrapeOnePA },
  sentosa: { recording: "sentosa-fallback", scrape: scrapeSentosa },
};
type Recorded = keyof typeof RECORDED;

/** Without what every run on sentosa's fallback says: no sitemap, no abandoned-row check. */
const ofListing = (warnings: StructureWarning[]) =>
  warnings.filter((w) => w.url !== SENTOSA_SITEMAP && !w.skippedCheck);

/** What the digest gets, less the shortfall that every sentosa run reports (#97). */
const replay = async (source: Recorded, edit?: Edit) => {
  const { recording, scrape } = RECORDED[source];
  const run = await replayRecording(recording, scrape, edit);
  const warnings = ofListing(run.structureWarnings as StructureWarning[]);
  return {
    ...run,
    warnings: warnings.filter((w) => !w.truncation),
    truncations: warnings.filter((w) => w.truncation),
  };
};

const visit = async (...args: Parameters<typeof visitSite>) => {
  const run = await visitSite(...args);
  return { ...run, warnings: ofListing(run.warnings) };
};

const everywhere =
  (key: string, to = `new${key}`): Edit =>
  (body) =>
    body.replaceAll(`"${key}":`, `"${to}":`);
const onceAPage =
  (key: string): Edit =>
  (body) =>
    body.replace(`"${key}":`, `"new${key}":`);

/** An event is written without its end, and not without its id, title or start. */
const outcome = (field: string) =>
  field === "endDate" ? "wrote no endDate for them" : "did not write them";
const renamed = (counted: string, field: string) =>
  `${counted} listed events have no usable ${field}, more than half, so the field was ` +
  `probably renamed and this run ${outcome(field)}`;
/** The field is there, and its text cannot be read (#736). */
const reshaped = (counted: string, field: string) =>
  `${counted} listed events have no usable ${field}, more than half, so its format has ` +
  `probably changed and this run ${outcome(field)}`;
const left = (counted: string, field: string) =>
  `${counted} listed events have no usable ${field}, so this run ${outcome(field)}`;

const sentosaPage = (events: object[]) => {
  const listing = {
    componentName: "EventListing",
    fields: { eventsResults: { events, resultCount: events.length } },
  };
  const state = { sitecore: { route: { placeholders: { "jss-main": [listing] } } } };
  return `<script id="__JSS_STATE__">${JSON.stringify(state)}</script>`;
};

const NLB_LIST = "Results";
const ONEPA_LIST = "Items";
const PAGE_LIST = "__JSS_STATE__ EventListing eventsResults.events";
const API_LIST = "eventlisting API data.events";

describe("a field renamed on every event of a recorded listing", () => {
  it.each<[Recorded, string, string, string, string]>([
    ["nlb", NLB_LIST, "eventId", "eventId", "8 of 8"],
    ["nlb", NLB_LIST, "title", "title", "8 of 8"],
    ["nlb", NLB_LIST, "eventDate.startDateTime", "startDateTime", "8 of 8"],
    ["nlb", NLB_LIST, "eventDate.startDateTime", "eventDate", "8 of 8"],
    ["onepa", ONEPA_LIST, "ID", "ID", "12 of 12"],
    ["onepa", ONEPA_LIST, "Name", "Name", "12 of 12"],
    ["onepa", ONEPA_LIST, "xp.StartDate", "StartDate", "12 of 12"],
    ["sentosa", PAGE_LIST, "id", "id", "9 of 9"],
    ["sentosa", PAGE_LIST, "eventName", "eventName", "9 of 9"],
    ["sentosa", PAGE_LIST, "startDate", "startDate", "9 of 9"],
  ])("%s %s: %s is gone when %s is renamed", async (source, list, field, key, counted) => {
    const run = await replay(source, everywhere(key));

    expect(run.events).toEqual([]);
    expect(run.warnings).toEqual([
      {
        source,
        selector: `${list} ${field}`,
        detail: renamed(counted, field),
        url: expect.stringMatching(/^https:/),
        // The name it has now.
        sample: expect.stringMatching(new RegExp(`^fields: .*new${key}`)),
        count: 1,
      },
    ]);
  });

  it("escalates the digest and names the field, and the days count on when the number moves", async () => {
    const { warnings } = await replay("nlb", everywhere("startDateTime"));

    const { subject, text } = await renderHealthDigest({ structureWarnings: warnings });
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("no usable eventDate.startDateTime");
    expect(text).toContain("newstartDateTime");
    const [today] = warnings;
    const tomorrow = { ...today, detail: today.detail.replaceAll("8", "143") };
    expect(structureWarningSignal(tomorrow).key).toBe(structureWarningSignal(today).key);
  });
});

/** One event without a date is no renamed field, and is not written either. */
describe("a field missing on a few events of a recorded listing", () => {
  it.each<[Recorded, string, string, string, string]>([
    ["nlb", NLB_LIST, "eventDate.startDateTime", "startDateTime", "2 of 8"],
    // Half is not yet a renamed field.
    ["onepa", ONEPA_LIST, "xp.StartDate", "StartDate", "6 of 12"],
    ["sentosa", PAGE_LIST, "startDate", "startDate", "1 of 9"],
  ])("%s %s: %s", async (source, list, field, key, counted) => {
    const usual = await replay(source);
    const run = await replay(source, onceAPage(key));

    const written = new Set(run.events.map((e) => e.source_id));
    const missing = usual.events.filter((e) => !written.has(e.source_id)).map((e) => e.title);
    expect(missing).toHaveLength(Number.parseInt(counted));
    expect(run.events).toEqual(usual.events.filter((e) => written.has(e.source_id)));
    expect(run.warnings).toEqual([
      {
        source,
        selector: `${list} ${field}`,
        detail: left(counted, field),
        url: expect.stringMatching(/^https:/),
        sample: expect.any(String),
        kind: "unwritten",
        count: 1,
      },
    ]);
    // The first four by name.
    const named = run.warnings[0].sample!.split("; ");
    expect(named).toHaveLength(Math.min(missing.length, 4));
    expect(missing).toEqual(expect.arrayContaining(named));
  });
});

describe("nlb, when hasNextPage is renamed", () => {
  it.each<[string, Edit]>([
    ["alone", everywhere("hasNextPage")],
    ["with Total", (body) => everywhere("Total")(everywhere("hasNextPage")(body))],
  ])("%s: says that it cannot tell how many pages a month has", async (_what, edit) => {
    const run = await replay("nlb", edit);

    expect(run.events).toHaveLength(8);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "nlb",
        selector: "hasNextPage",
        detail:
          "a page has no usable hasNextPage, so the run cannot tell whether the month has " +
          "more and stopped there",
        count: 2,
      }),
    ]);
    expect(run.warnings[0].kind).toBeUndefined();
  });
});

describe("the sentosa fallback page, when it is built another way", () => {
  it.each<[string, Edit, string, string]>([
    [
      "the state script",
      (html) => html.replace('id="__JSS_STATE__"', 'id="__STATE__"'),
      "__JSS_STATE__",
      "the fallback page answered 200 without its __JSS_STATE__ script",
    ],
    [
      "the state",
      (html) => html.replace('{"sitecore"', '{sitecore"'),
      "__JSS_STATE__",
      "the fallback page's __JSS_STATE__ is not JSON",
    ],
    [
      "the listing component",
      (html) => html.replace('"componentName":"EventListing"', '"componentName":"EventList"'),
      "__JSS_STATE__ EventListing",
      "the fallback page has no EventListing component",
    ],
    [
      "the list",
      everywhere("events"),
      PAGE_LIST,
      "the fallback page's EventListing has no eventsResults.events list",
    ],
    [
      "the object around the list",
      everywhere("eventsResults"),
      PAGE_LIST,
      "the fallback page's EventListing has no eventsResults.events list",
    ],
  ])("names %s once, and no shortfall", async (_what, edit, selector, detail) => {
    const run = await replay("sentosa", edit);

    expect(run.events).toEqual([]);
    expect(run.truncations).toEqual([]);
    expect(run.warnings).toEqual([
      expect.objectContaining({ source: "sentosa", selector, detail, count: 1 }),
    ]);
    expect(run.warnings[0].kind).toBeUndefined();
  });

  it("says nothing of a missing list when the page counts no events", async () => {
    const run = await replay("sentosa", (html) =>
      everywhere("events")(html.replace('"resultCount":49', '"resultCount":0')),
    );

    expect([...run.events, ...run.truncations, ...run.warnings]).toEqual([]);
  });

  it("says so when the parser throws", async () => {
    const run = await replay("sentosa", (html) =>
      html.replace('"eventName":', '"eventName":7,"was":'),
    );

    expect(run.events).toEqual([]);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "sentosa",
        selector: "__JSS_STATE__ EventListing",
        detail: "the fallback page threw while it was parsed",
      }),
    ]);
  });
});

/** The page that answers while the API refuses us. `jssStart` and `jssEnd` read its dates. */
describe("a date of the sentosa fallback page that cannot be read (#736)", () => {
  const TITLE = "Desperados Shooting Game Challenge";
  const START = '"startDate":"2026-10-16T16:00:00Z"';
  const END = '"endDate":"2026-12-31T13:00:00Z"';

  it.each([
    ['"TBC"', "TBC"],
    ['["TBC"]', "TBC"],
    ['"0001-01-01T00:00:00"', "0001-01-01T00:00:00"],
  ])("startDate %s: names the event with it, and does not write it", async (json, text) => {
    const usual = await replay("sentosa");
    const run = await replay("sentosa", (html) => html.replace(START, `"startDate":${json}`));

    expect(run.events).toHaveLength(8);
    expect(run.events).toEqual(usual.events.filter((e) => e.title !== TITLE));
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "sentosa",
        selector: `${PAGE_LIST} startDate`,
        detail: left("1 of 9", "startDate"),
        sample: `${TITLE} ("${text}")`,
        kind: "unwritten",
      }),
    ]);
  });

  it("endDate: names the event with it, and writes it without an end", async () => {
    const usual = await replay("sentosa");
    const run = await replay("sentosa", (html) => html.replace(END, '"endDate":["31 Dec 2026"]'));

    expect(run.events).toEqual(
      usual.events.map((e) => (e.title === TITLE ? { ...e, end_time: null } : e)),
    );
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "sentosa",
        selector: `${PAGE_LIST} endDate`,
        detail: left("1 of 9", "endDate"),
        sample: `${TITLE} ("31 Dec 2026")`,
        kind: "unwritten",
      }),
    ]);
  });

  it("gives the text in the shape with fields too, and does not call the field renamed", async () => {
    const events = numbers(2).map((n) => ({
      id: `page-${n}`,
      fields: {
        eventName: { value: `Beach Party ${n}` },
        startDate: { value: "TBC" },
        endDate: { value: "2027-03-06T00:00:00" },
      },
    }));
    const run = await visit(
      scrapeSentosa,
      siteWith({
        [SENTOSA_SITEMAP]: BAD_ANSWERS["HTTP 500"],
        [SENTOSA_API]: sentosaRefuses,
        [SENTOSA_PAGE]: sentosaPage(events),
      }),
    );

    expect(run.rows).toEqual([]);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        selector: `${PAGE_LIST} startDate`,
        detail: reshaped("2 of 2", "startDate"),
        sample: 'startDate: "TBC"',
      }),
    ]);
  });
});

describe("the sentosa API", () => {
  const events = numbers(4).map((n) => ({
    ...sentosaEvent,
    id: `sen-${n}`,
    eventName: `Beach Party ${n}`,
    startDate: `2027-03-0${n}T00:00:00`,
    endDate: `2027-03-0${n}T00:00:00`,
  }));
  /** Both months answer with these events. The fallback page lists "On the page". */
  const scrape = (edit: Edit = (body) => body, stored: Record<string, unknown>[] = []) => {
    const onPage = { ...events[0], id: "page-1", eventName: "On the page" };
    db.reset({ events: stored });
    return visit(
      scrapeSentosa,
      siteWith({
        [SENTOSA_SITEMAP]: BAD_ANSWERS["HTTP 500"],
        [SENTOSA_API]: JSON.parse(
          edit(JSON.stringify({ success: true, data: { resultCount: events.length, events } })),
        ),
        [SENTOSA_PAGE]: sentosaPage([onPage]),
      }),
    );
  };

  const ALL = events.map((e) => e.id);
  const ALL_BUT_2 = ALL.filter((id) => id !== "sen-2");

  it("writes what it lists", async () => {
    const run = await scrape();

    expect(run.rows.map((r) => r.source_id)).toEqual(ALL);
    expect(run.warnings).toEqual([]);
  });

  it.each([
    ["id", ["page-1"]],
    ["eventName", []],
    ["startDate", []],
    ["endDate", ALL],
  ])("names %s when every event has another name for it", async (field, rows) => {
    const run = await scrape(everywhere(field));

    expect(run.rows.map((r) => r.source_id)).toEqual(rows);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "sentosa",
        selector: `${API_LIST} ${field}`,
        detail: renamed("8 of 8", field),
        url: SENTOSA_API,
      }),
    ]);
    expect(run.warnings[0].kind).toBeUndefined();
  });

  // #736: such an event was written as starting on the day of the run.
  it.each([["TBC"], ["5 Mar 2027"], ["0001-01-01T00:00:00"]])(
    "names the event whose startDate is %s, and does not write it",
    async (text) => {
      const ended = (source_id: string) => ({
        id: source_id,
        source: "sentosa",
        source_id,
        status: "active",
        start_time: "2026-10-31T16:00:00+00:00",
        end_time: "2026-11-30T16:00:00+00:00",
      });
      const stored = [ended("sen-2"), ended("not-listed")];
      const run = await scrape((body) => body.replace(events[1].startDate, text), stored);

      expect(run.rows.map((r) => r.source_id)).toEqual(ALL_BUT_2);
      expect(run.warnings).toEqual([
        expect.objectContaining({
          source: "sentosa",
          selector: `${API_LIST} startDate`,
          detail: left("2 of 8", "startDate"),
          sample: `Beach Party 2 ("${text}"); Beach Party 2 ("${text}")`,
          kind: "unwritten",
        }),
      ]);
      // Still listed, so the sweep of ended rows leaves its row alone.
      expect(db.rows("events").map((r) => [r.id, r.status])).toEqual([
        ["sen-2", "active"],
        ["not-listed", "inactive"],
      ]);
    },
  );

  it.each([
    ["startDate", []],
    ["endDate", ALL],
  ])("says that the format has changed when no %s can be read", async (field, rows) => {
    const day = new RegExp(`("${field}":)"2027-03-0(\\d)T00:00:00"`, "g");
    const run = await scrape((body) => body.replace(day, '$1"$2 Mar 2027"'));

    expect(run.rows.map((r) => r.source_id)).toEqual(rows);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "sentosa",
        selector: `${API_LIST} ${field}`,
        detail: reshaped("8 of 8", field),
        sample: `${field}: "1 Mar 2027"`,
      }),
    ]);
    expect(run.warnings[0].kind).toBeUndefined();
  });

  // Without a word, an event that has begun was gone from the site: its end alone keeps it there.
  it("names the event whose endDate cannot be read, and writes it without an end", async () => {
    const run = await scrape((body) =>
      body.replace(`"endDate":"${events[1].endDate}"`, '"endDate":"31 Dec 2027"'),
    );

    expect(run.rows.map((r) => r.source_id)).toEqual(ALL);
    expect(run.rows.filter((r) => r.end_time === null).map((r) => r.source_id)).toEqual(["sen-2"]);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "sentosa",
        selector: `${API_LIST} endDate`,
        detail: left("2 of 8", "endDate"),
        sample: 'Beach Party 2 ("31 Dec 2027"); Beach Party 2 ("31 Dec 2027")',
        kind: "unwritten",
      }),
    ]);
  });

  // `parseSentosaDate` names such a day itself (#598), with the title.
  it("names a startDate that is not on the calendar once", async () => {
    const run = await scrape((body) => body.replace(events[1].startDate, "2027-02-30T00:00:00"));

    expect(run.rows.map((r) => r.source_id)).toEqual(ALL_BUT_2);
    expect(run.warnings.map((w) => w.detail)).toEqual([
      '"30 Feb 2027" is not on the calendar, so "Beach Party 2" was not written',
    ]);
  });
});

describe("gbtb", () => {
  const LISTING = `${GBTB}/_jcr_content`;
  const active = (source_id: string) => ({
    id: source_id,
    source: "gbtb",
    source_id,
    title: source_id,
    status: "active",
    start_time: "2027-03-02T01:00:00+00:00",
    end_time: "2027-03-02T13:00:00+00:00",
    updated_at: "2026-12-23T00:00:00+00:00",
  });
  const scrape = (listing: object) => {
    db.reset({ events: numbers(3).map((n) => active(`flower-show-${n}`)) });
    return visit(scrapeGBTB, siteWith({ [LISTING]: listing, [GBTB]: "<p></p>" }));
  };
  const items = numbers(3).map(gbtbItem);
  const without = (key: string) =>
    items.map((item) => JSON.parse(everywhere(key)(JSON.stringify(item))));

  it.each(["title", "info"])("names %s when every event has another name for it", async (field) => {
    const run = await scrape({ items: without(field), totalPages: 1 });

    expect(run.rows).toEqual([]);
    expect(run.warnings.filter((w) => w.kind !== "unwritten")).toEqual([
      expect.objectContaining({
        source: "gbtb",
        selector: `items ${field}`,
        detail: renamed("3 of 3", field),
        sample: expect.stringContaining(`new${field}`),
      }),
    ]);
  });

  it("leaves out one event without a date text, and does not call its row abandoned", async () => {
    const listed = [items[0], { ...items[1], info: "<span></span>" }, items[2]];
    const run = await scrape({ items: listed, totalPages: 1 });

    expect(run.rows.map((r) => r.source_id)).toEqual(["flower-show-1", "flower-show-3"]);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        selector: "items info",
        detail: left("1 of 3", "info"),
        sample: 'Flower Show 2 ("<span></span>")',
        kind: "unwritten",
      }),
      expect.objectContaining({
        selector: "abandonedRows",
        detail: expect.stringMatching(
          /^1 active rows are still listed, but this run read no start/,
        ),
        kind: "unwritten",
      }),
    ]);
  });

  it("leaves out one event without a title, and does not call its row abandoned", async () => {
    const listed = [items[0], { ...items[1], title: "" }, items[2]];
    const run = await scrape({ items: listed, totalPages: 1 });

    expect(run.rows.map((r) => r.source_id)).toEqual(["flower-show-1", "flower-show-3"]);
    expect(run.warnings.map((w) => [w.selector, w.kind])).toEqual([
      ["items title", "unwritten"],
      ["abandonedRows", "unwritten"],
    ]);
  });

  it("does not call info renamed when it reads searchResults, which has none", async () => {
    const run = await scrape({ searchResults: without("info"), totalPages: 1 });

    expect(run.rows).toEqual([]);
    expect(run.warnings.filter((w) => w.kind !== "unwritten").map((w) => w.selector)).toEqual([
      "items",
    ]);
  });

  it("says so when it reads searchResults because items is gone", async () => {
    const run = await scrape({ searchResults: items, totalPages: 1 });

    expect(run.rows).toHaveLength(3);
    expect(run.warnings).toEqual([
      expect.objectContaining({
        source: "gbtb",
        selector: "items",
        detail: "listing answered 200 without items, so searchResults was read",
      }),
    ]);
  });
});
