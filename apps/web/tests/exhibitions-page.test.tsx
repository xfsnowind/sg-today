import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockSearchParams = new URLSearchParams();
// Shared by both router mocks so a test can assert the page never navigates.
const { routerReplace } = vi.hoisted(() => ({ routerReplace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplace, push: vi.fn() }),
  useSearchParams: () => mockSearchParams,
}));

// Mock next-intl and i18n navigation (required by LocaleSwitcher in Nav/Footer)
vi.mock("next-intl", () => {
  type RichValue = (chunks: React.ReactNode) => React.ReactNode;
  const makeT = (ns: string) => {
    const t = (key: string, params?: Record<string, unknown>) => {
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
          music: "Music",
          arts: "Arts",
          food: "Food",
          sports: "Sports",
          family: "Family",
          workshops: "Workshops",
          others: "Others",
        },
        search: {
          placeholder: "Search events...",
          ariaLabel: "Search events",
          clearAriaLabel: "Clear search",
          openAriaLabel: "Open search",
          tapOutsideToClose: "Tap outside to close",
        },
        common: { backToTop: "Scroll to top", loadMore: "Show more events ↓", loading: "Loading…" },
        exhibitions: {
          backToAll: "Back to all events",
          city: "Singapore",
          noExhibitions: "No exhibitions running right now.",
          noResults: "No exhibitions match this filter.",
          ongoingWord: "ongoing",
          lastChance: "Last chance",
          recentlyEnded: `Recently ended (${params?.count ?? 0})`,
          typeArt: "Art & Galleries",
          typePerformance: "Theatre & Performances",
          typeGardens: "Gardens, Trails & Outdoors",
          typeWildlife: "Wildlife & Nature",
          typeHeritage: "Heritage & Culture",
          typeImmersive: "Light, Sound & Immersive",
          typeFamily: "Family & Theme Parks",
          typeOther: "Other Experiences",
        },
        "exhibitions.filters": {
          openNow: "Open now",
          free: "Free",
          family: "Family",
          indoor: "Indoor",
          outdoor: "Outdoor",
          ariaLabel: "Filter exhibitions",
        },
      };
      if (key === "savedAria" && params)
        return `${params.count} saved event${Number(params.count) === 1 ? "" : "s"}`;
      if (key === "copyright" && params) return `© ${params.year} SG Today`;
      if (ns === "exhibitions" && key === "all" && params) return `All · ${params.count}`;
      if (ns === "exhibitions" && key === "matchingCount" && params)
        return `${params.count} matching`;
      if (ns === "exhibitions" && key === "closedToast" && params)
        return `${params.count} venue${Number(params.count) === 1 ? "" : "s"} just closed`;
      if (ns === "exhibitions" && key === "ongoing" && params) return `${params.count} ongoing`;
      if (ns === "exhibitions" && key === "typeVenues" && params) return `${params.count} venues`;
      if (ns === "exhibitions" && key === "lastChanceSubtitle" && params)
        return `closing within 7 days · ${params.count}`;
      if (ns === "exhibitions" && key === "recentlyEnded" && params)
        return `Recently ended (${params.count})`;
      if (ns === "exhibitions.filters" && key === "all" && params) return `All · ${params.count}`;
      return flat[ns]?.[key] ?? key;
    };
    t.rich = (key: string, values: Record<string, RichValue> = {}): React.ReactNode => {
      // Minimal rich() shim: render hard-coded "Exhibitions & Attractions in <city>"
      // for the only rich key the components currently use. Sufficient for tests.
      if (ns === "exhibitions" && key === "pageHeading") {
        const renderCity = values.city ?? ((c: React.ReactNode) => c);
        return React.createElement(
          React.Fragment,
          null,
          "Exhibitions & Attractions in ",
          renderCity("Singapore"),
        );
      }
      return key;
    };
    return t;
  };
  return {
    useLocale: () => "en",
    useTranslations: (ns: string) => makeT(ns),
  };
});
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/exhibitions",
  useRouter: () => ({ replace: routerReplace }),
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

import { act, fireEvent, render, screen } from "@testing-library/react";
import { ExhibitionsClient } from "@/app/[locale]/exhibitions/exhibitions-client";
import { CLOCK_TICK_MS, RenderClockProvider } from "@/lib/render-clock";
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
    venue: { id: "v", name: "Venue", address: null, area: null, location: null, website: null },
  };
}

describe("<ExhibitionsClient>", () => {
  beforeEach(() => {
    // Reset URL params between tests (snapshot keys before deleting —
    // mutating while iterating skips entries).
    for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
    // `makeEvent` runs through 2026. In its last week each card is in the "Last chance" rail too.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-15T12:00:00+08:00") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Nav search on /exhibitions filters IN PLACE via ?search= — it must not
  // bounce back to the home page (the SearchBar side is covered in
  // tests/components/search-bar.test.tsx; this covers the consumer).
  describe("?search= in-page filtering", () => {
    const searchable = () => [
      ...Array.from({ length: 3 }, (_, i) => makeEvent(`a${i}`, "natgallery", `Gallery ${i}`)),
      { ...makeEvent("zoo", "visitsg", "Singapore Zoo Lights"), venue: null },
      {
        ...makeEvent("garden", "esplanade", "Evening Concert"),
        venue: {
          id: "v2",
          name: "Flower Dome",
          address: null,
          area: null,
          location: null,
          website: null,
        },
      },
    ];

    it("filters by title (case-insensitive) and shows the matching count", () => {
      mockSearchParams.set("search", "zoo");
      render(<ExhibitionsClient events={searchable()} />);
      expect(screen.getByText("Singapore Zoo Lights")).toBeInTheDocument();
      expect(screen.queryByText("Gallery 0")).toBeNull();
      expect(screen.getByText("1 matching")).toBeInTheDocument();
    });

    it("matches venue names too", () => {
      mockSearchParams.set("search", "flower dome");
      render(<ExhibitionsClient events={searchable()} />);
      expect(screen.getByText("Evening Concert")).toBeInTheDocument();
      expect(screen.queryByText("Singapore Zoo Lights")).toBeNull();
    });

    it("shows the no-results copy when nothing matches", () => {
      mockSearchParams.set("search", "zzz-no-match");
      render(<ExhibitionsClient events={searchable()} />);
      expect(screen.getByText(/No exhibitions match/)).toBeInTheDocument();
    });
  });

  describe("?from=/?to= validation (review F1/F9)", () => {
    it("survives malformed visit-date params instead of crashing the first render", () => {
      // Pre-validation these flowed raw into the picker, whose month-label
      // Intl formatter threw RangeError on the Invalid Date. "2026-7-5"
      // rendered fine on main (Date.UTC rollover) so it must degrade to
      // "ignored", not to a crash.
      mockSearchParams.set("from", "2026-7-5");
      mockSearchParams.set("to", "2026-13-01");
      render(<ExhibitionsClient events={[makeEvent("a", "natgallery", "Gallery")]} />);
      expect(screen.getByText("Gallery")).toBeInTheDocument();
    });

    it("drops an inverted from > to pair whole", () => {
      mockSearchParams.set("from", "2026-07-20");
      mockSearchParams.set("to", "2026-07-10");
      render(<ExhibitionsClient events={[makeEvent("a", "natgallery", "Gallery")]} />);
      // No visit window applied → the full list renders untouched.
      expect(screen.getByText("Gallery")).toBeInTheDocument();
    });
  });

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

// #127's "N venues just closed" toast fires when the open count DROPS between
// two clock readings. On a prerendered page the first reading is the BUILD
// clock (lib/render-clock.tsx) and the second the visitor's, so a page built
// at 14:00 and opened at 22:00 would "close" every gallery the moment it
// loads. Only drops between two LIVE readings are news.
// The page is prerendered, so its filter state lives in the querystring only and
// is written with the native History API. router.replace() re-fetched the
// static RSC payload and Next 15.5's router intermittently never committed the
// URL — chips, the visit-date Apply and Clear all left the address bar
// unchanged in the production build (2026-12-02; the dev server renders per
// request and never showed it).
describe("<ExhibitionsClient> URL writes on a prerendered page", () => {
  const here = () => `${window.location.pathname}${window.location.search}`;
  const freeShows = () =>
    Array.from({ length: 3 }, (_, i) => ({
      ...makeEvent(`f${i}`, "natgallery", `Free Show ${i}`),
      is_free: true,
    }));

  beforeEach(() => {
    for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
    routerReplace.mockClear();
  });
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("a chip writes ?filter= in place, keeping the /zh prefix, without a navigation", () => {
    window.history.replaceState(null, "", "/zh/exhibitions");
    render(<ExhibitionsClient events={freeShows()} />);
    const free = screen
      .getAllByRole("button")
      .find((b) => b.hasAttribute("aria-pressed") && /^free\b/i.test(b.textContent ?? ""));
    expect(free, "no Free chip rendered").toBeDefined();
    fireEvent.click(free!);
    expect(here()).toBe("/zh/exhibitions?filter=free");
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it("Clear on the visit-date picker drops ?from=&to= in place, keeping other params", () => {
    window.history.replaceState(null, "", "/exhibitions?filter=free&from=2026-12-12&to=2026-12-17");
    mockSearchParams.set("filter", "free");
    mockSearchParams.set("from", "2026-12-12");
    mockSearchParams.set("to", "2026-12-17");
    const { container } = render(<ExhibitionsClient events={freeShows()} />);
    fireEvent.click(container.querySelector('button[aria-haspopup="dialog"]')!);
    const clear = screen.getAllByRole("button").find((b) => /^clear$/i.test(b.textContent ?? ""));
    expect(clear, "no Clear button in the open picker").toBeDefined();
    fireEvent.click(clear!);
    expect(here()).toBe("/exhibitions?filter=free");
    expect(routerReplace).not.toHaveBeenCalled();
  });
});

describe("<ExhibitionsClient> on the last day of an exhibition (#182)", () => {
  const show = {
    ...makeEvent("last", "sentosa", "Sea Jellies"),
    end_time: "2026-06-15T00:00:00+08:00",
  };
  const headings = (now: string) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
    for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
    render(<ExhibitionsClient events={[show]} />);
    return {
      lastChance: screen.queryByText("Last chance") !== null,
      ended: screen.queryByText("Recently ended (1)") !== null,
    };
  };
  afterEach(() => {
    vi.useRealTimers();
  });

  it("it is a last chance, and not ended", () => {
    expect(headings("2026-06-15T12:00:00+08:00")).toEqual({ lastChance: true, ended: false });
  });

  it("it has ended the day after", () => {
    expect(headings("2026-06-16T00:01:00+08:00")).toEqual({ lastChance: false, ended: true });
  });
});

describe("<ExhibitionsClient> closed-venue toast vs the render clock", () => {
  const galleries = Array.from({ length: 3 }, (_, i) =>
    makeEvent(`g${i}`, "natgallery", `National Gallery Show ${i}`),
  );

  beforeEach(() => {
    for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
    mockSearchParams.set("filter", "open");
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays quiet when the page was built while galleries were open", () => {
    const builtAt = new Date("2026-12-03T06:00:00Z"); // 14:00 SGT — open
    vi.setSystemTime(new Date("2026-12-03T14:00:00Z")); // 22:00 SGT — closed
    render(
      <RenderClockProvider renderedAt={builtAt.getTime()}>
        <ExhibitionsClient events={galleries} />
      </RenderClockProvider>,
    );
    expect(screen.queryByText(/just closed/)).toBeNull();
  });

  it("still announces venues that close while the visitor is on the page", () => {
    // 17:55 SGT is "open"; from 18:00 the gallery (closes 19:00) is
    // "closing_soon", which leaves the Open-now list.
    const visit = new Date("2026-12-03T09:55:00Z");
    vi.setSystemTime(visit);
    render(
      <RenderClockProvider renderedAt={visit.getTime()}>
        <ExhibitionsClient events={galleries} />
      </RenderClockProvider>,
    );
    expect(screen.queryByText(/just closed/)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(CLOCK_TICK_MS); // 18:05 SGT
    });
    expect(screen.getByText("3 venues just closed")).toBeInTheDocument();
  });
});
