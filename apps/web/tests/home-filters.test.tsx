import React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { Event, EventFilters } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeEvent } from "./helpers/event";

/**
 * Every filter control on the home page, driven the way a visitor drives it,
 * with the URL and the rendered list asserted together. It records today's
 * behaviour before SWC-01 and SWC-02 in #69 merge the three `useUrlState`
 * calls and move filter state into one object: the address bar must keep
 * saying what the list shows, and re-picking the active filter must not read
 * again.
 *
 * `getEvents` is a small in-memory catalogue that answers each read from the
 * filters it receives, so the rendered list is what those filters select.
 * `useSearchParams` follows the address bar, as Next's does for native
 * `history.replaceState` calls, so the nav search reaches the page the way it
 * does in the browser.
 */

const url = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let cached = { search: "", params: new URLSearchParams() };
  const original = window.history.replaceState.bind(window.history);
  window.history.replaceState = (...args: Parameters<History["replaceState"]>) => {
    original(...args);
    for (const notify of listeners) notify();
  };
  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    params() {
      if (window.location.search !== cached.search) {
        cached = {
          search: window.location.search,
          params: new URLSearchParams(window.location.search),
        };
      }
      return cached.params;
    },
  };
});

vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useSearchParams: () => useSyncExternalStore(url.subscribe, url.params, url.params),
    usePathname: () => "/",
    useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  };
});
vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("en")));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: vi.fn() }),
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));
vi.mock("@/lib/supabase", () => ({ getSupabase: () => ({}) }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({}) }));
vi.mock("@sg-today/analytics", () => ({ trackEvent: vi.fn() }));

const catalogue = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@sg-today/supabase-client", () => ({
  getEvents: (...args: unknown[]) => catalogue.read(...args),
}));

import HomeClient from "@/app/[locale]/home-client";
import { Nav } from "@/components/nav";

// Wednesday 15 April 2026, 14:00 SGT.
const NOW = new Date("2026-04-15T06:00:00Z");

type View = "today" | "tomorrow" | "weekend" | "week" | "next-week" | "past";
interface Listing {
  event: Event;
  views: View[];
}

const listing = (id: string, title: string, category: string, start: string, views: View[]) => ({
  event: makeEvent({
    id,
    title,
    category: [category],
    start_time: start,
    end_time: new Date(new Date(start).getTime() + 2 * 3600_000).toISOString(),
    image_url: "https://example.com/img.jpg",
  }),
  views,
});

const CATALOGUE: Listing[] = [
  listing("jazz", "Jazz Tonight", "music", "2026-04-15T12:00:00.000Z", ["today", "week"]),
  listing("pottery", "Pottery Tomorrow", "workshops", "2026-04-16T12:00:00.000Z", [
    "tomorrow",
    "week",
  ]),
  listing("fair", "Saturday Food Fair", "food", "2026-04-18T04:00:00.000Z", ["weekend", "week"]),
  listing("walk", "Sunday Arts Walk", "arts", "2026-04-19T02:00:00.000Z", ["weekend", "week"]),
  listing("gig", "Monday Night Gig", "music", "2026-04-20T12:00:00.000Z", ["next-week"]),
  listing("talk", "Last Friday Talk", "workshops", "2026-04-10T12:00:00.000Z", ["past"]),
];

/** The SGT calendar day of an instant. */
const sgtDay = (iso: string) =>
  new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString().slice(0, 10);

function answer(_client: unknown, f: EventFilters) {
  if (f.concertsOnly) return Promise.resolve({ data: [], count: 0, hasMore: false });
  const data = CATALOGUE.filter(({ event, views }) => {
    const day = sgtDay(event.start_time);
    const inWindow =
      f.from || f.to
        ? (!f.from || day >= f.from) && (!f.to || day <= f.to)
        : views.includes((f.date ?? "today") as View);
    return (
      inWindow &&
      (!f.category || event.category.includes(f.category)) &&
      (!f.search || event.title.toLowerCase().includes(f.search.toLowerCase()))
    );
  }).map((l) => l.event);
  return Promise.resolve({ data, count: data.length, hasMore: false, nextOffset: data.length });
}

/** The catalogue titles on screen, in catalogue order. */
const shown = () =>
  CATALOGUE.map((l) => l.event.title).filter(
    (title) => screen.queryAllByRole("heading", { level: 3, name: title }).length > 0,
  );

/**
 * A category filter button, scoped to its bar. The pills are plain toggle
 * buttons since #412, and names like "All" are not the bar's alone.
 */
const categoryButton = (name: RegExp) =>
  within(screen.getByRole("group", { name: /categories/i })).getByRole("button", { name });

/** The reads that fill the list (the concert rail's are left out). */
const listReads = () =>
  catalogue.read.mock.calls.filter((c) => !(c[1] as EventFilters).concertsOnly);

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(400);
  });
}

async function openAt(query: string) {
  window.history.replaceState(null, "", query ? `/?${query}` : "/");
  render(
    <>
      <Nav />
      <HomeClient initialEvents={[]} initialCount={0} />
    </>,
  );
  await settle();
  catalogue.read.mockClear();
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
  await settle();
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-test-key";
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  catalogue.read.mockReset();
  catalogue.read.mockImplementation(answer);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("home filters: the URL and the list agree", () => {
  it("opens on today, with no query", async () => {
    await openAt("");
    expect(window.location.search).toBe("");
    expect(shown()).toEqual(["Jazz Tonight"]);
  });

  it.each([
    ["Tomorrow", "?date=tomorrow", ["Pottery Tomorrow"]],
    ["This Weekend", "?date=weekend", ["Saturday Food Fair", "Sunday Arts Walk"]],
    [
      "This Week",
      "?date=week",
      ["Jazz Tonight", "Pottery Tomorrow", "Saturday Food Fair", "Sunday Arts Walk"],
    ],
    ["Past Events", "?date=past", ["Last Friday Talk"]],
  ])("the %s pill writes %s and lists its events", async (pill, search, titles) => {
    await openAt("");
    await click(screen.getByRole("button", { name: pill }));
    expect(window.location.search).toBe(search);
    expect(shown()).toEqual(titles);
  });

  it("on a weekend the Next Week pill takes This Week's place", async () => {
    vi.setSystemTime(new Date("2026-04-18T02:00:00Z")); // Saturday 10:00 SGT
    await openAt("");
    expect(screen.queryByRole("button", { name: "This Week" })).toBeNull();
    await click(screen.getByRole("button", { name: "Next Week" }));
    expect(window.location.search).toBe("?date=next-week");
    expect(shown()).toEqual(["Monday Night Gig"]);
  });

  it("the Today pill clears the query", async () => {
    await openAt("date=weekend");
    await click(screen.getByRole("button", { name: "Today" }));
    expect(window.location.search).toBe("");
    expect(shown()).toEqual(["Jazz Tonight"]);
  });

  it("a category tab narrows the date it is on", async () => {
    await openAt("date=week");
    await click(categoryButton(/Arts & Culture/));
    expect(window.location.search).toBe("?date=week&category=arts");
    expect(shown()).toEqual(["Sunday Arts Walk"]);
  });

  it("the All tab drops the category", async () => {
    await openAt("date=week&category=arts");
    expect(shown()).toEqual(["Sunday Arts Walk"]);
    await click(categoryButton(/All$/));
    expect(window.location.search).toBe("?date=week");
    expect(shown()).toEqual([
      "Jazz Tonight",
      "Pottery Tomorrow",
      "Saturday Food Fair",
      "Sunday Arts Walk",
    ]);
  });

  it("a date range writes from and to and lists that window", async () => {
    await openAt("category=music");
    await click(screen.getAllByRole("button", { name: "Filter by dates" })[0]);
    const dialog = screen.getByRole("dialog", { name: "Choose dates" });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "20 April 2026" }));
      fireEvent.click(within(dialog).getByRole("button", { name: "21 April 2026" }));
    });
    await click(within(dialog).getByRole("button", { name: "Apply" }));
    expect(window.location.search).toBe("?category=music&from=2026-04-20&to=2026-04-21");
    expect(shown()).toEqual(["Monday Night Gig"]);
  });

  it("a pill replaces an active range", async () => {
    await openAt("from=2026-04-20&to=2026-04-21");
    expect(shown()).toEqual(["Monday Night Gig"]);
    await click(screen.getByRole("button", { name: "This Weekend" }));
    expect(window.location.search).toBe("?date=weekend");
    expect(shown()).toEqual(["Saturday Food Fair", "Sunday Arts Walk"]);
  });

  it("the nav search writes ?search= beside the date and lists the matches", async () => {
    await openAt("date=week");
    await act(async () => {
      fireEvent.change(screen.getByRole("searchbox", { name: "Search events" }), {
        target: { value: "fair" },
      });
    });
    await settle();
    expect(window.location.search).toBe("?date=week&search=fair");
    expect(shown()).toEqual(["Saturday Food Fair"]);
  });

  it("the mobile date select writes the date and lists its events", async () => {
    await openAt("");
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: "Date filter" }), {
        target: { value: "weekend" },
      });
    });
    await settle();
    expect(window.location.search).toBe("?date=weekend");
    expect(shown()).toEqual(["Saturday Food Fair", "Sunday Arts Walk"]);
  });

  it("the mobile category select writes the category and lists its events", async () => {
    await openAt("date=week");
    await act(async () => {
      fireEvent.change(screen.getByRole("combobox", { name: "Category filter" }), {
        target: { value: "food" },
      });
    });
    await settle();
    expect(window.location.search).toBe("?date=week&category=food");
    expect(shown()).toEqual(["Saturday Food Fair"]);
  });
});

describe("home filters: re-picking the active filter does not read again", () => {
  it("the active date pill", async () => {
    await openAt("date=weekend");
    await click(screen.getByRole("button", { name: /^This Weekend/ }));
    expect(listReads()).toEqual([]);
    expect(window.location.search).toBe("?date=weekend");
    expect(shown()).toEqual(["Saturday Food Fair", "Sunday Arts Walk"]);
  });

  it("the active category tab", async () => {
    await openAt("date=week&category=arts");
    await click(categoryButton(/Arts & Culture/));
    expect(listReads()).toEqual([]);
    expect(window.location.search).toBe("?date=week&category=arts");
    expect(shown()).toEqual(["Sunday Arts Walk"]);
  });
});
