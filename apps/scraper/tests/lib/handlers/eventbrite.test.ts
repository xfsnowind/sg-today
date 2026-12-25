import { describe, expect, it } from "vitest";
import {
  eventbriteToEvent,
  type EventbriteResult,
  priceFromTicketClasses,
  soldOutFromTicketClasses,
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
const toEvent = (over: Partial<EventbriteResult> = {}) => eventbriteToEvent(result(over));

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

  // #865: a visitor cannot pay the price of a ticket that is sold out or whose sale is over.
  const ticket = (value: number, on_sale_status?: string, currency = "SGD") => ({
    ...cost(value, currency),
    on_sale_status,
  });

  it.each<[string, Parameters<typeof priceFromTicketClasses>[0]["ticket_classes"], unknown]>([
    [
      // 2004018833277 on 2026-12-25: the site said "From $390", an hour of coaching
      // that was no longer sold. The event itself costs 1,580.
      "the tickets on sale, not the ones whose sale is over",
      [ticket(128000, "UNAVAILABLE"), ticket(158000, "AVAILABLE"), ticket(39000, "UNAVAILABLE")],
      { min: 1580, max: 1580 },
    ],
    [
      "the tickets on sale, not the ones that are gone or come later",
      [
        ticket(1000, "SOLD_OUT"),
        ticket(2000, "AVAILABLE"),
        ticket(3000, "AVAILABLE"),
        ticket(4000, "NOT_YET_ON_SALE"),
      ],
      { min: 20, max: 30 },
    ],
    [
      "the currency of the tickets on sale",
      [ticket(1000, "SOLD_OUT", "USD"), ticket(1500, "AVAILABLE", "SGD")],
      { min: 15, max: 15, currency: "SGD" },
    ],
    [
      "every ticket when all are sold out",
      [ticket(89900, "SOLD_OUT"), ticket(119900, "SOLD_OUT")],
      { min: 899, max: 1199 },
    ],
    [
      // 2005065402594 on 2026-12-25: the seven tickets were gone, "Meet and Greet" was not.
      "the tickets, not an extra beside them",
      [
        { ...ticket(2800, "SOLD_OUT"), category: "admission" },
        { ...ticket(8800, "SOLD_OUT"), category: "admission" },
        { ...ticket(800, "AVAILABLE"), category: "add_on" },
      ],
      { min: 28, max: 88 },
    ],
    [
      // Free entry with a paid extra: what such a card should say is #869.
      "the extras when nothing else has a price",
      [
        { ...ticket(0, "AVAILABLE"), category: "admission" },
        { ...ticket(1900, "AVAILABLE"), category: "add_on" },
      ],
      { min: 19, max: 19 },
    ],
    [
      "every ticket when the sale has not begun",
      [ticket(2000, "NOT_YET_ON_SALE"), ticket(3000, "NOT_YET_ON_SALE")],
      { min: 20, max: 30 },
    ],
    [
      "every ticket when the sale is over",
      [ticket(2000, "UNAVAILABLE"), ticket(3000, "SOLD_OUT")],
      { min: 20, max: 30 },
    ],
    ["every ticket when none has a status", [ticket(2000), ticket(3000)], { min: 20, max: 30 }],
    // What to show for a free ticket beside paid ones waits for the owner (#869).
    [
      "every paid ticket when only a free one is on sale",
      [ticket(0, "AVAILABLE"), ticket(2000, "SOLD_OUT"), ticket(3000, "UNAVAILABLE")],
      { min: 20, max: 30 },
    ],
    [
      "no hidden ticket and no donation, though they are on sale",
      [
        { ...ticket(500, "AVAILABLE"), donation: true },
        { ...ticket(700, "AVAILABLE"), hidden: true },
        ticket(1800, "SOLD_OUT"),
      ],
      { min: 18, max: 18 },
    ],
  ])("takes the range from %s", (_what, ticket_classes, expected) => {
    expect(priceFromTicketClasses({ is_free: false, ticket_classes })).toMatchObject(
      expected as object,
    );
  });
});

describe("soldOutFromTicketClasses (#865)", () => {
  const ticket = (on_sale_status?: string, extra: object = {}) => ({
    cost: { value: 3000, currency: "SGD" },
    on_sale_status,
    ...extra,
  });

  it.each<[string, Parameters<typeof soldOutFromTicketClasses>[0]["ticket_classes"], boolean]>([
    ["every ticket is sold out", [ticket("SOLD_OUT"), ticket("SOLD_OUT")], true],
    ["one ticket is on sale", [ticket("SOLD_OUT"), ticket("AVAILABLE")], false],
    ["a free ticket is on sale", [ticket("SOLD_OUT"), ticket("AVAILABLE", { cost: {} })], false],
    [
      // 2007544712276 on 2026-12-25: "General Admission" was gone, "Buy me coffee!" was not.
      "only a donation is left",
      [ticket("SOLD_OUT"), ticket("AVAILABLE", { donation: true, cost: undefined })],
      true,
    ],
    [
      "only a ticket that visitors do not see is left",
      [ticket("SOLD_OUT"), ticket("AVAILABLE", { hidden: true })],
      true,
    ],
    [
      "only an extra is left, which lets nobody in",
      [ticket("SOLD_OUT", { category: "admission" }), ticket("AVAILABLE", { category: "add_on" })],
      true,
    ],
  ])("when %s", (_what, ticket_classes, expected) => {
    expect(soldOutFromTicketClasses({ ticket_classes })).toBe(expected);
  });

  it.each<[string, Parameters<typeof soldOutFromTicketClasses>[0]["ticket_classes"]]>([
    ["the sale has not begun", [ticket("NOT_YET_ON_SALE")]],
    ["more tickets come later", [ticket("SOLD_OUT"), ticket("NOT_YET_ON_SALE")]],
    ["the sale is over", [ticket("UNAVAILABLE"), ticket("SOLD_OUT")]],
    ["a ticket has no status", [ticket("SOLD_OUT"), ticket()]],
    ["there is only a donation", [ticket("AVAILABLE", { donation: true })]],
    ["there is only an extra", [ticket("AVAILABLE", { category: "add_on" })]],
    ["there is no ticket", []],
    ["the answer has no tickets", undefined],
  ])("says nothing when %s", (_what, ticket_classes) => {
    expect(soldOutFromTicketClasses({ ticket_classes })).toBeNull();
  });
});

describe("selectDescriptionCandidates", () => {
  const reasonFor = (over: Partial<EventbriteResult>) => {
    const eb = result(over);
    const insert = eventbriteToEvent(eb);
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
