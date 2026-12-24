/**
 * What `applyKallangDetail` hands back for one page: the rows of the show, and the run that
 * still has to be finished. Which day, hour and price a page gives is pinned through the
 * scrape, in `tests/sources/sports-hub*.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";
import { applyKallangDetail } from "../../../src/lib/handlers/sportshub-detail.js";
import { loadFixture } from "../../fixtures/_helpers/load.js";

beforeEach(() => void vi.spyOn(console, "log").mockImplementation(() => {}));

/** The show of a card, which has a day and no hour. */
const show = (): ScraperEvent => ({
  title: "The Show",
  description: null,
  start_time: "2026-07-01T00:00:00+08:00",
  end_time: null,
  is_free: false,
  ticket_url: null,
  image_url: null,
  source: "sportshub",
  source_id: "the-show",
  source_url: "https://www.thekallang.com.sg/en/things-to-do/events/the-show.html",
});

describe("applyKallangDetail", () => {
  it("gives back the show itself, changed by its page", () => {
    const event = show();

    const { rows, run } = applyKallangDetail(event, loadFixture("kallang", "anirudh-detail.html"));

    expect(rows).toEqual([event]);
    expect(rows[0]).toBe(event);
    expect(event).toMatchObject({ start_time: "2026-09-26T19:30:00+08:00", price_min: 175 });
    expect(run).toBeNull();
  });

  it("gives a row per match of a page that prices them apart", () => {
    const { rows } = applyKallangDetail(show(), loadFixture("kallang", "mizuho-detail.html"));

    expect(rows.map((row) => `${row.source_id} ${row.start_time} ${row.price_min}`)).toEqual([
      "the-show-2026-11-13 2026-11-13T20:00:00+08:00 28",
      "the-show-2026-11-14 2026-11-14T18:15:00+08:00 98",
      "the-show-2026-11-17 2026-11-17T18:00:00+08:00 98",
    ]);
  });

  it("leaves no run to finish when the matches are on days in a row", () => {
    const { rows, run } = applyKallangDetail(
      show(),
      `<div class="tkg-detail-card__group-info"><ul class="tkg-icon-text"><li>
         <i class="icon icon-calendar"></i><span><p>12 & 13 Mar 2027</p></span>
       </li></ul></div>
       <table>
         <tr><th>Category</th><th>12 Mar 2027</th><th>13 Mar 2027</th></tr>
         <tr><td>CAT 1</td><td>S$20</td><td>S$30</td></tr>
       </table>`,
    );

    expect(rows.map((row) => row.source_id)).toEqual([
      "the-show-2027-03-12",
      "the-show-2027-03-13",
    ]);
    expect(run).toBeNull();
  });

  it("gives back a run whose panel has no hour, with the clocks of its nights", () => {
    const { rows, run } = applyKallangDetail(show(), loadFixture("kallang", "jaychou-detail.html"));

    expect(rows).toHaveLength(1);
    expect(run).toEqual({
      days: ["2027-01-08", "2027-01-09", "2027-01-10"],
      clocks: new Map([
        ["2027-01-08", ["20:00"]],
        ["2027-01-09", ["19:30"]],
        ["2027-01-10", ["19:30"]],
      ]),
    });
  });

  it("gives back a run without clocks when no card names its nights", () => {
    const { run } = applyKallangDetail(show(), loadFixture("kallang", "pokemon-detail.html"));

    expect(run).toEqual({ days: ["2026-11-07", "2026-11-08"], clocks: null });
  });
});
