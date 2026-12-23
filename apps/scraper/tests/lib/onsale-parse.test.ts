/**
 * Ticket-release parsing WITHOUT a model (#61 Task 5, main path).
 *
 * 🚨 THIS REPLACES A DEEPSEEK-FIRST DESIGN, and the reversal is measured.
 * The plan argued a regex could not do this, for three reasons. All three
 * were checked against the 8 captured pages and none held:
 *
 *   - "the comma date form breaks every pattern" — `[:,]` covers both
 *     `3 Jun 2026 : 12PM` and `11 August 2026, 12PM`.
 *   - "tier labels diverge wildly" — true, and it does not matter. The TIME is
 *     anchored on `Start:` / `End:` and parses exactly; the label is
 *     decoration read best-effort beside it (see `labelBefore`). A wrong
 *     label is cosmetic; a wrong instant makes a user miss a sale.
 *   - "per-show nesting is not expressible" — BIGBANG's four `Start:` markers
 *     are laid out LINEARLY under their show headings; reading them in order
 *     gets all four.
 *
 * Measured: this parser finds 17 of 17 labelled release times across the 8
 * fixtures, at zero API cost. The DeepSeek-first version, by contrast, hit its
 * output cap on all six ticketed pages (`reasoning_tokens` up to 5910 ate the
 * budget, answers truncated mid-object) and reported ZERO tiers while being
 * billed in full — indistinguishable from "no page has a ladder".
 *
 * DeepSeek stays only as a fallback for prose that carries no label, which is
 * 1 of 8 pages.
 */
import { describe, it, expect } from "vitest";
import {
  detailToText,
  dropEscapedDataLayer,
  dropPromoCarousels,
  onsaleSignature,
} from "../../src/lib/handlers/kallang-detail.js";
import { parseOnSaleTiers, minimalOnSaleText } from "../../src/lib/onsale/onsale-parse.js";
import { loadFixture } from "../fixtures/_helpers/load.js";

const sigOf = (name: string) =>
  onsaleSignature(
    detailToText(
      dropEscapedDataLayer(dropPromoCarousels(loadFixture("kallang", `${name}-detail.html`))),
    ),
  );

describe("parseOnSaleTiers — labelled form", () => {
  it("reads all four BTS tiers with the right SGT instants", () => {
    const tiers = parseOnSaleTiers(sigOf("bts"));
    expect(tiers).toHaveLength(4);
    // 12PM SGT -> 04:00Z. Never 20:00Z, which is what reinterpreting an
    // offset-bearing string as SGT wall-clock produces.
    expect(tiers[0].startsAt).toBe("2026-06-03T04:00:00.000Z");
    expect(tiers[0].endsAt).toBe("2026-06-03T14:00:00.000Z"); // 10PM SGT
    expect(tiers.map((t) => t.startsAt!.slice(0, 10))).toEqual([
      "2026-06-03",
      "2026-06-04",
      "2026-06-05",
      "2026-06-05",
    ]);
  });

  it("keeps two tiers that open at the SAME instant", () => {
    // BTS's General Sale and Klook Sale both open 5 Jun 12PM. Collapsing them
    // is exactly the bug an earlier dedup-by-instant attempt introduced.
    const tiers = parseOnSaleTiers(sigOf("bts"));
    const jun5 = tiers.filter((t) => t.startsAt?.startsWith("2026-06-05"));
    expect(jun5).toHaveLength(2);
  });

  it("reads all five Weeknd tiers", () => {
    const tiers = parseOnSaleTiers(sigOf("weeknd"));
    expect(tiers).toHaveLength(5);
    expect(tiers.map((t) => t.startsAt)).toEqual([
      "2026-05-18T02:00:00.000Z", // 10AM
      "2026-05-19T04:00:00.000Z", // 12PM
      "2026-05-20T04:00:00.000Z", // 12PM
      "2026-05-20T06:00:00.000Z", // 2PM  <- afternoon, not 02:00
      "2026-05-21T04:00:00.000Z", // 12PM
    ]);
  });

  it("handles the comma date form (BIGBANG, Bruno Mars)", () => {
    // `11 August 2026, 12PM` — the form the plan said broke every pattern.
    const bb = parseOnSaleTiers(sigOf("bigbang"));
    expect(bb).toHaveLength(4);
    expect(bb[0].startsAt).toBe("2026-08-11T04:00:00.000Z");
    // 4PM must be 16:00 SGT = 08:00Z, not 04:00Z.
    expect(bb[1].startsAt).toBe("2026-09-01T08:00:00.000Z");

    const bm = parseOnSaleTiers(sigOf("brunomars"));
    expect(bm).toHaveLength(2);
    expect(bm[0].startsAt).toBe("2026-09-11T04:00:00.000Z");
  });

  it("reads a full-month name and a minute component", () => {
    const jc = parseOnSaleTiers(sigOf("jaychou"));
    expect(jc).toHaveLength(2);
    expect(jc[0].startsAt).toBe("2026-05-19T02:00:00.000Z"); // 10AM
    expect(jc[0].endsAt).toBe("2026-05-19T15:59:00.000Z"); // 11:59PM
  });

  it("names the tier when a heading is identifiable", () => {
    const tiers = parseOnSaleTiers(sigOf("weeknd"));
    // Read as a shape, not matched against a list — the set keeps growing
    // upstream (`Trip.com Presale`, `KrisFlyer Priority Sale`, `Klook Sale`).
    expect(tiers.map((t) => t.label)).toEqual([
      // The first tier's heading precedes the first marker with no `End:`
      // between, so it is out of the look-back window. Neutral label, not a
      // guess — see labelBefore for why exactness here is not worth chasing.
      "Ticket release",
      "VISA Presale",
      "Trip.com Presale",
      "Live Nation Presale",
      "General Sale",
    ]);
  });

  it("bounds a label that picked up neighbouring text", () => {
    // 🚨 THE HONEST LIMIT, pinned rather than papered over. Jay Chou's page
    // renders "Promoter Horizon Production" immediately before the tier
    // heading, so the name match reaches back into it. Two prefix-stripping
    // patterns were tried; each fixed one page and broke another, because the
    // chrome varies ("Language Korean ...", "Promoter Horizon Production ...").
    // A word cap cannot regress that way — it bounds the wrongness instead of
    // trying to enumerate it.
    const [first] = parseOnSaleTiers(sigOf("jaychou"));
    expect(first.label).toBe("Production KrisFlyer Priority Sale");
    // Still recognisable as the KrisFlyer tier, and the INSTANT is exact —
    // which is the part the badge and the alert depend on.
    expect(first.startsAt).toBe("2026-05-19T02:00:00.000Z");
  });

  it("falls back to a neutral label rather than a slice of prose", () => {
    // 🚨 The scope limit made explicit. A wrong LABEL is cosmetic; a wrong
    // INSTANT means a user misses a ticket sale. Earlier attempts at exactness
    // emitted "to access the exclusive presale" and "Language Korean ARMY
    // Membership Presale" — plausible-looking garbage. A visibly generic label
    // is strictly better.
    for (const name of ["bts", "weeknd", "bigbang", "jaychou"]) {
      for (const t of parseOnSaleTiers(sigOf(name))) {
        expect(t.label.length).toBeLessThanOrEqual(60);
        expect(t.label).not.toMatch(/\b(?:Register|Language|Promoter|access|Limited to)\b/);
      }
    }
  });

  it("gets every release INSTANT right, which is what the feature needs", () => {
    // The property that actually matters, asserted independently of labels.
    const all = ["bts", "weeknd", "bigbang", "brunomars", "jaychou"].flatMap((n) =>
      parseOnSaleTiers(sigOf(n)),
    );
    expect(all).toHaveLength(17);
    expect(all.every((t) => !!t.startsAt && t.startsAt.endsWith("Z"))).toBe(true);
  });

  it("returns nothing for a page with no ladder, rather than guessing", () => {
    expect(parseOnSaleTiers(sigOf("pokemon"))).toEqual([]);
    expect(parseOnSaleTiers(sigOf("pickleball"))).toEqual([]);
  });

  it("finds 17 labelled release times across all 8 fixtures", () => {
    // The headline measurement, pinned so a regex tweak cannot quietly lose
    // coverage.
    const names = [
      "bts",
      "weeknd",
      "bigbang",
      "brunomars",
      "jaychou",
      "anirudh",
      "pokemon",
      "pickleball",
    ];
    const total = names.reduce((n, name) => n + parseOnSaleTiers(sigOf(name)).length, 0);
    expect(total).toBe(17);
  });

  it("rejects an impossible date instead of rolling it over", () => {
    expect(parseOnSaleTiers("Start: 31 Feb 2026 : 12PM")).toEqual([]);
  });

  it("rejects an impossible clock time", () => {
    expect(parseOnSaleTiers("General Sale Start: 5 Jun 2026 : 7:75PM")).toEqual([]);
    expect(parseOnSaleTiers("General Sale Start: 5 Jun 2026 : 13PM")).toEqual([]);
  });

  it("ignores a year outside the sanity window", () => {
    expect(parseOnSaleTiers("Start: 3 Jun 1990 : 12PM")).toEqual([]);
    expect(parseOnSaleTiers("Start: 3 Jun 9999 : 12PM")).toEqual([]);
  });

  it("maps 12AM to midnight and 12PM to noon", () => {
    const [a] = parseOnSaleTiers("General Sale Start: 3 Jun 2026 : 12AM");
    expect(a.startsAt).toBe("2026-06-02T16:00:00.000Z"); // SGT midnight
    const [b] = parseOnSaleTiers("General Sale Start: 3 Jun 2026 : 12PM");
    expect(b.startsAt).toBe("2026-06-03T04:00:00.000Z");
  });

  it("does not pair an End: with the wrong tier's Start:", () => {
    // Two complete tiers back to back — the second End must attach to the
    // second Start, not the first.
    const tiers = parseOnSaleTiers(
      "A Presale Start: 3 Jun 2026 : 12PM | End: 3 Jun 2026 : 10PM " +
        "B Presale Start: 4 Jun 2026 : 12PM | End: 4 Jun 2026 : 10PM",
    );
    expect(tiers).toHaveLength(2);
    expect(tiers[1].startsAt).toBe("2026-06-04T04:00:00.000Z");
    expect(tiers[1].endsAt).toBe("2026-06-04T14:00:00.000Z");
  });

  it("leaves endsAt null when only a start is stated", () => {
    const [t] = parseOnSaleTiers("General Sale Start: 5 Jun 2026 : 12PM onwards");
    expect(t.endsAt).toBeNull();
  });
});

/**
 * Text handed to the fallback, minimised.
 *
 * A DeepSeek call should see the smallest string that can still answer the
 * question. Measured compression against the full page text:
 *   BTS 8 484 -> 451, Weeknd 9 964 -> 338, BIGBANG 8 572 -> 354,
 *   Bruno Mars 13 134 -> 172, Jay Chou 8 745 -> 278, Anirudh 6 998 -> 97.
 * That is 2-5% of the body, and it matters twice over: prompt tokens are
 * billed, and signature noise was measured to inflate REASONING tokens 4.5x
 * (4 146 -> 931 for the same four tiers).
 */
describe("minimalOnSaleText", () => {
  it("keeps only fragments that carry a date and a clock time", () => {
    const min = minimalOnSaleText(sigOf("bts"));
    expect(min).toMatch(/3 Jun 2026/);
    expect(min).toMatch(/5 Jun 2026/);
    // Page chrome with no date/time attached is gone.
    expect(min).not.toContain("ScamShield");
    expect(min).not.toContain("Ticket Purchase Limit");
  });

  it("compresses the page body to a small fraction of its size", () => {
    const body = detailToText(
      dropEscapedDataLayer(dropPromoCarousels(loadFixture("kallang", "bts-detail.html"))),
    );
    const min = minimalOnSaleText(onsaleSignature(body));
    expect(min.length).toBeLessThan(body.length * 0.1);
    expect(min.length).toBeGreaterThan(0);
  });

  it("keeps prose releases, which are the only reason the fallback exists", () => {
    const min = minimalOnSaleText(
      "The artist presale and Live Nation presale for Singapore will start on " +
        "Friday, September 11 from 12pm to 11.59pm, while general onsale happens " +
        "on Monday, September 14 at 10am.",
    );
    // 🚨 The reason the fallback exists at all. Prose puts filler between the
    // date and the clock ("September 11 from 12pm"); a pattern demanding
    // adjacency matched NEITHER date, so the fallback would have been asked
    // about an empty string.
    expect(min).toContain("September 11");
    expect(min).toContain("September 14");
  });

  it("is empty when there is nothing to ask about", () => {
    expect(minimalOnSaleText("")).toBe("");
    expect(minimalOnSaleText("A family day out at the stadium.")).toBe("");
  });
});

/**
 * Per-show attribution (#61 follow-up).
 *
 * 🚨 A CONCERT CAN RUN SEVERAL NIGHTS, AND EACH NIGHT CAN HAVE ITS OWN LADDER.
 * BIGBANG plays 17 and 18 October and the page is two-dimensional — tier ×
 * show:
 *
 *   BIGBANG V.I.P MEMBERSHIP PRESALE
 *     17 October Show   Start: 11 August 2026, 12PM
 *     18 October Show   Start: 1 September 2026, 4PM
 *   General Sale
 *     17 October Show   Start: 13 August 2026, 10AM
 *     18 October Show   Start: 3 September 2026, 4PM
 *
 * All four instants already parsed, but `showDate` was null on every one, so
 * "when do tickets for the 18th open?" was unanswerable. Attribution is
 * POSITIONAL — a `NN Month Show` sub-heading owns the tiers that follow it
 * until the next sub-heading — because that is exactly how the page is laid
 * out. Guessing by proximity would be a heuristic where the document already
 * states the answer.
 *
 * The YEAR is not on the sub-heading ("17 October Show"), so it is inferred
 * from the release date that follows: tickets never go on sale after the show,
 * so a show month earlier than the release month means the next year.
 */
describe("parseOnSaleTiers — per-show ladders", () => {
  it("attributes each tier to the show night it sits under", () => {
    const tiers = parseOnSaleTiers(sigOf("bigbang"));
    expect(tiers).toHaveLength(4);
    expect(tiers.map((t) => t.showDate)).toEqual([
      "2026-10-17",
      "2026-10-18",
      "2026-10-17",
      "2026-10-18",
    ]);
  });

  it("keeps the release instants unchanged while adding attribution", () => {
    // The attribution work must not disturb what already worked.
    const tiers = parseOnSaleTiers(sigOf("bigbang"));
    expect(tiers.map((t) => t.startsAt)).toEqual([
      "2026-08-11T04:00:00.000Z",
      "2026-09-01T08:00:00.000Z",
      "2026-08-13T02:00:00.000Z",
      "2026-09-03T08:00:00.000Z",
    ]);
  });

  it("leaves showDate null on a single-night page", () => {
    // 🚨 Null means "this ladder is not per-show", NOT "we failed to read it".
    // Only BIGBANG of the 8 captured pages uses sub-headings, so inventing a
    // showDate for the rest would be fabrication.
    for (const name of ["weeknd", "bts", "jaychou", "brunomars"]) {
      for (const t of parseOnSaleTiers(sigOf(name))) {
        expect(t.showDate, `${name} must not claim a show night`).toBeNull();
      }
    }
  });

  it("rolls the show year forward when the month precedes the release", () => {
    // "8 January Show" with a release in November means January NEXT year —
    // tickets never open after the show.
    const tiers = parseOnSaleTiers("8 January Show General Sale | Start: 20 November 2026 : 10AM");
    expect(tiers[0].showDate).toBe("2027-01-08");
  });

  it("keeps the same year when the show month follows the release", () => {
    const tiers = parseOnSaleTiers("17 October Show Presale | Start: 11 August 2026 : 12PM");
    expect(tiers[0].showDate).toBe("2026-10-17");
  });
});
