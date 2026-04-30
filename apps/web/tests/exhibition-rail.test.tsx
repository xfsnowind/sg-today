import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExhibitionRail, RAIL_MAX } from "@/components/exhibition-rail";
import type { Event } from "@sg-today/types";

function makeEvent(id: string, source = "natgallery"): Event {
  return {
    id,
    title: `Exhibition ${id}`,
    description: null,
    language: "en",
    start_time: "2026-01-01T02:00:00Z",
    end_time: "2026-12-31T11:00:00Z",
    venue_id: null,
    category: [],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    ticket_url: null,
    image_url: null,
    source,
    source_id: id,
    source_url: `https://example.com/${id}`,
    status: "active",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    raw_date_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    venue: {
      id: "v",
      name: "National Gallery",
      address: null,
      area: null,
      location: null,
      website: null,
    },
  };
}

describe("<ExhibitionRail>", () => {
  it("returns null when no exhibitions", () => {
    const { container } = render(<ExhibitionRail events={[]} dateFilter="today" />);
    expect(container.firstChild).toBeNull();
  });

  it("renders up to RAIL_MAX cards plus end card when overflow", () => {
    const events = Array.from({ length: RAIL_MAX + 5 }, (_, i) => makeEvent(String(i)));
    render(<ExhibitionRail events={events} dateFilter="today" />);
    const cards = screen.getAllByText(/Exhibition \d+/);
    expect(cards.length).toBeLessThanOrEqual(RAIL_MAX);
    expect(screen.getByText(/Browse all exhibitions/)).toBeInTheDocument();
  });

  it("renders header See all link with total count", () => {
    const events = Array.from({ length: 12 }, (_, i) => makeEvent(String(i)));
    render(<ExhibitionRail events={events} dateFilter="today" />);
    expect(screen.getByRole("link", { name: /See all 12/ })).toBeInTheDocument();
  });

  it("does not render end card when count <= RAIL_MAX", () => {
    const events = Array.from({ length: 3 }, (_, i) => makeEvent(String(i)));
    render(<ExhibitionRail events={events} dateFilter="today" />);
    expect(screen.queryByText(/Browse all exhibitions/)).toBeNull();
    expect(screen.getByRole("link", { name: /See all 3/ })).toBeInTheDocument();
  });
});
