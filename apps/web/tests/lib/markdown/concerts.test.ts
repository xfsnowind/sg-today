import { describe, it, expect } from "vitest";
import type { Event } from "@sg-today/types";
import { renderConcertsMarkdown } from "@/lib/markdown/concerts";

function ev(over: Partial<Event> & { id: string }): Event {
  return {
    // `...over` comes last, so these are defaults; spelling `id` here too
    // would just be shadowed by it.
    title: `Concert ${over.id}`,
    description: null,
    language: "en",
    start_time: over.start_time ?? "2026-12-01T12:00:00Z",
    end_time: null,
    venue_id: null,
    category: ["music"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "sistic",
    source_id: over.id,
    source_url: null,
    status: "active",
    created_at: "2026-09-01T00:00:00Z",
    updated_at: "2026-09-01T00:00:00Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    ...over,
  } as Event;
}

describe("renderConcertsMarkdown", () => {
  it("renders an empty state that still links to the page", () => {
    const md = renderConcertsMarkdown({ events: [] });
    expect(md).toContain("No upcoming concerts");
    expect(md).toContain("https://sgtoday.sg/concerts");
  });

  // Grouped by MONTH, not by the exhibition type taxonomy: a concert's useful
  // axis is when it plays, and every row here is the same "type".
  it("groups by month in chronological order", () => {
    const md = renderConcertsMarkdown({
      events: [
        ev({ id: "b", start_time: "2027-01-08T12:00:00Z" }),
        ev({ id: "a", start_time: "2026-10-02T12:00:00Z" }),
      ],
    });
    expect(md.indexOf("October 2026")).toBeLessThan(md.indexOf("January 2027"));
  });

  // A run's row carries `+08:00` (its nights are SGT), a one-night row the
  // `+00:00` PostgREST returns. Compared as strings, 12:00 sorts after 18:55.
  it("orders a month by the instant, whichever offset a row is written in", () => {
    const md = renderConcertsMarkdown({
      events: [
        ev({ id: "evening", start_time: "2026-12-26T10:55:00+00:00" }),
        ev({ id: "noon-run", start_time: "2026-12-26T12:00:00+08:00" }),
        ev({ id: "morning", start_time: "2026-12-26T02:00:00+00:00" }),
        ev({ id: "early-run", start_time: "2026-12-26T00:30:00+08:00" }),
        ev({ id: "day-before", start_time: "2026-12-25T15:00:00+00:00" }),
      ],
    });
    expect([...md.matchAll(/^### Concert (.+)$/gm)].map((m) => m[1])).toEqual([
      "day-before",
      "early-run",
      "morning",
      "noon-run",
      "evening",
    ]);
  });

  // Months must be SGT: a 2026-11-01T00:30+08:00 show is 2026-10-31T16:30Z, so
  // reading the month off the UTC string files it under the wrong month.
  it("buckets by the Singapore month, not the UTC one", () => {
    const md = renderConcertsMarkdown({
      events: [ev({ id: "sgt", start_time: "2026-10-31T16:30:00Z" })],
    });
    expect(md).toContain("November 2026");
    expect(md).not.toContain("October 2026");
  });

  describe("a run is listed at its next performance (#506)", () => {
    const run = (...performances: { start_time: string; end_time: string | null }[]) =>
      renderConcertsMarkdown({
        events: [ev({ id: "run", ...performances[0], _upcoming_performances: performances })],
      })
        .split("\n")
        .filter((line) => line.startsWith("- "));

    it("names the other nights with their times", () => {
      const night = (day: string, start: string) => ({
        start_time: `2027-01-${day}T${start}:00+08:00`,
        end_time: `2027-01-${day}T22:00:00+08:00`,
      });
      expect(run(night("16", "19:00"), night("17", "15:00"), night("17", "19:00"))).toEqual([
        "- **When:** Sat 16 Jan · 7:00pm–10:00pm",
        "- **Also on:** Sun 17 Jan · 3:00pm–10:00pm; Sun 17 Jan · 7:00pm–10:00pm",
      ]);
    });

    it("names the other days of a run without a clock", () => {
      const day = (d: string) => ({ start_time: `2027-01-${d}T00:00:00+08:00`, end_time: null });
      expect(run(day("08"), day("09"), day("10"))).toEqual([
        "- **When:** Fri 8 Jan · all day",
        "- **Also on:** Sat 9 Jan · all day; Sun 10 Jan · all day",
      ]);
    });

    it("adds no line to a single show", () => {
      const md = renderConcertsMarkdown({ events: [ev({ id: "one" })] });
      expect(md).toContain("**When:**");
      expect(md).not.toContain("**Also on:**");
    });
  });

  // The release time is the whole point of #60 — it has to reach the LLM
  // surface too, not just the rendered page.
  it("states when tickets went on sale", () => {
    const md = renderConcertsMarkdown({
      events: [ev({ id: "r", on_sale_at: "2026-08-28T02:00:00Z" })],
    });
    expect(md).toMatch(/on sale/i);
    expect(md).toContain("28 Aug 2026");
  });

  it("says nothing about a release time it does not have", () => {
    const md = renderConcertsMarkdown({ events: [ev({ id: "n", on_sale_at: null })] });
    expect(md).not.toMatch(/on sale/i);
  });

  // Same honesty gate as the badge and the JSON-LD: 13 of 16 scrapers hardcode
  // is_sold_out, so an unchecked flag must not be reported as fact.
  it("reports sold out only when a source observed it", () => {
    const observed = renderConcertsMarkdown({
      events: [ev({ id: "s", is_sold_out: true, is_sold_out_known: true })],
    });
    expect(observed).toMatch(/sold out/i);

    const unchecked = renderConcertsMarkdown({
      events: [ev({ id: "u", is_sold_out: true, is_sold_out_known: false })],
    });
    expect(unchecked).not.toMatch(/sold out/i);
  });
});
