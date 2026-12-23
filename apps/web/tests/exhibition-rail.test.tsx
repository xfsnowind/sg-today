import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// Mock next-intl — ExhibitionRail, ExhibitionCard, ExhibitionTimeLine, ExhibitionEndCard use useTranslations
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (ns: string) => (key: string, params?: Record<string, unknown>) => {
    if (ns === "exhibitionRail") {
      if (key === "ariaLabel") return "Exhibitions and Attractions";
      if (key === "title") return "Exhibitions & Attractions";
      if (key === "ongoing") return `${params?.count ?? 0} ongoing`;
      if (key === "seeAll") return `See all ${params?.count ?? 0} →`;
      if (key === "featuredAriaLabel") return "Featured exhibitions";
      if (key === "browseAll") return "Browse all exhibitions";
      if (key === "openFullGuide") return "Open the full guide";
      if (key === "more") return "more";
      if (key === "endCardAriaLabel")
        return `Browse all exhibitions, ${params?.remaining ?? 0} more`;
    }
    if (ns === "exhibitionCard") {
      if (key === "free") return "Free";
      if (key === "openNow") return "Open now";
      if (key === "closingSoon") return "Closing soon";
      if (key === "openingSoon") return "Opening soon";
      if (key === "closed") return "Closed";
    }
    if (ns === "eventCard") {
      if (key === "openingSoon") return `Opens ${params?.date ?? ""}`;
      if (key === "lastChanceDays")
        return `Last ${params?.days ?? 0} ${Number(params?.days) === 1 ? "day" : "days"} · ends ${params?.weekday ?? ""}`;
      if (key === "newOpened") return `New · ${params?.since ?? ""}`;
      if (key === "openedToday") return "opened today";
      if (key === "openedYesterday") return "opened yesterday";
      if (key === "openedDaysAgo") return `opened ${params?.days ?? 0}d ago`;
      if (key === "daily") return "Daily";
      if (key === "until") return `Until ${params?.date ?? ""} · ${params?.days ?? 0}d left`;
    }
    return key;
  },
}));

vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/",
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

import { ExhibitionRail, RAIL_MAX } from "@/components/exhibition-rail";
import { RenderClockOverride } from "@/lib/render-clock";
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
    on_sale_at: null,
    is_sold_out_known: false,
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
    schedule_pattern: null,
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

  it("ranks future (Opens soon) above urgent (Last chance) above daily", () => {
    // Mock now = 2026-05-01; cards visible by isAllDayEvent require natgallery source
    const now = new Date("2026-05-01T02:00:00Z");
    const future = {
      ...makeEvent("future"),
      title: "Future One",
      start_time: "2026-05-15T02:00:00Z", // opens in ~14 days
      end_time: "2026-12-31T11:00:00Z",
    };
    const urgent = {
      ...makeEvent("urgent"),
      title: "Urgent One",
      start_time: "2026-04-01T02:00:00Z",
      end_time: "2026-05-05T11:00:00Z", // closes in ~4 days
    };
    const daily = {
      ...makeEvent("daily"),
      title: "Daily One",
      // SGT 08:00 (UTC 00:00) — placeholder hour < 10 so isAllDayEvent keeps it
      start_time: "2020-01-01T00:00:00Z",
      end_time: null, // permanent → daily
    };
    render(
      <RenderClockOverride now={now}>
        <ExhibitionRail events={[daily, urgent, future]} dateFilter="today" />
      </RenderClockOverride>,
    );
    const titles = screen.getAllByText(/(Future|Urgent|Daily) One/).map((n) => n.textContent);
    expect(titles[0]).toContain("Future One");
    expect(titles[1]).toContain("Urgent One");
    expect(titles[2]).toContain("Daily One");
  });

  it("within future bucket, sorts by soonest opening first", () => {
    const now = new Date("2026-05-01T02:00:00Z");
    const farFuture = {
      ...makeEvent("far"),
      title: "Far Future",
      start_time: "2026-09-01T02:00:00Z",
      end_time: "2026-12-31T11:00:00Z",
    };
    const nearFuture = {
      ...makeEvent("near"),
      title: "Near Future",
      start_time: "2026-05-10T02:00:00Z",
      end_time: "2026-12-31T11:00:00Z",
    };
    render(
      <RenderClockOverride now={now}>
        <ExhibitionRail events={[farFuture, nearFuture]} dateFilter="today" />
      </RenderClockOverride>,
    );
    const titles = screen.getAllByText(/(Near|Far) Future/).map((n) => n.textContent);
    expect(titles[0]).toContain("Near Future");
    expect(titles[1]).toContain("Far Future");
  });
});
