/**
 * Where a page of the Kallang is asked for the hour of a show, and in which order. The
 * wordings that each place takes, and the runs of several days, are in
 * `tests/sources/sports-hub.test.ts` and `sports-hub-aem.test.ts`, through the scrape.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";
import { applyKallangTime, type ClocklessRun } from "../../../src/lib/handlers/sportshub-time.js";

const MIDNIGHT = "2027-03-06T00:00:00+08:00";

let log: string[];
beforeEach(() => {
  log = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => void log.push(line));
});
afterEach(() => vi.restoreAllMocks());

/** The start of a show on 6 March 2027 after its page was asked, and the line in the log. */
function ask(html: string, run: ClocklessRun | null = null) {
  const event = { title: "Show", start_time: MIDNIGHT, end_time: null } as ScraperEvent;
  applyKallangTime(event, { html, prose: html }, run);
  return { start: event.start_time, log };
}
const at = (hour: string, words: string | null) => {
  const start = `2027-03-06T${hour}:00+08:00`;
  return { start, log: words ? [`[sportshub] ${words} "Show" → ${start}`] : [] };
};
const nothing = { start: MIDNIGHT, log: [] };

const jsonLd = `<script type="application/ld+json">${JSON.stringify({
  "@type": "MusicEvent",
  startDate: "2027-03-06T21:00:00+08:00",
})}</script>`;
const card = (label: string, value: string) => `<section>
  <div class="tkg-text-card__title"><h4>${label}</h4></div>
  <div class="tkg-text-card__icon-title"><p>${value}</p></div>
</section>`;

describe("applyKallangTime", () => {
  /** Every place on a page without cards, the first asked first. */
  const places = [
    { html: jsonLd, hour: "21:00", words: "Enriched from JSON-LD" },
    { html: "<p>Show Time: 6PM</p>", hour: "18:00", words: "Enriched" },
    { html: "<p>Doors open time: 4PM, show 5PM</p>", hour: "17:00", words: "Enriched" },
    { html: "<p>Open 10AM - 9PM</p>", hour: "10:00", words: "Enriched" },
    { html: "<p>It is happening at the stadium at 3pm</p>", hour: "15:00", words: "Enriched" },
  ];

  it.each(places.map((place, i) => ({ ...place, left: places.slice(i) })))(
    "takes $hour when the $left.length last places have an hour, wherever they stand",
    ({ left, hour, words }) => {
      const pieces = left.map((place) => place.html);
      const page = pieces.join("");
      const upsideDown = pieces.reverse().join("");

      expect(ask(page)).toEqual(at(hour, words));
      log = [];
      expect(ask(upsideDown)).toEqual(at(hour, words));
    },
  );

  it("changes nothing when no place has an hour", () => {
    expect(ask("<p>The doors open early</p>")).toEqual(nothing);
  });

  const text = places
    .slice(1)
    .map((place) => place.html)
    .join("");

  it("takes the hour of the Event Time card before one in the text", () => {
    expect(ask(text + card("Event Time", "8PM"))).toEqual(
      at("20:00", "Enriched from Event Time panel"),
    );
    expect(ask(jsonLd + card("Event Time", "8PM")).start).toBe("2027-03-06T21:00:00+08:00");
  });

  it.each(["Event Time", "Doors Open Time"])(
    "takes no hour from the text of a page with cards when its %s card has none",
    (label) => {
      expect(ask(card(label, "") + text)).toEqual(nothing);
    },
  );

  describe("with the nights of a run", () => {
    const run = (...clocks: [string, string[]][]): ClocklessRun => ({
      days: ["2027-03-06", "2027-03-07"],
      clocks: new Map(clocks),
    });
    const page = card("Event Time", "8PM");

    it("takes the clock of the first night before the first one on the card", () => {
      expect(ask(page, run(["2027-03-07", ["20:00"]], ["2027-03-06", ["19:30"]]))).toEqual(
        at("19:30", null),
      );
    });

    it("leaves the first night at midnight when only another one has a clock", () => {
      expect(ask(page, run(["2027-03-07", ["20:00"]]))).toEqual(nothing);
    });

    it("takes the first clock of a card that names no night", () => {
      expect(ask(page, run()).start).toBe("2027-03-06T20:00:00+08:00");
      expect(ask(page, { ...run(), clocks: null }).start).toBe("2027-03-06T20:00:00+08:00");
    });
  });
});
