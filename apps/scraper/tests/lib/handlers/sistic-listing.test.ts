import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  sisticListingTimes,
  sisticListingToEvent,
  type SisticEvent,
} from "../../../src/lib/handlers/sistic-listing.js";
import { drainStructureWarnings } from "../../../src/lib/health/structure-warnings.js";

/** SkyPark on 2026-12-22, open since 2022. */
const SKYPARK: SisticEvent = {
  id: "17411",
  title: "SkyPark Observation Deck",
  alias: "cskypark2018",
  start_date: "Wed, 30 Nov 2022",
  end_date: "Fri, 31 Dec 2027",
  event_date: "Wed, 30 Nov - Fri, 31 Dec 2027",
  venue_name: "SkyPark Observation Deck, Level 56, Hotel Tower 3",
  primary_genre: "Lifestyle/Leisure",
  min_price: "31",
  max_price: "126",
  price: "S$31 - S$126",
  thumb_image: "/sites/default/files/2025-01/Skypark.jpg",
  tag_name: null,
};
const NOW = Date.parse("2026-12-24T03:00:00+08:00");

describe("sisticListingTimes", () => {
  // parseDateField reads the clock for a run that began more than six months ago.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  });
  afterEach(() => vi.useRealTimers());

  const times = (row: Partial<SisticEvent>, fromPipeline: [string, string | null] | null = null) =>
    sisticListingTimes({ ...SKYPARK, ...row }, "SkyPark", fromPipeline, NOW);

  it("takes the date of the pipeline first", () => {
    expect(times({}, ["2026-12-26T20:00:00+08:00", null])).toEqual({
      start: "2026-12-26T20:00:00+08:00",
      end: null,
      missed: false,
    });
  });

  it("reads the row's own dates when the pipeline has none", () => {
    expect(times({})).toEqual({
      start: "2022-11-30T00:00:00.000Z",
      end: "2027-12-31T00:00:00.000Z",
      missed: false,
    });
  });

  it("names a day that is not on the calendar, also beside a date of the pipeline", () => {
    drainStructureWarnings();
    times({ start_date: "Wed, 31 Feb 2027" }, ["2026-12-26T20:00:00+08:00", null]);
    expect(drainStructureWarnings()).toMatchObject([
      { source: "sistic", selector: "a day on the calendar" },
    ]);
  });

  it("puts a row without a readable date on today, and says so", () => {
    // 3am on the 24th in Singapore is still the 23rd in UTC.
    expect(times({ event_date: "TBC", start_date: "", end_date: "" })).toEqual({
      start: "2026-12-23T00:00:00.000Z",
      end: null,
      missed: true,
    });
  });
});

describe("sisticListingToEvent", () => {
  const TIMES = { start: "2022-11-30T00:00:00.000Z", end: "2027-12-31T00:00:00.000Z" };
  const event = (row: Partial<SisticEvent> = {}) =>
    sisticListingToEvent({ ...SKYPARK, ...row }, "cskypark2018", "SkyPark", {
      ...TIMES,
      missed: false,
    });

  it("writes the row from the listing alone", () => {
    expect(event()).toMatchObject({
      title: "SkyPark",
      description: "SkyPark Observation Deck, Level 56, Hotel Tower 3",
      start_time: TIMES.start,
      end_time: TIMES.end,
      price_min: 31,
      price_max: 126,
      is_free: false,
      image_url: "https://www.sistic.com.sg/sites/default/files/2025-01/Skypark.jpg",
      source: "sistic",
      source_id: "cskypark2018",
      source_url: "https://www.sistic.com.sg/events/cskypark2018",
      raw_date_text: "Wed, 30 Nov - Fri, 31 Dec 2027",
    });
  });

  it.each([
    ["a minimum of 0", { min_price: "0", price: "S$0 - S$20" }, true],
    ["the word in the price text", { min_price: null, price: "Free admission" }, true],
    ["no minimum at all", { min_price: null, price: null }, false],
  ])("is free by %s: %j", (_, row, free) => {
    expect(event(row)).toMatchObject({ is_free: free, price_min: null });
  });

  it("keeps an image that has its own address, and has none for an empty one", () => {
    const image = "https://static.sistic.com.sg/a.jpg";
    expect(event({ thumb_image: image }).image_url).toBe(image);
    expect(event({ thumb_image: "" }).image_url).toBeNull();
  });
});
