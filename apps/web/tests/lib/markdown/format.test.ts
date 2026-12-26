import { describe, it, expect } from "vitest";
import {
  formatEventCard,
  formatPriceLine,
  formatWhenLine,
  formatVenueLine,
} from "@/lib/markdown/format";
import type { Event, Venue } from "@sg-today/types";

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "v1",
    name: "Esplanade",
    address: "1 Esplanade Drive",
    area: "Marina Bay",
    location: null,
    website: null,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "e1",
    title: "Test Concert",
    description: "An evening of jazz at the bay.",
    language: "en",
    start_time: "2026-04-25T11:00:00.000Z", // 7pm SGT
    end_time: "2026-04-25T14:00:00.000Z", // 10pm SGT
    venue_id: "v1",
    category: ["music"],
    price_min: 25,
    price_max: 50,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: "https://example.com/tickets",
    image_url: null,
    source: "sistic",
    source_id: "abc",
    source_url: "https://sistic.example/abc",
    status: "active",
    created_at: "2026-04-01T00:00:00.000Z",
    updated_at: "2026-04-01T00:00:00.000Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue: makeVenue(),
    ...overrides,
  };
}

describe("formatPriceLine", () => {
  it("returns 'Free' when is_free is true", () => {
    expect(formatPriceLine(makeEvent({ is_free: true, price_min: null, price_max: null }))).toBe(
      "Free",
    );
  });

  it("returns a single price when min equals max", () => {
    expect(formatPriceLine(makeEvent({ price_min: 25, price_max: 25 }))).toBe("S$25");
  });

  it("returns a price range when min and max differ", () => {
    expect(formatPriceLine(makeEvent({ price_min: 25, price_max: 50 }))).toBe("S$25–S$50");
  });

  it("returns 'From S$N' when only min is known", () => {
    expect(formatPriceLine(makeEvent({ price_min: 25, price_max: null }))).toBe("From S$25");
  });

  it("returns empty when no price info and not flagged free", () => {
    expect(formatPriceLine(makeEvent({ price_min: null, price_max: null, is_free: false }))).toBe(
      "",
    );
  });
});

describe("formatWhenLine", () => {
  it("renders SGT date and time range", () => {
    const line = formatWhenLine(makeEvent());
    // 25 Apr 2026 in SGT, 7pm–10pm
    expect(line).toContain("25 Apr");
    expect(line).toMatch(/7:00\s*pm/i);
    expect(line).toMatch(/10:00\s*pm/i);
  });

  it("renders 'all day' when start is SGT midnight and no end_time", () => {
    const ev = makeEvent({
      start_time: "2026-04-24T16:00:00.000Z", // 25 Apr 00:00 SGT
      end_time: null,
    });
    const line = formatWhenLine(ev);
    expect(line).toContain("25 Apr");
    expect(line.toLowerCase()).toContain("all day");
  });

  it("renders a date range for multi-day exhibitions", () => {
    const ev = makeEvent({
      start_time: "2026-04-24T16:00:00.000Z", // 25 Apr 00:00 SGT
      end_time: "2026-05-30T16:00:00.000Z", // 31 May 00:00 SGT, the last day (#505)
    });
    const line = formatWhenLine(ev);
    expect(line).toContain("25 Apr");
    expect(line).toContain("31 May");
    expect(line).toContain("→");
  });

  it("names both days of two days without a clock (#505)", () => {
    const days = (start: string, end: string) =>
      formatWhenLine(
        makeEvent({ start_time: `${start}T00:00:00+08:00`, end_time: `${end}T00:00:00+08:00` }),
      );
    expect(days("2027-01-09", "2027-01-10")).toBe("9 Jan → 10 Jan");
    expect(days("2027-01-09", "2027-01-09")).toBe("Sat 9 Jan · all day");
  });

  // nparks has one: 12 Jan 09:00 with 12 Jan 00:00 as its end.
  it("gives no end time to an event whose end is the midnight before it starts (#182)", () => {
    const event = makeEvent({
      start_time: "2026-01-12T09:00:00+08:00",
      end_time: "2026-01-12T00:00:00+08:00",
    });
    expect(formatWhenLine(event)).toBe("Mon 12 Jan · 9:00am");
  });

  describe("an all-day row (the exhibitions page)", () => {
    it("renders a multi-day span as dates whatever its clock times", () => {
      const ev = makeEvent({
        start_time: "2026-11-01T01:00:00.000Z", // 1 Nov 09:00 SGT
        end_time: "2027-01-31T13:00:00.000Z", // 31 Jan 21:00 SGT, the last day
      });
      expect(formatWhenLine(ev, { allDay: true })).toBe("1 Nov 2026 → 31 Jan 2027");
    });

    it("reads a midnight end as the last day (changed by #505)", () => {
      const ev = makeEvent({
        start_time: "2026-04-24T00:00:00.000Z", // 24 Apr 08:00 SGT
        end_time: "2026-05-30T16:00:00.000Z", // 31 May 00:00 SGT
      });
      expect(formatWhenLine(ev, { allDay: true })).toBe("24 Apr → 31 May");
    });

    it("names the years when the span crosses one", () => {
      // NatGallery's OUTBOUND read "26 May → 26 May" without them.
      const ev = makeEvent({
        start_time: "2025-05-26T03:33:00.000Z",
        end_time: "2030-05-26T03:34:00.000Z",
      });
      expect(formatWhenLine(ev, { allDay: true })).toBe("26 May 2025 → 26 May 2030");
    });

    it("keeps a single day's time", () => {
      const ev = makeEvent({
        source: "gbtb",
        start_time: "2026-04-25T01:00:00.000Z", // 25 Apr 09:00 SGT
        end_time: "2026-04-25T16:00:00.000Z", // 26 Apr 00:00 SGT: no second day
      });
      expect(formatWhenLine(ev, { allDay: true })).toBe("Sat 25 Apr · 9:00am");
    });
  });

  it("keeps the start time of a timed event that crosses midnight", () => {
    const ev = makeEvent({
      start_time: "2026-04-25T14:00:00.000Z", // 25 Apr 22:00 SGT
      end_time: "2026-04-25T19:00:00.000Z", // 26 Apr 03:00 SGT
    });
    expect(formatWhenLine(ev)).toMatch(/25 Apr · 10:00\s*pm$/i);
  });

  describe("a timed event that ends on another day (#752)", () => {
    const timed = (start: string, end: string, more: Partial<Event> = {}) =>
      formatWhenLine(
        makeEvent({
          source: "onepa",
          start_time: `${start}:00+08:00`,
          end_time: `${end}:00+08:00`,
          ...more,
        }),
      );

    it("names the last day of a run, with its hours behind the dates", () => {
      expect(timed("2026-12-12T10:00", "2027-05-31T13:00")).toBe(
        "12 Dec 2026 → 31 May 2027 · 10:00am–1:00pm",
      );
      expect(timed("2027-03-01T09:00", "2027-03-05T09:00")).toBe("1 Mar → 5 Mar · 9:00am");
    });

    it("leaves out the clock of an all-day row: visitsg's 8:00am is a placeholder", () => {
      expect(timed("2026-12-02T08:00", "2027-02-28T08:00", { source: "visitsg" })).toBe(
        "2 Dec 2026 → 28 Feb 2027",
      );
    });

    it("keeps the clock of an all-day row that starts at 10:00 or later: that one is real", () => {
      expect(timed("2027-04-02T20:00", "2027-04-04T21:00", { source: "sistic" })).toBe(
        "2 Apr → 4 Apr · 8:00pm–9:00pm",
      );
    });

    it("leaves out an end clock before the start clock: the last day has other hours", () => {
      expect(timed("2027-04-16T19:30", "2027-04-17T17:20")).toBe("16 Apr → 17 Apr · 7:30pm");
    });

    it("leaves out the clock when the start has none", () => {
      expect(timed("2027-01-15T00:00", "2027-01-17T22:00")).toBe("15 Jan → 17 Jan");
    });

    it("keeps the line of a night out, which is shorter than 18 hours", () => {
      expect(timed("2026-12-31T17:00", "2027-01-01T10:59")).toBe("Thu 31 Dec · 5:00pm");
      expect(timed("2026-12-31T17:00", "2027-01-01T11:00")).toBe(
        "31 Dec 2026 → 1 Jan 2027 · 5:00pm",
      );
    });

    it("names the last day of a run whose end has no clock (#182)", () => {
      expect(timed("2027-01-06T15:00", "2027-01-31T00:00")).toBe("6 Jan → 31 Jan · 3:00pm");
      expect(timed("2026-12-30T20:00", "2026-12-31T00:00", { source: "sistic" })).toBe(
        "30 Dec → 31 Dec · 8:00pm",
      );
    });

    it("keeps one day for a party until 12 am", () => {
      expect(timed("2026-12-31T20:00", "2027-01-01T00:00", { source: "eventbrite" })).toBe(
        "Thu 31 Dec · 8:00pm",
      );
    });
  });

  it("names the session of a recurring event, not its series", () => {
    // As getEvents lists one: the session's own times, the series' in _parent_*.
    const session = makeEvent({
      start_time: "2026-05-02T11:00:00.000Z",
      end_time: "2026-05-02T14:00:00.000Z",
      is_recurring: true,
      _occurrence_date: "2026-05-02",
      _parent_start_time: "2026-04-25T11:00:00.000Z",
      _parent_end_time: "2026-06-27T14:00:00.000Z",
    });
    expect(formatWhenLine(session)).toBe("Sat 2 May · 7:00pm–10:00pm");
  });
});

describe("formatVenueLine", () => {
  it("returns 'Name, Area' when both are known", () => {
    expect(formatVenueLine(makeVenue())).toBe("Esplanade, Marina Bay");
  });

  it("returns name only when area is missing", () => {
    expect(formatVenueLine(makeVenue({ area: null }))).toBe("Esplanade");
  });

  it("returns empty for null venue", () => {
    expect(formatVenueLine(null)).toBe("");
    expect(formatVenueLine(undefined)).toBe("");
  });
});

describe("formatEventCard", () => {
  it("includes title, when, where, price, source for a full event", () => {
    const md = formatEventCard(makeEvent());
    expect(md).toContain("### Test Concert");
    expect(md).toContain("**When:**");
    expect(md).toMatch(/25 Apr/);
    expect(md).toContain("**Where:** Esplanade, Marina Bay");
    expect(md).toContain("**Price:** S$25–S$50");
    expect(md).toContain("**Source:** [SISTIC](https://sistic.example/abc)");
    expect(md).toContain("An evening of jazz at the bay.");
  });

  // #60 changed this deliberately: the flag alone is no longer believed.
  // Before, ANY `is_sold_out: true` printed "Sold out" — but 13 of 16 scrapers
  // hardcode that column without ever checking, so the statement was made on
  // an unset value. `is_sold_out_known` is what separates a real observation
  // from "nobody looked", and the case below pins the old behaviour as gone
  // on purpose rather than by accident.
  it("flags sold-out events a source actually observed", () => {
    const md = formatEventCard(makeEvent({ is_sold_out: true, is_sold_out_known: true }));
    expect(md).toMatch(/sold out/i);
  });

  it("no longer flags an unobserved sold-out flag (changed by #60)", () => {
    const md = formatEventCard(makeEvent({ is_sold_out: true, is_sold_out_known: false }));
    expect(md).not.toMatch(/sold out/i);
  });

  it("flags cancelled events", () => {
    const md = formatEventCard(makeEvent({ status: "cancelled" }));
    expect(md).toMatch(/cancelled/i);
  });

  it("renders 'Free' for free events", () => {
    const md = formatEventCard(makeEvent({ is_free: true, price_min: null, price_max: null }));
    expect(md).toContain("**Price:** Free");
  });

  it("omits the venue line when there is no venue", () => {
    const md = formatEventCard(makeEvent({ venue: null }));
    expect(md).not.toContain("**Where:**");
  });

  it("omits the price line when no price info is available", () => {
    const md = formatEventCard(makeEvent({ is_free: false, price_min: null, price_max: null }));
    expect(md).not.toContain("**Price:**");
  });

  it("omits the description block when description is null", () => {
    const md = formatEventCard(makeEvent({ description: null }));
    // Card should still have the bullet block but no trailing prose
    expect(md).toContain("### Test Concert");
    expect(md.trim().endsWith(")")).toBe(true);
  });

  it("falls back to ticket_url when source_url is null", () => {
    const md = formatEventCard(
      makeEvent({ source_url: null, ticket_url: "https://example.com/t" }),
    );
    expect(md).toContain("**Source:** [SISTIC](https://example.com/t)");
  });

  it("strips HTML tags from descriptions", () => {
    const md = formatEventCard(makeEvent({ description: "<p>Hello <strong>world</strong></p>" }));
    expect(md).toContain("Hello world");
    expect(md).not.toContain("<p>");
    expect(md).not.toContain("<strong>");
  });

  // #737: the title of the exhibition lost its first word.
  it("keeps words between angle brackets that are no HTML tag", () => {
    const describe = (description: string) => formatEventCard(makeEvent({ description }));

    expect(
      describe("Southeast Asia’s history, < SILENCE > GROUND offers a sanctuary.<br>Free."),
    ).toContain("history, < SILENCE > GROUND offers a sanctuary. Free.");
    expect(describe("**=>** [Join](https://ksug.ai/sg-50) **<=** **Virtual** **=>**")).toContain(
      "**=>** [Join](https://ksug.ai/sg-50) **<=** **Virtual** **=>**",
    );
    expect(describe("See you <!-- draft > 1 --> there<BR/>")).toContain("See you there");
  });

  // Meetup descriptions are markdown, and its titles can have line breaks (#762).
  it("has one heading, with the whole title in it", () => {
    const headings = (over: Partial<Event>) =>
      formatEventCard(makeEvent(over))
        .split("\n")
        .filter((line) => /^#{1,6}( |$)/.test(line));

    expect(
      headings({
        title: "NY Eve Game\n31st Dec, Thu 4hrs \r\n Punggol Court",
        description: "## Overview\n\nBring water.",
      }),
    ).toEqual(["### NY Eve Game 31st Dec, Thu 4hrs Punggol Court"]);
    expect(headings({ description: "# ## <b>Overview</b>" })).toEqual(["### Test Concert"]);
    expect(headings({ description: "##" })).toEqual(["### Test Concert"]);
  });

  it("keeps the words behind the # of a description, and a # that makes no heading", () => {
    const text = (description: string) =>
      formatEventCard(makeEvent({ description })).split("\n").at(-1);

    expect(text("## Overview\n\nBring water.")).toBe("Overview Bring water.");
    expect(text("#ArtSG is back")).toBe("#ArtSG is back");
    expect(text("Learn C# and # signs")).toBe("Learn C# and # signs");
  });

  it("trims very long descriptions", () => {
    const long = "Sentence. ".repeat(80); // ~720 chars
    const md = formatEventCard(makeEvent({ description: long }));
    // Description portion (after the bullet block) should be capped
    const lines = md.split("\n");
    const descIdx = lines.findIndex((l, i) => i > 0 && l.length > 60 && !l.startsWith("-"));
    expect(descIdx).toBeGreaterThan(0);
    expect(lines[descIdx].length).toBeLessThan(500);
  });
});
