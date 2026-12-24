import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Event } from "@sg-today/types";

// /concerts is prerendered, so its filter state lives in the querystring only
// and is written with the native History API. router.replace() re-fetched the
// static RSC payload and Next 15.5's router intermittently never committed the
// URL (production build, 2026-12-02). It also came from next/navigation, so on
// /zh/concerts it wrote /concerts?… and dropped the locale.

const mockSearchParams = new URLSearchParams();
const { routerReplace } = vi.hoisted(() => ({ routerReplace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerReplace, push: vi.fn() }),
  useSearchParams: () => mockSearchParams,
  usePathname: () => window.location.pathname,
}));
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: routerReplace, push: vi.fn() }),
  usePathname: () => "/concerts",
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next-intl", () => {
  const t = Object.assign((key: string) => key, { rich: (key: string) => key });
  return { useTranslations: () => t, useLocale: () => "en" };
});
vi.mock("@sg-today/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ getSupabase: () => ({}) }));
vi.mock("@sg-today/supabase-client", () => ({
  getConcerts: () => new Promise(() => {}), // the mount refresh never lands
}));
vi.mock("@/components/footer", () => ({ Footer: () => null }));
vi.mock("@/components/event-card", () => ({
  EventCard: ({ event }: { event: Event }) => <div>{event.title}</div>,
}));

import { ConcertsClient } from "@/app/[locale]/concerts/concerts-client";

function concert(id: string): Event {
  return {
    id,
    title: `Concert ${id}`,
    start_time: "2027-03-01T12:00:00Z",
    end_time: null,
    category: ["music"],
    is_free: false,
    is_sold_out: false,
    is_sold_out_known: false,
    on_sale_at: null,
    source: "sistic",
    source_id: id,
    source_url: `https://example.com/${id}`,
    ticket_url: `https://example.com/${id}/tickets`,
    venue: { id: "v", name: "Venue", address: null, area: null, location: null, website: null },
  } as unknown as Event;
}

const here = () => `${window.location.pathname}${window.location.search}`;

// The one concert is on 2027-03-01. After that day the page would be empty.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-15T12:00:00+08:00") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("<ConcertsClient> URL writes on a prerendered page", () => {
  beforeEach(() => {
    for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
    routerReplace.mockClear();
  });
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("the filter pill writes ?filter= in place, keeping the /zh prefix, without a navigation", () => {
    window.history.replaceState(null, "", "/zh/concerts");
    const { container } = render(<ConcertsClient events={[concert("a"), concert("b")]} />);
    const select = container.querySelector("select");
    expect(select, "no mobile filter <select> rendered").not.toBeNull();
    fireEvent.change(select!, { target: { value: "has-tickets" } });
    expect(here()).toBe("/zh/concerts?filter=has-tickets");
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it("clearing back to All drops ?filter= and keeps the other params", () => {
    window.history.replaceState(null, "", "/concerts?filter=has-tickets&search=jazz");
    mockSearchParams.set("filter", "has-tickets");
    mockSearchParams.set("search", "jazz");
    render(<ConcertsClient events={[concert("a")]} />);
    const all = screen
      .getAllByRole("button")
      .find((b) => b.hasAttribute("aria-pressed") && /^all\b/i.test(b.textContent ?? ""));
    expect(all, "no All chip rendered").toBeDefined();
    fireEvent.click(all!);
    expect(here()).toBe("/concerts?search=jazz");
    expect(routerReplace).not.toHaveBeenCalled();
  });
});

// #99: a truncated or hand-edited share link must not crash the page. The
// picker's Intl formatters throw on an Invalid Date, so a malformed bound has
// to be dropped before it reaches the picker, as the home page and
// /exhibitions already do.
describe("<ConcertsClient> ignores malformed ?from=/?to=", () => {
  beforeEach(() => {
    for (const key of Array.from(mockSearchParams.keys())) mockSearchParams.delete(key);
  });
  afterEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it.each([
    ["from", "abc"],
    ["to", "abc"],
    ["from", "2026-13-01"],
  ])("?%s=%s renders the list and the picker's idle label", (key, value) => {
    window.history.replaceState(null, "", `/concerts?${key}=${value}`);
    mockSearchParams.set(key, value);
    render(<ConcertsClient events={[concert("a"), concert("b")]} />);
    // The useTranslations mock returns the key, so the idle trigger reads "trigger".
    expect(screen.getByText("trigger")).toBeInTheDocument();
    expect(screen.getByText("Concert a")).toBeInTheDocument();
  });
});
