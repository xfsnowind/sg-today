import { afterEach, describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import type { Event } from "@sg-today/types";
import { StaticEventsForCrawlers } from "@/components/static-events";

// Tests for the #111 <dl> triplet restructure of the sr-only crawler payload.
// Each <li> now exposes When/Where/Cost as <dt>/<dd> pairs so LLMs (ChatGPT,
// Perplexity, Claude) can extract them as structured fields rather than parsing
// inline prose. The visual experience is unchanged — the section stays
// sr-only.

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: "test-1",
    title: "Test Event",
    description: "A test event",
    language: "en",
    start_time: "2026-04-13T10:00:00Z",
    end_time: null,
    venue_id: null,
    category: ["arts"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "test",
    source_id: "test-1",
    source_url: null,
    status: "active",
    created_at: "2026-04-12T00:00:00Z",
    updated_at: "2026-04-12T00:00:00Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue: {
      id: "v1",
      name: "Esplanade",
      address: null,
      area: null,
      location: null,
      website: null,
    },
    ...overrides,
  };
}

describe("<StaticEventsForCrawlers>", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["both days and their years", {}, "17 Jan 2025 → 31 Dec 2027 · 11:30am"],
    ["no hours on a page of exhibitions", { allDay: true }, "17 Jan 2025 → 31 Dec 2027"],
  ])("writes %s for an event that runs for months (#772)", (_, props, when) => {
    const run = makeEvent({
      start_time: "2025-01-17T03:30:00Z",
      end_time: "2027-12-31T03:30:00Z",
    });
    const { container } = render(<StaticEventsForCrawlers events={[run]} {...props} />);
    expect(container.querySelector("dd")?.textContent).toBe(when);
  });

  it("lists every session of a series", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const sessions = ["2026-04-13T10:00:00Z", "2026-04-14T10:00:00Z"].map((start_time) =>
      makeEvent({ start_time }),
    );
    const { container } = render(<StaticEventsForCrawlers events={sessions} />);
    expect(
      [...container.querySelectorAll("dt + dd:nth-of-type(1)")].map((n) => n.textContent),
    ).toEqual(["Mon 13 Apr · 6:00pm", "Tue 14 Apr · 6:00pm"]);
    expect(logged).not.toHaveBeenCalled(); // React logs a key that two rows share
  });

  it("renders nothing when the event list is empty", () => {
    const { container } = render(<StaticEventsForCrawlers events={[]} />);
    expect(container.querySelector("section")).toBeNull();
  });

  it("emits a <dl> with When/Where/Cost <dt>/<dd> pairs per event (#111)", () => {
    const events = [makeEvent({ is_free: true })];
    const { container } = render(<StaticEventsForCrawlers events={events} />);
    const dl = container.querySelector("dl");
    expect(dl).not.toBeNull();
    const dts = Array.from(dl?.querySelectorAll("dt") ?? []).map((n) => n.textContent);
    const dds = Array.from(dl?.querySelectorAll("dd") ?? []).map((n) => n.textContent);
    expect(dts).toEqual(["When", "Where", "Cost"]);
    expect(dds[1]).toBe("Esplanade");
    expect(dds[2]).toBe("Free");
  });

  it("falls back to 'Singapore' when the event has no venue", () => {
    const events = [makeEvent({ venue: null })];
    const { container } = render(<StaticEventsForCrawlers events={events} />);
    const dds = Array.from(container.querySelectorAll("dd")).map((n) => n.textContent);
    expect(dds[1]).toBe("Singapore");
  });

  it("renders 'Sold out' as Cost when a source observed it", () => {
    const events = [makeEvent({ is_sold_out: true, is_sold_out_known: true })];
    const { container } = render(<StaticEventsForCrawlers events={events} />);
    const dds = Array.from(container.querySelectorAll("dd")).map((n) => n.textContent);
    expect(dds[2]).toBe("Sold out");
  });

  // 🚨 Same gate as the JSON-LD availability, for the same reason: 13 of 16
  // scrapers hardcode `is_sold_out` without checking, so this page — which
  // exists specifically to be read by crawlers and LLMs — must not tell them a
  // show is gone on the strength of a value nobody ever set.
  it("does not claim 'Sold out' when no source ever checked", () => {
    const events = [makeEvent({ is_sold_out: true, is_sold_out_known: false, price_min: 40 })];
    const { container } = render(<StaticEventsForCrawlers events={events} />);
    const dds = Array.from(container.querySelectorAll("dd")).map((n) => n.textContent);
    expect(dds[2]).not.toBe("Sold out");
  });

  it("renders an SGD price range when both min and max are set", () => {
    const events = [makeEvent({ price_min: 25, price_max: 80, currency: "SGD" })];
    const { container } = render(<StaticEventsForCrawlers events={events} />);
    const dds = Array.from(container.querySelectorAll("dd")).map((n) => n.textContent);
    expect(dds[2]).toBe("SGD 25-80");
  });

  it("renders a single SGD price when only price_min is set", () => {
    const events = [makeEvent({ price_min: 30 })];
    const { container } = render(<StaticEventsForCrawlers events={events} />);
    const dds = Array.from(container.querySelectorAll("dd")).map((n) => n.textContent);
    expect(dds[2]).toBe("SGD 30");
  });

  it("falls back to 'See source' when no pricing information is available", () => {
    const events = [makeEvent()];
    const { container } = render(<StaticEventsForCrawlers events={events} />);
    const dds = Array.from(container.querySelectorAll("dd")).map((n) => n.textContent);
    expect(dds[2]).toBe("See source");
  });

  it("keeps the entire crawler payload sr-only (no visible regression)", () => {
    const events = [makeEvent()];
    const { container } = render(<StaticEventsForCrawlers events={events} />);
    const section = container.querySelector("section");
    expect(section?.className).toContain("sr-only");
  });

  it("caps at the first 20 events", () => {
    const events = Array.from({ length: 25 }, (_, i) =>
      makeEvent({ id: `e-${i}`, source_id: `e-${i}`, title: `Event ${i}` }),
    );
    const { container } = render(<StaticEventsForCrawlers events={events} />);
    const items = container.querySelectorAll("li");
    expect(items.length).toBe(20);
  });
});
