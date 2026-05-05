import React from "react";
import { describe, it, expect, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// Mock next-intl and i18n navigation (required by LocaleSwitcher in Nav/Footer)
vi.mock("next-intl", () => ({
  useLocale: () => "en",
}));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/exhibitions",
  useRouter: () => ({ replace: vi.fn() }),
  Link: ({
    children,
    href,
    ...rest
  }: { children: React.ReactNode; href: string } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { fireEvent, render, screen } from "@testing-library/react";
import { ExhibitionsClient } from "@/app/[locale]/exhibitions/exhibitions-client";
import type { Event } from "@sg-today/types";

function makeEvent(id: string, source: string, title = `Ev ${id}`): Event {
  return {
    id,
    title,
    description: null,
    language: "en",
    start_time: "2026-01-01T00:00:00+08:00",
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
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    venue: { id: "v", name: "Venue", address: null, area: null, location: null, website: null },
  };
}

describe("<ExhibitionsClient>", () => {
  it("renders type sections for each non-empty type (>=3 events)", () => {
    // Use sources that are in NO_TIME_SOURCES so isAllDayEvent() keeps them.
    // visitsg + zoo title is the supported path into wildlife_nature.
    const events = [
      ...Array.from({ length: 3 }, (_, i) => makeEvent(`a${i}`, "natgallery")),
      ...Array.from({ length: 3 }, (_, i) => makeEvent(`b${i}`, "esplanade")),
      ...Array.from({ length: 3 }, (_, i) => makeEvent(`c${i}`, "visitsg", `Singapore Zoo ${i}`)),
    ];
    render(<ExhibitionsClient events={events} />);
    expect(screen.getByText(/Art & Galleries/)).toBeInTheDocument();
    expect(screen.getByText(/Performances/)).toBeInTheDocument();
    expect(screen.getByText(/Wildlife & Nature/)).toBeInTheDocument();
  });

  it("folds sparse types (<3) into Other Experiences", () => {
    const events = [
      ...Array.from({ length: 3 }, (_, i) => makeEvent(`a${i}`, "natgallery")),
      makeEvent("b0", "esplanade"), // 1 performance — sparse, should fold
    ];
    render(<ExhibitionsClient events={events} />);
    expect(screen.queryByText(/Theatre & Performances/)).toBeNull();
    expect(screen.getByText(/Other Experiences/)).toBeInTheDocument();
  });

  it("renders empty state when zero exhibitions", () => {
    render(<ExhibitionsClient events={[]} />);
    expect(screen.getByText(/No exhibitions/)).toBeInTheDocument();
  });

  it("clicking Free chip filters list to free events only", () => {
    const events = [
      ...Array.from({ length: 3 }, (_, i) => ({
        ...makeEvent(`paid-${i}`, "natgallery"),
        is_free: false,
        title: `Paid ${i}`,
      })),
      { ...makeEvent("free-1", "natgallery"), is_free: true, title: "FreeOne" },
    ];
    render(<ExhibitionsClient events={events} />);
    // Locate Free chip (button label includes count "Free · 1")
    const freeChip = screen.getByRole("button", { name: /Free · 1/ });
    fireEvent.click(freeChip);
    // Flat grid with "1 matching" should appear
    expect(screen.getByText("1 matching")).toBeInTheDocument();
    expect(screen.getByText("FreeOne")).toBeInTheDocument();
    expect(screen.queryByText("Paid 0")).toBeNull();
  });

  it("Free chip is hidden when count is 0", () => {
    const events = Array.from({ length: 3 }, (_, i) => ({
      ...makeEvent(`paid-${i}`, "natgallery"),
      is_free: false,
    }));
    render(<ExhibitionsClient events={events} />);
    // No free events → no Free chip
    expect(screen.queryByRole("button", { name: /^Free · / })).toBeNull();
    // All chip still visible
    expect(screen.getByRole("button", { name: /^All · 3/ })).toBeInTheDocument();
  });
});
