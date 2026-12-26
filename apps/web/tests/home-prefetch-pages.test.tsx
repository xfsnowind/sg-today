import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ConcertQuery } from "@sg-today/supabase-client";
import type { EventFilters } from "@sg-today/supabase-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeEvent } from "./helpers/event";

/**
 * The three pages that hand `<HomeClient>` a list read at build time: `/`,
 * `/events/{date}` and `/events/{date}/{category}`. What each one reads, what
 * it hands on, and the empty list a failed read leaves, except in the build of
 * a deploy (prerender-read-failure.test.tsx). WEB-10 in #69 moves the read.
 */

const db = vi.hoisted(() => ({
  read: vi.fn(),
  readConcerts: vi.fn(),
  connect: vi.fn(),
}));
vi.mock("@sg-today/supabase-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sg-today/supabase-client")>()),
  getEvents: (_client: unknown, filters: EventFilters) => db.read(filters),
  getConcerts: (_client: unknown, query: ConcertQuery) => db.readConcerts(query),
}));
vi.mock("@/lib/supabase-server", () => ({ getServerSupabase: () => db.connect() }));
vi.mock("next-intl/server", () => import("./helpers/intl").then((m) => m.nextIntlServer()));
// Async server components, which renderToStaticMarkup cannot wait for.
vi.mock("@/components/browse-all-nav", () => ({ BrowseAllNav: () => null }));
vi.mock("@/components/related-links", () => ({ RelatedLinks: () => null }));
const client = vi.hoisted(() => ({ props: {} as Record<string, unknown> }));
vi.mock("@/app/[locale]/home-client", () => ({
  default: (props: Record<string, unknown>) => {
    client.props = props;
    return null;
  },
}));

import Home from "@/app/[locale]/page";
import DatePage from "@/app/[locale]/events/[date]/page";
import DateCategoryPage from "@/app/[locale]/events/[date]/[category]/page";

const jazz = makeEvent({ id: "jazz", title: "Jazz Tonight" });
const arena = makeEvent({ id: "arena", title: "Arena Show", source: "sportshub" });
const RAIL = { initialConcerts: [arena], initialConcertCount: 7 };
const NOTHING = { events: 0, exhibitions: 0, sections: {} };
const EMPTY = {
  initialEvents: [],
  initialCount: 0,
  initialConcerts: [],
  initialConcertCount: 0,
  initialHasMore: false,
  initialLeftOut: NOTHING,
};

beforeEach(() => {
  client.props = {};
  // No page reads a table by itself, so the client has nothing to answer.
  db.connect.mockReset().mockReturnValue({});
  db.read.mockReset().mockResolvedValue({ data: [jazz], dbMatchCount: 41, hasMore: false });
  db.readConcerts
    .mockReset()
    .mockImplementation((q: ConcertQuery) =>
      Promise.resolve({ data: q.source ? [arena] : [], dbMatchCount: 7, hasMore: false }),
    );
});
afterEach(() => vi.restoreAllMocks());

const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const PAGES = [
  {
    path: "/",
    open: () => Home(params({ locale: "en" as const })),
    reads: { date: "today" },
    own: { heroVariant: "home", heroDateLabel: "Today" },
  },
  {
    path: "/events/next-week",
    open: () => DatePage(params({ locale: "en", date: "next-week" })),
    reads: { date: "next-week" },
    own: { initialDate: "next-week", heroVariant: "date", heroDateLabel: "Next Week" },
  },
  {
    path: "/events/weekend/family",
    open: () => DateCategoryPage(params({ locale: "en", date: "weekend", category: "family" })),
    reads: { date: "weekend", category: "family" },
    own: {
      initialDate: "weekend",
      initialCategory: "family",
      heroVariant: "date-category",
      heroDateLabel: "This Weekend",
      heroCategoryLabel: "Family & Kids",
    },
  },
];

const show = async (page: (typeof PAGES)[number]) => renderToStaticMarkup(await page.open());
describe.each(PAGES)("$path", (page) => {
  const { category } = page.reads as { category?: string };

  it("reads its whole view and the concert rail, each once", async () => {
    await show(page);
    expect(db.read.mock.calls.map(([f]) => f)).toEqual([{ ...page.reads, fetchAll: true }]);
    expect(db.readConcerts.mock.calls.map(([q]) => q)).toEqual([
      expect.objectContaining({ orderBy: "on_sale_at" }),
      expect.objectContaining({ source: "sportshub" }),
    ]);
    expect(db.readConcerts.mock.calls.map(([q]) => q.category)).toEqual([category, category]);
  });

  it("hands the rows to the client, with its own hero", async () => {
    await show(page);
    expect(client.props).toEqual({
      initialEvents: [jazz],
      initialCount: 41,
      initialHasMore: false,
      initialLeftOut: NOTHING,
      ...RAIL,
      ...page.own,
    });
  });

  it("hands on 200 events at most, and says how many there are more", async () => {
    const events = Array.from({ length: 201 }, (_, i) => makeEvent({ id: `jazz ${i}` }));
    db.read.mockResolvedValue({ data: events, dbMatchCount: 201, hasMore: false });
    await show(page);
    expect(client.props).toMatchObject({
      initialEvents: events.slice(0, 200),
      initialCount: 201,
      initialHasMore: true,
      initialLeftOut: { events: 1, exhibitions: 0 },
    });
  });

  it("lists the rows for crawlers", async () => {
    const html = await show(page);
    expect(html).toContain("<h3>Jazz Tonight</h3>");
    expect(html).toContain('"numberOfItems":1,');
  });

  it.each([
    ["the list", db.read],
    ["the concerts", db.readConcerts],
  ])("is empty when the read of %s fails", async (_what, read) => {
    read.mockRejectedValue(new Error("down"));
    const html = await show(page);
    expect(client.props).toEqual({ ...EMPTY, ...page.own });
    expect(html).not.toContain("<h3>");
    expect(html).toContain('"numberOfItems":0,');
  });

  it("is empty when there is no database to read", async () => {
    db.connect.mockImplementation(() => {
      throw new Error("Missing required env var");
    });
    await show(page);
    expect(client.props).toEqual({ ...EMPTY, ...page.own });
    expect(db.read).not.toHaveBeenCalled();
  });
});

describe("an address with no page", () => {
  it.each([
    ["/events/someday", () => DatePage(params({ locale: "en", date: "someday" }))],
    [
      "/events/someday/music",
      () => DateCategoryPage(params({ locale: "en", date: "someday", category: "music" })),
    ],
    [
      "/events/today/poetry",
      () => DateCategoryPage(params({ locale: "en", date: "today", category: "poetry" })),
    ],
  ])("%s is not found and reads nothing", async (_path, open) => {
    await expect(open()).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    expect(db.read).not.toHaveBeenCalled();
  });
});
