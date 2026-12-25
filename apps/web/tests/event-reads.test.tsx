import React from "react";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { parseDayRange, type Event } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLOCKS,
  rowLines,
  seedJune2026,
} from "../../../packages/supabase-client/tests/helpers/event-rows";
import { transcript } from "../../../packages/supabase-client/tests/helpers/postgrest";

/**
 * Every surface of the site that lists events, recorded: the requests it sends
 * to PostgREST, parameter by parameter, and the events it ends up with. Each
 * one runs through its own page, hook or route, with only the network replaced.
 * Recorded before #163 took the concert read out of `getEvents`, so any
 * difference in a file of `__golden__/event-reads` is a change in what a
 * surface reads or shows. The filter combinations of `getEvents` itself are in
 * `packages/supabase-client/tests/event-reads.test.ts`.
 *
 * To re-record after an intended change: `pnpm exec vitest run
 * tests/event-reads.test.tsx -u`, then read the diff of every file.
 */

const db = await vi.hoisted(async () => {
  const { fakePostgrest } =
    await import("../../../packages/supabase-client/tests/helpers/postgrest");
  return fakePostgrest();
});
vi.mock("@/lib/supabase-server", () => ({ getServerSupabase: () => db.client }));
vi.mock("@/lib/supabase", () => ({ getSupabase: () => db.client }));
vi.mock("next-intl/server", () => import("./helpers/intl").then((m) => m.nextIntlServer()));
vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("en")));
vi.mock("next/navigation", () => import("./helpers/next-navigation"));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@sg-today/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/components/footer", () => ({ Footer: () => null }));

import type { HomeFilters } from "@/app/[locale]/_home/home-filters";
import { useHomeEvents } from "@/app/[locale]/_home/use-home-events";
import ConcertsPage from "@/app/[locale]/concerts/page";
import { ConcertsClient } from "@/app/[locale]/concerts/concerts-client";
import ExhibitionsPage from "@/app/[locale]/exhibitions/page";
import { ExhibitionsClient } from "@/app/[locale]/exhibitions/exhibitions-client";
import { GET as markdown } from "@/app/api/md/[[...path]]/route";
import { GET as feed } from "@/app/feed.xml/route";
import sitemap from "@/app/sitemap";
import { CollectionPageJsonLd } from "@/components/json-ld";
import { NOTHING_LEFT_OUT } from "@/lib/events/sections";
import { prefetchHome } from "@/lib/prefetch-home";

const at = (sgt: string) => vi.setSystemTime(new Date(`${sgt}+08:00`));

beforeEach(() => {
  seedJune2026(db);
  vi.useFakeTimers({ toFake: ["Date"] });
  at(CLOCKS[0]);
});
afterEach(() => {
  vi.useRealTimers();
});

/** Run each surface and write down what it asked for and what it has. */
async function golden(name: string, surfaces: [title: string, open: () => Promise<string>][]) {
  const recorded: string[] = [];
  for (const [title, open] of surfaces) {
    db.sent = [];
    const shown = await open();
    recorded.push([`## ${title}`, transcript(db.sent), "=>", shown].join("\n"));
  }
  await expect(`${recorded.join("\n\n")}\n`).toMatchFileSnapshot(
    `__golden__/event-reads/${name}.txt`,
  );
}

/** The props a server page hands the one child of this type. */
function propsOf<P>(page: React.ReactElement, type: React.ComponentType<P>): P {
  const children = React.Children.toArray(
    (page.props as { children: React.ReactNode }).children,
  ) as React.ReactElement[];
  return children.find((child) => child.type === type)!.props as P;
}

async function homePage(view: Parameters<typeof prefetchHome>[1]) {
  const page = await prefetchHome(db.client, view);
  return [
    `list, count ${page.initialCount}, more ${page.initialHasMore}`,
    rowLines(page.initialEvents),
    `concerts, count ${page.initialConcertCount}`,
    rowLines(page.initialConcerts),
  ].join("\n");
}

async function concertsPage() {
  const page = await ConcertsPage({ params: Promise.resolve({ locale: "en" }) });
  return [
    `count ${propsOf(page, CollectionPageJsonLd).itemCount}`,
    rowLines(propsOf(page, ConcertsClient).events),
  ].join("\n");
}

const NONE: Event[] = [];
async function homeClient(filters: HomeFilters, search = "", loadMore = false) {
  const { result, unmount } = renderHook(() =>
    useHomeEvents({
      filters,
      search,
      mockDate: undefined,
      initial: {
        events: NONE,
        leftOut: NOTHING_LEFT_OUT,
        concerts: NONE,
        concertCount: 0,
        hasMore: false,
      },
    }),
  );
  const settled = () =>
    waitFor(() => expect([db.sent.length > 0, result.current.loading]).toEqual([true, false]));
  await settled();
  if (loadMore) {
    db.sent = [];
    act(() => result.current.loadMore());
    await settled();
  }
  const { events, concerts, concertCount, hasMore, offset, fetchError } = result.current;
  unmount();
  expect(fetchError).toBe(false);
  return [
    `list, more ${hasMore}, next page at ${offset}`,
    rowLines(events),
    `concerts, count ${concertCount}`,
    rowLines(concerts),
  ].join("\n");
}

async function md(path: string, query = "") {
  const response = await markdown(new Request(`https://sgtoday.sg/api/md${path}${query}`), {
    params: Promise.resolve({ path: path.split("/").filter(Boolean) }),
  });
  return (await response.text())
    .split("\n")
    .filter((line) => /^(#|_|- \*\*When)/.test(line))
    .map((line) => `  ${line}`)
    .join("\n");
}

describe("what each surface reads and shows", () => {
  it("the prerendered home, date and category pages", async () => {
    await golden("home-pages", [
      ["/events/tomorrow", () => homePage({ date: "tomorrow" })],
      ["/events/weekend", () => homePage({ date: "weekend" })],
      ["/events/week", () => homePage({ date: "week" })],
      ["/events/next-week", () => homePage({ date: "next-week" })],
      ["/events/today/family", () => homePage({ date: "today", category: "family" })],
      ["/events/week/music", () => homePage({ date: "week", category: "music" })],
    ]);
  });

  it("the home page in the browser", async () => {
    const preset = (date: "today" | "week" | "past", category = "all"): HomeFilters => ({
      when: { kind: "preset", date },
      category,
    });
    const range: HomeFilters = {
      when: { kind: "range", range: parseDayRange("2026-06-06", "2026-06-08") },
      category: "family",
    };
    await golden("home-client", [
      ["today", () => homeClient(preset("today"))],
      ["week, music, jazz", () => homeClient(preset("week", "music"), "jazz")],
      ["6 to 8 June, family", () => homeClient(range)],
      ["past", () => homeClient(preset("past"))],
      ["past, load more", () => homeClient(preset("past"), "", true)],
    ]);
  });

  it("/concerts in the browser", async () => {
    await golden("concerts-client", [
      [
        "after the refresh",
        async () => {
          const { unmount } = render(<ConcertsClient events={NONE} />);
          const titles = await screen.findAllByRole("heading", { level: 3 });
          unmount();
          return titles.map((h) => `  ${h.textContent}`).join("\n");
        },
      ],
    ]);
  });

  it("/exhibitions", async () => {
    await golden("exhibitions-page", [
      [
        "the page",
        async () => {
          const page = await ExhibitionsPage({ params: Promise.resolve({ locale: "en" }) });
          return [
            `count ${propsOf(page, CollectionPageJsonLd).itemCount}`,
            rowLines(propsOf(page, ExhibitionsClient).events),
          ].join("\n");
        },
      ],
    ]);
  });

  it("the markdown twins and the feed", async () => {
    await golden("markdown-and-feed", [
      ["/", () => md("")],
      ["/?search=jazz&date=week", () => md("", "?search=jazz&date=week")],
      ["/?from=2026-06-07&to=2026-06-08", () => md("", "?from=2026-06-07&to=2026-06-08")],
      ["/events/week/family", () => md("/events/week/family")],
      ["/exhibitions", () => md("/exhibitions")],
      ["/concerts", () => md("/concerts")],
      [
        "/feed.xml",
        async () => {
          const xml = await (await feed()).text();
          return [...xml.matchAll(/<item>\n<title>(.*)<\/title>/g)]
            .map(([, title]) => `  ${title}`)
            .join("\n");
        },
      ],
    ]);
  });

  // The sitemap reads `events` itself: it dates every page by its newest event.
  const sitemapDates = async () =>
    (await sitemap())
      .filter((entry) => !entry.url.includes("/zh"))
      .map((entry) => `  ${entry.url} ${(entry.lastModified as Date).toISOString()}`)
      .join("\n");

  it.each(CLOCKS)("today, the concerts and the sitemap at %s SGT", async (clock) => {
    at(clock);
    await golden(`at-${clock.replaceAll(":", "")}`, [
      ["/", () => homePage({ date: "today" })],
      ["/concerts", concertsPage],
      ["/sitemap.xml", sitemapDates],
    ]);
  });
});
