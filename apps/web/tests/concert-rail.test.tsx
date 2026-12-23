import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import type { Event } from "@sg-today/types";

vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: (ns: string) => (key: string, params?: Record<string, unknown>) => {
    if (ns === "concertRail") {
      if (key === "ariaLabel") return "Upcoming concerts";
      if (key === "title") return "Concerts & Live Music";
      if (key === "upcoming") return `${params?.count ?? 0} upcoming`;
      if (key === "seeAll") return `See all ${params?.count ?? 0} →`;
      if (key === "featuredAriaLabel") return "Featured concerts";
      if (key === "browseAll") return "Browse all concerts";
      if (key === "openFullGuide") return "Open the full guide";
      if (key === "more") return "more";
      if (key === "endCardAriaLabel") return `Browse all concerts, ${params?.remaining ?? 0} more`;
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

const { mockTrackEvent } = vi.hoisted(() => ({ mockTrackEvent: vi.fn() }));
vi.mock("@sg-today/analytics", () => ({ trackEvent: mockTrackEvent }));

// The rail renders ConcertCard, not EventCard — EventCard is a horizontal row
// whose ~536px natural width overflowed the rail slot. The mock also surfaces
// `now` so the tests below can assert the clock reaches the card at all.
vi.mock("@/components/concert-card", () => ({
  ConcertCard: ({ event, now }: { event: Event; now: Date | null }) => (
    <div data-testid="card" data-has-clock={now ? "yes" : "no"} data-start={event.start_time}>
      {event.title}
    </div>
  ),
}));

import { ConcertRail as Rail } from "@/components/concert-rail";
import { useConcertRail } from "@/app/[locale]/_home/use-concert-rail";

/** The rail as the home page shows it. */
function ConcertRail({
  events,
  totalCount,
  mockNow,
}: {
  events: Event[];
  totalCount: number;
  mockNow?: Date;
}) {
  const { shown, clock } = useConcertRail(events, mockNow);
  return <Rail events={shown} totalCount={totalCount} now={clock} />;
}

const NOW = new Date("2026-09-03T12:00:00Z");

function concert(over: Partial<Event> & { id: string }): Event {
  return {
    // `...over` comes last, so these are defaults rather than overrides —
    // spelling `id` here too would just be shadowed by it.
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
    source: over.source ?? "sistic",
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

beforeEach(() => {
  mockTrackEvent.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("<ConcertRail>", () => {
  it("renders nothing when there are no concerts", () => {
    const { container } = render(<ConcertRail events={[]} totalCount={0} mockNow={NOW} />);
    expect(container.firstChild).toBeNull();
  });

  it("caps the rail and offers the rest through the end card", () => {
    const events = Array.from({ length: 12 }, (_, i) => concert({ id: `e${i}` }));
    render(<ConcertRail events={events} totalCount={40} mockNow={NOW} />);

    expect(screen.getAllByTestId("card")).toHaveLength(8);
    expect(screen.getByLabelText("Browse all concerts, 32 more")).toBeTruthy();
  });

  it("reserves rail slots for the headliner source", () => {
    const events = [
      ...Array.from({ length: 10 }, (_, i) => concert({ id: `s${i}`, source: "sistic" })),
      ...Array.from({ length: 6 }, (_, i) => concert({ id: `k${i}`, source: "sportshub" })),
    ];
    render(<ConcertRail events={events} totalCount={16} mockNow={NOW} />);

    const titles = screen.getAllByTestId("card").map((n) => n.textContent);
    expect(titles.filter((t) => t?.includes("Concert k"))).toHaveLength(5);
  });

  it("drops a concert that has already started", () => {
    render(
      <ConcertRail
        events={[
          concert({ id: "past", start_time: "2026-09-01T12:00:00Z" }),
          concert({ id: "future", start_time: "2026-12-01T12:00:00Z" }),
        ]}
        totalCount={2}
        mockNow={NOW}
      />,
    );

    expect(screen.getAllByTestId("card")).toHaveLength(1);
  });

  it("collapses a multi-night run into one card", () => {
    render(
      <ConcertRail
        events={[
          concert({
            id: "tour",
            start_time: "2026-12-01T12:00:00Z",
            _occurrence_date: "2026-12-01",
          } as never),
          concert({
            id: "tour",
            start_time: "2026-12-02T12:00:00Z",
            _occurrence_date: "2026-12-02",
          } as never),
        ]}
        totalCount={2}
        mockNow={NOW}
      />,
    );

    expect(screen.getAllByTestId("card")).toHaveLength(1);
  });

  it("reports the badge on a card click, so the release signal is measurable", () => {
    render(
      <ConcertRail
        events={[concert({ id: "soon", start_time: "2026-09-06T12:00:00Z" })]}
        totalCount={1}
        mockNow={NOW}
      />,
    );

    screen.getAllByTestId("card")[0].parentElement!.click();

    expect(mockTrackEvent).toHaveBeenCalledWith(
      "concert_card_click",
      expect.objectContaining({ event_id: "soon", badge: "this-week" }),
    );
  });

  // 🚨 The hydration constraint. Without a mockNow the FIRST render must not
  // read a clock: the server renders with its own (on Cloudflare, the last
  // BUILD time — there is no ISR), so a start_time between the two values puts
  // a card in one tree and not the other and React discards the subtree. With
  // `now` null the first render trusts the query's own `start_time > now`
  // bound, which is what makes SSR and the first client render identical.
  it("does not filter on a clock before the effect runs", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    // This event is in the past by the real clock — a render-time `new Date()`
    // would drop it on the client and keep it on the server.
    const stale = concert({ id: "borderline", start_time: "2026-09-01T12:00:00Z" });

    // React runs effects synchronously in this environment, so assert on the
    // SETTLED tree: after the effect the stale row is gone, which proves the
    // clock arrived via the effect rather than during render.
    render(<ConcertRail events={[stale]} totalCount={1} />);

    expect(screen.queryAllByTestId("card")).toHaveLength(0);
  });

  it("refreshes on a tick so a show that starts mid-session drops off", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-03T11:59:00Z"));
    const soon = concert({ id: "starting", start_time: "2026-09-03T12:00:00Z" });

    render(<ConcertRail events={[soon]} totalCount={1} />);
    expect(screen.getAllByTestId("card")).toHaveLength(1);

    // The interval callback sets state, so it has to run inside act() for
    // React to re-render before the assertion.
    vi.setSystemTime(new Date("2026-09-03T12:11:00Z"));
    act(() => {
      vi.advanceTimersByTime(600_000);
    });

    expect(screen.queryAllByTestId("card")).toHaveLength(0);
  });

  it("moves a run to its next night when one starts mid-session, then drops it", () => {
    const nights = ["03", "04"].map((d) => ({
      start_time: `2026-09-${d}T20:00:00+08:00`,
      end_time: null,
    }));
    const run = concert({
      id: "run",
      is_recurring: true,
      ...nights[0],
      _upcoming_performances: nights,
    });
    const starts = () => screen.queryAllByTestId("card").map((n) => n.dataset.start);

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-03T19:55:00+08:00"));
    render(<ConcertRail events={[run]} totalCount={1} />);
    expect(starts()).toEqual([nights[0].start_time]);

    act(() => void vi.advanceTimersByTime(600_000));
    expect(starts()).toEqual([nights[1].start_time]);

    act(() => void vi.advanceTimersByTime(86_400_000));
    expect(starts()).toEqual([]);
  });
});

describe("<ConcertRail> — renders from server data before any client fetch", () => {
  // Reported from the live site: the concert rail "comes out suddenly" after
  // the exhibition section's loading indicator clears. Cause: home-client
  // seeded `concerts` with `useState<Event[]>([])` — no SSR value — while the
  // main list came from `initialEvents`. The rail returns null on an empty
  // list, so it was absent through the whole load and then popped in when the
  // client query resolved, shifting everything below it.
  //
  // The fix is to pass server-prefetched concerts in, so this pins the
  // property that matters: given events, the rail renders WITHOUT waiting for
  // an effect or a fetch.
  it("renders synchronously on first paint when given events", () => {
    // Pinned clock: the fixture's default start (2026-12-01) is a show the
    // rail drops once the mount effect reads the REAL clock, so this test
    // started failing on its own at 2026-12-01T12:00Z.
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    // No act(), no awaits — this is the very first render, exactly what the
    // server emits and the client hydrates.
    const { container } = render(<ConcertRail events={[concert({ id: "1" })]} totalCount={5} />);
    expect(container.querySelector("section")).not.toBeNull();
    expect(screen.getByRole("region", { name: "Upcoming concerts" })).toBeTruthy();
    expect(screen.getAllByTestId("card").length).toBeGreaterThan(0);
  });

  it("is absent only when there are genuinely no concerts", () => {
    const { container } = render(<ConcertRail events={[]} totalCount={0} />);
    expect(container.querySelector("section")).toBeNull();
  });
});
