import React from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Event } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeEvent } from "./helpers/event";

/**
 * The order of the cards a visitor sees (D29 in #69, #810): what starts in the
 * chosen window, then what has run for months. A page shows two lists: the one in
 * its HTML, from the build, and the one the browser reads once it is open. Both run
 * here through the real pages and the real `getEvents`, over an in-memory database.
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
// Async server components, which a client render cannot wait for.
vi.mock("@/components/browse-all-nav", () => ({ BrowseAllNav: () => null }));
vi.mock("@/components/related-links", () => ({ RelatedLinks: () => null }));

import DateCategoryPage from "@/app/[locale]/events/[date]/[category]/page";
import DatePage from "@/app/[locale]/events/[date]/page";
import Home from "@/app/[locale]/page";
import { prefetchHome } from "@/lib/prefetch-home";
import { CLOCK_TICK_MS, RenderClockProvider } from "@/lib/render-clock";

const at = (sgt: string) => vi.setSystemTime(new Date(`${sgt}:00+08:00`));
const IMAGE = "https://example.com/a.jpg";

/** `start` and `end` in SGT, like `2026-06-03T19:30`. */
function put(title: string, start: string, end: string | null, more: Partial<Event> = {}): void {
  const sgt = (t: string) => new Date(`${t}:00+08:00`).toISOString();
  db.events.push({
    ...makeEvent({ id: title, title, source: "onepa", category: ["arts"], ...more }),
    start_time: sgt(start),
    end_time: end && sgt(end),
  });
}
const picture = { image_url: IMAGE };

/** A course that began on 1 April, in the morning. */
const putCourse = (title: string, end: string, more: Partial<Event> = {}) =>
  put(title, "2026-04-01T10:00", `${end}T12:00`, more);

const home = (locale: "en" | "zh" = "en") => Home({ params: Promise.resolve({ locale }) });
const datePage = (date: string) => DatePage({ params: Promise.resolve({ locale: "en", date }) });

type Cards = Record<string, string[]>;
/** The titles of the cards in each time or day section, and in the exhibition rail. */
function cardsOf(root: HTMLElement): Cards {
  const regions = within(root).queryAllByRole("region");
  return Object.fromEntries(
    regions.map((region) => [
      region.getAttribute("aria-label"),
      within(region)
        .queryAllByRole("heading", { level: 3 })
        .map((h) => h.textContent ?? ""),
    ]),
  );
}

type Page = () => Promise<React.ReactElement>;

/** The page as its HTML has it. */
async function built(page: Page): Promise<Cards>;
async function built<T>(page: Page, read: (root: HTMLElement) => T): Promise<T>;
async function built(page: Page, read: (root: HTMLElement) => unknown = cardsOf) {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(await page());
  return read(root);
}

/** What `render` has put on the screen, before the browser's own read and after it. */
async function opened(element: React.ReactElement): Promise<{ first: Cards; after: Cards }>;
async function opened<T>(
  element: React.ReactElement,
  read: (root: HTMLElement) => T,
): Promise<{ first: T; after: T }>;
async function opened(element: React.ReactElement, read: (root: HTMLElement) => unknown = cardsOf) {
  db.sent = [];
  const { container, unmount } = render(element);
  const first = read(container);
  await browserRead();
  const after = read(container);
  unmount();
  return { first, after };
}

/** Waits for the browser's read, since `db.sent` was last emptied, to be on the screen. */
const browserRead = () =>
  waitFor(() => {
    expect(db.sent.length).toBeGreaterThan(0);
    expect(screen.queryByText("Loading events…")).toBeNull();
  });

beforeEach(() => {
  db.events = [];
  db.occurrences = [];
  db.sent = [];
  window.history.replaceState(null, "", "/");
  vi.useFakeTimers({ toFake: ["Date"] });
  at("2026-06-03T09:00"); // a Wednesday
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("what starts in the window comes before what runs already", () => {
  const TODAY_PAGES: [string, Page][] = [
    ["/", () => home()],
    ["/zh", () => home("zh")],
    ["/events/today", () => datePage("today")],
    [
      "/events/today/arts",
      () =>
        DateCategoryPage({
          params: Promise.resolve({ locale: "en", date: "today", category: "arts" }),
        }),
    ],
  ];

  it.each(TODAY_PAGES)("%s, in its HTML and after the browser's read", async (_, page) => {
    putCourse("course", "2026-07-01", picture);
    put("talk", "2026-06-03T10:30", "2026-06-03T11:30", picture);
    put("yoga", "2026-06-03T09:30", "2026-06-03T10:30", picture);

    const cards = { "Early Birds": ["yoga", "talk", "course"] };
    expect(await built(page)).toEqual(cards);
    expect((await opened(await page())).after).toEqual(cards);
  });

  it.each([
    ["tomorrow", "2026-06-04", "Early Birds"],
    ["weekend", "2026-06-06", "Saturday, 6 Jun"],
    ["week", "2026-06-03", "Today"],
    ["next-week", "2026-06-08", "Monday, 8 Jun"],
  ])("/events/%s", async (date, day, section) => {
    putCourse("course", "2026-07-01", picture);
    put("talk", `${day}T11:00`, `${day}T11:30`, picture);

    const cards = { [section]: ["talk", "course"] };
    expect(await built(() => datePage(date))).toEqual(cards);
    expect((await opened(await datePage(date))).after).toEqual(cards);
  });

  it.each([
    ["a range of the picker", "?from=2026-06-05&to=2026-06-07", "Friday, 5 Jun", "2026-06-05"],
    ["a category", "?category=arts", "Early Birds", "2026-06-03"],
    ["a search", "?search=a", "Early Birds", "2026-06-03"],
  ])("with %s", async (_, query, section, day) => {
    putCourse("dance class", "2026-07-01", picture);
    put("talk", `${day}T11:00`, `${day}T11:30`, picture);
    window.history.replaceState(null, "", `/${query}`);

    expect((await opened(await home())).after).toEqual({ [section]: ["talk", "dance class"] });
  });

  it("pictures still come before that, and sold out after it", async () => {
    putCourse("course", "2026-07-01", picture);
    putCourse("plain course", "2026-07-01");
    put("sold out", "2026-06-03T09:10", "2026-06-03T10:00", { ...picture, is_sold_out: true });
    put("plain talk", "2026-06-03T09:20", "2026-06-03T10:00");
    put("talk", "2026-06-03T10:30", "2026-06-03T11:30", picture);

    const cards = { "Early Birds": ["talk", "course", "plain talk", "plain course", "sold out"] };
    expect(await built(home)).toEqual(cards);
    expect((await opened(await home())).after).toEqual(cards);
  });

  it("of what runs already, the one that ends first leads, and what is over comes last", async () => {
    at("2026-06-03T11:00");
    putCourse("ends in August", "2026-08-01");
    putCourse("ends in July", "2026-07-01");
    put("run at dawn", "2026-06-03T06:00", "2026-06-03T07:00");
    put("talk", "2026-06-03T11:30", "2026-06-03T12:30");

    const cards = { "Early Birds": ["talk", "ends in July", "ends in August", "run at dawn"] };
    expect(await built(home)).toEqual(cards);
    expect((await opened(await home())).after).toEqual(cards);
  });
});

describe("what counts as starting in the window", () => {
  const today = async () => (await opened(await home())).after["Early Birds"];

  it("an event of today that has no time", async () => {
    putCourse("course", "2026-07-01");
    put("countdown", "2026-06-03T00:00", null, { source: "visitsg" });
    expect(await today()).toEqual(["countdown", "course"]);
  });

  it("a session of today, of a series that began months ago", async () => {
    putCourse("course", "2026-07-01");
    put("series", "2026-02-01T10:00", "2026-12-01T11:00", { is_recurring: true });
    db.occurrences.push({
      id: "series today",
      event_id: "series",
      date: "2026-06-03",
      start_time: "10:00:00",
      end_time: "11:00:00",
    });
    expect(await today()).toEqual(["series", "course"]);
  });

  it("not an event of several days that began yesterday, except in the view of the week", async () => {
    put("fair", "2026-06-02T10:00", "2026-06-20T12:00");
    putCourse("ends before the fair", "2026-06-10");
    put("talk", "2026-06-03T11:00", "2026-06-03T11:30");

    expect(await today()).toEqual(["talk", "ends before the fair", "fair"]);
    const week = (await opened(await datePage("week"))).after;
    expect(week).toEqual({ Today: ["fair", "talk", "ends before the fair"] });
  });

  it("in a range of the picker, not an event that begins the day before it", async () => {
    window.history.replaceState(null, "", "/?from=2026-06-05&to=2026-06-07");
    put("fair", "2026-06-04T10:00", "2026-06-20T12:00");
    put("talk", "2026-06-05T11:00", "2026-06-05T11:30");
    expect((await opened(await home())).after).toEqual({ "Friday, 5 Jun": ["talk", "fair"] });
  });
});

/**
 * A Saturday with more events than a page takes, on both sides, 20 of an hour each in
 * every hour from 9:00 on, and a Sunday with 40. One in four has a picture, as on 19 Dec 2026.
 */
function putBusySaturday(): void {
  const pad = (n: number) => String(n).padStart(2, "0");
  for (let i = 0; i < 220; i++) {
    const start = `2026-0${1 + (i % 5)}-${pad(1 + (i % 28))}T10:${pad(i % 60)}`;
    const end = `2026-0${7 + (i % 3)}-${pad(1 + (i % 28))}T12:00`;
    put(`course ${i}`, start, end, i % 2 ? picture : {});
    if (i < 40) put(`museum ${i}`, start, end, { source: "natgallery" });
  }
  for (let i = 0; i < 300; i++) {
    const [day, hour] = i < 260 ? [6, 9 + Math.floor(i / 20)] : [7, 9 + Math.floor((i - 260) / 20)];
    const clock = (h: number) => `2026-06-0${day}T${pad(h)}:${pad((i * 3) % 60)}`;
    put(`event ${i}`, clock(hour), clock(hour + 1), i % 4 ? {} : picture);
  }
}

describe("the cards stay where they are when the browser's read lands", () => {
  /** Ten events with a picture, from number `i` on. */
  const tenFrom = (i: number) => Array.from({ length: 10 }, (_, k) => `event ${i + 4 * k}`);
  const RAIL = "Exhibitions and Attractions";

  it.each(["today", "weekend", "week"])("on the busiest %s", async (date) => {
    putBusySaturday();
    at("2026-06-06T03:10");
    const page = await datePage(date);
    const { first, after } = await opened(page);

    const [section] = Object.keys(after).filter((name) => name !== RAIL);
    expect(first[section]).toHaveLength(10);
    expect(first[section]).toEqual(after[section]);
    expect(first[RAIL]).toHaveLength(8);
    expect(first[RAIL]).toEqual(after[RAIL]);
  });

  // The 100 that start first were all of the places once, and they ran out before noon.
  it.each([
    ["today", "2026-06-06T03:10", "2026-06-06T15:00", "Afternoon Plans", 100],
    ["today", "2026-06-06T03:10", "2026-06-06T19:00", "After Dark", 180],
    ["weekend", "2026-06-05T03:10", "2026-06-05T15:00", "Sunday, 7 Jun", 260],
    ["week", "2026-06-06T03:10", "2026-06-06T15:00", "Tomorrow", 260],
  ])("in every section of the busiest %s, built %s and opened %s", async (...row) => {
    const [date, build, visit, section, firstEvent] = row;
    putBusySaturday();
    at(build);
    const page = await datePage(date);

    at(visit);
    const { first, after } = await opened(page);
    expect(after[section]).toEqual(tenFrom(firstEvent));
    expect(first).toEqual(after);
  });

  it.each(["today", "weekend", "week"] as const)(
    "with 200 one-off events in the HTML of the busiest %s, and no more",
    async (date) => {
      putBusySaturday();
      at("2026-06-06T03:10");
      const { initialEvents } = await prefetchHome(db.client, { date });
      expect(initialEvents.filter((e) => !e._occurrence_date)).toHaveLength(200);
    },
  );

  it("in a page that was built while an event ended", async () => {
    put("ends at five", "2026-06-03T16:00", "2026-06-03T17:00");
    put("ends at six", "2026-06-03T16:30", "2026-06-03T18:00");
    vi.setSystemTime(new Date("2026-06-03T16:59:59.950+08:00"));
    // Each request takes a tenth of a second.
    db.sent.push = (...sent) => {
      vi.setSystemTime(Date.now() + 100);
      return Array.prototype.push.apply(db.sent, sent);
    };
    const page = await home();

    at("2026-06-03T17:10");
    const { first, after } = await opened(page);
    expect(after).toEqual({ "Afternoon Plans": ["ends at six", "ends at five"] });
    expect(first).toEqual(after);
  });

  it("in a page that was built at 03:10 and is opened in the afternoon", async () => {
    at("2026-06-03T03:10");
    put("lunch talk", "2026-06-03T12:15", "2026-06-03T13:15");
    put("early matinee", "2026-06-03T12:45", "2026-06-03T14:30");
    put("late matinee", "2026-06-03T16:00", "2026-06-03T17:00");
    put("fair", "2026-04-01T13:00", "2026-07-01T18:00");
    const page = await home();

    at("2026-06-03T15:00");
    const { first, after } = await opened(page);
    expect(after["Afternoon Plans"]).toEqual([
      "late matinee",
      "fair",
      "lunch talk",
      "early matinee",
    ]);
    expect(first).toEqual(after);
  });
});

// The HTML holds 200 of the one-off events, and its numbers were those of the 200.
describe("the numbers in the HTML are the ones after the browser's read (#881)", () => {
  /** Where the page says how many events there are, and what it says. */
  function numbersOf(root: HTMLElement): Record<string, (string | null)[]> {
    const textsOf = (elements: Element[]) => elements.map((e) => e.textContent);
    const numbers: Record<string, (string | null)[]> = {
      page: textsOf([
        within(root).getByRole("heading", { level: 1 }),
        root.querySelector("[data-speakable]")!,
        ...within(root).getAllByRole("button", { pressed: true }),
      ]),
    };
    for (const region of within(root).queryAllByRole("region")) {
      numbers[region.getAttribute("aria-label")!] = textsOf([
        within(region).getByRole("heading", { level: 2 }),
        ...within(region).queryAllByText(/^(View all \d+|See all \d+|Show \d+ more|\d+ ongoing)/),
        ...within(region).queryAllByText(/^\+\d+$/),
      ]);
    }
    return numbers;
  }

  const RAIL = "Exhibitions and Attractions";
  it.each([
    ["today", 520, 40, { "Early Birds": 280, "Afternoon Plans": 120, "After Dark": 80 }],
    ["weekend", 560, 40, { Today: 480, Tomorrow: 40 }],
    ["week", 560, 40, { Today: 480, Tomorrow: 40 }],
    ["next-week", 260, 40, { "Monday, 8 Jun": 220 }],
  ])("on /events/%s", async (date, events, exhibitions, sections) => {
    putBusySaturday();
    at("2026-06-06T03:10");
    const page = () => datePage(date);

    const html = await built(page, numbersOf);
    expect(html.page[0]).toContain(`${events} events`);
    expect(html[RAIL]).toContain(`${exhibitions} ongoing`);
    expect(Object.keys(html).sort()).toEqual(["page", RAIL, ...Object.keys(sections)].sort());
    for (const [name, count] of Object.entries(sections))
      expect(html[name]).toContain(`View all ${count} →`);

    const { first, after } = await opened(await page(), numbersOf);
    expect(html).toEqual(after);
    expect(first).toEqual(after);
  });

  it("without the show that is on the concert rail already", async () => {
    putBusySaturday();
    // They open first, so the HTML has no place for the show in the exhibition rail.
    for (let i = 0; i < 120; i++)
      put(`gallery ${i}`, "2026-06-08T10:00", "2026-07-01T19:00", { source: "natgallery" });
    put("show", "2026-06-13T00:00", null, { source: "sistic", category: ["music"] });
    at("2026-06-06T03:10");
    const page = () => datePage("next-week");

    const { initialEvents } = await prefetchHome(db.client, { date: "next-week" });
    expect(initialEvents.map((e) => e.title)).not.toContain("show");
    const html = await built(page, numbersOf);
    expect(html[RAIL]).toContain("160 ongoing");
    expect(html).toEqual((await opened(await page(), numbersOf)).after);
  });
});

describe("the cards stay where they are while the visitor reads", () => {
  /** Opens a page inside the render clock of the layout, whose tick the test moves. */
  async function open(page: React.ReactElement) {
    const now = Date.now();
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now });
    db.sent = [];
    const { container } = render(
      <RenderClockProvider renderedAt={Date.now()}>{page}</RenderClockProvider>,
    );
    await browserRead();
    return {
      cards: () => cardsOf(container),
      tick: () => act(async () => void vi.advanceTimersByTime(CLOCK_TICK_MS)),
    };
  }

  it("when an event ends, until the visitor picks another view", async () => {
    at("2026-06-03T14:00");
    put("ends at 14:05", "2026-06-03T13:00", "2026-06-03T14:05", picture);
    put("ends at four", "2026-06-03T13:30", "2026-06-03T16:00", picture);
    put("course", "2026-04-01T14:00", "2026-07-01T17:00", picture);
    const { cards, tick } = await open(await home());
    const before = ["ends at 14:05", "ends at four", "course"];
    expect(cards()).toEqual({ "Afternoon Plans": before });

    await tick();
    expect(cards()).toEqual({ "Afternoon Plans": before });

    db.sent = [];
    fireEvent.click(screen.getByRole("button", { name: /Arts/ }));
    await browserRead();
    expect(cards()).toEqual({ "Afternoon Plans": ["ends at four", "course", "ends at 14:05"] });
  });

  it("while a part of the day ends and the next one moves to the top", async () => {
    at("2026-06-03T11:55");
    put("breakfast", "2026-06-03T09:00", "2026-06-03T11:58", picture);
    put("brunch", "2026-06-03T10:00", "2026-06-03T13:00", picture);
    put("matinee", "2026-06-03T14:00", "2026-06-03T16:00", picture);
    const { cards, tick } = await open(await home());
    const order = () => Object.entries(cards());
    const early: [string, string[]] = ["Early Birds", ["breakfast", "brunch"]];
    expect(order()).toEqual([early, ["Afternoon Plans", ["matinee"]]]);
    expect(screen.queryByText("Ended")).toBeNull();

    await tick();
    expect(order()).toEqual([["Afternoon Plans", ["matinee"]], early]);
    expect(
      within(screen.getByRole("region", { name: "Early Birds" })).getByText("Ended"),
    ).toBeTruthy();
  });

  it("in a search, where the card of what has ended says so", async () => {
    at("2026-06-03T14:00");
    window.history.replaceState(null, "", "/?search=talk");
    put("lunch talk", "2026-06-03T13:00", "2026-06-03T14:05");
    put("tea talk", "2026-06-03T13:30", "2026-06-03T16:00");
    const { cards, tick } = await open(await home());
    expect(cards()).toEqual({ "Afternoon Plans": ["lunch talk", "tea talk"] });
    expect(screen.queryByText("Ended")).toBeNull();

    await tick();
    expect(cards()).toEqual({ "Afternoon Plans": ["lunch talk", "tea talk"] });
    expect(screen.getAllByText("Ended")).toHaveLength(1);
  });

  it("the first render in the browser is the HTML of the build, hours later too", async () => {
    at("2026-06-03T03:10");
    put("breakfast", "2026-06-03T09:00", "2026-06-03T10:00", picture);
    put("brunch", "2026-06-03T10:00", "2026-06-03T13:00", picture);
    put("matinee", "2026-06-03T14:00", "2026-06-03T16:00", picture);
    const tree = <RenderClockProvider renderedAt={Date.now()}>{await home()}</RenderClockProvider>;
    const root = document.body.appendChild(document.createElement("div"));
    root.innerHTML = renderToString(tree);

    at("2026-06-03T12:30");
    db.sent = [];
    const onRecoverableError = vi.fn();
    const page = await act(async () => hydrateRoot(root, tree, { onRecoverableError }));
    await browserRead();
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(cardsOf(root)).toEqual({
      "Afternoon Plans": ["matinee"],
      "Early Birds": ["brunch", "breakfast"],
    });
    await act(async () => page.unmount());
    root.remove();
  });

  it("in the order of the visitor's clock when the browser's own read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    at("2026-06-03T03:10");
    put("breakfast", "2026-06-03T09:00", "2026-06-03T10:00");
    put("brunch", "2026-06-03T10:00", "2026-06-03T13:00");
    const tree = <RenderClockProvider renderedAt={Date.now()}>{await home()}</RenderClockProvider>;

    at("2026-06-03T11:00");
    db.sent = [];
    db.sent.push = () => {
      throw new Error("down");
    };
    const { container } = render(tree);
    await waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(cardsOf(container)).toEqual({ "Early Birds": ["brunch", "breakfast"] });
  });
});

describe("the lists that keep their own order", () => {
  it("the past events: the latest first", async () => {
    window.history.replaceState(null, "", "/?date=past");
    put("matinee", "2026-06-02T14:00", "2026-06-02T15:00");
    put("concert", "2026-06-02T20:00", "2026-06-02T22:00");
    put("lunch", "2026-06-02T12:00", "2026-06-02T13:00");

    expect((await opened(await home())).after).toEqual({
      "Tuesday, 2 Jun": ["concert", "matinee", "lunch"],
    });
  });

  it("the exhibition rail: what closes first, and on one day what opened first", async () => {
    const source = "natgallery";
    put("opened this week", "2026-06-02T10:00", "2026-06-07T19:00", { source });
    put("open since April", "2026-04-01T10:00", "2026-06-07T19:00", { source });
    put("closes on Friday", "2026-05-01T10:00", "2026-06-05T19:00", { source });

    const rail = {
      "Exhibitions and Attractions": ["closes on Friday", "open since April", "opened this week"],
    };
    expect(await built(() => datePage("week"))).toEqual(rail);
    expect((await opened(await datePage("week"))).after).toEqual(rail);
  });
});
