import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { render, screen, waitFor, within } from "@testing-library/react";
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
async function built(page: Page): Promise<Cards> {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(await page());
  return cardsOf(root);
}

/** What `render` has put on the screen, before the browser's own read and after it. */
async function opened(element: React.ReactElement): Promise<{ first: Cards; after: Cards }> {
  db.sent = [];
  const { container, unmount } = render(element);
  const first = cardsOf(container);
  await waitFor(() => {
    expect(db.sent.length).toBeGreaterThan(0);
    expect(screen.queryByText("Loading events…")).toBeNull();
  });
  const after = cardsOf(container);
  unmount();
  return { first, after };
}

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

describe("the cards stay where they are when the browser's read lands", () => {
  /** A Saturday with more events than a page takes, on both sides. One in four has a picture, as on 19 Dec 2026. */
  function putBusySaturday(): void {
    const pad = (n: number) => String(n).padStart(2, "0");
    for (let i = 0; i < 220; i++) {
      const start = `2026-0${1 + (i % 5)}-${pad(1 + (i % 28))}T10:${pad(i % 60)}`;
      const end = `2026-0${7 + (i % 3)}-${pad(1 + (i % 28))}T12:00`;
      put(`course ${i}`, start, end, i % 2 ? picture : {});
      if (i < 40) put(`museum ${i}`, start, end, { source: "natgallery" });
    }
    for (let i = 0; i < 260; i++) {
      const clock = `${pad(9 + Math.floor(i / 20))}:${pad((i * 3) % 60)}`;
      put(`event ${i}`, `2026-06-06T${clock}`, "2026-06-06T23:00", i % 4 ? {} : picture);
    }
  }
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
