import { describe, expect, it } from "vitest";
import {
  classifyRetry,
  countOutcomes,
  dateEvidence,
  parseDayMonYear,
  pricesFrom,
  selectCandidates,
  skippedResult,
  skipReason,
  type MergedRow,
  type PageSignals,
  type RetryCandidate,
  type RetryReason,
  type SourceProbeResult,
} from "../../src/lib/audit/audit-retry.js";

const page = (over: Partial<PageSignals>): PageSignals => ({
  jsonldEvents: [],
  jsonldOffers: [],
  inlineDates: [],
  labelMatches: [],
  dateRanges: [],
  dailyMarkers: false,
  freeAdmissionMarker: false,
  bodyPrices: [],
  bodyText: "",
  ...over,
});
const candidate = (...retry_reasons: RetryReason[]): RetryCandidate => ({
  event_id: "e1",
  title: "Show",
  source: "gbtb",
  source_url: "https://gbtb.test/1",
  retry_reasons,
});
const row = (over: Partial<MergedRow> = {}): MergedRow => ({
  event_id: "e1",
  title: "Show",
  source: "gbtb",
  source_url: "https://gbtb.test/1",
  stored_start: "2027-05-30T11:00:00Z",
  is_recurring: false,
  stored_price_min: null,
  stored_price_max: null,
  stored_is_free: false,
  datetime_issue: "unverifiable",
  occurrence_issue: "not_recurring",
  price_issue: "price_unverifiable",
  ...over,
});

describe("dateEvidence", () => {
  const on = (over: Partial<PageSignals>, day = "2027-05-30") =>
    dateEvidence(page(over), day, "2027-05-01");

  it("reads a JSON-LD start in Singapore time", () => {
    // 1am on the 30th in Singapore, still the 29th in UTC.
    expect(on({ jsonldEvents: [{ startDate: "2027-05-29T17:00:00Z" }] })).toMatch(/startDate/);
    expect(on({ jsonldEvents: [{ startDate: "2027-05-30T17:00:00Z" }] })).toBeNull();
  });

  it("takes a JSON-LD run only when it covers the stored day and today", () => {
    const run = (startDate: string, endDate: string) =>
      on({ jsonldEvents: [{ startDate, endDate }] });
    expect(run("2027-05-01", "2027-05-30")).toMatch(/^JSON-LD range 2027-05-01\.\.2027-05-30 /);
    expect(run("2027-05-02", "2027-06-30")).toBeNull();
    expect(run("2027-01-01", "2027-05-29")).toBeNull();
  });

  it("goes on to the next JSON-LD event, and ignores one without a start", () => {
    expect(
      on({
        jsonldEvents: [
          { startDate: null, subEvent: [{ startDate: "2027-05-30" }] },
          { startDate: "2027-05-10", subEvent: [{ startDate: null }] },
          { startDate: "2027-05-30" },
        ],
      }),
    ).toBe("JSON-LD Event.startDate matches DB SGT");
  });

  it.each([
    ["28 May - 2 Jun 2027", true],
    ["30 May 2027 – 1 June 2027", true],
    ["30 Dec 2026 to 30 May 2027", true],
    ["1 May - 29 May 2027", false],
    ["28 May - 2 Jun 2026", false],
    ["10 Marina - 30 Level 2027", false],
  ])("festival range %s", (range, covers) => {
    expect(on({ dateRanges: [range] })).toBe(covers ? `festival range "${range}" covers DB` : null);
  });

  it("believes a daily marker for 90 days either way", () => {
    expect(on({ dailyMarkers: true }, "2027-07-30")).toMatch(/^Daily/);
    expect(on({ dailyMarkers: true }, "2027-07-31")).toBeNull();
    expect(on({ dailyMarkers: true }, "2027-01-31")).toMatch(/^Daily/);
    expect(on({ dailyMarkers: true }, "2027-01-30")).toBeNull();
  });

  it.each([
    [{ bodyText: "Sun, May 30, 2027" }, `body text contains "May 30, 2027" matching DB SGT`],
    [{ bodyText: "Sun May 30 2027" }, `body text contains "May 30 2027" matching DB SGT`],
    [{ bodyText: "Sun May 30" }, `body text contains "May 30" matching DB SGT`],
    [{ bodyText: "30-05-2027" }, "DB SGT date appears as numeric DD/MM/YYYY in body"],
    [{ bodyText: "30/5/2027" }, "DB SGT date appears as numeric DD/MM/YYYY in body"],
    [{ bodyText: "05/30/2027" }, null],
  ])("text %o", (over, evidence) => {
    expect(on(over)).toBe(evidence);
  });

  it.each([
    ["Sunday, September 5, 2027", "September 5, 2027"],
    ["September 5 2027", "September 5 2027"],
    ["Opens September 5 at noon", "September 5"],
    ["September 5th, 2027", "September 5th, 2027"],
    ["Sept 5", "Sept 5"],
    ["SEPTEMBER 5", "SEPTEMBER 5"],
    ["August 29 September 5 September 12", "September 5"],
    ["September 27, 2027", "September 27, 2027", "2027-09-27"],
    ["September 5 - 20, 2027", "September 5 - 20, 2027"],
    ["September 5 to October 3, 2027", "September 5 to October 3, 2027"],
    ["September 5, 12 & 19, 2027", "September 5, 12 & 19, 2027"],
    ["September 5 (2027)", "September 5 (2027"],
    ["2027 September 5", "2027 September 5"],
  ])("month first, by its long name too: %s", (bodyText, found, day = "2027-09-05") => {
    expect(on({ bodyText }, day)).toBe(`body text contains "${found}" matching DB SGT`);
  });

  // The stored day is 3 May 2027, or the one given.
  it.each([
    ["another day of the month", "May 5, 2027"],
    ["a day that begins with it", "May 30, 2027"],
    ["the same day of another year", "May 3, 2026"],
    ["the same day of a year long ago", "May 3, 1965"],
    ["a run of another year", "May 3 - 20, 2028"],
    ["a run into the next month of another year", "May 3 to June 5, 2028"],
    ["days of another year", "May 3, 10 and 17, 2028"],
    ["another year in brackets", "May 3 (2026)"],
    ["another year in front", "2026 MAY 3"],
    ["another month", "March 3, 2027"],
    ["a word that begins like the month", "Mayor 3"],
    ["a month and its year", "Karaoke Sessions May 27", "2027-05-27"],
    ["a month and its whole year", "Sessions in May 2027", "2027-05-20"],
    ["the hour after a month", "Doors in May 3pm"],
    ["the year after a day-first date", "10 May 2027", "2027-05-20"],
    ["the hour after a day-first date", "Fri 14 May 7:30pm", "2027-05-07"],
    ["the hours after a day-first date", "14th May 7-9pm", "2027-05-07"],
    ["numbers that end with it", "13/5/2027"],
    ["numbers that end with it, by dashes", "13-05-2027"],
    ["numbers that go on after the year", "3/5/20271"],
    ["numbers with two kinds of sign", "3/5-2027"],
  ])("is not confirmed by %s", (_, bodyText, day = "2027-05-03") => {
    expect(on({ bodyText }, day)).toBeNull();
  });

  it("goes on past a JSON-LD date that nobody can read", () => {
    const start = { startDate: "2027-05-30" };
    expect(on({ jsonldEvents: [{ startDate: "soon" }, start] })).toMatch(/startDate/);
    expect(on({ jsonldEvents: [{ startDate: "soon" }], bodyText: "May 30" })).toMatch(/^body text/);
    expect(on({ jsonldEvents: [{ startDate: "2027-05-01", endDate: "TBC" }] })).toBeNull();
    expect(
      on({ jsonldEvents: [{ startDate: "2027-05-01", subEvent: [{ startDate: "TBC" }, start] }] }),
    ).toMatch(/subEvent/);
    expect(
      dateEvidence(page({ jsonldEvents: [{ startDate: "soon" }] }), null, "2027-05-01"),
    ).toBeNull();
  });

  it("gives the first ground in the order JSON-LD, range, daily, written date", () => {
    const all = {
      jsonldEvents: [{ startDate: "2027-05-30" }],
      dateRanges: ["28 May - 2 Jun 2027"],
      dailyMarkers: true,
      inlineDates: ["30 May 2027"],
      bodyText: "2027-05-30",
    };
    expect(on(all)).toMatch(/^JSON-LD/);
    expect(on({ ...all, jsonldEvents: [] })).toMatch(/^festival range/);
    expect(on({ ...all, jsonldEvents: [], dateRanges: [] })).toMatch(/^Daily/);
    expect(on({ inlineDates: all.inlineDates, bodyText: all.bodyText })).toMatch(/^body inline/);
  });

  it("confirms nothing for a row without a start", () => {
    expect(
      dateEvidence(page({ dailyMarkers: true, inlineDates: ["30 May"] }), null, "2027-05-01"),
    ).toBeNull();
  });
});

describe("parseDayMonYear", () => {
  it.each([
    ["30 May 2027", undefined, "2027-05-30"],
    ["Sun, 5 September 2027", undefined, "2027-09-05"],
    ["5 Sept", 2027, "2027-09-05"],
    ["5 Sept", undefined, null],
    ["10 Marina 2027", 2027, null],
    ["12 Persons", 2027, null],
    // Not 1 July: the page names a day that June does not have.
    ["31 June 2027", undefined, null],
    ["31 June", 2027, null],
  ])("%s (%s)", (text, year, day) => {
    expect(parseDayMonYear(text, year)).toBe(day);
  });
});

describe("pricesFrom", () => {
  it("takes the offers first, then a free phrase, then the amounts in the text", () => {
    const text = { freeAdmissionMarker: true, bodyPrices: [30, 10] };
    const offers = [{ price: "20.50" }, { price: 41 }, { price: null }, { price: "tbc" }];
    expect(pricesFrom(page({ ...text, jsonldOffers: offers }))).toEqual({
      priceMin: 20.5,
      priceMax: 41,
    });
    expect(pricesFrom(page({ ...text, jsonldOffers: [{ price: "tbc" }] }))).toEqual({
      freeSignal: true,
    });
    expect(pricesFrom(page({ bodyPrices: [30, 10] }))).toEqual({ priceMin: 10, priceMax: 30 });
    expect(pricesFrom(page({}))).toEqual({});
  });

  it("calls an event free when every offer is 0", () => {
    expect(pricesFrom(page({ jsonldOffers: [{ price: 0 }, { price: "0" }] }))).toEqual({
      priceMin: 0,
      priceMax: 0,
      freeSignal: true,
    });
    expect(pricesFrom(page({ jsonldOffers: [{ price: 0 }, { price: 20 }] }))).toEqual({
      priceMin: 0,
      priceMax: 20,
    });
  });

  // #883: the row is stored with that amount (#511).
  it("takes the amount that a free page asks as a donation", () => {
    const bodyText = "Free admission. Suggested donation of $10.";
    const asked = { priceMin: 10, priceMax: 10 };
    expect(pricesFrom(page({ freeAdmissionMarker: true, bodyText }))).toEqual(asked);
    expect(pricesFrom(page({ jsonldOffers: [{ price: 0 }], bodyText }))).toEqual(asked);
    expect(pricesFrom(page({ jsonldOffers: [{ price: 20 }], bodyText }))).toEqual({
      priceMin: 20,
      priceMax: 20,
    });
  });
});

describe("classifyRetry", () => {
  const retry = (
    reasons: RetryReason[],
    db: Partial<MergedRow>,
    probe: Partial<SourceProbeResult>,
  ) => classifyRetry(candidate(...reasons), row(db), { reason: "why", ...probe });

  it("judges only the fields that were asked about", () => {
    const probe = { matchedDate: "2027-05-30", freeSignal: true };
    expect(retry([], {}, probe).retry_outcome).toEqual({});
    expect(retry(["dt:fetch_failed"], {}, probe)).toEqual({
      event_id: "e1",
      retry_outcome: { datetime_issue: "correct" },
      actual_start: "2027-05-30T11:00:00Z",
      notes: "why",
    });
  });

  it("never calls a date wrong", () => {
    expect(retry(["dt:unverifiable"], {}, { matchedDate: "2027-06-02" })).toMatchObject({
      retry_outcome: { datetime_issue: "permanently_unverifiable" },
      actual_start: null,
    });
  });

  it("cannot confirm a stored start that is no date", () => {
    expect(
      retry(["dt:unverifiable"], { stored_start: "soon" }, { matchedDate: "2027-05-30" }),
    ).toMatchObject({ retry_outcome: { datetime_issue: "permanently_unverifiable" } });
  });

  it("reports the free price it saw on a paid row", () => {
    expect(
      retry(["px:price_unverifiable"], { stored_price_min: 20 }, { freeSignal: true }),
    ).toMatchObject({
      retry_outcome: { price_issue: "is_free_mismatch" },
      actual_is_free: true,
      actual_price_min: 0,
      actual_price_max: 0,
    });
  });

  it.each<[string, Partial<MergedRow>, Partial<SourceProbeResult>, string]>([
    ["free on both sides", { stored_is_free: true }, { freeSignal: true }, "price_correct"],
    [
      "within a dollar at both ends",
      { stored_price_min: 20, stored_price_max: 40 },
      { priceMin: 21, priceMax: 39 },
      "price_correct",
    ],
    [
      "off at one end",
      { stored_price_min: 20, stored_price_max: 40 },
      { priceMin: 20, priceMax: 42 },
      "permanently_unverifiable",
    ],
    [
      "one end only",
      { stored_price_min: 20, stored_price_max: 40 },
      { priceMin: 20 },
      "permanently_unverifiable",
    ],
    ["a price against none stored", {}, { priceMin: 20, priceMax: 20 }, "permanently_unverifiable"],
    ["a free row and a silent page", { stored_is_free: true }, {}, "price_correct"],
    [
      "a free row with a price, and a silent page",
      { stored_is_free: true, stored_price_min: 5 },
      {},
      "permanently_unverifiable",
    ],
  ])("price: %s", (_, db, probe, issue) => {
    expect(retry(["px:price_unverifiable"], db, probe).retry_outcome).toEqual({
      price_issue: issue,
    });
  });
});

describe("a candidate that is not worth a probe", () => {
  it.each([
    [null, "no_source_url"],
    ["https://m.facebook.com/events/1", "social URL — no event metadata"],
    [
      "https://www.stb.gov.sg/about-stb/media-publications/x",
      "STB media-release — body cites announcement, not event date",
    ],
    ["https://www.gardensbythebay.com.sg/1", null],
  ])("%s", (url, why) => {
    expect(skipReason(url)).toBe(why);
  });

  it("stays unverifiable for good in every field it was asked about", () => {
    const all = candidate(
      "dt:unverifiable",
      "px:price_unverifiable",
      "occ:occurrence_unverifiable",
    );
    expect(skippedResult(all, row(), "no_source_url")).toEqual({
      event_id: "e1",
      retry_outcome: {
        datetime_issue: "permanently_unverifiable",
        price_issue: "permanently_unverifiable",
        occurrence_issue: "permanently_unverifiable",
      },
      actual_start: null,
      notes: "skipped: no_source_url",
    });
    expect(skippedResult(candidate("px:price_unverifiable"), row(), "x").retry_outcome).toEqual({
      price_issue: "permanently_unverifiable",
    });
  });

  it("keeps a recurring row without sessions as an empty one", () => {
    const { retry_outcome } = skippedResult(
      candidate("occ:occurrence_unverifiable"),
      row({ is_recurring: true, stored_occurrences: [] }),
      "x",
    );
    expect(retry_outcome).toEqual({ occurrence_issue: "occurrence_empty" });
  });
});

describe("selectCandidates", () => {
  const all = ["a", "b", "a", "a", "b"].map((source, i) => ({
    ...candidate(),
    source,
    event_id: String(i),
  }));
  const ids = (
    ...args: Parameters<typeof selectCandidates> extends [unknown, ...infer R] ? R : never
  ) => selectCandidates(all, ...args).map((c) => c.event_id);

  it("takes one source, or all but one, and then the slice of those", () => {
    expect(ids(null, null)).toEqual(["0", "1", "2", "3", "4"]);
    expect(ids("a", null)).toEqual(["0", "2", "3"]);
    expect(ids("!a", null)).toEqual(["1", "4"]);
    expect(ids("a", { index: 1, total: 2 })).toEqual(["2"]);
  });

  it("splits the list into slices that share nothing and miss nothing", () => {
    const parts = [0, 1, 2].flatMap((index) => ids(null, { index, total: 3 }));
    expect(parts.sort()).toEqual(ids(null, null));
  });
});

describe("countOutcomes", () => {
  it("counts each outcome under its own name", () => {
    const outcomes = [
      { datetime_issue: "correct", price_issue: "price_correct" },
      { datetime_issue: "correct", price_issue: "is_free_mismatch" },
      { datetime_issue: "permanently_unverifiable", price_issue: "permanently_unverifiable" },
      { occurrence_issue: "occurrence_empty" },
      { occurrence_issue: "permanently_unverifiable" },
    ] as const;
    expect(
      countOutcomes(outcomes.map((retry_outcome) => ({ event_id: "e", retry_outcome, notes: "" }))),
    ).toEqual({
      dt_correct: 2,
      dt_perm: 1,
      px_correct: 1,
      px_is_free_mismatch: 1,
      px_perm: 1,
      occ_empty: 1,
      occ_perm: 1,
    });
  });
});
