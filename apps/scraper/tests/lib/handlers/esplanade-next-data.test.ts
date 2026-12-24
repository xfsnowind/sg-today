import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  explainEsplanadeMiss,
  extractEsplanadeNextData,
  parseEsplanadeIsoInstant,
} from "../../../src/lib/handlers/esplanade-event.js";

const FIXTURE = readFileSync(
  join(import.meta.dirname, "../../fixtures/esplanade/detail-next-data-2026-08-24.html"),
  "utf8",
);

describe("parseEsplanadeIsoInstant (new ISO-Z format)", () => {
  it("parses the ISO instant the rebuilt site emits", () => {
    // Live 2026-08-24: "2026-06-06T09:00:00Z" is 5pm SGT — Z is a real UTC instant.
    expect(parseEsplanadeIsoInstant("2026-06-06T09:00:00Z")).toBe("2026-06-06T09:00:00.000Z");
  });

  it("returns null for the empty / missing case", () => {
    expect(parseEsplanadeIsoInstant("")).toBeNull();
    expect(parseEsplanadeIsoInstant(null)).toBeNull();
    expect(parseEsplanadeIsoInstant("not a date")).toBeNull();
  });

  it("rejects the 0001-01-01 style placeholder rather than storing a year-1 event", () => {
    expect(parseEsplanadeIsoInstant("0001-01-01T00:00:00Z")).toBeNull();
  });

  // #598: `Date` reads it as 2 March.
  it("reads no date from a day that is not on the calendar", () => {
    expect(parseEsplanadeIsoInstant("2027-02-30T11:00:00Z")).toBeNull();
    expect(parseEsplanadeIsoInstant("2027-04-31T11:00:00+08:00")).toBeNull();
    expect(parseEsplanadeIsoInstant("2028-02-29T11:00:00Z")).toBe("2028-02-29T11:00:00.000Z");
  });
});

describe("extractEsplanadeNextData", () => {
  it("extracts title, start/end instants and tiered price from the real payload", () => {
    const ev = extractEsplanadeNextData(FIXTURE);
    expect(ev).not.toBeNull();
    expect(ev!.title).toBe("1826 Beethoven's Penultimate Year");
    // First session of the day: 5:00 PM SGT == 09:00Z.
    expect(ev!.startTime).toBe("2026-06-06T09:00:00.000Z");
    // Last session's end (9pm show ends 10pm SGT == 14:00Z).
    expect(ev!.endTime).toBe("2026-06-06T14:00:00.000Z");
    // Cat 1-4 = 102/82/62/42 → min 42, max 102.
    expect(ev!.priceMin).toBe(42);
    expect(ev!.priceMax).toBe(102);
  });

  it("declines a cancelled event whose schedule is empty rather than inventing a date", () => {
    // Real live case (2026-08-24): "[CANCELLED] Beetlejuice The Musical" keeps
    // its content node but has no sessions. Publishing it with a guessed date
    // is worse than skipping it.
    const html =
      '<script id="__NEXT_DATA__" type="application/json">' +
      JSON.stringify({
        props: {
          pageProps: {
            componentProps: {
              "0072afe7": {
                fields: {
                  content: {
                    EventTitle: "[CANCELLED] Beetlejuice The Musical",
                    DateAndTimeItems: [],
                    DateScheduleByDays: {},
                  },
                },
              },
            },
          },
        },
      }) +
      "</script>";
    expect(extractEsplanadeNextData(html)).toBeNull();
  });

  it("picks the content node carrying an EventTitle, not merely the first with dates", () => {
    // A live page carries ~8 GUID componentProps nodes and key order is not a
    // contract, so shape-matching alone can land on a title-less node.
    const html =
      '<script id="__NEXT_DATA__" type="application/json">' +
      JSON.stringify({
        props: {
          pageProps: {
            componentProps: {
              aaaa: { fields: { content: { DateAndTimeItems: [], DateScheduleByDays: {} } } },
              bbbb: {
                fields: {
                  content: {
                    EventTitle: "Real Show",
                    DateAndTimeItems: [{ startDate: "2026-09-09T11:00:00Z" }],
                    DateScheduleByDays: {
                      "2026-09-09": [
                        {
                          startDateTime: "2026-09-09T11:00:00Z",
                          endDateTime: "2026-09-09T13:00:00Z",
                        },
                      ],
                    },
                  },
                },
              },
            },
          },
        },
      }) +
      "</script>";
    const ev = extractEsplanadeNextData(html);
    expect(ev?.title).toBe("Real Show");
    expect(ev?.startTime).toBe("2026-09-09T11:00:00.000Z");
  });

  it("returns null when the page has no __NEXT_DATA__ blob", () => {
    // Must be distinguishable from "parsed but empty" so the caller can report it.
    expect(extractEsplanadeNextData("<html><body>nothing</body></html>")).toBeNull();
  });

  it("returns null for a __NEXT_DATA__ blob with no event content node", () => {
    const html =
      '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"componentProps":{}}}}</script>';
    expect(extractEsplanadeNextData(html)).toBeNull();
  });

  it("survives malformed JSON without throwing", () => {
    const html = '<script id="__NEXT_DATA__" type="application/json">{not valid json</script>';
    expect(() => extractEsplanadeNextData(html)).not.toThrow();
    expect(extractEsplanadeNextData(html)).toBeNull();
  });
});

/**
 * Why a 200 detail page yielded no event. `extractEsplanadeNextData` returns
 * null for every miss — its header promises the caller "logs" them, but the
 * scraper dropped them without a word: on 2026-12-06, 200 pages were read, 3
 * were 404s, 196 became events, and the 200th vanished. A miss on a page that
 * loaded is a structure break unless the page says why it has no dates.
 */
describe("explainEsplanadeMiss", () => {
  const page = (content: Record<string, unknown> | null) =>
    '<script id="__NEXT_DATA__" type="application/json">' +
    JSON.stringify({
      props: {
        pageProps: {
          componentProps: content ? { "0072afe7": { fields: { content } } } : {},
        },
      },
    }) +
    "</script>";

  it("no blob at all", () => {
    const why = explainEsplanadeMiss("<html><body>nothing</body></html>");
    expect(why.reason).toMatch(/no __NEXT_DATA__/);
    expect(why.cancelled).toBe(false);
  });

  it("a blob that is not JSON", () => {
    const html = '<script id="__NEXT_DATA__" type="application/json">{not valid json</script>';
    expect(explainEsplanadeMiss(html).reason).toMatch(/not valid JSON/);
  });

  it("a blob with no event content node", () => {
    expect(explainEsplanadeMiss(page(null)).reason).toMatch(/no fields\.content node/);
  });

  it("a content node with no title", () => {
    const why = explainEsplanadeMiss(page({ EventTitle: "", DateAndTimeItems: [] }));
    expect(why.reason).toMatch(/no EventTitle/);
  });

  it("a titled event with no dates is a break, and names the title", () => {
    const why = explainEsplanadeMiss(
      page({ EventTitle: "Huayi 2027: Opening", DateAndTimeItems: [], DateScheduleByDays: {} }),
    );
    expect(why.reason).toMatch(/no session or day start date/);
    expect(why.title).toBe("Huayi 2027: Opening");
    expect(why.cancelled).toBe(false);
  });

  it("a [CANCELLED] event with no dates is a withdrawn show, not a break", () => {
    // Live 2026-12-06: "[CANCELLED] Beetlejuice The Musical" — the decline
    // pinned above is deliberate, so it must not raise a structure warning.
    const why = explainEsplanadeMiss(
      page({
        EventTitle: "[CANCELLED] Beetlejuice The Musical",
        DateAndTimeItems: [],
        DateScheduleByDays: {},
      }),
    );
    expect(why.cancelled).toBe(true);
    expect(why.title).toBe("[CANCELLED] Beetlejuice The Musical");
  });

  it("a [POSTPONED] event with no dates is withdrawn too", () => {
    const why = explainEsplanadeMiss(
      page({ EventTitle: "[Postponed] Some Recital", DateAndTimeItems: [] }),
    );
    expect(why.cancelled).toBe(true);
  });

  it("'cancelled' elsewhere in a title does not excuse a missing date", () => {
    const why = explainEsplanadeMiss(
      page({ EventTitle: "The Cancelled Wedding (a comedy)", DateAndTimeItems: [] }),
    );
    expect(why.cancelled).toBe(false);
  });
});
