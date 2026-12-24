import { describe, expect, it } from "vitest";
import {
  eventbriteToEvent,
  type EventbriteResult,
  priceFromTicketClasses,
  selectDescriptionCandidates,
} from "../../../src/lib/handlers/eventbrite.js";

const result = (over: Partial<EventbriteResult> = {}): EventbriteResult => ({
  id: "42",
  name: "A Show",
  summary: "A show in Singapore",
  start_date: "2027-01-09",
  start_time: "19:30",
  end_date: "2027-01-09",
  end_time: "21:00",
  timezone: "Asia/Singapore",
  is_free: false,
  ...over,
});
const toEvent = (over: Partial<EventbriteResult> = {}) =>
  eventbriteToEvent(result(over), { onSaleColumn: true });

describe("eventbriteToEvent", () => {
  it.each<[string, Partial<EventbriteResult>, string, string | null]>([
    ["reads Singapore times", {}, "2027-01-09T11:30:00.000Z", "2027-01-09T13:00:00.000Z"],
    [
      "reads the times of another zone",
      { timezone: "America/Toronto" },
      "2027-01-10T00:30:00.000Z",
      "2027-01-10T02:00:00.000Z",
    ],
    [
      "has no end when the API gives none",
      { end_date: undefined },
      "2027-01-09T11:30:00.000Z",
      null,
    ],
    [
      "ends a one-day listing on the last day its title names",
      { name: "Course 9-12 January 2027" },
      "2027-01-09T11:30:00.000Z",
      "2027-01-12T13:00:00.000Z",
    ],
    [
      "ignores a range in the title that is before the start (#582)",
      { name: "Cohort 1-3 March 2026" },
      "2027-01-09T11:30:00.000Z",
      "2027-01-09T13:00:00.000Z",
    ],
    [
      "ignores a range in the title that is no date (#611)",
      { name: "Ages 25-35 June 2027" },
      "2027-01-09T11:30:00.000Z",
      "2027-01-09T13:00:00.000Z",
    ],
  ])("%s", (_what, over, start, end) => {
    expect(toEvent(over)).toMatchObject({ start_time: start, end_time: end });
  });

  it("says that a sold-out state is known only when the API gave one", () => {
    expect(toEvent({ ticket_availability: { is_sold_out: false } })).toMatchObject({
      is_sold_out: false,
      is_sold_out_known: true,
    });
    expect(toEvent()).toMatchObject({ is_sold_out: false, is_sold_out_known: false });
  });

  it("has no is_sold_out_known key while the column is not deployed", () => {
    expect(eventbriteToEvent(result(), { onSaleColumn: false })).not.toHaveProperty(
      "is_sold_out_known",
    );
  });

  it("keeps a result with no id, under the id 'undefined'", () => {
    expect(toEvent({ id: undefined }).source_id).toBe("undefined");
  });
});

describe("priceFromTicketClasses", () => {
  const cost = (value: number, currency = "SGD") => ({ cost: { value, currency } });
  const free = { min: 0, max: 0, currency: "SGD", isFree: true };

  it.each<[string, Parameters<typeof priceFromTicketClasses>[0], unknown]>([
    [
      "the lowest and the highest cost",
      { ticket_classes: [cost(4000), cost(2550)] },
      { min: 25.5, max: 40, currency: "SGD", isFree: false },
    ],
    [
      "no donation, hidden or zero-cost ticket",
      {
        ticket_classes: [
          { donation: true, ...cost(100) },
          { hidden: true, ...cost(9900) },
          cost(0),
          cost(1500, "USD"),
        ],
      },
      { min: 15, max: 15, currency: "USD", isFree: false },
    ],
    ["free only when the API says so", { is_free: true, ticket_classes: [cost(0)] }, free],
    ["nothing when no ticket has a cost", { ticket_classes: [cost(0)] }, null],
    ["nothing from an answer with no tickets", {}, null],
  ])("reads %s", (_what, answer, expected) => {
    expect(priceFromTicketClasses(answer)).toEqual(expected);
  });
});

describe("selectDescriptionCandidates", () => {
  const reasonFor = (over: Partial<EventbriteResult>) => {
    const eb = result(over);
    const insert = eventbriteToEvent(eb, { onSaleColumn: true });
    return selectDescriptionCandidates([{ eb, insert }]).map(({ reason }) => reason);
  };

  it.each<[string, Partial<EventbriteResult>, string[]]>([
    ["an event with a clock time", {}, []],
    ["an event at 08:00 SGT, which is UTC midnight", { start_time: "08:00" }, ["midnight"]],
    [
      "a long run whose title names a weekday",
      { name: "Every Tuesday Yoga", end_date: "2027-03-30" },
      ["multi-day"],
    ],
    [
      "a long run whose title names a month",
      { name: "Jan 2027 term", end_date: "2027-01-30" },
      ["multi-day"],
    ],
    [
      "a long run whose summary says that it is weekly",
      { summary: "A weekly class", end_date: "2027-01-30" },
      ["multi-day"],
    ],
    ["a long run with no such word", { end_date: "2027-01-30" }, []],
    ["a weekly event of one day", { name: "Every Tuesday Yoga" }, []],
  ])("%s", (_what, over, expected) => {
    expect(reasonFor(over)).toEqual(expected);
  });
});
