import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, within, fireEvent, act } from "@testing-library/react";
import type { Event } from "@sg-today/types";
import { CATEGORIES } from "@sg-today/types";

// ---------------------------------------------------------------------------
// Mocks — set up BEFORE importing components
// ---------------------------------------------------------------------------

// Mock next/navigation
const mockRouterReplace = vi.fn();
const mockSearchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: mockRouterReplace }),
  usePathname: () => "/",
  useSearchParams: () => mockSearchParams,
}));

// Filter/search URL writes go through the NATIVE history API (shallow — see
// useHomeFilters / SearchBar applyRouteSearch: overlapping
// router.replace transitions commit in nondeterministic order on next
// >=15.5.21 and erased each other's params). URL assertions target this spy;
// `mockRouterReplace` stays only for the components that still route.
const historySpy = vi.spyOn(window.history, "replaceState");
const lastHistoryUrl = () => historySpy.mock.calls.at(-1)?.[2] as string;

// Shared translation tables used by both the client-side useTranslations mock
// and the server-side getTranslations mock.
function makeTFunction(ns: string) {
  return function t(key: string, params?: Record<string, unknown>): string {
    const flat: Record<string, Record<string, string>> = {
      nav: {
        mainNavAriaLabel: "Main navigation",
        exhibitions: "Exhibitions",
        feedback: "Feedback",
        savedAria: "{count} saved events",
        switchToZh: "中",
        switchToEn: "EN",
      },
      footer: {
        ariaLabel: "Footer",
        about: "About",
        privacy: "Privacy",
        faq: "FAQ",
        contact: "Contact",
        feedback: "Feedback",
        thisWeekend: "This Weekend",
        family: "Family",
        concerts: "Concerts",
        copyright: `© ${params?.year ?? new Date().getFullYear()} SG Today`,
      },
      cookie: {
        ariaLabel: "Cookie notice",
        messagePre: "We use cookies for analytics — no ads, no third-party tracking. Details in",
        privacyLink: "Privacy",
        messagePost: ".",
        accept: "Got it",
      },
      filters: {
        today: "Today",
        tomorrow: "Tomorrow",
        weekend: "This Weekend",
        week: "This Week",
        nextWeek: "Next Week",
        past: "Past Events",
        more: "More ▾",
        dateFilterAriaLabel: "Date filter",
        categoryFilterAriaLabel: "Category filter",
        eventCategoriesAriaLabel: "Event categories",
        all: "All",
        music: "Music & Nightlife",
        arts: "Arts & Culture",
        food: "Food & Drink",
        sports: "Sports & Fitness",
        family: "Family & Kids",
        workshops: "Workshops & Classes",
        tech: "Tech",
        others: "Others",
        customRange: "Custom dates",
      },
      dateRange: {
        trigger: "Pick dates…",
        triggerFrom: `From ${params?.date ?? ""}`,
        triggerUntil: `Until ${params?.date ?? ""}`,
        triggerRange: `${params?.from ?? ""} → ${params?.to ?? ""}`,
        triggerSingleDay: `${params?.date ?? ""}`,
        ariaLabel: "Filter by dates",
        ariaDialog: "Choose dates",
        heading: "When are you heading out?",
        subtitle: "We'll show only events happening during your dates.",
        from: "From",
        to: "To",
        today: "Today",
        thisWeekend: "This weekend",
        next7days: "Next 7 days",
        next30days: "Next 30 days",
        apply: "Apply",
        cancel: "Cancel",
        clear: "Clear",
        preview: `${params?.from ?? ""} → ${params?.to ?? ""} · ${params?.nights ?? 0} nights`,
        previewSameDay: "same day",
        previewOpenFrom: `Open-ended from ${params?.date ?? ""}`,
        previewEndBy: `Anything ending by ${params?.date ?? ""}`,
        previewPickRange: "Pick a single date or a range.",
        errInvalidRange: "From must be on or before To.",
        errOutOfBounds: `Pick dates between ${params?.min ?? ""} and ${params?.max ?? ""}.`,
        prevMonth: "Previous month",
        nextMonth: "Next month",
      },
      search: {
        placeholder: "Search events...",
        ariaLabel: "Search events",
        clearAriaLabel: "Clear search",
        openAriaLabel: "Open search",
        tapOutsideToClose: "Tap outside to close",
      },
      common: { backToTop: "Scroll to top", loadMore: "Show more events ↓", loading: "Loading…" },
      eventCard: {
        soldOut: "Sold out",
        ended: "Ended",
        newBadge: "New",
        shareEvent: "Share event",
        addToGoogleCalendar: "Add to Google Calendar",
        downloadIcs: "Download .ics file",
        reportIssue: "Report event issue",
        eventActionsAriaLabel: "Event actions",
        cancel: "Cancel",
        saveAria: "Save event",
        savedAria: "Remove from saved",
        moreActionsAria: "More actions",
        openingSoon: `Opens ${params?.date ?? ""}`,
        lastChanceDays: `Last ${params?.days ?? 0} ${Number(params?.days) === 1 ? "day" : "days"} · ends ${params?.weekday ?? ""}`,
        newOpened: `New · ${params?.since ?? ""}`,
        openedToday: "opened today",
        openedYesterday: "opened yesterday",
        openedDaysAgo: `opened ${params?.days ?? 0}d ago`,
        daily: "Daily",
        until: `Until ${params?.date ?? ""} · ${params?.days ?? 0}d left`,
      },
      schedulePattern: {
        weekly: `Every ${params?.days ?? ""}`,
        fortnightly: `Every other ${params?.days ?? ""}`,
        monthly: `Monthly · ${params?.days ?? ""}`,
        daily: "Daily",
      },
      exhibitionRail: {
        ariaLabel: "Exhibitions and Attractions",
        title: "Exhibitions & Attractions",
        ongoing: `${params?.count ?? 0} ongoing`,
        seeAll: `See all ${params?.count ?? 0} →`,
        featuredAriaLabel: "Featured exhibitions",
        browseAll: "Browse all exhibitions",
        openFullGuide: "Open the full guide",
        more: "more",
        endCardAriaLabel: `Browse all exhibitions, ${params?.remaining ?? 0} more`,
      },
      exhibitionCard: {
        free: "Free",
        openNow: "Open now",
        closingSoon: "Closing soon",
        openingSoon: "Opening soon",
        closed: "Closed",
      },
      timeSection: {
        ended: "Ended",
        showLess: "Show less",
        viewAll: `View all ${params?.count ?? 0} →`,
        showMore: `Show ${params?.count ?? 0} more ${Number(params?.count) === 1 ? "event" : "events"} ↓`,
        collapseAria: `Collapse ${params?.label ?? ""}`,
        today: "Today",
        tomorrow: "Tomorrow",
        morning: "Early Birds",
        afternoon: "Afternoon Plans",
        evening: "After Dark",
      },
      hero: {
        whatsOnHome: `Things to do in Singapore ${params?.dateLabel ?? ""}`,
        singaporeEvents: `Singapore Events ${params?.dateLabel ?? ""}`,
        categoryEvents: `${params?.categoryLabel ?? ""} Events in Singapore ${params?.dateLabel ?? ""}`,
        eventCount: `${params?.count ?? 0} events`,
        eventsWord: Number(params?.count) === 1 ? "event" : "events",
        updatedAgo: `Updated ${params?.ago ?? ""}`,
        noEvents: `No events ${params?.dateLabel ?? ""} — try a different date.`,
        citationDefault: `${params?.count ?? 0} things to do in Singapore ${params?.dateLabel ?? ""}, refreshed daily from 20+ official sources.`,
        citationCategory: `${params?.count ?? 0} ${params?.categoryLabel ?? ""} events in Singapore ${params?.dateLabel ?? ""}, refreshed daily from 20+ official sources.`,
      },
      home: {
        loadingEvents: "Loading events…",
        errorPre: "Couldn’t load events. Check your connection, then retry. Still stuck?",
        errorLink: "Tell us",
        errorPost: ".",
        retry: "Retry",
        noMatchesHint: "Try a venue name like “Esplanade” or a keyword like “jazz”.",
        searchAllDates: "Search all dates",
        clearSearch: "Clear search",
        nothingHere: "Nothing here yet",
        nothingHereHint: "No events match your filters. These usually have plenty:",
        chipWeekend: "This weekend",
        chipTodayAll: "Today, all categories",
        chipWeek: "This week",
      },
    };
    if (ns === "home" && key === "searchingFor") return `Searching for “${params?.term ?? ""}”…`;
    if (ns === "home" && key === "noMatches") return `No matches for “${params?.term ?? ""}”`;
    if (key === "savedAria" && ns === "nav" && params)
      return `${params.count} saved event${Number(params.count) === 1 ? "" : "s"}`;
    if (key === "copyright" && params) return `© ${params.year} SG Today`;
    // For parameterized keys, use the inline computed value above
    const nsMap = flat[ns];
    if (nsMap && key in nsMap) return nsMap[key];
    // useTranslations() called with no namespace ('') — dotted key like
    // "schedulePattern.weekly" — split and look it up in the flat catalog.
    if (!ns && key.includes(".")) {
      const [topNs, ...rest] = key.split(".");
      const subKey = rest.join(".");
      const topMap = flat[topNs];
      if (topMap && subKey in topMap) return topMap[subKey];
    }
    return key;
  };
}

// Mock next-intl and i18n navigation (required by LocaleSwitcher in Nav/Footer).
// The t function is cached per namespace — the real useTranslations returns a
// referentially-stable t across renders, and components key memos/effects on
// it (a fresh closure per render masked the DatePills deps bug, review F14).
const tFunctionCache = new Map<string, ReturnType<typeof makeTFunction>>();
function cachedTFunction(ns: string) {
  let t = tFunctionCache.get(ns);
  if (!t) {
    t = makeTFunction(ns);
    tFunctionCache.set(ns, t);
  }
  return t;
}
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  NextIntlClientProvider: ({ children }: { children: React.ReactNode }) => children,
  useTranslations: (ns: string) => cachedTFunction(ns),
}));

// Mock next-intl/server for any remaining server components that may use getTranslations
vi.mock("next-intl/server", () => ({
  getTranslations: (ns: string) => Promise.resolve(makeTFunction(ns)),
  getLocale: () => Promise.resolve("en"),
}));

// Mock @/components/hero-summary — HeroSummary is now a client component using
// useTranslations, but we still mock it here to inject a controlled t function
// with rich() support so assertions on translated strings remain stable.
vi.mock("@/components/hero-summary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/hero-summary")>();
  function makeSyncT(ns: string) {
    const t = makeTFunction(ns) as unknown as ReturnType<typeof makeTFunction> & {
      rich: (key: string, params?: Record<string, unknown>) => React.ReactNode;
    };
    t.rich = (key: string, params?: Record<string, unknown>) => {
      const spanFn = params?.span as ((chunks: React.ReactNode) => React.ReactNode) | undefined;
      if (ns === "hero") {
        if (key === "whatsOnHome")
          return React.createElement(
            React.Fragment,
            null,
            "Things to do in Singapore ",
            spanFn ? spanFn(String(params?.dateLabel ?? "")) : String(params?.dateLabel ?? ""),
          );
        if (key === "singaporeEvents")
          return React.createElement(
            React.Fragment,
            null,
            "Singapore Events ",
            spanFn ? spanFn(String(params?.dateLabel ?? "")) : String(params?.dateLabel ?? ""),
          );
        if (key === "categoryEvents")
          return React.createElement(
            React.Fragment,
            null,
            spanFn
              ? spanFn(String(params?.categoryLabel ?? ""))
              : String(params?.categoryLabel ?? ""),
            " Events in Singapore ",
            String(params?.dateLabel ?? ""),
          );
      }
      return t(key, params as Record<string, unknown>);
    };
    return t;
  }
  return {
    ...actual,
    HeroSummary: ({
      events: _events,
      totalCount,
      variant,
      dateLabel,
      categoryLabel,
      lastRefreshedISO,
    }: Parameters<typeof actual.HeroSummary>[0]) =>
      React.createElement(actual.HeroSummaryInner, {
        t: makeSyncT("hero"),
        totalCount,
        variant,
        dateLabel,
        categoryLabel,
        refreshedAgo: actual.formatRefreshedAgo(lastRefreshedISO),
      }),
  };
});
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: vi.fn() }),
  Link: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
  } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// Mock next/image — render a plain <img>
vi.mock("next/image", () => ({
  default: ({ src, alt, className }: Record<string, unknown>) => (
    <img src={src as string} alt={alt as string} className={className as string} />
  ),
}));

// Mock next/link — render a plain <a>
vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
  } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

// Mock getSupabase — avoid real Supabase calls. The mock covers both the
// static import (admin pages, types) and the dynamic import home-client uses
// to keep supabase-js off the LCP critical path.
vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({}),
}));

// home-client also dynamic-imports @supabase/supabase-js indirectly when
// @/lib/supabase is loaded for the first time. Mock the underlying createClient
// too so any code path that bypasses the @/lib/supabase mock still doesn't
// blow up trying to read NEXT_PUBLIC_SUPABASE_URL.
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({}),
}));

// Mock getEvents — controlled via mockGetEvents. hasMore drives the Load More
// gate (M4); default false so tests that don't set it hide the button.
const mockGetEvents = vi.fn().mockResolvedValue({ data: [], dbMatchCount: 0, hasMore: false });
// The concert rail's two reads. Empty unless a test is about the rail.
const mockGetConcerts = vi.fn().mockResolvedValue({ data: [], dbMatchCount: 0, hasMore: false });
vi.mock("@sg-today/supabase-client", () => ({
  getEvents: (...args: unknown[]) => mockGetEvents(...args),
  getConcerts: (...args: unknown[]) => mockGetConcerts(...args),
}));

// Analytics — assert the date_filter label the sibling events report while
// a range is active (review F8).
const { mockTrackEvent } = vi.hoisted(() => ({ mockTrackEvent: vi.fn() }));
vi.mock("@sg-today/analytics", () => ({
  trackEvent: (...args: unknown[]) => mockTrackEvent(...args),
}));

// Mock museum-hours — default to "open", overridable per-test
const { mockGetOpenStatus } = vi.hoisted(() => ({
  mockGetOpenStatus: vi.fn(() => "open" as "open" | "opening_soon" | "closing_soon" | "closed"),
}));
vi.mock("@/lib/museum-hours", () => ({
  getOpenStatus: mockGetOpenStatus,
}));

// ---------------------------------------------------------------------------
// Import components AFTER mocks
// ---------------------------------------------------------------------------
import HomeClient from "@/app/[locale]/home-client";
import { TimeSections } from "@/components/time-section";
import { ExhibitionRail } from "@/components/exhibition-rail";
import { EventCard } from "@/components/event-card";
import { DatePills } from "@/components/date-pills";
import { CategoryTabs } from "@/components/category-tabs";
import { Nav } from "@/components/nav";
import { LoadMore } from "@/components/load-more";
import { Footer } from "@/components/footer";
import { EventGrid } from "@/components/event-grid";
import { HeroSummary } from "@/components/hero-summary";
import { RenderClockOverride } from "@/lib/render-clock";

/**
 * A category filter button, scoped to its bar. The pills are plain toggle
 * buttons since #412, and a name like "All" is not the bar's alone on a page
 * that also carries "View all" and "Browse all".
 */
const categoryButton = (name: RegExp) =>
  within(screen.getByRole("group", { name: /categories/i })).getByRole("button", { name });

// ---------------------------------------------------------------------------
// Fake time: 2026-04-15 14:00 SGT (Wednesday) = 06:00 UTC
// ---------------------------------------------------------------------------
const FAKE_NOW = new Date("2026-04-15T06:00:00Z");

beforeEach(() => {
  // NEXT_PUBLIC_* are build-time-inlined in the browser, so they are always
  // present in production. getSupabase() now fail-fasts (requireEnv, M12) when
  // they're missing, and home-client reaches the real getSupabase on a code
  // path that bypasses the module mock — so provide them here.
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-test-key";
  vi.useFakeTimers();
  vi.setSystemTime(FAKE_NOW);
  mockRouterReplace.mockClear();
  // Reset the jsdom URL — the shallow writers read window.location.search
  // (liveSearch / applyRouteSearch), so a URL left by a previous test leaks.
  window.history.replaceState(null, "", "/");
  historySpy.mockClear();
  mockGetEvents.mockClear();
  mockTrackEvent.mockClear();
  mockGetEvents.mockResolvedValue({ data: [], dbMatchCount: 0, hasMore: false });
  mockGetConcerts.mockClear();
  mockGetConcerts.mockResolvedValue({ data: [], dbMatchCount: 0, hasMore: false });
  mockGetOpenStatus.mockReturnValue("open");
  // Reset URL params between tests so one test's ?search=foo doesn't leak.
  // Snapshot the keys via Array.from before deleting — iterating
  // URLSearchParams.keys() while mutating skips entries.
  for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
});

afterEach(() => {
  vi.useRealTimers();
});

// Issue #30 moved <Nav /> from <HomeClient /> into the root layout.
// Tests that exercise the search input (which lives inside <Nav />) must
// render both together to mirror the real route.
function renderWithNav(ui: React.ReactElement) {
  return render(
    <>
      <Nav />
      {ui}
    </>,
  );
}

// ---------------------------------------------------------------------------
// Mock data factory
// ---------------------------------------------------------------------------
function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: overrides.id ?? "evt-1",
    title: overrides.title ?? "Test Event",
    description: overrides.description ?? null,
    language: "en",
    start_time: overrides.start_time ?? "2026-04-15T08:00:00Z", // 16:00 SGT afternoon
    end_time: overrides.end_time ?? "2026-04-15T10:00:00Z",
    venue_id: overrides.venue_id ?? "v1",
    category: overrides.category ?? ["music"],
    price_min: overrides.price_min ?? null,
    price_max: overrides.price_max ?? null,
    currency: "SGD",
    is_free: overrides.is_free ?? false,
    is_sold_out: overrides.is_sold_out ?? false,
    on_sale_at: overrides.on_sale_at ?? null,
    is_sold_out_known: overrides.is_sold_out_known ?? false,
    ticket_url: overrides.ticket_url ?? null,
    image_url: overrides.image_url ?? "https://example.com/img.jpg",
    source: overrides.source ?? "eventbrite",
    source_id: overrides.source_id ?? "eb-123",
    source_url: overrides.source_url ?? "https://example.com/event",
    status: overrides.status ?? "active",
    created_at: overrides.created_at ?? "2026-04-15T05:00:00Z",
    updated_at: overrides.updated_at ?? "2026-04-15T05:00:00Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue:
      overrides.venue !== undefined
        ? overrides.venue
        : {
            id: "v1",
            name: "Marina Bay Sands",
            address: null,
            area: null,
            location: null,
            website: null,
          },
    ...overrides,
  };
}

function makeMorningEvent(overrides: Partial<Event> = {}): Event {
  return makeEvent({
    id: `morning-${Math.random()}`,
    start_time: "2026-04-15T01:00:00Z", // 09:00 SGT
    end_time: "2026-04-15T03:00:00Z",
    ...overrides,
  });
}

function makeAfternoonEvent(overrides: Partial<Event> = {}): Event {
  return makeEvent({
    id: `afternoon-${Math.random()}`,
    start_time: "2026-04-15T06:00:00Z", // 14:00 SGT
    end_time: "2026-04-15T08:00:00Z",
    ...overrides,
  });
}

function makeEveningEvent(overrides: Partial<Event> = {}): Event {
  return makeEvent({
    id: `evening-${Math.random()}`,
    start_time: "2026-04-15T12:00:00Z", // 20:00 SGT
    end_time: "2026-04-15T14:00:00Z",
    ...overrides,
  });
}

function makeAllDayEvent(overrides: Partial<Event> = {}): Event {
  return makeEvent({
    id: `allday-${Math.random()}`,
    start_time: "2026-04-15T00:00:00+08:00", // SGT midnight (placeholder/all-day)
    end_time: null,
    source: "natgallery",
    category: ["arts"],
    title: "National Gallery Exhibition",
    ...overrides,
  });
}

// ==========================================================================
// HomeClient — full integration tests
// ==========================================================================
describe("HomeClient", () => {
  describe("initial render", () => {
    it("shows 'Nothing here yet' when no events and not loading", async () => {
      mockGetEvents.mockResolvedValue({ data: [], dbMatchCount: 0, hasMore: false });
      render(<HomeClient initialEvents={[]} initialCount={0} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(screen.getByText("Nothing here yet")).toBeInTheDocument();
    });

    it("renders events when provided", () => {
      const events = [
        makeAfternoonEvent({ id: "1", title: "Jazz Night" }),
        makeAfternoonEvent({ id: "2", title: "Food Festival" }),
      ];
      render(<HomeClient initialEvents={events} initialCount={2} />);

      expect(screen.getByText("Jazz Night")).toBeInTheDocument();
      expect(screen.getByText("Food Festival")).toBeInTheDocument();
    });

    it("uses initialCategory prop when provided", () => {
      render(<HomeClient initialEvents={[]} initialCount={0} initialCategory="music" />);
      // The music category filter should be active (different styling)
      expect(categoryButton(/Music/i)).toHaveAttribute("aria-pressed", "true");
    });
  });

  describe("past-events filter shares the SSR HeroSummary H1", () => {
    it("does not render its own h1 when initialDate=past", () => {
      // HomeClient deferred all H1 rendering to the server-rendered
      // HeroSummary; emitting a second h1 from the past branch was a
      // regression that produced two h1s in the same DOM (#78).
      render(<HomeClient initialEvents={[]} initialCount={0} initialDate="past" />);
      expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    });
  });

  describe("loading state", () => {
    it("shows loading spinner when loading", async () => {
      // Set up a fetch that never resolves to keep loading state
      mockGetEvents.mockReturnValue(new Promise(() => {}));

      render(
        <HomeClient initialEvents={[makeAfternoonEvent()]} initialCount={1} initialDate="today" />,
      );

      // Trigger a date change to start loading
      const tomorrowPill = screen.getByRole("button", { name: "Tomorrow" });
      await act(async () => {
        fireEvent.click(tomorrowPill);
      });

      expect(screen.getByRole("status")).toBeInTheDocument();
      expect(screen.getByText("Loading events…")).toBeInTheDocument();
    });
  });

  describe("Load More button", () => {
    it("shows Load More when getEvents reports hasMore", async () => {
      const events = Array.from({ length: 5 }, (_, i) =>
        makeAfternoonEvent({ id: `e-${i}`, title: `Event ${i}` }),
      );
      mockGetEvents.mockResolvedValue({ data: events, dbMatchCount: 50, hasMore: true });
      render(<HomeClient initialEvents={events} initialCount={50} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(screen.getByRole("button", { name: /show more/i })).toBeInTheDocument();
    });

    it("hides Load More when all events are loaded", () => {
      const events = [makeAfternoonEvent()];
      render(<HomeClient initialEvents={events} initialCount={1} />);

      expect(screen.queryByRole("button", { name: /show more/i })).not.toBeInTheDocument();
    });

    it("hides Load More when hasMore is false even though count over-counts (M4)", async () => {
      // The over-counted DB total (dbMatchCount=50) with only a few displayed rows used
      // to keep the `events.length < totalCount` gate true, showing a button
      // that only fetched empty pages. Now the gate is hasMore.
      const events = Array.from({ length: 3 }, (_, i) =>
        makeAfternoonEvent({ id: `e-${i}`, title: `Event ${i}` }),
      );
      mockGetEvents.mockResolvedValue({ data: events, dbMatchCount: 50, hasMore: false });
      render(<HomeClient initialEvents={events} initialCount={50} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(screen.queryByRole("button", { name: /show more/i })).not.toBeInTheDocument();
    });

    it("requests the whole window (fetchAll) so afternoon events aren't cut off by a page size", async () => {
      // Query 1 orders by raw start_time ascending, so ongoing long-runners
      // fill the head of the window; a fixed 200-row page cut today off at
      // ~11:30am once the day outgrew it (the 2026-08-01 "Rail Corridor"
      // report). The client must ask getEvents for the complete window.
      render(<HomeClient initialEvents={[]} initialCount={0} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ fetchAll: true }),
      );
    });

    it("load-more resumes from the server-reported nextOffset (safety-cap overflow)", async () => {
      // Under fetchAll the rows consumed per call are variable, so the client
      // can't stride by its own page size — it must continue exactly where the
      // server stopped.
      const events = Array.from({ length: 3 }, (_, i) =>
        makeAfternoonEvent({ id: `e-${i}`, title: `Event ${i}` }),
      );
      mockGetEvents.mockResolvedValue({
        data: events,
        dbMatchCount: 50,
        hasMore: true,
        nextOffset: 42,
      });
      render(<HomeClient initialEvents={events} initialCount={50} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /show more/i }));
      });

      const offsets = mockGetEvents.mock.calls.map(
        (c: unknown[]) => (c[1] as { offset?: number }).offset,
      );
      expect(offsets).toContain(42);
    });
  });

  describe("URL synchronization", () => {
    it("updates URL when date changes", async () => {
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      const weekendPill = screen.getByRole("button", { name: "This Weekend" });
      await act(async () => {
        fireEvent.click(weekendPill);
      });

      expect(historySpy).toHaveBeenCalledWith(null, "", expect.stringContaining("date=weekend"));
    });

    it("updates URL when category changes", async () => {
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      const musicTab = categoryButton(/Music/i);
      await act(async () => {
        fireEvent.click(musicTab);
      });

      expect(historySpy).toHaveBeenCalledWith(null, "", expect.stringContaining("category=music"));
    });

    it("removes default params from URL (today + all)", async () => {
      render(<HomeClient initialEvents={[]} initialCount={0} initialDate="weekend" />);

      // Switch back to today
      const todayPill = screen.getByRole("button", { name: "Today" });
      await act(async () => {
        fireEvent.click(todayPill);
      });

      // Should be clean path without query params
      expect(historySpy).toHaveBeenCalledWith(null, "", "/");
    });

    it("updates URL when search changes (debounced)", async () => {
      renderWithNav(<HomeClient initialEvents={[]} initialCount={0} />);

      const input = screen.getByRole("searchbox", { name: /search events/i });
      await act(async () => {
        fireEvent.change(input, { target: { value: "jazz" } });
        await vi.advanceTimersByTimeAsync(300);
      });

      expect(historySpy).toHaveBeenCalledWith(null, "", expect.stringContaining("search=jazz"));
    });

    it("removes search param from URL when search is cleared", async () => {
      mockSearchParams.set("search", "jazz");
      renderWithNav(<HomeClient initialEvents={[]} initialCount={0} />);

      const input = screen.getByRole("searchbox", { name: /search events/i });
      await act(async () => {
        fireEvent.change(input, { target: { value: "" } });
        await vi.advanceTimersByTimeAsync(300);
      });

      // Should be back to clean path (no search param)
      expect(lastHistoryUrl()).toBe("/");
    });

    it("preserves date and category alongside search in URL", async () => {
      renderWithNav(<HomeClient initialEvents={[]} initialCount={0} initialDate="weekend" />);

      const input = screen.getByRole("searchbox", { name: /search events/i });
      await act(async () => {
        fireEvent.change(input, { target: { value: "concert" } });
        await vi.advanceTimersByTimeAsync(300);
      });

      expect(lastHistoryUrl()).toContain("search=concert");
    });
  });

  describe("search URL initialization", () => {
    it("initializes search from ?search= query param", () => {
      mockSearchParams.set("search", "jazz");
      renderWithNav(<HomeClient initialEvents={[]} initialCount={0} />);

      const input = screen.getByRole("searchbox", { name: /search events/i }) as HTMLInputElement;
      expect(input.value).toBe("jazz");
    });

    it("uses ?search= to fetch events on initial mount", async () => {
      mockSearchParams.set("search", "festival");
      mockGetEvents.mockResolvedValue({ data: [], dbMatchCount: 0, hasMore: false });
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ search: "festival" }),
      );
    });

    it("defaults to empty search when ?search= is absent", () => {
      renderWithNav(<HomeClient initialEvents={[]} initialCount={0} />);

      const input = screen.getByRole("searchbox", { name: /search events/i }) as HTMLInputElement;
      expect(input.value).toBe("");
    });
  });

  describe("data fetching", () => {
    it("fetches fresh data on initial mount to avoid stale cache", async () => {
      mockGetEvents.mockResolvedValue({
        data: [makeAfternoonEvent()],
        dbMatchCount: 1,
      });

      render(<HomeClient initialEvents={[makeAfternoonEvent()]} initialCount={1} />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ date: "today" }),
      );
    });

    it("fetches when date filter changes", async () => {
      mockGetEvents.mockResolvedValue({
        data: [makeAfternoonEvent({ id: "new-1", title: "Tomorrow Event" })],
        dbMatchCount: 1,
      });

      render(<HomeClient initialEvents={[]} initialCount={0} />);

      const tomorrowPill = screen.getByRole("button", { name: "Tomorrow" });
      await act(async () => {
        fireEvent.click(tomorrowPill);
        // Filter-change fetchEvents goes through a dynamic import of @/lib/supabase
        // before calling mockGetEvents, so let all pending microtasks settle.
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ date: "tomorrow" }),
      );
    });

    it("fetches when category changes", async () => {
      mockGetEvents.mockResolvedValue({ data: [], dbMatchCount: 0, hasMore: false });

      render(<HomeClient initialEvents={[]} initialCount={0} />);

      const foodTab = categoryButton(/Food/i);
      await act(async () => {
        fireEvent.click(foodTab);
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ category: "food" }),
      );
    });

    it("passes undefined category when 'all' is selected", async () => {
      mockGetEvents.mockResolvedValue({ data: [], dbMatchCount: 0, hasMore: false });

      render(<HomeClient initialEvents={[]} initialCount={0} initialCategory="music" />);

      const allTab = categoryButton(/All/i);
      await act(async () => {
        fireEvent.click(allTab);
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ category: undefined }),
      );
    });
  });

  // Issue #45 — arbitrary date-range filter on the home page. The shared
  // <DateRangePicker> renders twice (mobile + desktop branches both exist in
  // the DOM; CSS hides one) so trigger queries use getAllByRole()[0].
  describe("date-range filter (issue #45)", () => {
    /**
     * Search must AND with the category, not replace it.
     *
     * `?date=week&category=tech&search=ai` used to drop the category entirely
     * (home-client passed `category: search || category === "all" ? undefined
     * : category`), a deliberate change from 2026-04-14 "make search global
     * across all categories". The effect was that the chips stayed highlighted
     * and `category=tech` stayed in the URL while the query ignored both, so
     * the visible filters and the actual result set disagreed — a shared URL
     * did not return what it says.
     *
     * A shareable URL should mean what it says, so all three narrow together.
     */
    it("ANDs search with the selected category instead of dropping it", async () => {
      mockSearchParams.set("date", "week");
      mockSearchParams.set("category", "tech");
      mockSearchParams.set("search", "ai");
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ date: "week", category: "tech", search: "ai" }),
      );
    });

    // The other half of the 2026-09-12 weekend+tech+"ai" report: getEvents now
    // KEEPS matches that have already ended, so HomeClient has to tell
    // TimeSections to render them as over. Without this plumb the three expired
    // cards would come back looking exactly as attendable as the live two.
    it("marks already-ended matches as Ended while a search is active", async () => {
      mockSearchParams.set("date", "week");
      mockSearchParams.set("search", "ai");
      mockGetEvents.mockResolvedValue({
        data: [
          makeEvent({
            id: "over",
            title: "AI Ready workshop",
            category: ["tech"],
            start_time: "2026-04-15T01:00:00Z", // Wed 09:00 SGT — before FAKE_NOW
            end_time: "2026-04-15T03:00:00Z", // Wed 11:00 SGT
          }),
        ],
        dbMatchCount: 1,
        hasMore: false,
      });
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(screen.getByText("Ended")).toBeInTheDocument();
    });

    it("leaves the same event unmarked when no search is active", async () => {
      mockSearchParams.set("date", "week");
      mockGetEvents.mockResolvedValue({
        data: [
          makeEvent({
            id: "over",
            title: "AI Ready workshop",
            category: ["tech"],
            start_time: "2026-04-15T01:00:00Z",
            end_time: "2026-04-15T03:00:00Z",
          }),
        ],
        dbMatchCount: 1,
        hasMore: false,
      });
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(screen.queryByText("Ended")).not.toBeInTheDocument();
    });

    it("still omits category when it is 'all', search or not", async () => {
      // "all" is the absence of a category filter, so it must not reach the
      // query as a literal value — `contains("category", ["all"])` matches
      // nothing.
      mockSearchParams.set("category", "all");
      mockSearchParams.set("search", "ai");
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ category: undefined, search: "ai" }),
      );
    });

    it("initializes the range from ?from=&to= and passes it to getEvents", async () => {
      mockSearchParams.set("from", "2026-04-18");
      mockSearchParams.set("to", "2026-04-19");
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ from: "2026-04-18", to: "2026-04-19" }),
      );
    });

    it("ignores malformed ?from= values", async () => {
      mockSearchParams.set("from", "18/04/2026");
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ from: undefined, to: undefined }),
      );
    });

    it("ignores shape-valid but semantically-invalid ?from= without crashing (review F1)", async () => {
      // "2026-13-01" passes a shape-only YYYY-MM-DD regex; before validation
      // it reached the picker's month-label Intl formatter as an Invalid Date
      // and threw RangeError during the first render.
      mockSearchParams.set("from", "2026-13-01");
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ from: undefined, to: undefined }),
      );
    });

    it("drops an inverted ?from=&to= pair whole (review F9)", async () => {
      mockSearchParams.set("from", "2026-07-20");
      mockSearchParams.set("to", "2026-07-10");
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      // The nonsense window never reaches getEvents and the pills stay on Today.
      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ from: undefined, to: undefined }),
      );
      expect(screen.getByRole("button", { name: "Today" }).className).toContain("bg-gradient");
    });

    it("deselects the discrete pills while a range is active", () => {
      mockSearchParams.set("from", "2026-04-18");
      mockSearchParams.set("to", "2026-04-19");
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      // No date pill carries the active gradient while the range is applied.
      for (const name of ["Today", "Tomorrow", "This Weekend"]) {
        expect(screen.getByRole("button", { name }).className).not.toContain("bg-gradient");
      }
    });

    it("applying a range writes ?from=&to= to the URL and refetches", async () => {
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      const trigger = screen.getAllByRole("button", { name: "Filter by dates" })[0];
      await act(async () => {
        fireEvent.click(trigger);
      });
      const dialog = screen.getByRole("dialog", { name: "Choose dates" });
      // The home popover carries no preset shortcuts (the pill row is the
      // fast path) and no native date inputs — the range is picked on the
      // inline calendar: tap start, tap end.
      expect(within(dialog).queryByRole("button", { name: "This weekend" })).toBeNull();
      expect(dialog.querySelectorAll('input[type="date"]')).toHaveLength(0);
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: "18 April 2026" }));
        fireEvent.click(within(dialog).getByRole("button", { name: "19 April 2026" }));
      });
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
        await vi.advanceTimersByTimeAsync(100);
      });

      const lastReplace = lastHistoryUrl();
      expect(lastReplace).toContain("from=2026-04-18");
      expect(lastReplace).toContain("to=2026-04-19");
      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ from: "2026-04-18", to: "2026-04-19" }),
      );
    });

    it("load_more_click reports date_filter 'range' while a range is active (review F8)", async () => {
      mockSearchParams.set("from", "2026-04-18");
      mockSearchParams.set("to", "2026-04-19");
      const events = Array.from({ length: 5 }, (_, i) =>
        makeAfternoonEvent({ id: `e-${i}`, title: `Event ${i}` }),
      );
      mockGetEvents.mockResolvedValue({ data: events, dbMatchCount: 50, hasMore: true });
      render(<HomeClient initialEvents={events} initialCount={50} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /show more/i }));
      });

      const call = mockTrackEvent.mock.calls.find((c) => c[0] === "load_more_click");
      expect(call?.[1]).toMatchObject({ date_filter: "range" });
    });

    it("scroll_depth re-arms and reports 'range' when a range is applied (review F8)", async () => {
      render(<HomeClient initialEvents={[]} initialCount={0} />);
      // Shadow the scroll geometry, remembering the original descriptors so
      // the finally block restores the exact pre-test shape (a bare delete
      // would leave e.g. window.scrollY undefined for later tests).
      const geometry: Array<[object, string, PropertyDescriptor | undefined, number]> = [
        [document.documentElement, "scrollHeight", undefined, 2000],
        [window, "innerHeight", undefined, 800],
        [window, "scrollY", undefined, 1200],
      ];
      for (const entry of geometry) {
        entry[2] = Object.getOwnPropertyDescriptor(entry[0], entry[1]);
        Object.defineProperty(entry[0], entry[1], { value: entry[3], configurable: true });
      }
      try {
        await act(async () => {
          fireEvent.scroll(window);
        });
        let depthCalls = mockTrackEvent.mock.calls.filter((c) => c[0] === "scroll_depth");
        expect(depthCalls.at(-1)?.[1]).toMatchObject({ date_filter: "today" });

        // Apply a range on the calendar — the milestone set must re-arm (the
        // effect re-runs) and subsequent milestones must attribute to "range".
        mockTrackEvent.mockClear();
        const trigger = screen.getAllByRole("button", { name: "Filter by dates" })[0];
        await act(async () => {
          fireEvent.click(trigger);
        });
        const dialog = screen.getByRole("dialog", { name: "Choose dates" });
        // Day clicks and Apply live in separate act blocks: Apply's disabled
        // state only re-renders once the draft updates flush.
        await act(async () => {
          fireEvent.click(within(dialog).getByRole("button", { name: "18 April 2026" }));
          fireEvent.click(within(dialog).getByRole("button", { name: "19 April 2026" }));
        });
        await act(async () => {
          fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
          await vi.advanceTimersByTimeAsync(100);
        });

        await act(async () => {
          fireEvent.scroll(window);
        });
        depthCalls = mockTrackEvent.mock.calls.filter((c) => c[0] === "scroll_depth");
        expect(depthCalls.length).toBeGreaterThan(0);
        expect(depthCalls.at(-1)?.[1]).toMatchObject({ date_filter: "range" });
      } finally {
        for (const [target, prop, desc] of geometry) {
          if (desc) Object.defineProperty(target, prop, desc);
          else delete (target as Record<string, unknown>)[prop];
        }
      }
    });

    it("Clear after a URL-preloaded range lands on Today — not a hidden ?date= preset (review F6)", async () => {
      // /?date=weekend&from=…&to=… — the range wins on load, but the stale
      // `date` state used to survive and Clear re-activated the Weekend pill.
      mockSearchParams.set("date", "weekend");
      mockSearchParams.set("from", "2026-04-18");
      mockSearchParams.set("to", "2026-04-19");
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      const trigger = screen.getAllByRole("button", { name: "Filter by dates" })[0];
      await act(async () => {
        fireEvent.click(trigger);
      });
      const dialog = screen.getByRole("dialog", { name: "Choose dates" });
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name: "Clear" }));
        await vi.advanceTimersByTimeAsync(100);
      });

      const lastReplace = lastHistoryUrl();
      expect(lastReplace).not.toContain("date=weekend");
      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ date: "today", from: undefined, to: undefined }),
      );
      expect(screen.getByRole("button", { name: "Today" }).className).toContain("bg-gradient");
    });

    it("picking a discrete pill clears the active range (mutual exclusion)", async () => {
      mockSearchParams.set("from", "2026-04-18");
      mockSearchParams.set("to", "2026-04-19");
      render(<HomeClient initialEvents={[]} initialCount={0} />);

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Tomorrow" }));
        await vi.advanceTimersByTimeAsync(100);
      });

      const lastReplace = lastHistoryUrl();
      expect(lastReplace).toContain("date=tomorrow");
      expect(lastReplace).not.toContain("from=");
      expect(lastReplace).not.toContain("to=");
      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ date: "tomorrow", from: undefined, to: undefined }),
      );
    });
  });
});

// ==========================================================================
// HeroSummary — server-rendered H1 + answer-shaped lead + last-refreshed
// HeroSummary is mocked as a synchronous wrapper around HeroSummaryInner above.
// ==========================================================================
describe("HeroSummary", () => {
  it("renders SSR h1 with 'Singapore' for the home variant", () => {
    render(<HeroSummary events={[]} totalCount={0} variant="home" dateLabel="today" />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveTextContent("Things to do in Singapore");
    expect(h1).toHaveTextContent("today");
  });

  it("renders only the totalCount as a tight stat row — no price comparison", () => {
    // SG Today is an indexing page, not a free-vs-paid aggregator. The hero
    // states the count and lets the events themselves carry price details.
    const events = [makeAfternoonEvent({ is_free: true, updated_at: "2026-04-15T05:50:00Z" })];
    render(<HeroSummary events={events} totalCount={42} variant="home" dateLabel="today" />);
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(screen.getByText("events")).toBeInTheDocument();
  });

  it("renders the totalCount in light garden green — Singapore foliage resonance, distinct from the emerald 'Open now' status hue", () => {
    // Yellow-tilted green-600 #16a34a (vs. emerald-700's blue-tilted #047857),
    // confidently brighter than a deep forest tone so it pops as a data anchor
    // without competing with the H1's bright orange.
    const events = [makeAfternoonEvent({ is_free: true })];
    render(<HeroSummary events={events} totalCount={42} variant="home" dateLabel="today" />);
    const numberEl = screen.getByText("42");
    expect(numberEl.className).toMatch(/text-\[var\(--color-green\)\]/);
    expect(numberEl.className).not.toMatch(
      /text-\[var\(--color-orange\)\]\s|text-\[var\(--color-orange\)\]$/,
    );
  });

  it("does not surface free-count, sources, marketing copy, or freshness timestamp visibly", () => {
    const events = [makeAfternoonEvent({ is_free: true, updated_at: "2026-04-15T05:50:00Z" })];
    render(<HeroSummary events={events} totalCount={42} variant="home" dateLabel="today" />);
    expect(screen.queryByText(/free$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/of them free/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/no signup, no tickets sold/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Updated/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Last refreshed/i)).not.toBeInTheDocument();
  });

  it("renders an sr-only citation-friendly sentence for crawlers (count + refresh cadence, no price)", () => {
    const events = [makeAfternoonEvent({ is_free: true, updated_at: "2026-04-15T05:50:00Z" })];
    const { container } = render(
      <HeroSummary events={events} totalCount={42} variant="home" dateLabel="today" />,
    );
    const srOnly = container.querySelector(".sr-only");
    expect(srOnly).not.toBeNull();
    const text = srOnly?.textContent ?? "";
    expect(text).toMatch(/42 things to do in Singapore today/);
    expect(text).toMatch(/refreshed daily from 20\+ official sources/);
    // sr-only must mirror the visible "indexing page, no price comparison" stance.
    expect(text).not.toMatch(/free/i);
  });

  it("renders a compact empty state without source enumeration when totalCount is 0", () => {
    render(<HeroSummary events={[]} totalCount={0} variant="home" dateLabel="today" />);
    expect(screen.getByText(/No events today/i)).toBeInTheDocument();
    expect(screen.queryByText(/sourced from/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/20\+ official sources/i)).not.toBeInTheDocument();
  });

  it("renders date variant heading without category", () => {
    render(<HeroSummary events={[]} totalCount={0} variant="date" dateLabel="This Weekend" />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveTextContent("Singapore Events");
    expect(h1).toHaveTextContent("This Weekend");
  });

  it("renders date-category variant with category prefix", () => {
    render(
      <HeroSummary
        events={[]}
        totalCount={0}
        variant="date-category"
        dateLabel="Today"
        categoryLabel="Music & Nightlife"
      />,
    );
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1).toHaveTextContent("Music & Nightlife");
    expect(h1).toHaveTextContent("Events in Singapore Today");
  });
});

// ==========================================================================
// TimeSections
// ==========================================================================
describe("TimeSections", () => {
  // Issue #45 — a custom from/to range renders like the other multi-day
  // filters: grouped by day, with events that started before the range
  // clamped into the first visible day via rangeStartKey.
  describe("custom range (issue #45)", () => {
    it("renders date-grouped sections for dateFilter='range' (no time-of-day buckets)", () => {
      const events = [
        makeEvent({
          id: "range-thu",
          start_time: "2026-04-16T06:00:00Z", // Thu 14:00 SGT (tomorrow)
          end_time: "2026-04-16T08:00:00Z",
        }),
        makeEvent({
          id: "range-fri",
          start_time: "2026-04-17T06:00:00Z", // Fri 14:00 SGT
          end_time: "2026-04-17T08:00:00Z",
        }),
      ];
      render(<TimeSections events={events} dateFilter="range" />);

      expect(screen.queryByText("Afternoon Plans")).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: /Tomorrow/ })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: /Friday, 17 Apr/ })).toBeInTheDocument();
    });

    it("starts a day section at SGT midnight, 16:00 UTC", () => {
      const events = [
        makeEvent({ id: "fri", title: "Last Minute", start_time: "2026-04-17T15:59:59Z" }),
        makeEvent({ id: "sat", title: "First Minute", start_time: "2026-04-17T16:00:00Z" }),
      ];
      render(<TimeSections events={events} dateFilter="range" />);

      const day = (name: RegExp) => within(screen.getByRole("region", { name }));
      expect(day(/Friday, 17 Apr/).getByText("Last Minute")).toBeInTheDocument();
      expect(day(/Saturday, 18 Apr/).getByText("First Minute")).toBeInTheDocument();
    });

    it("clamps events starting before rangeStartKey into the first visible day", () => {
      const events = [
        makeEvent({
          id: "long-runner",
          start_time: "2026-04-10T06:00:00Z", // started last week
          end_time: "2026-04-20T08:00:00Z",
        }),
      ];
      render(<TimeSections events={events} dateFilter="range" rangeStartKey="2026-04-16" />);

      // Bucketed under Apr 16 (tomorrow), not its literal Apr 10 start date.
      expect(screen.getByRole("heading", { name: /Tomorrow/ })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: /10 Apr/ })).not.toBeInTheDocument();
    });
  });

  describe("time bucketing", () => {
    it("groups events into morning/afternoon/evening sections", () => {
      const events = [
        makeMorningEvent({ title: "Yoga Class" }),
        makeAfternoonEvent({ title: "Lunch Talk" }),
        makeEveningEvent({ title: "Jazz Night" }),
      ];

      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.getByText("Early Birds")).toBeInTheDocument();
      expect(screen.getByText("Afternoon Plans")).toBeInTheDocument();
      expect(screen.getByText("After Dark")).toBeInTheDocument();
    });

    it("does not render empty sections", () => {
      const events = [makeAfternoonEvent({ title: "Only Afternoon" })];
      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.getByText("Afternoon Plans")).toBeInTheDocument();
      expect(screen.queryByText("Early Birds")).not.toBeInTheDocument();
      expect(screen.queryByText("After Dark")).not.toBeInTheDocument();
    });

    it("shows event count in section header", () => {
      const events = [
        makeAfternoonEvent({ id: "a1", title: "Event 1" }),
        makeAfternoonEvent({ id: "a2", title: "Event 2" }),
        makeAfternoonEvent({ id: "a3", title: "Event 3" }),
      ];
      render(<TimeSections events={events} dateFilter="today" />);

      // The count "3" should appear in the section header
      const section = screen.getByLabelText("Afternoon Plans");
      expect(within(section).getByText("3")).toBeInTheDocument();
    });
  });

  // SISTIC's PLAYtime! series: 9:30 am, no end. The hero counted it, and neither
  // this list nor the exhibition rail showed it.
  it("lists a morning session of a series that has no end time", () => {
    const events = [
      {
        ...makeEvent({
          id: "playtime",
          title: "PLAYtime!",
          source: "sistic",
          start_time: "2026-04-15T09:30:00+08:00",
        }),
        end_time: null,
        is_recurring: true,
        _parent_start_time: "2026-04-14T01:30:00Z",
        _parent_end_time: "2026-04-18T16:00:00Z",
      },
    ];
    render(<TimeSections events={events} dateFilter="today" />);
    expect(within(screen.getByLabelText("Early Birds")).getByText("PLAYtime!")).toBeInTheDocument();
  });

  describe("all-day event filtering", () => {
    it("excludes midnight UTC events from NO_TIME_SOURCES", () => {
      const events = [
        makeAllDayEvent({ title: "Gallery Exhibition" }),
        makeAfternoonEvent({ title: "Concert" }),
      ];
      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.queryByText("Gallery Exhibition")).not.toBeInTheDocument();
      expect(screen.getByText("Concert")).toBeInTheDocument();
    });

    it("excludes midnight UTC events from sistic", () => {
      const events = [
        makeEvent({
          id: "sistic-1",
          title: "SISTIC Show",
          start_time: "2026-04-15T00:00:00+08:00",
          source: "sistic",
        }),
        makeAfternoonEvent({ title: "Regular Event" }),
      ];
      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.queryByText("SISTIC Show")).not.toBeInTheDocument();
      expect(screen.getByText("Regular Event")).toBeInTheDocument();
    });

    it("includes non-midnight events from NO_TIME_SOURCES", () => {
      const events = [
        makeEvent({
          id: "ng-1",
          title: "Gallery Talk",
          start_time: "2026-04-15T06:00:00Z", // 14:00 SGT not midnight
          source: "natgallery",
        }),
      ];
      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.getByText("Gallery Talk")).toBeInTheDocument();
    });
  });

  describe("ended sections", () => {
    it("shows 'Ended' badge for past morning section when it's afternoon (today)", () => {
      // FAKE_NOW = 14:00 SGT, morning section ends at 12
      const events = [
        makeMorningEvent({ title: "Morning Yoga" }),
        makeAfternoonEvent({ title: "Afternoon Talk" }),
      ];
      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.getByText("Ended")).toBeInTheDocument();
    });

    // #261, #182: without a clock an event is on all day. In "Early Birds" it was called
    // ended from noon on.
    describe("an event without a clock", () => {
      const noClock = (title: string, from: string, to: string | null, source = "visitsg") =>
        makeEvent({
          id: title,
          title,
          source,
          start_time: `${from}T00:00:00+08:00`,
          end_time: to && `${to}T00:00:00+08:00`,
        });
      const titlesIn = (label: string) =>
        within(screen.getByLabelText(label))
          .getAllByRole("heading", { level: 3 })
          .map((heading) => heading.textContent);

      it.each([
        ["2026-04-15T09:00:00+08:00", "Early Birds"],
        ["2026-04-15T14:00:00+08:00", "Afternoon Plans"],
        ["2026-04-15T23:59:00+08:00", "After Dark"],
      ])("at %s stands in %s, which is not over", (now, section) => {
        vi.setSystemTime(new Date(now));
        const events = [
          noClock("One Day", "2026-04-15", "2026-04-15"),
          noClock("Second Day", "2026-04-14", "2026-04-15"),
          noClock("Arena Show", "2026-04-15", null, "sportshub"),
        ];
        render(<TimeSections events={events} dateFilter="today" />);

        expect(titlesIn(section).sort()).toEqual(["Arena Show", "One Day", "Second Day"]);
        expect(screen.queryByText("Ended")).not.toBeInTheDocument();
      });

      it("stands in the first section of another day", () => {
        const events = [noClock("Tomorrow", "2026-04-16", "2026-04-16")];
        render(<TimeSections events={events} dateFilter="tomorrow" />);
        expect(titlesIn("Early Birds")).toEqual(["Tomorrow"]);
      });
    });

    it("does NOT show 'Ended' badge for tomorrow filter", () => {
      const events = [
        makeMorningEvent({ title: "Tomorrow Morning" }),
        makeAfternoonEvent({ title: "Tomorrow Afternoon" }),
      ];
      render(<TimeSections events={events} dateFilter="tomorrow" />);

      expect(screen.queryByText("Ended")).not.toBeInTheDocument();
    });

    it("does NOT show 'Ended' badge for weekend filter", () => {
      // Weekend uses date grouping — create events on Sat (2026-04-18)
      const events = [
        makeEvent({
          id: "wknd-1",
          title: "Weekend Morning",
          start_time: "2026-04-18T01:00:00Z", // Sat 09:00 SGT
          end_time: "2026-04-18T03:00:00Z",
        }),
      ];
      render(<TimeSections events={events} dateFilter="weekend" />);

      expect(screen.queryByText("Ended")).not.toBeInTheDocument();
    });
  });

  describe("section ordering for today", () => {
    it("sorts upcoming sections before ended sections", () => {
      // 14:00 SGT — morning is ended (endHour 12), afternoon active, evening upcoming
      const events = [
        makeMorningEvent({ title: "Morning Event" }),
        makeAfternoonEvent({ title: "Afternoon Event" }),
        makeEveningEvent({ title: "Evening Event" }),
      ];

      const { container } = render(<TimeSections events={events} dateFilter="today" />);

      const sections = container.querySelectorAll("section");
      // Afternoon (active) and Evening (upcoming) should come before Morning (ended)
      expect(sections.length).toBe(3);
      // Morning ended section should be last
      const lastSection = sections[sections.length - 1];
      expect(within(lastSection).getByText("Morning Event")).toBeInTheDocument();
    });
  });

  describe("sold-out sorting", () => {
    it("sorts sold-out events to the bottom within a section", () => {
      const events = [
        makeAfternoonEvent({ id: "sold", title: "Sold Out Show", is_sold_out: true }),
        makeAfternoonEvent({ id: "active", title: "Available Show", is_sold_out: false }),
      ];

      const { container } = render(<TimeSections events={events} dateFilter="today" />);

      // Get all event titles in order
      const titles = Array.from(container.querySelectorAll("h3")).map((el) => el.textContent);
      const soldIndex = titles.indexOf("Sold Out Show");
      const activeIndex = titles.indexOf("Available Show");
      expect(activeIndex).toBeLessThan(soldIndex);
    });
  });

  describe("collapsible sections", () => {
    it("shows 'View all' button when more than 10 events", () => {
      const events = Array.from({ length: 15 }, (_, i) =>
        makeAfternoonEvent({ id: `evt-${i}`, title: `Event ${i}` }),
      );
      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.getByText(/View all 15/)).toBeInTheDocument();
    });

    it("does NOT show 'View all' button when 10 or fewer events", () => {
      const events = Array.from({ length: 10 }, (_, i) =>
        makeAfternoonEvent({ id: `evt-${i}`, title: `Event ${i}` }),
      );
      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.queryByText(/View all/)).not.toBeInTheDocument();
    });

    it("expands to show all events when 'View all' is clicked", async () => {
      const events = Array.from({ length: 15 }, (_, i) =>
        makeAfternoonEvent({ id: `evt-${i}`, title: `Event ${i}` }),
      );
      render(<TimeSections events={events} dateFilter="today" />);

      // Initially only 10 visible
      expect(screen.queryByText("Event 14")).not.toBeInTheDocument();

      // Click expand
      fireEvent.click(screen.getByText(/View all 15/));

      expect(screen.getByText("Event 14")).toBeInTheDocument();
      // Both the top header button and the bottom-of-section toggle render
      // "Show less" as visible text once expanded; the bottom one is
      // disambiguated for AT via aria-label "Collapse <label>".
      expect(screen.getAllByText("Show less")).toHaveLength(2);
      expect(screen.getByRole("button", { name: /^Collapse /i })).toBeInTheDocument();
    });

    it("shows a bottom 'Show N more' pill when collapsed and >10 events", () => {
      const events = Array.from({ length: 15 }, (_, i) =>
        makeAfternoonEvent({ id: `evt-${i}`, title: `Event ${i}` }),
      );
      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.getByText(/Show 5 more events/)).toBeInTheDocument();
    });

    it("singularises the bottom pill when exactly one event is hidden", () => {
      const events = Array.from({ length: 11 }, (_, i) =>
        makeAfternoonEvent({ id: `evt-${i}`, title: `Event ${i}` }),
      );
      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.getByText(/Show 1 more event\b/)).toBeInTheDocument();
    });

    it("expands when the bottom pill is clicked and the bottom toggle swaps to 'Show less'", () => {
      const events = Array.from({ length: 15 }, (_, i) =>
        makeAfternoonEvent({ id: `evt-${i}`, title: `Event ${i}` }),
      );
      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.queryByText("Event 14")).not.toBeInTheDocument();

      fireEvent.click(screen.getByText(/Show 5 more events/));

      expect(screen.getByText("Event 14")).toBeInTheDocument();
      // After expanding, both the top button and the bottom toggle read "Show less".
      expect(screen.getAllByText("Show less")).toHaveLength(2);
    });

    it("links both buttons to the grid via aria-controls", () => {
      const events = Array.from({ length: 15 }, (_, i) =>
        makeAfternoonEvent({ id: `evt-${i}`, title: `Event ${i}` }),
      );
      render(<TimeSections events={events} dateFilter="today" />);

      // Both top and bottom buttons must point at the same grid id.
      const topButton = screen.getByText(/View all 15/);
      const bottomButton = screen.getByText(/Show 5 more events/);
      const topControls = topButton.getAttribute("aria-controls");
      const bottomControls = bottomButton.getAttribute("aria-controls");
      expect(topControls).toBeTruthy();
      expect(topControls).toBe(bottomControls);
      // And the referenced element exists in the document.
      expect(document.getElementById(topControls!)).toBeInTheDocument();
    });

    // #124 — when collapsing the last section via the bottom button, skip
    // the smooth scrollIntoView. Otherwise the footer + LoadMore button get
    // yanked into view because the section's tail is already near the
    // document bottom.
    describe("bottom-collapse scroll edge case (#124)", () => {
      const setup = (remainingSpacePx: number) => {
        const events = Array.from({ length: 15 }, (_, i) =>
          makeAfternoonEvent({ id: `evt-${i}`, title: `Event ${i}` }),
        );
        const scrollIntoView = vi.fn();
        // JSDOM does not implement scrollIntoView; install on the prototype
        // so every Element instance picks it up.
        const proto = window.HTMLElement.prototype as unknown as {
          scrollIntoView: typeof scrollIntoView;
        };
        const original = proto.scrollIntoView;
        proto.scrollIntoView = scrollIntoView;
        // Pin scrollHeight so remainingSpace math is deterministic.
        const docEl = document.documentElement;
        const scrollHeightSpy = vi
          .spyOn(docEl, "scrollHeight", "get")
          .mockReturnValue(1000 + remainingSpacePx);
        // window.scrollY = 0; bottomRef rect.bottom = 1000 → remainingSpace = arg.
        const rectSpy = vi
          .spyOn(window.HTMLElement.prototype, "getBoundingClientRect")
          .mockReturnValue({
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 0,
            bottom: 1000,
            width: 0,
            height: 0,
            toJSON: () => ({}),
          });
        render(<TimeSections events={events} dateFilter="today" />);
        // Expand then collapse via bottom button.
        fireEvent.click(screen.getByText(/Show 5 more events/));
        scrollIntoView.mockClear();
        fireEvent.click(screen.getByRole("button", { name: /^Collapse /i }));
        return {
          scrollIntoView,
          cleanup: () => {
            proto.scrollIntoView = original;
            scrollHeightSpy.mockRestore();
            rectSpy.mockRestore();
          },
        };
      };

      it("scrolls when the section is NOT near document bottom", () => {
        const { scrollIntoView, cleanup } = setup(500); // 500px remaining
        try {
          expect(scrollIntoView).toHaveBeenCalledTimes(1);
          expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "end" });
        } finally {
          cleanup();
        }
      });

      it("skips the scroll when remaining space below the section is < 200px", () => {
        const { scrollIntoView, cleanup } = setup(50); // 50px remaining
        try {
          expect(scrollIntoView).not.toHaveBeenCalled();
        } finally {
          cleanup();
        }
      });
    });
  });

  describe("returns null", () => {
    it("returns null when no timed events", () => {
      const events = [makeAllDayEvent()]; // only all-day, filtered out
      const { container } = render(<TimeSections events={events} dateFilter="today" />);
      expect(container.innerHTML).toBe("");
    });

    it("returns null for empty events array", () => {
      const { container } = render(<TimeSections events={[]} dateFilter="today" />);
      expect(container.innerHTML).toBe("");
    });
  });

  // FAKE_NOW = 2026-04-15 Wed 14:00 SGT
  // Weekend = Sat 2026-04-18, Sun 2026-04-19
  describe("date grouping for multi-day filters", () => {
    it("groups events by date for weekend filter instead of time-of-day", () => {
      const events = [
        makeEvent({
          id: "sat-morning",
          title: "Saturday Yoga",
          start_time: "2026-04-18T01:00:00Z", // Sat 09:00 SGT
          end_time: "2026-04-18T03:00:00Z",
        }),
        makeEvent({
          id: "sun-afternoon",
          title: "Sunday Brunch",
          start_time: "2026-04-19T06:00:00Z", // Sun 14:00 SGT
          end_time: "2026-04-19T08:00:00Z",
        }),
      ];
      render(<TimeSections events={events} dateFilter="weekend" />);

      // Should show date section labels, not time-of-day labels
      expect(screen.getByLabelText(/Saturday/)).toBeInTheDocument();
      expect(screen.getByLabelText(/Sunday/)).toBeInTheDocument();
      expect(screen.queryByText("Early Birds")).not.toBeInTheDocument();
      expect(screen.queryByText("Afternoon Plans")).not.toBeInTheDocument();
    });

    it("groups events by date for week filter", () => {
      const events = [
        makeEvent({
          id: "wed-evt",
          title: "Wednesday Talk",
          start_time: "2026-04-15T06:00:00Z", // Wed 14:00 SGT (today)
          end_time: "2026-04-15T08:00:00Z",
        }),
        makeEvent({
          id: "thu-evt",
          title: "Thursday Concert",
          start_time: "2026-04-16T06:00:00Z", // Thu 14:00 SGT
          end_time: "2026-04-16T08:00:00Z",
        }),
      ];
      render(<TimeSections events={events} dateFilter="week" />);

      expect(screen.getByText("Today")).toBeInTheDocument();
      expect(screen.getByText("Tomorrow")).toBeInTheDocument();
      expect(screen.queryByText("Early Birds")).not.toBeInTheDocument();
      expect(screen.queryByText("Afternoon Plans")).not.toBeInTheDocument();
    });

    it("labels today and tomorrow correctly in date sections", () => {
      const events = [
        makeEvent({
          id: "today-evt",
          title: "Today Event",
          start_time: "2026-04-15T06:00:00Z", // Wed 14:00 SGT
          end_time: "2026-04-15T08:00:00Z",
        }),
        makeEvent({
          id: "tomorrow-evt",
          title: "Tomorrow Event",
          start_time: "2026-04-16T06:00:00Z", // Thu 14:00 SGT
          end_time: "2026-04-16T08:00:00Z",
        }),
        makeEvent({
          id: "fri-evt",
          title: "Friday Event",
          start_time: "2026-04-17T06:00:00Z", // Fri 14:00 SGT
          end_time: "2026-04-17T08:00:00Z",
        }),
      ];
      render(<TimeSections events={events} dateFilter="week" />);

      // Check section labels (aria-label on <section>)
      expect(screen.getByLabelText("Today")).toBeInTheDocument();
      expect(screen.getByLabelText("Tomorrow")).toBeInTheDocument();
      expect(screen.getByLabelText(/Friday/)).toBeInTheDocument();
    });

    it("sorts date sections chronologically", () => {
      // Pass events in reverse order to verify sorting
      const events = [
        makeEvent({
          id: "sun-evt",
          title: "Sunday Event",
          start_time: "2026-04-19T06:00:00Z", // Sun
          end_time: "2026-04-19T08:00:00Z",
        }),
        makeEvent({
          id: "sat-evt",
          title: "Saturday Event",
          start_time: "2026-04-18T01:00:00Z", // Sat
          end_time: "2026-04-18T03:00:00Z",
        }),
      ];
      const { container } = render(<TimeSections events={events} dateFilter="weekend" />);

      const sections = container.querySelectorAll("section");
      expect(sections.length).toBe(2);
      expect(within(sections[0]).getByText("Saturday Event")).toBeInTheDocument();
      expect(within(sections[1]).getByText("Sunday Event")).toBeInTheDocument();
    });

    it("shows event count per date section", () => {
      const events = [
        makeEvent({
          id: "sat-1",
          title: "Sat Event 1",
          start_time: "2026-04-18T01:00:00Z",
          end_time: "2026-04-18T03:00:00Z",
        }),
        makeEvent({
          id: "sat-2",
          title: "Sat Event 2",
          start_time: "2026-04-18T06:00:00Z",
          end_time: "2026-04-18T08:00:00Z",
        }),
      ];
      render(<TimeSections events={events} dateFilter="weekend" />);

      const section = screen.getByLabelText(/Saturday/);
      expect(within(section).getByText("2")).toBeInTheDocument();
    });

    it("excludes all-day events from date grouping", () => {
      const events = [
        makeEvent({
          id: "allday-wknd",
          title: "Gallery Show",
          start_time: "2026-04-18T00:00:00+08:00", // SGT midnight (placeholder/all-day)
          end_time: null,
          source: "natgallery",
        }),
        makeEvent({
          id: "sat-timed",
          title: "Saturday Concert",
          start_time: "2026-04-18T10:00:00Z", // Sat 18:00 SGT
          end_time: "2026-04-18T12:00:00Z",
        }),
      ];
      render(<TimeSections events={events} dateFilter="weekend" />);

      expect(screen.queryByText("Gallery Show")).not.toBeInTheDocument();
      expect(screen.getByText("Saturday Concert")).toBeInTheDocument();
    });

    it("returns null for weekend filter with only all-day events", () => {
      const events = [
        makeEvent({
          id: "allday-only",
          title: "Exhibition Only",
          start_time: "2026-04-18T00:00:00+08:00",
          end_time: null,
          source: "natgallery",
        }),
      ];
      const { container } = render(<TimeSections events={events} dateFilter="weekend" />);
      expect(container.innerHTML).toBe("");
    });

    it("still uses time-of-day sections for today filter", () => {
      const events = [
        makeMorningEvent({ title: "Morning Event" }),
        makeAfternoonEvent({ title: "Afternoon Event" }),
      ];
      render(<TimeSections events={events} dateFilter="today" />);

      expect(screen.getByText("Early Birds")).toBeInTheDocument();
      expect(screen.getByText("Afternoon Plans")).toBeInTheDocument();
    });

    it("still uses time-of-day sections for tomorrow filter", () => {
      const events = [makeAfternoonEvent({ title: "Tomorrow Afternoon" })];
      render(<TimeSections events={events} dateFilter="tomorrow" />);

      expect(screen.getByText("Afternoon Plans")).toBeInTheDocument();
    });
  });

  describe("past events — date grouping descending", () => {
    it("uses date-based grouping for past events (not time-of-day)", () => {
      const events = [
        makeEvent({
          id: "p1",
          title: "Yesterday Concert",
          start_time: "2026-04-24T10:00:00+08:00",
        }),
        makeEvent({
          id: "p2",
          title: "Two Days Ago Show",
          start_time: "2026-04-23T14:00:00+08:00",
        }),
      ];
      render(<TimeSections events={events} dateFilter="past" />);

      // Should NOT show time-of-day sections
      expect(screen.queryByText("Early Birds")).not.toBeInTheDocument();
      expect(screen.queryByText("Afternoon Plans")).not.toBeInTheDocument();
      expect(screen.queryByText("After Dark")).not.toBeInTheDocument();
    });

    it("sorts past date groups in descending order (newest first)", () => {
      const events = [
        makeEvent({
          id: "p1",
          title: "Older Event",
          start_time: "2026-04-20T10:00:00+08:00",
        }),
        makeEvent({
          id: "p2",
          title: "Newer Event",
          start_time: "2026-04-24T14:00:00+08:00",
        }),
        makeEvent({
          id: "p3",
          title: "Middle Event",
          start_time: "2026-04-22T18:00:00+08:00",
        }),
      ];
      const { container } = render(<TimeSections events={events} dateFilter="past" />);

      // Get all section headings in order
      const sections = container.querySelectorAll("section");
      const labels = [...sections].map((s) => s.querySelector("h2")?.textContent ?? "");

      // Should be newest date first (Apr 24 before Apr 22 before Apr 20)
      expect(labels.length).toBe(3);
      expect(labels[0]).toContain("24");
      expect(labels[1]).toContain("22");
      expect(labels[2]).toContain("20");
    });
  });
});

// ==========================================================================
// ExhibitionRail
// ==========================================================================
describe("ExhibitionRail", () => {
  it("renders exhibition section for all-day events from NO_TIME_SOURCES", () => {
    const events = [makeAllDayEvent({ title: "Art Exhibition" })];
    render(<ExhibitionRail events={events} />);

    expect(screen.getByLabelText("Exhibitions and Attractions")).toBeInTheDocument();
    expect(screen.getByText("Art Exhibition")).toBeInTheDocument();
  });

  it("keeps the section icon outside the h2 heading so screen readers announce a clean title", () => {
    const events = [makeAllDayEvent({ title: "Art Exhibition" })];
    render(<ExhibitionRail events={events} />);

    const h2 = screen.getByRole("heading", { level: 2, name: /Exhibitions/i });
    expect(h2.textContent?.trim()).toBe("Exhibitions & Attractions");
  });

  it("places the section icon as a leading badge before the h2 (sibling, aria-hidden, no tinted background)", () => {
    const events = [makeAllDayEvent({ title: "Art Exhibition" })];
    const { container } = render(<ExhibitionRail events={events} />);

    const h2 = screen.getByRole("heading", { level: 2, name: /Exhibitions/i });
    const icon = container.querySelector(
      "section[aria-label='Exhibitions and Attractions'] header [aria-hidden]",
    );
    expect(icon).not.toBeNull();
    expect(icon?.textContent).toContain("🏛️");
    // Icon precedes the h2 (leading-badge pattern). aria-hidden keeps the
    // emoji out of the screen-reader title.
    expect(h2.compareDocumentPosition(icon!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    // Icon must not be a chip-style tinted badge — no surface-color bg.
    expect(icon?.className ?? "").not.toMatch(/bg-\[var\(--color-surface/);
  });

  it("renders all-day sistic events in ExhibitionRail", () => {
    const events = [
      makeEvent({
        id: "sistic-allday",
        title: "SISTIC Exhibition",
        start_time: "2026-04-15T00:00:00+08:00",
        source: "sistic",
      }),
    ];
    render(<ExhibitionRail events={events} />);

    expect(screen.getByText("SISTIC Exhibition")).toBeInTheDocument();
  });

  it("does NOT render section when no all-day events", () => {
    const events = [makeAfternoonEvent()]; // not midnight UTC
    render(<ExhibitionRail events={events} />);

    expect(screen.queryByLabelText("Exhibitions and Attractions")).not.toBeInTheDocument();
  });

  it("shows 'Free' badge for free events", () => {
    const events = [makeAllDayEvent({ is_free: true })];
    render(<ExhibitionRail events={events} />);

    expect(screen.getByText("Free")).toBeInTheDocument();
  });

  it("shows venue name", () => {
    const events = [
      makeAllDayEvent({
        venue: {
          id: "v1",
          name: "National Gallery Singapore",
          address: null,
          area: null,
          location: null,
          website: null,
        },
      }),
    ];
    render(<ExhibitionRail events={events} />);

    expect(screen.getByText("National Gallery Singapore")).toBeInTheDocument();
  });

  it("shows the pretty source name (not 'Singapore') when venue is null", () => {
    // Deliberate spec flip: the old country-wide "Singapore" placeholder is
    // gone — the source label is the venue for exhibition sources.
    const events = [makeAllDayEvent({ venue: null })];
    render(<ExhibitionRail events={events} />);

    expect(screen.getByText("National Gallery Singapore")).toBeInTheDocument();
    expect(screen.queryByText("Singapore")).toBeNull();
  });

  it("renders image when image_url is provided", () => {
    const events = [makeAllDayEvent({ image_url: "https://example.com/art.jpg" })];
    render(<ExhibitionRail events={events} />);

    const img = screen.getByAltText("National Gallery Exhibition");
    expect(img).toHaveAttribute("src", "https://example.com/art.jpg");
  });

  it("renders placeholder when no image_url", () => {
    const events = [makeAllDayEvent({ image_url: null })];
    render(<ExhibitionRail events={events} />);

    // Should have the placeholder emoji
    expect(screen.getAllByText("🎨").length).toBeGreaterThan(0);
  });

  // ----------------------------------------------------------------
  // dateFilter — open/closed/opening_soon status only makes sense
  // when viewing today. For tomorrow/weekend/etc the live status
  // is irrelevant, so the section should hide all status indicators.
  // ----------------------------------------------------------------
  describe("dateFilter gating of live status", () => {
    it("shows 'Open now' badge when dateFilter is 'today'", () => {
      mockGetOpenStatus.mockReturnValue("open");
      const events = [makeAllDayEvent({ title: "Today Show" })];
      render(<ExhibitionRail events={events} dateFilter="today" />);

      expect(screen.getByText("Open now")).toBeInTheDocument();
    });

    it("shows 'Open now' badge when dateFilter is undefined (defaults to today)", () => {
      mockGetOpenStatus.mockReturnValue("open");
      const events = [makeAllDayEvent({ title: "Default Show" })];
      render(<ExhibitionRail events={events} />);

      expect(screen.getByText("Open now")).toBeInTheDocument();
    });

    it("does NOT show 'Open' badge when dateFilter is 'tomorrow'", () => {
      mockGetOpenStatus.mockReturnValue("open");
      const events = [makeAllDayEvent({ title: "Tomorrow Show" })];
      render(<ExhibitionRail events={events} dateFilter="tomorrow" />);

      expect(screen.queryByText("Open")).not.toBeInTheDocument();
      // section still renders
      expect(screen.getByText("Tomorrow Show")).toBeInTheDocument();
    });

    it("does NOT show 'Open' badge when dateFilter is 'weekend'", () => {
      mockGetOpenStatus.mockReturnValue("open");
      const events = [makeAllDayEvent({ title: "Weekend Show" })];
      render(<ExhibitionRail events={events} dateFilter="weekend" />);

      expect(screen.queryByText("Open")).not.toBeInTheDocument();
    });

    it("does NOT show 'Closed' badge or overlay when dateFilter is 'tomorrow'", () => {
      mockGetOpenStatus.mockReturnValue("closed");
      const events = [makeAllDayEvent({ title: "Closed Tomorrow" })];
      render(<ExhibitionRail events={events} dateFilter="tomorrow" />);

      expect(screen.queryByText("Closed")).not.toBeInTheDocument();
      expect(screen.queryByText("Closed now")).not.toBeInTheDocument();
    });

    it("does NOT show 'Opening soon' badge or overlay when dateFilter is 'weekend'", () => {
      mockGetOpenStatus.mockReturnValue("opening_soon");
      const events = [makeAllDayEvent({ title: "Soon" })];
      render(<ExhibitionRail events={events} dateFilter="weekend" />);

      expect(screen.queryByText("Opening soon")).not.toBeInTheDocument();
    });

    it("does NOT show 'Closing soon' badge when dateFilter is 'next-week'", () => {
      mockGetOpenStatus.mockReturnValue("closing_soon");
      const events = [makeAllDayEvent({ title: "Closing" })];
      render(<ExhibitionRail events={events} dateFilter="next-week" />);

      expect(screen.queryByText("Closing soon")).not.toBeInTheDocument();
    });

    it("does NOT show 'X open now' / 'All closed now' header when not today", () => {
      mockGetOpenStatus.mockReturnValue("open");
      const events = [makeAllDayEvent({ title: "A" }), makeAllDayEvent({ title: "B" })];
      render(<ExhibitionRail events={events} dateFilter="weekend" />);

      expect(screen.queryByText(/open now/)).not.toBeInTheDocument();
      expect(screen.queryByText(/All closed now/)).not.toBeInTheDocument();
    });

    it("does NOT dim cards with opacity when dateFilter is 'tomorrow' even if status would be closed", () => {
      mockGetOpenStatus.mockReturnValue("closed");
      const events = [makeAllDayEvent({ title: "Closed Card" })];
      const { container } = render(<ExhibitionRail events={events} dateFilter="tomorrow" />);

      const card = container.querySelector("a");
      expect(card).not.toBeNull();
      expect(card!.className).not.toMatch(/opacity-50/);
      expect(card!.className).not.toMatch(/opacity-75/);
    });

    it("still shows 'Free' badge regardless of dateFilter (not time-related)", () => {
      mockGetOpenStatus.mockReturnValue("open");
      const events = [makeAllDayEvent({ is_free: true, title: "Free Show" })];
      render(<ExhibitionRail events={events} dateFilter="weekend" />);

      expect(screen.getByText("Free")).toBeInTheDocument();
    });
  });
});

// ==========================================================================
// EventCard
// ==========================================================================
describe("EventCard", () => {
  describe("basic rendering", () => {
    it("renders event title", () => {
      render(<EventCard event={makeEvent({ title: "Live Concert" })} />);
      expect(screen.getByText("Live Concert")).toBeInTheDocument();
    });

    it("renders venue name", () => {
      render(
        <EventCard
          event={makeEvent({
            venue: {
              id: "v1",
              name: "Esplanade",
              address: null,
              area: null,
              location: null,
              website: null,
            },
          })}
        />,
      );
      expect(screen.getByText(/Esplanade/)).toBeInTheDocument();
    });

    it("falls back to 'via {source}' when venue is null (audit #89: no 'Singapore' junk fallback)", () => {
      render(<EventCard event={makeEvent({ venue: null, source: "eventbrite" })} />);
      expect(screen.getByText(/via Eventbrite/)).toBeInTheDocument();
      // The old "Singapore" fallback must NOT appear.
      expect(screen.queryByText(/^📍 Singapore$/)).not.toBeInTheDocument();
    });

    it("extracts venue from description starting with pin emoji", () => {
      render(
        <EventCard
          event={makeEvent({
            venue: null,
            description: "📍 Marina Bay Sands — Great show",
          })}
        />,
      );
      expect(screen.getByText(/Marina Bay Sands/)).toBeInTheDocument();
    });

    it("links to source_url with UTMs stamped for source attribution", () => {
      render(<EventCard event={makeEvent({ source_url: "https://example.com/event-page" })} />);
      const link = screen.getByRole("link");
      const href = link.getAttribute("href") ?? "";
      expect(href).toContain("https://example.com/event-page");
      const url = new URL(href);
      expect(url.searchParams.get("utm_source")).toBe("sgtoday");
      expect(url.searchParams.get("utm_medium")).toBe("event_card");
      expect(link).toHaveAttribute("target", "_blank");
    });

    it("falls back to ticket_url (with UTMs) when source_url is null", () => {
      render(
        <EventCard
          event={makeEvent({
            source_url: null,
            ticket_url: "https://tickets.com/buy",
          })}
        />,
      );
      const href = screen.getByRole("link").getAttribute("href") ?? "";
      expect(href).toContain("https://tickets.com/buy");
      expect(new URL(href).searchParams.get("utm_source")).toBe("sgtoday");
    });

    it("renders no anchor when both URLs are null", () => {
      render(<EventCard event={makeEvent({ source_url: null, ticket_url: null })} />);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.getByText("Test Event")).toBeInTheDocument();
    });

    // I4 — schedule_pattern wins over the inferred formatTime line when set.
    it("renders 'Every Wed' from schedule_pattern instead of inferred time", () => {
      render(
        <EventCard
          event={makeEvent({
            schedule_pattern: {
              repeatFrequency: "P1W",
              byDay: ["WE"],
              startTime: "19:00",
              endTime: "21:00",
              scheduleTimezone: "Asia/Singapore",
            },
          })}
        />,
      );
      expect(screen.getByText(/Every Wed/i)).toBeInTheDocument();
    });

    // A pattern with days and no time: the sessions differ in time (#336).
    it("prints the row's own time when schedule_pattern has none", () => {
      render(
        <EventCard
          event={makeEvent({
            source: "gbtb",
            is_recurring: true,
            start_time: "2030-01-05T20:45:00+08:00",
            end_time: "2030-01-05T21:00:00+08:00",
            schedule_pattern: { repeatFrequency: "P1W", byDay: ["SU", "MO", "SA"] },
          })}
        />,
      );
      expect(screen.getByText("Sat, 5 Jan · 8:45 pm – 9:00 pm")).toBeInTheDocument();
      expect(screen.queryByText(/Every/)).toBeNull();
    });
  });

  describe("image rendering", () => {
    it("renders image when URL starts with http", () => {
      render(<EventCard event={makeEvent({ image_url: "https://cdn.example.com/photo.jpg" })} />);
      expect(screen.getByAltText("Test Event")).toHaveAttribute(
        "src",
        "https://cdn.example.com/photo.jpg",
      );
    });

    it("renders gradient placeholder for relative path (not http)", () => {
      const { container } = render(
        <EventCard event={makeEvent({ image_url: "/images/local.jpg" })} />,
      );
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
      expect(container.querySelector("span.text-3xl")).toBeInTheDocument();
    });

    it("renders gradient placeholder for null image_url", () => {
      const { container } = render(<EventCard event={makeEvent({ image_url: null })} />);
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
      // Check for the emoji placeholder
      expect(container.querySelector("span.text-3xl")).toBeInTheDocument();
    });

    it("renders gradient placeholder for invalid image_url", () => {
      render(<EventCard event={makeEvent({ image_url: "data:image/png;base64,abc" })} />);
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
    });
  });

  describe("price display", () => {
    it("does NOT show 'Free' badge for free events", () => {
      // We deliberately suppress the Free badge: the price slot stays empty
      // for free events. Free count is surfaced once in the hero pill strip
      // instead, so card-level repetition just adds visual noise.
      render(<EventCard event={makeEvent({ is_free: true })} />);
      expect(screen.queryByText("Free")).not.toBeInTheDocument();
    });

    it("does NOT show 'Free' badge when price_min is 0", () => {
      render(<EventCard event={makeEvent({ price_min: 0 })} />);
      expect(screen.queryByText("Free")).not.toBeInTheDocument();
    });

    it("shows single price when price_min equals price_max", () => {
      render(<EventCard event={makeEvent({ price_min: 25, price_max: 25 })} />);
      expect(screen.getByText("$25")).toBeInTheDocument();
    });

    it("shows price range when min and max differ", () => {
      render(<EventCard event={makeEvent({ price_min: 10, price_max: 50 })} />);
      expect(screen.getByText("$10–$50")).toBeInTheDocument();
    });

    it("shows only price_min when price_max is null", () => {
      render(<EventCard event={makeEvent({ price_min: 15, price_max: null })} />);
      expect(screen.getByText("$15")).toBeInTheDocument();
    });

    it("shows no price text when both price_min and price_max are null and not free", () => {
      render(
        <EventCard
          event={makeEvent({
            price_min: null,
            price_max: null,
            is_free: false,
          })}
        />,
      );
      expect(screen.queryByText("Free")).not.toBeInTheDocument();
      expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
    });
  });

  describe("sold out state", () => {
    it("shows 'Sold out' text in price area", () => {
      render(<EventCard event={makeEvent({ is_sold_out: true })} />);
      const soldBadges = screen.getAllByText("Sold out");
      expect(soldBadges.length).toBeGreaterThan(0);
    });

    it("shows 'Sold out' badge on image", () => {
      render(<EventCard event={makeEvent({ is_sold_out: true })} />);
      // There should be a sold out badge overlaying the image
      const badges = screen.getAllByText("Sold out");
      expect(badges.length).toBe(2); // one on image, one in price area
    });

    it("sold out takes priority over price display", () => {
      render(
        <EventCard
          event={makeEvent({
            is_sold_out: true,
            is_free: true,
            price_min: 25,
          })}
        />,
      );
      // Should not show "Free" or "$25"
      expect(screen.queryByText("Free")).not.toBeInTheDocument();
      expect(screen.queryByText("$25")).not.toBeInTheDocument();
    });
  });

  describe("new badge", () => {
    it("shows 'New' badge for events created less than 24h ago", () => {
      render(
        <EventCard
          event={makeEvent({
            created_at: "2026-04-15T05:30:00Z", // 30 min ago
            is_sold_out: false,
          })}
        />,
      );
      expect(screen.getByText("New")).toBeInTheDocument();
    });

    it("does NOT show 'New' badge for older events", () => {
      render(
        <EventCard
          event={makeEvent({
            created_at: "2026-04-13T05:00:00Z", // 2 days ago
            is_sold_out: false,
          })}
        />,
      );
      expect(screen.queryByText("New")).not.toBeInTheDocument();
    });

    it("does NOT show 'New' badge when event is sold out", () => {
      render(
        <EventCard
          event={makeEvent({
            created_at: "2026-04-15T05:30:00Z",
            is_sold_out: true,
          })}
        />,
      );
      expect(screen.queryByText("New")).not.toBeInTheDocument();
    });
  });

  describe("category tags", () => {
    // Audit #114: chips render "{icon} {sentence-case label}" — e.g.
    // "🎵 Music & Nightlife" / "🎨 Arts & Culture" — sourced from the
    // canonical CATEGORIES constant in @sg-today/types.
    it("renders category tags with emoji + sentence-case label", () => {
      render(<EventCard event={makeEvent({ category: ["music", "arts"] })} />);
      expect(screen.getByText("🎵 Music & Nightlife")).toBeInTheDocument();
      expect(screen.getByText("🎨 Arts & Culture")).toBeInTheDocument();
    });

    it("does NOT render 'free' category tag", () => {
      render(<EventCard event={makeEvent({ category: ["music", "free"] })} />);
      expect(screen.getByText("🎵 Music & Nightlife")).toBeInTheDocument();
      expect(screen.queryByText("free")).not.toBeInTheDocument();
      expect(screen.queryByText(/Free/i)).not.toBeInTheDocument();
    });

    it("limits to 3 category tags (excluding free)", () => {
      render(
        <EventCard
          event={makeEvent({
            category: ["music", "arts", "free", "food", "sports"],
          })}
        />,
      );
      expect(screen.getByText("🎵 Music & Nightlife")).toBeInTheDocument();
      expect(screen.getByText("🎨 Arts & Culture")).toBeInTheDocument();
      expect(screen.getByText("🍜 Food & Drink")).toBeInTheDocument();
      expect(screen.queryByText("free")).not.toBeInTheDocument();
      expect(screen.queryByText("⚽ Sports & Fitness")).not.toBeInTheDocument();
    });

    it("handles empty category array", () => {
      render(<EventCard event={makeEvent({ category: [] })} />);
      // No category spans should be rendered, but component should not crash
      expect(screen.getByText("Test Event")).toBeInTheDocument();
    });
  });

  describe("share button", () => {
    it("has share button with aria-label", () => {
      render(<EventCard event={makeEvent()} />);
      expect(screen.getByRole("button", { name: "Share event" })).toBeInTheDocument();
    });
  });

  describe("time display", () => {
    it("shows formatted time for timed events", () => {
      // 08:00 UTC = 16:00 SGT
      render(
        <EventCard
          event={makeEvent({
            start_time: "2026-04-15T08:00:00Z",
            end_time: "2026-04-15T10:00:00Z",
            source: "eventbrite",
          })}
        />,
      );
      // Should show time with pm
      expect(screen.getByText(/4:00\s*pm/i)).toBeInTheDocument();
    });
  });
});

// ==========================================================================
// DatePills
// ==========================================================================
describe("DatePills", () => {
  it("renders 5 date options with 'This Week' on weekdays", () => {
    // Wednesday
    vi.setSystemTime(new Date("2026-04-22T06:00:00Z"));
    render(<DatePills active="today" onChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tomorrow" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "This Weekend" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "This Week" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next Week" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Past Events" })).toBeInTheDocument();
  });

  it("renders 5 date options with 'Next Week' on weekends", () => {
    // Saturday
    vi.setSystemTime(new Date("2026-04-18T06:00:00Z"));
    render(<DatePills active="today" onChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tomorrow" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "This Weekend" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next Week" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "This Week" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Past Events" })).toBeInTheDocument();
  });

  it("uses the overridden clock to determine weekday/weekend for pill selection", () => {
    // System time is Wednesday, the overridden clock says Saturday
    vi.setSystemTime(new Date("2026-04-22T06:00:00Z"));
    const saturday = new Date("2026-04-25T10:00:00+08:00");
    render(
      <RenderClockOverride now={saturday}>
        <DatePills active="today" onChange={vi.fn()} />
      </RenderClockOverride>,
    );

    expect(screen.getByRole("button", { name: "Next Week" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "This Week" })).not.toBeInTheDocument();
  });

  it("calls onChange with the correct filter value", () => {
    const onChange = vi.fn();
    render(<DatePills active="today" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Tomorrow" }));
    expect(onChange).toHaveBeenCalledWith("tomorrow");

    fireEvent.click(screen.getByRole("button", { name: "This Weekend" }));
    expect(onChange).toHaveBeenCalledWith("weekend");
  });

  it("highlights the active pill", () => {
    render(<DatePills active="weekend" onChange={vi.fn()} />);

    const weekendBtn = screen.getByRole("button", { name: "This Weekend" });
    const todayBtn = screen.getByRole("button", { name: "Today" });

    // Active pill should have gradient/orange classes
    expect(weekendBtn.className).toContain("bg-gradient");
    expect(todayBtn.className).not.toContain("bg-gradient");
  });

  it("highlights no pill when active is null (custom range selected, issue #45)", () => {
    render(<DatePills active={null} onChange={vi.fn()} />);

    for (const name of ["Today", "Tomorrow", "This Weekend", "Past Events"]) {
      expect(screen.getByRole("button", { name }).className).not.toContain("bg-gradient");
    }
  });

  it("renders the trailing slot inside the pill row (issue #45 redesign)", () => {
    render(
      <DatePills
        active="today"
        onChange={vi.fn()}
        trailing={<button type="button">Pick dates…</button>}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Pick dates…" });
    // Same flex row as the pills — shares a parent container with them.
    const row = trigger.closest(".flex.flex-row");
    expect(row).not.toBeNull();
    expect(row!.contains(screen.getByRole("button", { name: "Today" }))).toBe(true);
  });

  it("observes a trailing slot that mounts after the first render (review F14)", () => {
    // The measurement effect used to observe trailingRef once, keyed only on
    // [options] — a caller rendering `trailing` conditionally mounted the
    // slot after the effect ran, so label growth never re-measured the row.
    const observed: Element[] = [];
    const OrigRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      observe(el: Element) {
        observed.push(el);
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    try {
      const { rerender } = render(<DatePills active="today" onChange={vi.fn()} />);
      rerender(
        <DatePills
          active="today"
          onChange={vi.fn()}
          trailing={<button type="button">Pick dates…</button>}
        />,
      );
      const trigger = screen.getByRole("button", { name: "Pick dates…" });
      // The trailing wrapper itself must be under observation — the row
      // container is observed anyway and would mask a missing observe.
      expect(observed).toContain(trigger.parentElement);
    } finally {
      globalThis.ResizeObserver = OrigRO;
    }
  });
});

// ==========================================================================
// CategoryTabs
// ==========================================================================
describe("CategoryTabs", () => {
  it("renders all categories from CATEGORIES constant", () => {
    render(<CategoryTabs active="all" onChange={vi.fn()} />);

    for (const cat of CATEGORIES) {
      expect(categoryButton(new RegExp(cat.label))).toBeInTheDocument();
    }
  });

  it("is a labelled group of filter buttons, not a tablist (#412)", () => {
    render(<CategoryTabs active="all" onChange={vi.fn()} />);
    expect(screen.getByRole("group", { name: /categories/i })).toBeInTheDocument();
    expect(screen.queryAllByRole("tab")).toEqual([]);
  });

  it("marks the active filter as pressed", () => {
    render(<CategoryTabs active="music" onChange={vi.fn()} />);

    expect(categoryButton(/Music/i)).toHaveAttribute("aria-pressed", "true");
    expect(categoryButton(/All/i)).toHaveAttribute("aria-pressed", "false");
  });

  it("calls onChange with category id", () => {
    const onChange = vi.fn();
    render(<CategoryTabs active="all" onChange={onChange} />);

    fireEvent.click(categoryButton(/Sports/i));
    expect(onChange).toHaveBeenCalledWith("sports");
  });

  it("renders category icons", () => {
    render(<CategoryTabs active="all" onChange={vi.fn()} />);

    // CategoryTabs renders a hidden measurement copy of each pill alongside
    // the visible row, so each emoji appears twice in the DOM.
    expect(screen.getAllByText("🎵").length).toBeGreaterThan(0);
    expect(screen.getAllByText("🎨").length).toBeGreaterThan(0);
    expect(screen.getAllByText("🍜").length).toBeGreaterThan(0);
    expect(screen.getAllByText("⚽").length).toBeGreaterThan(0);
  });
});

// ==========================================================================
// Nav
// ==========================================================================
describe("Nav", () => {
  it("renders logo with link to home", () => {
    render(<Nav />);

    const link = screen.getByRole("link", { name: /SG\s*today/i });
    expect(link).toHaveAttribute("href", "/");
  });

  it("renders search input", () => {
    render(<Nav onSearch={vi.fn()} />);
    expect(screen.getByRole("searchbox", { name: /search events/i })).toBeInTheDocument();
  });

  it("renders feedback link", () => {
    render(<Nav />);
    const feedbackLink = screen.getByRole("link", { name: /feedback/i });
    expect(feedbackLink).toHaveAttribute("href", "/feedback");
  });

  it("has main navigation aria-label", () => {
    render(<Nav />);
    expect(screen.getByLabelText("Main navigation")).toBeInTheDocument();
  });

  it("calls onSearch with debounced value", async () => {
    const onSearch = vi.fn();
    render(<Nav onSearch={onSearch} />);

    const input = screen.getByRole("searchbox", { name: /search events/i });
    fireEvent.change(input, { target: { value: "jazz" } });

    // Should not be called immediately
    expect(onSearch).not.toHaveBeenCalled();

    // Advance timer past the 300ms debounce
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(onSearch).toHaveBeenCalledWith("jazz");
  });
});

// ==========================================================================
// LoadMore
// ==========================================================================
describe("LoadMore", () => {
  it("renders button with correct text", () => {
    render(<LoadMore onClick={vi.fn()} />);
    expect(screen.getByRole("button", { name: /show more events/i })).toBeInTheDocument();
  });

  it("shows 'Loading…' when loading (uses ellipsis glyph per audit #134)", () => {
    render(<LoadMore onClick={vi.fn()} loading={true} />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("is disabled when loading", () => {
    render(<LoadMore onClick={vi.fn()} loading={true} />);
    expect(screen.getByRole("button")).toBeDisabled();
  });

  it("calls onClick when clicked", () => {
    const onClick = vi.fn();
    render(<LoadMore onClick={onClick} />);

    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("does not call onClick when disabled", () => {
    const onClick = vi.fn();
    render(<LoadMore onClick={onClick} loading={true} />);

    fireEvent.click(screen.getByRole("button"));
    expect(onClick).not.toHaveBeenCalled();
  });
});

// ==========================================================================
// Footer
// ==========================================================================
describe("Footer", () => {
  it("renders copyright text", () => {
    render(<Footer />);
    expect(screen.getByText(/© 2026 SG Today/)).toBeInTheDocument();
  });

  it("renders all footer links", () => {
    render(<Footer />);

    expect(screen.getByRole("link", { name: "About" })).toHaveAttribute("href", "/about");
    expect(screen.getByRole("link", { name: "FAQ" })).toHaveAttribute("href", "/faq");
    expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute("href", "/contact");
    expect(screen.getByRole("link", { name: "Feedback" })).toHaveAttribute("href", "/feedback");
    expect(screen.getByRole("link", { name: "This Weekend" })).toHaveAttribute(
      "href",
      "/events/weekend",
    );
    expect(screen.getByRole("link", { name: "Family" })).toHaveAttribute(
      "href",
      "/events/today/family",
    );
    expect(screen.getByRole("link", { name: "Concerts" })).toHaveAttribute(
      "href",
      "/events/today/music",
    );
  });

  // NewName.ai's detector scans the homepage for this exact embed — the
  // data attribute, ref, and unproxied img src must match what they issued.
  it("renders the NewName.ai listing badge verbatim", () => {
    render(<Footer />);

    const link = screen.getByRole("link", { name: "Listed on NewName.ai" });
    expect(link).toHaveAttribute("href", "https://newname.ai/badge?ref=sg-today");
    expect(link).toHaveAttribute("data-newname-badge", "sg-today");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener");

    const img = screen.getByRole("img", { name: "Listed on NewName.ai" });
    // Light variant — the site has no dark mode, and the dark badge read as a
    // heavy black block on the light footer.
    expect(img).toHaveAttribute("src", "https://newname.ai/badge/listed-light.svg");
    expect(img).toHaveAttribute("width", "200");
    expect(img).toHaveAttribute("height", "54");
  });
});

// ==========================================================================
// EventGrid
// ==========================================================================
describe("EventGrid", () => {
  it("renders all events", () => {
    const events = [
      makeEvent({ id: "1", title: "Event A" }),
      makeEvent({ id: "2", title: "Event B" }),
      makeEvent({ id: "3", title: "Event C" }),
    ];
    render(<EventGrid events={events} />);

    expect(screen.getByText("Event A")).toBeInTheDocument();
    expect(screen.getByText("Event B")).toBeInTheDocument();
    expect(screen.getByText("Event C")).toBeInTheDocument();
  });

  // An event has one row per session, so two sessions on a day are two rows
  // with one id. As the key, the id made React keep a stale card when the list
  // changed (#336: more events now have a second session).
  it("keeps one card per session when the list changes", () => {
    const session = (start_time: string) =>
      makeEvent({ id: "1", title: "Pottery", start_time, end_time: null });
    const morning = session("2026-04-01T02:00:00Z");
    const afternoon = session("2026-04-01T06:00:00Z");
    const other = makeEvent({ id: "2", title: "Event B" });
    const { rerender } = render(<EventGrid events={[morning, afternoon, other]} />);
    expect(screen.getAllByText("Pottery")).toHaveLength(2);

    rerender(<EventGrid events={[other, morning]} />);

    expect(screen.getAllByText("Pottery")).toHaveLength(1);
    expect(screen.getAllByText("Event B")).toHaveLength(1);
  });

  it("renders empty grid when no events", () => {
    const { container } = render(<EventGrid events={[]} />);
    expect(container.querySelector(".grid")).toBeInTheDocument();
    expect(container.querySelector(".grid")?.children.length).toBe(0);
  });
});

// ==========================================================================
// Edge cases — integration
// ==========================================================================
describe("edge cases", () => {
  it("handles events with all null optional fields", () => {
    const event = makeEvent({
      description: null,
      end_time: null,
      venue_id: null,
      venue: null,
      price_min: null,
      price_max: null,
      ticket_url: null,
      image_url: null,
      source_url: null,
      raw_date_text: null,
      raw_price_text: null,
      review_status: null,
      deepseek_response: null,
      reviewed_at: null,
    });
    render(<EventCard event={event} />);
    expect(screen.getByText("Test Event")).toBeInTheDocument();
  });

  it("handles mixed all-day and timed events correctly", () => {
    const events = [
      makeAllDayEvent({ id: "allday", title: "Gallery Show" }),
      makeAfternoonEvent({ id: "timed", title: "Concert" }),
    ];

    // ExhibitionRail should show the all-day event
    const { unmount: u1 } = render(<ExhibitionRail events={events} />);
    expect(screen.getByText("Gallery Show")).toBeInTheDocument();
    u1();

    // TimeSections should show only the timed event
    render(<TimeSections events={events} dateFilter="today" />);
    expect(screen.getByText("Concert")).toBeInTheDocument();
    expect(screen.queryByText("Gallery Show")).not.toBeInTheDocument();
  });

  it("handles very long event title (line clamping)", () => {
    const longTitle =
      "This Is An Extremely Long Event Title That Should Be Truncated By CSS Line Clamping To Prevent Layout Overflow Issues In The Event Card Component";
    render(<EventCard event={makeEvent({ title: longTitle })} />);
    expect(screen.getByText(longTitle)).toBeInTheDocument();
    expect(screen.getByText(longTitle).className).toContain("line-clamp");
  });

  it("handles event with many categories (only shows first 3)", () => {
    render(
      <EventCard
        event={makeEvent({
          category: ["music", "arts", "food", "sports", "family"],
        })}
      />,
    );
    expect(screen.getByText("🎵 Music & Nightlife")).toBeInTheDocument();
    expect(screen.getByText("🎨 Arts & Culture")).toBeInTheDocument();
    expect(screen.getByText("🍜 Food & Drink")).toBeInTheDocument();
    expect(screen.queryByText("⚽ Sports & Fitness")).not.toBeInTheDocument();
    expect(screen.queryByText("👨‍👩‍👧 Family & Kids")).not.toBeInTheDocument();
  });

  it("handles event with single category correctly for gradient", () => {
    const { container } = render(
      <EventCard event={makeEvent({ category: ["food"], image_url: null })} />,
    );
    // Should render the food gradient placeholder
    const placeholder = container.querySelector("[style]");
    expect(placeholder).toBeInTheDocument();
  });

  it("HomeClient renders DatePills, CategoryTabs, and Footer (Nav now lives in root layout)", () => {
    render(<HomeClient initialEvents={[]} initialCount={0} />);

    expect(screen.getByRole("button", { name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /categories/i })).toBeInTheDocument();
    expect(screen.getByText(/© 2026 SG Today/)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// TimeSections — markEnded
// ---------------------------------------------------------------------------

// Reported 2026-09-12 on /?date=weekend&category=tech&search=ai: the hero read
// "5 events" and the list rendered 2. getEvents now keeps the three that had
// already ended when a search is active; this is the other half — the cards
// must SAY they are over. `markEnded` is threaded from home-client's `search`
// so browse views are untouched.
describe("TimeSections — markEnded (search keeps expired events visible)", () => {
  const SAT_2155 = new Date("2026-09-12T13:55:00Z"); // Sat 21:55 SGT
  const endedEvent = makeEvent({
    id: "ended",
    title: "Tanglin CC AI Ready workshop",
    start_time: "2026-09-12T01:00:00Z", // Sat 09:00 SGT
    end_time: "2026-09-12T05:30:00Z", // Sat 13:30 SGT
  });
  const liveEvent = makeEvent({
    id: "live",
    title: "Kembangan YN AI Character Design",
    start_time: "2026-09-13T05:00:00Z", // Sun 13:00 SGT
    end_time: "2026-09-13T07:00:00Z",
  });

  it("badges only the expired card when markEnded is set", () => {
    vi.setSystemTime(SAT_2155);
    render(<TimeSections events={[endedEvent, liveEvent]} dateFilter="weekend" markEnded />);

    expect(within(screen.getByLabelText("Today")).getByText("Ended")).toBeInTheDocument();
    expect(within(screen.getByLabelText("Tomorrow")).queryByText("Ended")).not.toBeInTheDocument();
  });

  it("badges nothing without markEnded", () => {
    vi.setSystemTime(SAT_2155);
    render(<TimeSections events={[endedEvent, liveEvent]} dateFilter="weekend" />);

    expect(screen.queryByText("Ended")).not.toBeInTheDocument();
  });

  it("does not grey cards inside a section the time-bucket UI already dimmed", () => {
    // today + search: getEvents has always kept ended events for "today", and
    // isSectionEnded dims the whole Early Birds section to opacity-60 with its
    // own "Ended" badge. A second grey layer on each card compounds to ~0.42
    // and reads as a rendering fault, so the section's own treatment wins.
    vi.setSystemTime(SAT_2155);
    const morning = makeEvent({
      id: "m",
      start_time: "2026-09-12T01:00:00Z", // 09:00 SGT — Early Birds
      end_time: "2026-09-12T02:00:00Z",
    });
    render(<TimeSections events={[morning]} dateFilter="today" markEnded />);

    const section = screen.getByLabelText("Early Birds");
    expect(section.className).toContain("opacity-60");
    expect(section.innerHTML).not.toContain("grayscale");
  });
});

// ---------------------------------------------------------------------------
// The headline number counts what the page renders
// ---------------------------------------------------------------------------

// Reported 2026-09-12 on /?date=weekend&category=tech&search=ai: "5 events"
// above a list of 2. `getEvents`' `dbMatchCount` is the pre-filter PostgREST total and
// fed FOUR surfaces — the hero stat, the active date pill, the range trigger and
// MobileFilters — while the list rendered the post-filter set. Measured against
// prod the same evening the gap was not cosmetic: `?date=week` read 1,035 over
// 288 rendered cards (five of the week's seven days were already past),
// `?date=weekend` 646 over 288, and even `?date=today` 468 over 467.
//
// The number is now DERIVED from the rendered array via `countRenderedEvents`,
// so no filter combination can put the two out of step again.
describe("HomeClient — headline count matches the rendered events", () => {
  it("reports the rendered count and ignores the DB total", async () => {
    mockGetEvents.mockResolvedValue({
      data: [
        makeEvent({ id: "a", title: "Event A" }),
        makeEvent({ id: "b", title: "Event B" }),
        makeEvent({ id: "c", title: "Event C" }),
      ],
      dbMatchCount: 646,
      hasMore: false,
    });
    render(
      <HomeClient initialEvents={[]} initialCount={0} heroVariant="home" heroDateLabel="today" />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getByRole("button", { name: "Today · 3" })).toBeInTheDocument();
    expect(screen.getByText(/^3 things to do in Singapore today/)).toBeInTheDocument();
  });

  it("counts an all-day event once however many occurrence rows it arrives as", async () => {
    // TimeSections renders timed events per occurrence, but the exhibition rail
    // collapses all-day rows by id — so two natgallery occurrence rows are ONE
    // card and must count once, or the number over-reports again by a different
    // route than the one just closed.
    mockGetEvents.mockResolvedValue({
      data: [
        makeEvent({ id: "timed", title: "Timed Event" }),
        makeEvent({
          id: "tour",
          title: "Year-long Tour",
          source: "natgallery",
          start_time: "2026-04-15T16:00:00Z",
          end_time: null,
        }),
        makeEvent({
          id: "tour",
          title: "Year-long Tour",
          source: "natgallery",
          start_time: "2026-04-16T16:00:00Z",
          end_time: null,
        }),
      ],
      dbMatchCount: 3,
      hasMore: false,
    });
    render(
      <HomeClient initialEvents={[]} initialCount={0} heroVariant="home" heroDateLabel="today" />,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getByRole("button", { name: "Today · 2" })).toBeInTheDocument();
  });

  it("still drives Load more from hasMore, not from the count", async () => {
    // Guard on the reason `dbMatchCount` was never allowed to gate pagination (M4):
    // the display count is SMALLER than the DB total, so deriving "there is
    // another page" from it would be even more wrong than before. A short page
    // with hasMore:true must still offer the button.
    mockGetEvents.mockResolvedValue({
      data: [makeEvent({ id: "only", title: "Only Event" })],
      dbMatchCount: 1,
      hasMore: true,
    });
    render(<HomeClient initialEvents={[]} initialCount={0} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getByRole("button", { name: "Show more events ↓" })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// Concert rail — participates in the search
// ---------------------------------------------------------------------------

// The rail runs its own query that deliberately ignores `date`/`from`/`to`
// because concerts sit months out and none of them are in the date-windowed
// main result. It ignored `search` for the same reason, which meant searching
// "ai" rendered three matching cards beside eight unrelated arena shows. Search
// is different from a date window: it is the user naming what they want, and
// the rail is the only place on the page a named concert can appear.
//
// The headline number deliberately does NOT grow to include them: the hero
// sentence is date-scoped ("Things to do in Singapore today") and the rail
// carries its own separately-labelled "N upcoming · See all N →". Two scopes,
// two numbers, each honest about itself.
describe("HomeClient — the concert rail follows the search", () => {
  const FUTURE = "2026-06-01T12:00:00Z"; // well after FAKE_NOW (2026-04-15)

  /** Distinct payloads per query, so the rail and the sections can disagree. */
  function splitMock({ main, concert }: { main: Event[]; concert: Event[] }) {
    mockGetEvents.mockResolvedValue({ data: main, dbMatchCount: main.length, hasMore: false });
    mockGetConcerts.mockImplementation((_client: unknown, q: Record<string, unknown>) => {
      // The headliner read is the one carrying `source`; keep it empty so the
      // quota backfill can't duplicate the release-time rows.
      const data = q.source ? [] : concert;
      return Promise.resolve({ data, dbMatchCount: data.length, hasMore: false });
    });
  }

  const concertCalls = () => mockGetConcerts.mock.calls;

  it("passes the search term to BOTH concert reads", async () => {
    // Both, not just the release-time one: the headliner read exists precisely
    // so the quota always has arena shows to place, and an unfiltered one would
    // inject BTS into a search for "jay chou".
    mockSearchParams.set("search", "jay chou");
    splitMock({ main: [], concert: [] });
    render(<HomeClient initialEvents={[]} initialCount={0} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(concertCalls()).toHaveLength(2);
    for (const call of concertCalls()) {
      expect(call[1]).toMatchObject({ search: "jay chou" });
    }
  });

  it("leaves the concert reads unfiltered when no search is active", async () => {
    splitMock({ main: [], concert: [] });
    render(<HomeClient initialEvents={[]} initialCount={0} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    for (const call of concertCalls()) {
      expect((call[1] as Record<string, unknown>).search).toBeUndefined();
    }
  });

  it("does not claim 'no matches' when the rail answered the search", async () => {
    // Measured against prod 2026-09-12: "jay chou" and "bts" each match ZERO
    // events in the date window and exactly ONE concert. Once the rail follows
    // the search that card IS the answer, so "No matches for jay chou" rendered
    // directly above a visible Jay Chou card is the same self-contradiction the
    // headline count just stopped making.
    mockSearchParams.set("search", "jay chou");
    splitMock({
      main: [],
      concert: [makeEvent({ id: "jc", title: "Jay Chou Carnival", start_time: FUTURE })],
    });
    render(<HomeClient initialEvents={[]} initialCount={0} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getByText("Jay Chou Carnival")).toBeInTheDocument();
    expect(screen.queryByText(/No matches for/)).not.toBeInTheDocument();
  });

  it("shows 'no matches' once the rail has dropped the only match", async () => {
    mockSearchParams.set("search", "jay chou");
    splitMock({
      main: [],
      concert: [
        makeEvent({ id: "jc", title: "Jay Chou Carnival", start_time: "2020-01-01T12:00:00Z" }),
      ],
    });
    render(<HomeClient initialEvents={[]} initialCount={0} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.queryByText("Jay Chou Carnival")).not.toBeInTheDocument();
    expect(screen.getByText(/No matches for/)).toBeInTheDocument();
  });

  it("still shows 'no matches' when nothing matched anywhere", async () => {
    mockSearchParams.set("search", "zzzzz");
    splitMock({ main: [], concert: [] });
    render(<HomeClient initialEvents={[]} initialCount={0} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getByText(/No matches for/)).toBeInTheDocument();
  });

  it("keeps the browse empty state when there is no search", async () => {
    // Without a search the rail is an unrelated shelf, so "Nothing here yet" is
    // still true for the date the user picked — and its recovery chips are the
    // useful thing on screen. Suppressing it there would cost them for nothing.
    splitMock({
      main: [],
      concert: [makeEvent({ id: "jc", title: "Jay Chou Carnival", start_time: FUTURE })],
    });
    render(<HomeClient initialEvents={[]} initialCount={0} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getByText("Nothing here yet")).toBeInTheDocument();
  });
});

// Issue #98: each empty-state recovery chip changes the date AND the category.
// It used to call setDate then setCategory, and the second URL rebuild read the
// render's stale date/range, so the address bar went back to the old view while
// the screen showed the new one. A reload or a shared link then opened the old
// view, and every click reported two filter_views.
describe("HomeClient — empty-state recovery chips write the view they show", () => {
  async function renderEmptyAt(query: string) {
    for (const [k, v] of new URLSearchParams(query)) mockSearchParams.set(k, v);
    window.history.replaceState(null, "", `/?${query}`);
    render(<HomeClient initialEvents={[]} initialCount={0} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByText("Nothing here yet")).toBeInTheDocument();
  }

  async function clickChip(name: string) {
    mockGetEvents.mockClear();
    mockTrackEvent.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
      await vi.advanceTimersByTimeAsync(100);
    });
  }

  /** The filters of the main read after the click: what the screen shows. */
  const shownFilters = () =>
    mockGetEvents.mock.calls.map((c) => c[1] as Record<string, unknown>).at(-1);

  const filterViews = () => mockTrackEvent.mock.calls.filter((c) => c[0] === "filter_view");

  it("'This weekend' from ?date=tomorrow&category=music writes ?date=weekend", async () => {
    await renderEmptyAt("date=tomorrow&category=music");
    await clickChip("This weekend");
    expect(shownFilters()).toMatchObject({ date: "weekend", category: undefined });
    expect(window.location.search).toBe("?date=weekend");
  });

  it("'Today, all categories' from ?date=tomorrow&category=music clears the query", async () => {
    await renderEmptyAt("date=tomorrow&category=music");
    await clickChip("Today, all categories");
    expect(shownFilters()).toMatchObject({ date: "today", category: undefined });
    expect(window.location.search).toBe("");
  });

  it("'This week' from a range view drops from/to from the URL", async () => {
    await renderEmptyAt("from=2026-04-20&to=2026-04-22&category=music");
    await clickChip("This week");
    expect(shownFilters()).toMatchObject({ date: "week", from: undefined, to: undefined });
    expect(window.location.search).toBe("?date=week");
  });

  it("one click reports one filter_view, for the new view", async () => {
    await renderEmptyAt("date=tomorrow&category=music");
    await clickChip("This weekend");
    expect(filterViews()).toHaveLength(1);
    expect(filterViews()[0][1]).toMatchObject({
      filter_date: "weekend",
      filter_category: "all",
    });
  });
});
