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
      end_time: "2026-05-31T16:00:00.000Z", // 1 Jun 00:00 SGT (exclusive-style end)
    });
    const line = formatWhenLine(ev);
    expect(line).toContain("25 Apr");
    expect(line).toContain("31 May");
    expect(line).toContain("→");
  });

  describe("an all-day row (the exhibitions page)", () => {
    it("renders a multi-day span as dates whatever its clock times", () => {
      const ev = makeEvent({
        start_time: "2026-11-01T01:00:00.000Z", // 1 Nov 09:00 SGT
        end_time: "2027-01-31T13:00:00.000Z", // 31 Jan 21:00 SGT, the last day
      });
      expect(formatWhenLine(ev, { allDay: true })).toBe("1 Nov 2026 → 31 Jan 2027");
    });

    it("still reads a midnight end as exclusive", () => {
      const ev = makeEvent({
        start_time: "2026-04-24T00:00:00.000Z", // 24 Apr 08:00 SGT
        end_time: "2026-05-31T16:00:00.000Z", // 1 Jun 00:00 SGT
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
        start_time: "2026-04-25T01:00:00.000Z", // 25 Apr 09:00 SGT
        end_time: "2026-04-25T16:00:00.000Z", // 26 Apr 00:00 SGT: no second day
      });
      expect(formatWhenLine(ev, { allDay: true })).toBe(formatWhenLine(ev));
    });
  });

  it("keeps the start time of a timed event that crosses midnight", () => {
    const ev = makeEvent({
      start_time: "2026-04-25T14:00:00.000Z", // 25 Apr 22:00 SGT
      end_time: "2026-04-25T19:00:00.000Z", // 26 Apr 03:00 SGT
    });
    expect(formatWhenLine(ev)).toMatch(/25 Apr · 10:00\s*pm$/i);
  });

  it("uses occurrence_date when provided (recurring event)", () => {
    const ev = makeEvent({
      start_time: "2026-04-25T11:00:00.000Z",
      end_time: "2026-04-25T14:00:00.000Z",
      is_recurring: true,
    } as Partial<Event>);
    // Cast through unknown — occurrence_date is a query-layer-only field
    const withOccurrence = { ...ev, occurrence_date: "2026-05-02" } as Event & {
      occurrence_date: string;
    };
    const line = formatWhenLine(withOccurrence);
    expect(line).toContain("2 May");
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
