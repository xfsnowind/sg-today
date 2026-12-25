import React, { useLayoutEffect } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import type { ConcertQuery } from "@sg-today/supabase-client";
import type { EventFilters } from "@sg-today/supabase-client";
import type { DateFilter, Event } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeEvent } from "./helpers/event";
import { holdSearchParams } from "./helpers/next-navigation";

/**
 * What one action on the home page does besides change the list: the URL it
 * writes and how, the analytics events it reports with every parameter and in
 * order, the reads it starts, and what is on screen while a read is out or has
 * failed. It records the behaviour that SWC-01, SWC-02 and SWC-04 in #69 move
 * out of the page component. `home-filters.test.tsx` holds the list itself.
 */

vi.mock("next/navigation", () => import("./helpers/next-navigation"));
vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("en")));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: vi.fn() }),
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("next/image", () => ({ default: ({ alt }: { alt: string }) => <img alt={alt} /> }));
vi.mock("@/lib/supabase", () => ({ getSupabase: () => ({}) }));

const spies = vi.hoisted(() => ({
  track: vi.fn(),
  read: vi.fn(),
  readConcerts: vi.fn(),
  onCommit: () => {},
}));
vi.mock("@sg-today/analytics", () => ({ trackEvent: spies.track }));
vi.mock("@sg-today/supabase-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sg-today/supabase-client")>()),
  getEvents: (_client: unknown, filters: EventFilters) => spies.read(filters),
  getConcerts: (_client: unknown, query: ConcertQuery) => spies.readConcerts(query),
}));
// Commits with the filters, so a test can act at the moment they hydrate.
vi.mock("@/components/footer", () => ({
  Footer: () => {
    useLayoutEffect(() => spies.onCommit());
    return null;
  },
}));

import { RenderClockProvider } from "@/lib/render-clock";
import HomeClient from "@/app/[locale]/home-client";

// Wednesday 15 April 2026, 14:00 SGT.
const NOW = new Date("2026-04-15T06:00:00Z");
const ORIGIN = window.location.origin;

const jazz = makeEvent({ id: "jazz", title: "Jazz Tonight", start_time: "2026-04-15T12:00:00Z" });
const gig = makeEvent({ id: "gig", title: "Late Gig", start_time: "2026-04-15T13:00:00Z" });
const NONE = { data: [] as Event[], dbMatchCount: 0, hasMore: false };

const replaceState = vi.spyOn(window.history, "replaceState");
const pushState = vi.spyOn(window.history, "pushState");

const events = () => spies.track.mock.calls;
const named = (name: string) =>
  events()
    .filter((c) => c[0] === name)
    .map((c) => c[1]);
const mainReads = () => spies.read.mock.calls.map((c) => c[0] as EventFilters);
const concertReads = () => spies.readConcerts.mock.calls.map((c) => c[0] as ConcertQuery);

/** Answer the read that fills the list; the concert rail stays empty. */
const answerList = (answer: (f: EventFilters) => unknown) => spies.read.mockImplementation(answer);

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const categoryButton = (name: RegExp) =>
  within(screen.getByRole("group", { name: /categories/i })).getByRole("button", { name });

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
}

/** Leave only what happens from here on. */
function forget() {
  spies.track.mockClear();
  spies.read.mockClear();
  spies.readConcerts.mockClear();
  replaceState.mockClear();
  pushState.mockClear();
}

async function openAt(query: string, props: Partial<React.ComponentProps<typeof HomeClient>> = {}) {
  window.history.replaceState(null, "", query ? `/?${query}` : "/");
  render(
    // As the layout wraps the page: the clock ticks every ten minutes.
    <RenderClockProvider renderedAt={Date.now()}>
      <HomeClient initialEvents={[]} initialCount={0} {...props} />
    </RenderClockProvider>,
  );
  await settle();
  forget();
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
  await settle();
}

async function inPicker(act_: (dialog: HTMLElement) => Promise<void>) {
  await click(screen.getAllByRole("button", { name: "Filter by dates" })[0]);
  await act_(screen.getByRole("dialog", { name: "Choose dates" }));
}

const applyRange = () =>
  inPicker(async (dialog) => {
    await click(within(dialog).getByRole("button", { name: "20 April 2026" }));
    await click(within(dialog).getByRole("button", { name: "21 April 2026" }));
    await click(within(dialog).getByRole("button", { name: "Apply" }));
  });
const clearRange = () =>
  inPicker((dialog) => click(within(dialog).getByRole("button", { name: "Clear" })));

const dateChange = (from: string, to: string, device = "desktop") => [
  "filter_change",
  { filter_type: "date", old_value: from, new_value: to, device },
];
const categoryChange = (from: string, to: string, device = "desktop") => [
  "filter_change",
  { filter_type: "category", old_value: from, new_value: to, device },
];
const view = (search: string, date: string, category: string) => [
  "filter_view",
  { page_location: `${ORIGIN}/${search}`, filter_date: date, filter_category: category },
];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  spies.read.mockReset();
  spies.read.mockResolvedValue(NONE);
  spies.readConcerts.mockReset();
  spies.readConcerts.mockResolvedValue(NONE);
  forget();
});
afterEach(() => {
  vi.useRealTimers();
  spies.onCommit = () => {};
});

describe("home actions: one action, one URL write, and the events it reports", () => {
  const MOCK = "mockDate=2026-04-15T14%3A00%3A00";

  it.each<[string, string, () => Promise<void>, string, unknown[][]]>([
    [
      "a date pill",
      "",
      () => click(button("Tomorrow")),
      "?date=tomorrow",
      [dateChange("today", "tomorrow"), view("?date=tomorrow", "tomorrow", "all")],
    ],
    [
      "the active date pill again",
      "date=weekend",
      () => click(button("This Weekend")),
      "?date=weekend",
      [dateChange("weekend", "weekend"), view("?date=weekend", "weekend", "all")],
    ],
    [
      "a category tab",
      "date=week",
      () => click(categoryButton(/Arts/)),
      "?date=week&category=arts",
      [categoryChange("all", "arts"), view("?date=week&category=arts", "week", "arts")],
    ],
    [
      "a category tab on a range",
      "from=2026-04-20&to=2026-04-21",
      () => click(categoryButton(/Arts/)),
      "?category=arts&from=2026-04-20&to=2026-04-21",
      [
        categoryChange("all", "arts"),
        view("?category=arts&from=2026-04-20&to=2026-04-21", "range", "arts"),
      ],
    ],
    [
      "a date pill on a range",
      "from=2026-04-20&category=arts",
      () => click(button("Tomorrow")),
      "?date=tomorrow&category=arts",
      [dateChange("range", "tomorrow"), view("?date=tomorrow&category=arts", "tomorrow", "arts")],
    ],
    [
      "a range applied over a pill",
      "date=weekend&search=art",
      applyRange,
      "?search=art&from=2026-04-20&to=2026-04-21",
      [
        ["date_range_open", {}],
        ["date_range_apply", { from: "2026-04-20", to: "2026-04-21", nights: 1, preset: "custom" }],
        view("?search=art&from=2026-04-20&to=2026-04-21", "range", "all"),
        ["view_search_results", { search_term: "art", result_count: 0 }],
      ],
    ],
    [
      "a range cleared",
      "date=weekend&from=2026-04-20&to=2026-04-21&category=arts",
      clearRange,
      "?category=arts",
      [["date_range_open", {}], ["date_range_clear", {}], view("?category=arts", "today", "arts")],
    ],
    [
      "an empty-state chip",
      "date=tomorrow&category=music",
      () => click(button("This week")),
      "?date=week",
      [
        [
          "empty_state_recovery",
          { action: "week_all", from_date: "tomorrow", from_category: "music" },
        ],
        dateChange("tomorrow", "week"),
        categoryChange("music", "all"),
        view("?date=week", "week", "all"),
      ],
    ],
    [
      "an empty-state chip on a range",
      "from=2026-04-20&category=music",
      () => click(button("This weekend")),
      "?date=weekend",
      [
        [
          "empty_state_recovery",
          { action: "weekend_all", from_date: "today", from_category: "music" },
        ],
        dateChange("range", "weekend"),
        categoryChange("music", "all"),
        view("?date=weekend", "weekend", "all"),
      ],
    ],
    [
      "the chip for the view already open",
      "",
      () => click(button("Today, all categories")),
      "",
      [
        ["empty_state_recovery", { action: "today_all", from_date: "today", from_category: "all" }],
        dateChange("today", "today"),
        categoryChange("all", "all"),
        view("", "today", "all"),
      ],
    ],
    [
      "Search all dates",
      "date=tomorrow&category=tech&search=ai",
      () => click(button("Search all dates")),
      "?date=week&category=tech&search=ai",
      [
        [
          "empty_state_recovery",
          { action: "search_all_dates", from_search: "ai", from_date: "tomorrow" },
        ],
        dateChange("tomorrow", "week"),
        view("?date=week&category=tech&search=ai", "week", "tech"),
        ["view_search_results", { search_term: "ai", result_count: 0 }],
      ],
    ],
    [
      "Clear search",
      "date=tomorrow&category=tech&search=ai",
      () => click(button("Clear search")),
      "?date=tomorrow&category=tech",
      [
        ["empty_state_recovery", { action: "clear_search", from_search: "ai" }],
        view("?date=tomorrow&category=tech", "tomorrow", "tech"),
      ],
    ],
    [
      "a filter on a URL with other parameters",
      `utm_source=fb&${MOCK}&search=art&gclid=1&date=weekend`,
      () => click(categoryButton(/Arts/)),
      `?date=weekend&category=arts&search=art&${MOCK}`,
      [
        categoryChange("all", "arts"),
        view(`?date=weekend&category=arts&search=art&${MOCK}`, "weekend", "arts"),
        ["view_search_results", { search_term: "art", result_count: 0 }],
      ],
    ],
  ])("%s", async (_name, query, action, search, reported) => {
    await openAt(query);
    await action();
    expect(window.location.search).toBe(search);
    expect(events()).toEqual(reported);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(pushState).not.toHaveBeenCalled();
  });

  it("a range applied on /events/weekend, then cleared, opens today", async () => {
    await openAt("", { initialDate: "weekend", initialCategory: "music" });
    await applyRange();
    expect(window.location.search).toBe("?category=music&from=2026-04-20&to=2026-04-21");
    await clearRange();
    expect(window.location.search).toBe("?category=music");
    expect(button("Today")).toHaveAttribute("aria-pressed", "true");
  });

  it("the mobile selects report the mobile device", async () => {
    await openAt("");
    const width = window.innerWidth;
    window.innerWidth = 639;
    try {
      await act(async () => {
        fireEvent.change(screen.getByRole("combobox", { name: "Date filter" }), {
          target: { value: "tomorrow" },
        });
      });
      await act(async () => {
        fireEvent.change(screen.getByRole("combobox", { name: "Category filter" }), {
          target: { value: "food" },
        });
      });
    } finally {
      window.innerWidth = width;
    }
    expect(named("filter_change")).toEqual([
      dateChange("today", "tomorrow", "mobile")[1],
      categoryChange("all", "food", "mobile")[1],
    ]);
  });

  it("the first filter used on the pinned strip reports it once per tab", async () => {
    let report: (entry: { isIntersecting: boolean }) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
          report = (entry) => callback([entry]);
        }
        observe() {}
        disconnect() {}
      },
    );
    try {
      await openAt("search=art");
      const names = () => events().map((c) => c[0]);

      report({ isIntersecting: true });
      await click(button("Tomorrow"));
      expect(names()).not.toContain("sticky_filter_engaged");

      report({ isIntersecting: false });
      await click(button("Clear search"));
      expect(names()).not.toContain("sticky_filter_engaged");

      forget();
      await applyRange();
      expect(events().slice(2)).toEqual([
        ["sticky_filter_engaged", {}],
        view("?from=2026-04-20&to=2026-04-21", "range", "all"),
      ]);

      await click(button("Tomorrow"));
      expect(named("sticky_filter_engaged")).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("each scroll milestone reports once per view", async () => {
    await openAt("date=weekend&category=arts");
    const pageHeight = vi
      .spyOn(document.documentElement, "scrollHeight", "get")
      .mockReturnValue(2000);
    const height = window.innerHeight;
    window.innerHeight = 1000;
    try {
      const milestone = (percent: number, date_filter: string, category: string) => ({
        percent,
        date_filter,
        category,
      });
      fireEvent.scroll(window);
      fireEvent.scroll(window);
      expect(named("scroll_depth")).toEqual([
        milestone(25, "weekend", "arts"),
        milestone(50, "weekend", "arts"),
      ]);

      await click(categoryButton(/All$/));
      fireEvent.scroll(window);
      expect(named("scroll_depth").slice(2)).toEqual([
        milestone(25, "weekend", "all"),
        milestone(50, "weekend", "all"),
      ]);
    } finally {
      window.innerHeight = height;
      pageHeight.mockRestore();
    }
  });
});

describe("home reads", () => {
  it("asks for the list, the concerts and the headliners, date only for the list", async () => {
    window.history.replaceState(null, "", "/?category=tech&search=ai&from=2026-04-20");
    render(<HomeClient initialEvents={[]} initialCount={0} />);
    await settle();
    expect([...mainReads(), ...concertReads()]).toEqual([
      {
        date: "today",
        from: "2026-04-20",
        to: undefined,
        category: "tech",
        search: "ai",
        offset: 0,
        limit: 200,
        fetchAll: true,
        mockDate: undefined,
      },
      {
        orderBy: "on_sale_at",
        category: "tech",
        search: "ai",
        limit: 16,
        mockDate: undefined,
      },
      {
        source: "sportshub",
        category: "tech",
        search: "ai",
        limit: 12,
        mockDate: undefined,
      },
    ]);
  });

  it("passes the mocked clock to every read", async () => {
    window.history.replaceState(null, "", "/?mockDate=2026-04-20T08:00:00");
    render(<HomeClient initialEvents={[]} initialCount={0} />);
    await settle();
    expect([...mainReads(), ...concertReads()].map((f) => f.mockDate)).toEqual(
      Array(3).fill("2026-04-20T08:00:00"),
    );
  });

  it("a slow older read does not replace a newer one, nor report", async () => {
    await openAt("search=art");
    const open: Record<string, { answer: (v: unknown) => void; fail: (e: Error) => void }> = {};
    answerList(
      (f) =>
        new Promise((answer, fail) => {
          open[f.date!] = { answer, fail };
        }),
    );
    await click(button("Tomorrow"));
    await click(button("This Weekend"));
    await click(button("This Week"));
    forget();

    // Older answers arrive while the newest read is still out.
    await act(async () => {
      open.tomorrow.answer({ data: [jazz], dbMatchCount: 1, hasMore: true });
      open.weekend.fail(new Error("dropped"));
    });
    expect(screen.queryByText("Jazz Tonight")).toBeNull();
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(events()).toEqual([]);

    await act(async () => {
      open.week.answer({ data: [gig], dbMatchCount: 1, hasMore: false });
    });
    expect(screen.getByText("Late Gig")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(events()).toEqual([["view_search_results", { search_term: "art", result_count: 1 }]]);
  });

  it("Load more appends from where the last read stopped, and reports the click", async () => {
    window.history.replaceState(null, "", "/?date=past&category=music");
    answerList((f) =>
      Promise.resolve(
        f.offset
          ? { data: [gig], dbMatchCount: 2, hasMore: false }
          : { data: [jazz], dbMatchCount: 2, hasMore: true, nextOffset: 137 },
      ),
    );
    render(<HomeClient initialEvents={[]} initialCount={0} />);
    await settle();
    forget();
    await click(button("Show more events ↓"));

    expect(events()).toEqual([
      [
        "load_more_click",
        { current_offset: 137, total_count: 1, date_filter: "past", category: "music" },
      ],
    ]);
    expect(mainReads().map((f) => f.offset)).toEqual([137]);
    expect(screen.getByText("Jazz Tonight")).toBeInTheDocument();
    expect(screen.getByText("Late Gig")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more events ↓" })).toBeNull();
  });

  // The cards on screen are not the first page of the view that failed (#523).
  it.each([
    ["the first read of the page", ""],
    ["the read after a filter click", "Tomorrow"],
  ])("Load more after %s failed reads the view from its start", async (_name, filter) => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const offline = () => Promise.reject(new Error("offline"));
    const page = (hasMore: boolean) => () =>
      Promise.resolve({ data: [jazz], dbMatchCount: 1, hasMore, nextOffset: 200 });
    answerList(filter ? page(true) : offline);
    await openAt("", { initialEvents: [jazz], initialHasMore: true });
    answerList(offline);
    if (filter) await click(button(filter));
    forget();

    answerList(page(false));
    await click(button("Show more events ↓"));

    expect(mainReads().map((f) => f.offset)).toEqual([0]);
    expect(screen.getAllByText("Jazz Tonight")).toHaveLength(1);
    consoleError.mockRestore();
  });

  it("Load more after a failed Load more asks for the same page again", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    answerList(() =>
      Promise.resolve({ data: [jazz], dbMatchCount: 2, hasMore: true, nextOffset: 137 }),
    );
    await openAt("date=past");
    answerList(() => Promise.reject(new Error("offline")));
    await click(button("Show more events ↓"));
    answerList(() => Promise.resolve({ data: [gig], dbMatchCount: 2, hasMore: false }));
    await click(button("Show more events ↓"));

    expect(mainReads().map((f) => f.offset)).toEqual([137, 137]);
    expect(screen.getByText("Jazz Tonight")).toBeInTheDocument();
    expect(screen.getByText("Late Gig")).toBeInTheDocument();
    consoleError.mockRestore();
  });

  it("strides by the page size when the answer names no next offset", async () => {
    answerList(() => Promise.resolve({ data: [jazz], dbMatchCount: 9, hasMore: true }));
    await openAt("");
    await click(button("Show more events ↓"));
    await click(button("Show more events ↓"));
    expect(mainReads().map((f) => f.offset)).toEqual([200, 400]);
  });
});

describe("home rails", () => {
  // Nine concerts for eight places. The last has no clock time, so it is an
  // all-day event as well, and the exhibition rail shows it until the concert
  // rail does (#525).
  it("move a concert from the exhibition rail when a place in the concert rail gets free", async () => {
    const concerts = Array.from({ length: 8 }, (_, i) =>
      makeEvent({ id: `c${i}`, title: `Concert ${i}`, start_time: `2026-04-${16 + i}T12:00:00Z` }),
    );
    concerts[0].start_time = "2026-04-15T06:05:00Z"; // five minutes from now
    const bts = makeEvent({
      id: "bts",
      title: "BTS",
      start_time: "2026-04-29T16:00:00Z",
      end_time: "2026-04-29T16:00:00Z",
    });
    answerList(() => Promise.resolve({ data: [bts], dbMatchCount: 9, hasMore: false }));
    spies.readConcerts.mockResolvedValue({
      data: [...concerts, bts],
      dbMatchCount: 9,
      hasMore: false,
    });
    await openAt("");
    const railOf = (name: string) => screen.getByText(name).closest("section");
    const railBefore = railOf("BTS");
    expect(railBefore).not.toBe(railOf("Concert 1"));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600_000);
    });

    expect(screen.queryByText("Concert 0")).toBeNull();
    expect(screen.getAllByText("BTS")).toHaveLength(1);
    expect(railOf("BTS")).toBe(railOf("Concert 1"));
  });
});

describe("home result area", () => {
  const status = () => screen.queryByRole("status");

  it("dims the list under a polite status while a read is out", async () => {
    await openAt("", { initialEvents: [jazz] });
    answerList(() => new Promise(() => {}));
    await click(button("Tomorrow"));
    expect(status()).toHaveTextContent(/^Loading events…$/);
    expect(status()).toHaveAttribute("aria-live", "polite");
    expect(status()!.nextElementSibling).toHaveClass("opacity-40");
    // An empty list says nothing until the read is back.
    expect(screen.queryByText("Nothing here yet")).toBeNull();
  });

  it("names the search term in the status", async () => {
    window.history.replaceState(null, "", "/?search=ai");
    answerList(() => new Promise(() => {}));
    render(<HomeClient initialEvents={[]} initialCount={0} />);
    await settle();
    expect(status()).toHaveTextContent(/^Searching for “ai”…$/);
  });

  it("a failed read shows the error line, reports it, and Retry reads again", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    await openAt("from=2026-04-20&category=music&search=ai");
    answerList(() => Promise.reject(new Error("503 upstream")));
    await click(categoryButton(/Arts/));
    expect(events().slice(2)).toEqual([
      [
        "fetch_error",
        {
          source: "events",
          message: "503 upstream",
          date_filter: "range",
          category: "arts",
          has_search: true,
        },
      ],
    ]);
    expect(screen.getByText(/Couldn’t load events/)).toHaveTextContent(
      "Couldn’t load events. Check your connection, then retry. Still stuck? Tell us.",
    );
    expect(screen.getByRole("link", { name: "Tell us" })).toHaveAttribute("href", "/contact");
    expect(screen.queryByText(/No matches/)).toBeNull();
    expect(status()).toBeNull();

    forget();
    answerList(() => Promise.resolve({ data: [jazz], dbMatchCount: 1, hasMore: false }));
    await click(button("Retry"));
    expect(mainReads().map((f) => [f.offset, f.category])).toEqual([[0, "arts"]]);
    expect(events()).toEqual([["view_search_results", { search_term: "ai", result_count: 1 }]]);
    expect(screen.getByText("Jazz Tonight")).toBeInTheDocument();
    expect(screen.queryByText(/Couldn’t load events/)).toBeNull();
    consoleError.mockRestore();
  });

  it("a failed read keeps the cards already on screen", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    answerList(() => Promise.resolve({ data: [jazz], dbMatchCount: 1, hasMore: false }));
    await openAt("");
    answerList(() => Promise.reject("offline"));
    await click(button("Tomorrow"));
    expect(screen.getByText("Jazz Tonight")).toBeInTheDocument();
    expect(screen.queryByText(/Couldn’t load events/)).toBeNull();
    expect(named("fetch_error")[0]).toMatchObject({ message: "offline", has_search: false });
    consoleError.mockRestore();
  });

  it("offers Search all dates except on the week view", async () => {
    await openAt("date=week&search=ai");
    expect(screen.getByText("No matches for “ai”")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Search all dates" })).toBeNull();
    expect(button("Clear search")).toBeInTheDocument();
  });

  it("offers Search all dates on a range", async () => {
    await openAt("from=2026-04-20&search=ai");
    await click(button("Search all dates"));
    expect(named("empty_state_recovery")).toEqual([
      { action: "search_all_dates", from_search: "ai", from_date: "today" },
    ]);
    expect(window.location.search).toBe("?date=week&search=ai");
  });
});

describe("home filters on a page opened in full", () => {
  let root: Root;
  let container: HTMLElement;
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const pill = (name: string | RegExp) => within(container).getByRole("button", { name });
  const pressed = (name: string | RegExp) => pill(name).getAttribute("aria-pressed");

  /**
   * The build's HTML, which knows no query, hydrated at `query`. `onHydrated`
   * runs once React is attached and before the URL's filters are in.
   */
  async function hydrateAt(
    query: string,
    onHydrated = () => {},
    route: { initialDate?: DateFilter } = {},
  ) {
    window.history.replaceState(null, "", "/");
    const page = <HomeClient initialEvents={[]} initialCount={0} {...route} />;
    container = document.createElement("div");
    container.innerHTML = renderToString(page);
    document.body.appendChild(container);
    window.history.replaceState(null, "", `/?${query}`);

    const router = holdSearchParams();
    spies.onCommit = () => {
      spies.onCommit = () => {};
      onHydrated();
    };
    await act(async () => {
      root = hydrateRoot(container, page);
    });
    act(() => router.release());
    await settle();
  }

  // The page hydrates with the build's defaults and takes the URL's filters on
  // the render after. A click in between wins for its own axis; the view and the
  // URL keep the other one from the query the page was opened with (#524).
  it("a pill clicked as the page hydrates keeps the URL's category in the view", async () => {
    let atClick: unknown;
    await hydrateAt("category=tech", () => {
      atClick = [pressed("Today"), pressed(/Tech$/)];
      fireEvent.click(pill("Tomorrow"));
    });

    expect(atClick).toEqual(["true", "false"]);
    expect([pressed("Tomorrow"), pressed(/Tech$/)]).toEqual(["true", "true"]);
    expect(mainReads().map((f) => [f.date, f.category])).toEqual([["tomorrow", "tech"]]);
    expect(window.location.search).toBe("?date=tomorrow&category=tech");
  });

  // The date pills and the range picker are one axis.
  it("a pill clicked as the page hydrates replaces the URL's date range", async () => {
    await hydrateAt("from=2026-04-20&to=2026-04-21&category=tech", () =>
      fireEvent.click(pill("Tomorrow")),
    );

    expect([pressed("Tomorrow"), pressed(/Tech$/)]).toEqual(["true", "true"]);
    expect(mainReads().map((f) => [f.date, f.category, f.from])).toEqual([
      ["tomorrow", "tech", undefined],
    ]);
    expect(window.location.search).toBe("?date=tomorrow&category=tech");
  });

  it("two clicks as the page hydrates are both in the URL, and report what they replaced", async () => {
    await hydrateAt("date=week&category=tech", () => {
      forget();
      fireEvent.click(pill("Tomorrow"));
      fireEvent.click(categoryButton(/Arts/));
    });

    expect(named("filter_change").map((c) => [c.old_value, c.new_value])).toEqual([
      ["week", "tomorrow"],
      ["tech", "arts"],
    ]);
    expect(window.location.search).toBe("?date=tomorrow&category=arts");
  });

  // Today is the default, so the URL leaves it out, and /events/weekend read
  // again would answer "weekend".
  it("a second click as /events/weekend hydrates keeps the first one", async () => {
    await hydrateAt(
      "",
      () => {
        fireEvent.click(pill("Today"));
        fireEvent.click(categoryButton(/Arts/));
      },
      { initialDate: "weekend" },
    );

    expect(mainReads().at(-1)).toMatchObject({ date: "today", category: "arts" });
    expect(window.location.search).toBe("?category=arts");
  });

  it("a pill clicked later keeps the category the page was opened with in the URL", async () => {
    await hydrateAt("category=tech");
    await click(pill("Tomorrow"));
    expect(window.location.search).toBe("?date=tomorrow&category=tech");
  });
});
