/**
 * Read the Kallang detail page's "Event Information" card — the ONLY place the
 * real per-day schedule and clock times exist.
 *
 * WHY (measured 2026-08-26 over all 31 live detail pages). The AEM listing
 * card's machine `dates[]` array is what the scraper trusts today, and it is
 * wrong on ~10% of pages:
 *   - BIGBANG: dates[] said 2027-02-20, the page says 17 Oct 2026 (4 months off)
 *   - Fan Swap Zone: dates[] said 28/29 OCT, the page says 28/29 NOV, and
 *     dates[] omits 20 Dec entirely
 *   - Pickleball: dates[] carries two long-expired May days the page dropped
 * The panel also carries the times `dates[]` has no field for — Fan Swap's real
 * "12pm to 7pm", which is why those events render as an 8:00 am placeholder.
 *
 * Panel shape, verified on 31/31 pages:
 *   <div class="tkg-detail-card__group-info">
 *     <p class="group-label">Dates</p>          <- singular "Date" on 30 of 31
 *     <ul class="tkg-icon-text">
 *       <li><i class="icon icon-calendar"></i><span><p>3 Oct 2026, 12pm to 7pm</p>…
 *       <li><i class="icon icon-clock"></i><span>10AM - 8PM</span>
 *
 * Anchor on the ICON CLASS, not the label text: the label is "Dates" on one page
 * and "Date" on the other 30, whereas icon-calendar/icon-clock are consistent.
 *
 * This parser is deliberately structural, which makes it the most accurate and
 * the most brittle reader we have — thekallang rebuilt onto AEM once already and
 * the old URL kept returning 200 for 60 days. So every non-match records a
 * structure warning rather than returning a quiet null.
 */
import { describe, expect, it, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { extractKallangDatesPanel } from "../../../src/lib/handlers/sportshub-dates-panel.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../../src/lib/health/structure-warnings.js";

const fixture = (name: string) =>
  readFileSync(resolve(process.cwd(), `tests/fixtures/sportshub/${name}`), "utf8");

describe("extractKallangDatesPanel", () => {
  beforeEach(() => resetStructureWarnings());

  it("reads a multi-line schedule with a shared clock time", () => {
    const r = extractKallangDatesPanel(fixture("detail-panel-multidate-2026-08-26.html"));
    expect(r).not.toBeNull();
    // 9 discrete days — including the 28/29 NOV that dates[] got wrong as OCT,
    // and the 20 Dec that dates[] omits entirely.
    expect(r!.dates).toEqual([
      "2026-10-03",
      "2026-10-17",
      "2026-10-18",
      "2026-11-28",
      "2026-11-29",
      "2026-12-17",
      "2026-12-19",
      "2026-12-20",
      "2026-12-22",
    ]);
    expect(r!.startTime).toBe("12:00");
    expect(r!.endTime).toBe("19:00");
    expect(r!.contiguous).toBe(false);
  });

  it("reads a comma day-list across two months", () => {
    // Pickleball: "21, 22 Aug 2026" + "4, 5 Sep 2026". No time on this page.
    const r = extractKallangDatesPanel(fixture("detail-panel-daylist-2026-08-26.html"));
    expect(r!.dates).toEqual(["2026-08-21", "2026-08-22", "2026-09-04", "2026-09-05"]);
    expect(r!.startTime).toBeNull();
  });

  it("reads a contiguous range and flags it as such", () => {
    // National Stadium Experience: "29 Aug 2026 - 20 Sep 2026" = every day.
    const r = extractKallangDatesPanel(fixture("detail-panel-range-2026-08-26.html"));
    expect(r!.dates[0]).toBe("2026-08-29");
    expect(r!.dates.at(-1)).toBe("2026-09-20");
    expect(r!.dates).toHaveLength(23);
    expect(r!.contiguous).toBe(true);
  });

  it("ignores leading weekday names in a day list", () => {
    // BTS: "Thu, Sat, Sun, Tue, 17, 19, 20, 22 Dec 2026" — the weekdays are
    // decoration and must not be read as day numbers.
    const r = extractKallangDatesPanel(fixture("detail-panel-weekdays-2026-08-26.html"));
    expect(r!.dates).toEqual(["2026-12-17", "2026-12-19", "2026-12-20", "2026-12-22"]);
  });

  it("records a structure warning and returns null when the card is gone", () => {
    const r = extractKallangDatesPanel("<html><body><p>redesigned</p></body></html>");
    expect(r).toBeNull();
    const [w] = drainStructureWarnings();
    expect(w.source).toBe("sportshub");
    expect(w.detail).toMatch(/panel/i);
  });

  it("warns when the panel exists but the calendar row is gone", () => {
    // The regression that matters most: card still there, our anchor removed.
    const html = `<div class="tkg-detail-card__group-info">
      <p class="group-label">Date</p>
      <ul class="tkg-icon-text"><li><i class="icon icon-pin"></i><span><p>somewhere</p></span></li></ul>
    </div>`;
    expect(extractKallangDatesPanel(html)).toBeNull();
    const [w] = drainStructureWarnings();
    expect(w.detail).toMatch(/calendar/i);
    // The sample is what lets the operator see the new shape from the email.
    expect(w.sample).toBeTruthy();
  });

  it("warns when the calendar row is present but no date parses out of it", () => {
    const html = `<div class="tkg-detail-card__group-info">
      <p class="group-label">Date</p>
      <ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span><p>To be announced</p></span></li></ul>
    </div>`;
    expect(extractKallangDatesPanel(html)).toBeNull();
    expect(drainStructureWarnings()[0].detail).toMatch(/no date/i);
  });

  it.each([
    ["15 May 2026, 7:75pm", null],
    ["15 May 2026, from 7:60pm", null],
    ["15 May 2026, 12pm to 7:75pm", "12:00"],
  ])("keeps the day and takes no hour that a clock does not have: %s", (line, startTime) => {
    const panel = extractKallangDatesPanel(
      `<div class="tkg-detail-card__group-info"><ul><li><i class="icon icon-calendar"></i>
         <span><p>${line}</p></span></li></ul></div>`,
    );

    expect(panel).toMatchObject({ dates: ["2026-05-15"], startTime, endTime: null });
  });

  it("records nothing on a healthy page", () => {
    extractKallangDatesPanel(fixture("detail-panel-multidate-2026-08-26.html"));
    expect(drainStructureWarnings()).toEqual([]);
  });
});

describe("merged single-<p> date block (digest warning 2026-09-04)", () => {
  // Upstream collapsed the six date lines into ONE <p>; they used to be one
  // <p> per line. Captured live from /en/things-to-do/events/kwm-fan-swap-zone
  // (the slug ALSO changed — the old one 404s).
  //
  // The whole run of days arrives as a single string:
  //   "12 Sep 2026, 12pm to 8pm 3 Oct 2026, 12pm to 7pm 17 Oct 2026, ..."
  //
  // `parseDateLine` is written per-line, so it matched nothing usable and the
  // panel returned null — 9 real dates lost. The digest then reported
  // "date FORMAT changed", which points at the date format rather than at the
  // markup change that actually happened.
  it("reads every day out of one merged paragraph", () => {
    const r = extractKallangDatesPanel(fixture("detail-panel-merged-p-2026-09-04.html"));
    expect(r).not.toBeNull();
    expect(r!.dates).toEqual([
      "2026-09-12",
      "2026-10-03",
      "2026-10-17",
      "2026-10-18",
      "2026-11-28",
      "2026-11-29",
      "2026-12-17",
      "2026-12-19",
      "2026-12-20",
      "2026-12-22",
    ]);
    // First stated time wins, as with the per-line shape.
    expect(r!.startTime).toBe("12:00");
    expect(r!.endTime).toBe("20:00");
    // Non-contiguous → the caller turns this into a series, not a span.
    expect(r!.contiguous).toBe(false);
  });

  it("reports nothing to the digest once the block parses", () => {
    resetStructureWarnings();
    extractKallangDatesPanel(fixture("detail-panel-merged-p-2026-09-04.html"));
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("still parses the per-line shape identically", () => {
    // Guard against fixing the merged case by loosening the per-line path.
    const r = extractKallangDatesPanel(fixture("detail-panel-multidate-2026-08-26.html"));
    expect(r!.dates).toHaveLength(9);
    expect(r!.startTime).toBe("12:00");
  });
});

describe("<br>-separated, labelled date lines (digest warning 2026-10-13)", () => {
  // Third reshape of the same Fan Swap Zone card. The five lines are back to
  // one line each, but separated by <br /> inside a single <p>, and each now
  // names its pop-up and (sometimes) its spot in the mall:
  //   "Big Bang: 17 & 18 Oct 2026, 12pm to 7pm at Atrium<br />
  //    NCT 127: 18 Oct 2026, 12pm to 7pm at The Lawn (opp Fun Toast)<br /> …"
  // stripTags turned <br> into a space, so all five arrived as one string with
  // a label in front, and nothing parsed — every date lost.
  const html = () => fixture("detail-panel-br-labelled-2026-10-13.html");

  it("reads every day across the labelled lines", () => {
    const r = extractKallangDatesPanel(html());
    expect(r).not.toBeNull();
    expect(r!.dates).toEqual([
      "2026-10-17",
      "2026-10-18",
      "2026-10-24",
      "2026-10-25",
      "2026-11-28",
      "2026-11-29",
      "2026-12-17",
      "2026-12-19",
      "2026-12-20",
      "2026-12-22",
    ]);
    expect(r!.startTime).toBe("12:00");
    expect(r!.endTime).toBe("19:00");
    expect(r!.contiguous).toBe(false);
  });

  it("reports nothing to the digest once the lines parse", () => {
    resetStructureWarnings();
    extractKallangDatesPanel(html());
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("does not read a label's digits as a day ('NCT 127: 18 Oct')", () => {
    const one = `<div class="tkg-detail-card__group-info"><ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span><p>NCT 127: 18 Oct 2026, 12pm to 7pm at The Lawn (opp Fun Toast)</p></span></li></ul></div>`;
    const r = extractKallangDatesPanel(one);
    expect(r!.dates).toEqual(["2026-10-18"]);
    expect(r!.startTime).toBe("12:00");
    expect(r!.endTime).toBe("19:00");
  });

  it("still warns on a labelled line with no date at all", () => {
    resetStructureWarnings();
    const bad = `<div class="tkg-detail-card__group-info"><ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span><p>Big Bang: dates to be announced</p></span></li></ul></div>`;
    expect(extractKallangDatesPanel(bad)).toBeNull();
    expect(drainStructureWarnings()).toHaveLength(1);
  });
});

describe("start-only clock time ', from 7pm' (digest warning 2026-11-30)", () => {
  // The Kallang Waterfront (NYE) states only an opening time: "31 Dec 2026,
  // from 7pm". The time-suffix regex required a "X to Y" pair, so the suffix
  // stayed glued to the date, no family matched, the panel returned null and
  // the row fell back to dates[] with a 00:00 placeholder — midnight going
  // INTO New Year's Eve instead of 7pm on it.
  const html = () => fixture("detail-panel-from-time-2026-11-30.html");

  it("reads the date and the opening time, leaving the end open", () => {
    const r = extractKallangDatesPanel(html());
    expect(r).not.toBeNull();
    expect(r!.dates).toEqual(["2026-12-31"]);
    expect(r!.startTime).toBe("19:00");
    expect(r!.endTime).toBeNull();
  });

  it("reports nothing to the digest once the line parses", () => {
    resetStructureWarnings();
    extractKallangDatesPanel(html());
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("reads a minute-precise opening time with a spot after it", () => {
    const one = `<div class="tkg-detail-card__group-info"><ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span><p>Big Bang: 17 &amp; 18 Oct 2026, from 7:30pm at Atrium</p></span></li></ul></div>`;
    const r = extractKallangDatesPanel(one);
    expect(r!.dates).toEqual(["2026-10-17", "2026-10-18"]);
    expect(r!.startTime).toBe("19:30");
    expect(r!.endTime).toBeNull();
  });

  it("still prefers the full 'X to Y' pair when both are stated", () => {
    const one = `<div class="tkg-detail-card__group-info"><ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span><p>3 Oct 2026, 12pm to 7pm</p></span></li></ul></div>`;
    const r = extractKallangDatesPanel(one);
    expect(r!.startTime).toBe("12:00");
    expect(r!.endTime).toBe("19:00");
  });

  it("does NOT read a registration window ('Now till 15 Dec 2026') as event days", () => {
    // Kallang Countdown 2027 Draws: the ballot closes 15 Dec, the event is
    // 31 Dec. Expanding "now till" into daily dates would invent 16 event days.
    //
    // Deliberate change, 2026-12-01: this used to pin ONE "unrecognised — new
    // format" warning (cfd6e4af). The shape is now recognised as a pre-event
    // window — it closes before every event day on the panel, so it cannot be
    // the event's run — and contributes no days and no warning. It was going to
    // fire daily until 15 Dec under "Parser structure changed", telling the
    // reader to re-read a page that had already been read. Re-verified live.
    resetStructureWarnings();
    const draws = `<div class="tkg-detail-card__group-info"><ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span><p>Fireworks Viewing Deck: Now till 15 Dec 2026</p><p>The Kallang Pass: 31 Dec 2026</p></span></li></ul></div>`;
    const r = extractKallangDatesPanel(draws);
    expect(r!.dates).toEqual(["2026-12-31"]);
    expect(drainStructureWarnings()).toEqual([]);
  });
});

describe("pre-event 'Now till' window (digest warning 2026-12-01)", () => {
  const panel = (...lines: string[]) =>
    `<div class="tkg-detail-card__group-info"><ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span>${lines.map((l) => `<p>${l}</p>`).join("")}</span></li></ul></div>`;

  beforeEach(() => resetStructureWarnings());

  it("recognises 'Now until' the same way", () => {
    const r = extractKallangDatesPanel(
      panel("Ballot: Now until 1 Dec 2026", "Show: 5 & 6 Dec 2026"),
    );
    expect(r!.dates).toEqual(["2026-12-05", "2026-12-06"]);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("still warns when the window runs into the event days — it may BE the run", () => {
    // An exhibition "Now till 20 Dec" next to a 10 Dec talk: the window does
    // not close before the event, so nothing proves it is a ballot.
    const r = extractKallangDatesPanel(
      panel("Exhibition: Now till 20 Dec 2026", "Artist talk: 10 Dec 2026"),
    );
    expect(r!.dates).toEqual(["2026-12-10"]);
    const w = drainStructureWarnings();
    expect(w).toHaveLength(1);
    expect(w[0].detail).toContain("1 of 2 date line(s) unrecognised");
  });

  it("still warns when the window closes ON an event day", () => {
    extractKallangDatesPanel(panel("Ballot: Now till 31 Dec 2026", "Countdown: 31 Dec 2026"));
    expect(drainStructureWarnings()).toHaveLength(1);
  });

  it("still reports 'no date parsed' when the window is the panel's only line", () => {
    // Nothing to compare it against, so it cannot be classified.
    expect(
      extractKallangDatesPanel(panel("Fireworks Viewing Deck: Now till 15 Dec 2026")),
    ).toBeNull();
    const w = drainStructureWarnings();
    expect(w).toHaveLength(1);
    expect(w[0].detail).toContain("no date parsed");
  });
});

describe("bare start-only clock time ', 8pm' (digest warning 2026-12-10..15)", () => {
  // Legacy Bumantara (Siti Nurhaliza) states its show time with no "from" and
  // no close: "10 April 2027, 8pm". Neither the "X to Y" pair nor the
  // ", from X" suffix matched, so ", 8pm" stayed glued to the date, no family
  // matched, and the digest reported "no date parsed from the calendar row"
  // six days running for a line that is perfectly well-formed.
  const html = () => fixture("detail-panel-bare-time-2026-12-15.html");
  const panel = (line: string) =>
    `<div class="tkg-detail-card__group-info"><ul class="tkg-icon-text"><li><i class="icon icon-calendar"></i><span><p>${line}</p></span></li></ul></div>`;

  beforeEach(() => resetStructureWarnings());

  it("reads the date and the show time, leaving the end open", () => {
    const r = extractKallangDatesPanel(html());
    expect(r).not.toBeNull();
    expect(r!.dates).toEqual(["2027-04-10"]);
    expect(r!.startTime).toBe("20:00");
    expect(r!.endTime).toBeNull();
  });

  it("reports nothing to the digest once the line parses", () => {
    extractKallangDatesPanel(html());
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("reads a minute-precise bare time on a labelled day list with a spot after it", () => {
    const r = extractKallangDatesPanel(panel("Big Bang: 17 &amp; 18 Oct 2026, 7:30pm at Atrium"));
    expect(r!.dates).toEqual(["2026-10-17", "2026-10-18"]);
    expect(r!.startTime).toBe("19:30");
    expect(r!.endTime).toBeNull();
  });

  it("still prefers the full 'X to Y' pair and the ', from X' suffix", () => {
    expect(extractKallangDatesPanel(panel("3 Oct 2026, 12pm to 7pm"))!.endTime).toBe("19:00");
    expect(extractKallangDatesPanel(panel("31 Dec 2026, from 7pm"))!.startTime).toBe("19:00");
  });

  it("still warns when the text after the comma is not a clock time", () => {
    expect(extractKallangDatesPanel(panel("10 April 2027, evening"))).toBeNull();
    expect(drainStructureWarnings()[0].detail).toContain("no date parsed");
  });
});

describe("a clock row with 'till' (Cheers to 2027, 2026-12-25)", () => {
  it("reads the opening and the closing hour", () => {
    const r = extractKallangDatesPanel(fixture("detail-hours-till-2026-12-25.html"));
    expect(r!.dates).toHaveLength(21);
    expect([r!.startTime, r!.endTime]).toEqual(["11:00", "21:00"]);
  });

  // #868: five evenings were stored as over at 9pm.
  const hours = (row: string) =>
    fixture("detail-hours-till-2026-12-25.html").replace(/11AM till 9PM[^<]*/, row);
  const laterEnds = (row: string) => {
    resetStructureWarnings();
    const { laterEnds } = extractKallangDatesPanel(hours(row))!;
    return laterEnds && [...laterEnds].map(([date, end]) => `${date} ${end}`);
  };

  it("reads the evenings on which it closes later", () => {
    const row = "11AM till 9PM. Extended to 12AM on 17, 19, 20, 22, 31 Dec";
    expect(fixture("detail-hours-till-2026-12-25.html")).toContain(row);
    expect(laterEnds(row)).toEqual([
      "2026-12-17 00:00",
      "2026-12-19 00:00",
      "2026-12-20 00:00",
      "2026-12-22 00:00",
      "2026-12-31 00:00",
    ]);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("finds the year of a day on the other side of New Year", () => {
    expect(laterEnds("11AM - 9PM (extended till 11:30PM on 2 &amp; 3 Jan)")).toEqual([
      "2027-01-02 23:30",
      "2027-01-03 23:30",
    ]);
  });

  it.each([
    ["a day outside the event", "11AM till 9PM. Extended to 12AM on 3 &amp; 4 Jan"],
    ["a day that is no number", "11AM till 9PM. Extended to 12AM on Christmas Eve"],
    ["no clock", "11AM till 9PM. Extended hours on 31 Dec"],
    ["more than these days", "11AM till 9PM. Extended to 12AM on 31 Dec, closed on 1 Jan"],
  ])("reports %s, and keeps the hours of every day", (_what, row) => {
    expect(laterEnds(row)).toBeUndefined();
    expect(extractKallangDatesPanel(hours(row))).toMatchObject({
      startTime: "11:00",
      endTime: "21:00",
    });
    expect(drainStructureWarnings()[0]).toMatchObject({
      source: "sportshub",
      selector: "clock row: days that close later",
      kind: "unwritten",
      sample: row.replace("&amp;", "&"),
    });
  });

  it("does not report other words after the hours", () => {
    expect(laterEnds("11AM till 9PM (last entry 8PM)")).toBeUndefined();
    expect(drainStructureWarnings()).toEqual([]);
  });
});
