import { renderToStaticMarkup } from "react-dom/server";
import type { Event } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { transcript } from "../../../packages/supabase-client/tests/helpers/postgrest";
import { makeEvent } from "./helpers/event";

/**
 * Which events a date page names to crawlers when it has more than fit: 20 in
 * the hidden list (#772), 50 in the JSON-LD (#783). Both when the visitor's list
 * of 200 has them all and when it is cut. The pages run with the real `getEvents`
 * over an in-memory database, without their client part.
 */

const db = await vi.hoisted(async () => {
  const { fakePostgrest } =
    await import("../../../packages/supabase-client/tests/helpers/postgrest");
  return fakePostgrest();
});
vi.mock("@/lib/supabase-server", () => ({ getServerSupabase: () => db.client }));
vi.mock("next-intl/server", () => import("./helpers/intl").then((m) => m.nextIntlServer()));
vi.mock("next/navigation", () => import("./helpers/next-navigation"));
vi.mock("@/i18n/navigation", () => ({ Link: "a" }));
/** What the visible part of a page gets. */
const visible = vi.hoisted(() => ({ events: [] as unknown[], props: {} as object }));
vi.mock("@/app/[locale]/home-client", () => ({
  default: (props: object) => {
    visible.props = props;
    return null;
  },
}));
vi.mock("@/app/[locale]/exhibitions/exhibitions-client", () => ({
  ExhibitionsClient: ({ events }: { events: unknown[] }) => {
    visible.events = events;
    return null;
  },
}));
vi.mock("@/components/browse-all-nav", () => ({ BrowseAllNav: () => null }));
vi.mock("@/components/related-links", () => ({ RelatedLinks: () => null }));

import DateCategoryPage from "@/app/[locale]/events/[date]/[category]/page";
import DatePage from "@/app/[locale]/events/[date]/page";
import ExhibitionsPage from "@/app/[locale]/exhibitions/page";
import Home from "@/app/[locale]/page";
import { GET as markdown } from "@/app/api/md/[[...path]]/route";
import { fetchExhibitionWeek } from "@/lib/fetch-exhibition-week";
import { prefetchHome } from "@/lib/prefetch-home";
import type { DateParam } from "@/lib/ssg-constants";

const sgt = (t: string) => new Date(`${t}:00+08:00`).toISOString();

/** `start` and `end` in SGT, like `2026-06-03T19:30`. */
function put(title: string, start: string, end: string, more: Partial<Event> = {}): void {
  const event = makeEvent({ id: title, title, source: "onepa", category: ["arts"], ...more });
  db.events.push({ ...event, start_time: sgt(start), end_time: sgt(end) });
}

const datePage = (date: string) => DatePage({ params: Promise.resolve({ locale: "en", date }) });

/** 60 events on the same days, the first one a minute before the next. Only the last was updated on 2 June. */
function putSixty(name: string, start: string, end: string, more: Partial<Event> = {}): string[] {
  return Array.from({ length: 60 }, (_, i) => {
    const clock = `${10 + Math.floor(i / 30)}:${10 + (i % 30)}`;
    const updated_at = i === 59 ? "2026-06-02T19:00:00Z" : "2026-06-01T19:00:00Z";
    put(`${name} ${i}`, `${start}T${clock}`, `${end}T${clock}`, { updated_at, ...more });
    return `${name} ${i}`;
  });
}

/** Path, category, and how to open the page. */
const TODAY_PAGES: [string, "arts" | undefined, () => Promise<React.ReactElement>][] = [
  ["/", undefined, () => Home({ params: Promise.resolve({ locale: "en" }) })],
  ["/events/today", undefined, () => datePage("today")],
  [
    "/events/today/arts",
    "arts",
    () =>
      DateCategoryPage({
        params: Promise.resolve({ locale: "en", date: "today", category: "arts" }),
      }),
  ],
];

interface EventList {
  dateModified: string;
  mainEntity: {
    numberOfItems: number;
    itemListElement: { position: number; item: { name: string } }[];
  };
}

/** The JSON-LD event list of a page. */
async function structured(page: Promise<React.ReactElement>): Promise<EventList> {
  const html = renderToStaticMarkup(await page);
  return [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)]
    .map((m) => JSON.parse(m[1]))
    .find((schema) => schema.mainEntity?.itemListElement);
}

/** The titles in the list of a page. */
async function listed(page: Promise<React.ReactElement>): Promise<string[]> {
  return [...renderToStaticMarkup(await page).matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);
}

beforeEach(() => {
  db.events = [];
  db.occurrences = [];
  db.sent = [];
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-03T09:00:00+08:00")); // a Wednesday
  vi.spyOn(console, "error").mockImplementation(() => {}); // the home page's scraper_runs read
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the hidden list for crawlers (#772)", () => {
  it.each(TODAY_PAGES)(
    "%s names what starts today first, without a request of its own",
    async (_, category, page) => {
      for (let i = 0; i < 30; i++)
        put(`running ${i}`, `2026-04-01T10:${10 + i}`, `2026-07-01T12:${10 + i}`);
      put("tonight", "2026-06-03T20:00", "2026-06-03T22:00");

      await prefetchHome(db.client, { date: "today", category });
      const reads = transcript(db.sent);
      db.sent = [];

      expect(await listed(page())).toEqual([
        "tonight",
        ...Array.from({ length: 19 }, (_, i) => `running ${i}`),
      ]);
      expect(transcript(db.sent.filter((r) => r.table !== "scraper_runs"))).toBe(reads);
    },
  );

  it.each<DateParam>(["today", "tomorrow", "week"])(
    "/events/%s has the order of the markdown page",
    async (date) => {
      put("since Monday", "2026-06-01T10:00", "2026-06-30T12:00");
      put("ends last", "2026-04-02T10:00", "2026-08-01T12:00");
      put("ends first", "2026-04-03T10:00", "2026-07-01T12:00");
      put("this morning", "2026-06-03T07:00", "2026-06-03T08:00");
      put("tonight", "2026-06-03T20:00", "2026-06-03T22:00");
      put("tomorrow night", "2026-06-04T20:00", "2026-06-04T22:00");
      put("series", "2026-05-01T18:00", "2026-06-30T19:00", { is_recurring: true });
      for (const day of ["2026-06-03", "2026-06-04"])
        db.occurrences.push({
          id: `series ${day}`,
          event_id: "series",
          date: day,
          start_time: "18:00:00",
          end_time: "19:00:00",
        });

      const response = await markdown(new Request(`https://sgtoday.sg/api/md/events/${date}`), {
        params: Promise.resolve({ path: ["events", date] }),
      });
      const titles = [...(await response.text()).matchAll(/^### (.*)$/gm)].map((m) => m[1]);

      expect(titles.length).toBeGreaterThan(4);
      expect(await listed(datePage(date))).toEqual(titles);
    },
  );
});

describe("the event list in the JSON-LD (#783)", () => {
  it.each(TODAY_PAGES)("%s names what starts today first", async (_, _category, page) => {
    const running = putSixty("running", "2026-04-01", "2026-07-01");
    put("tonight", "2026-06-03T20:00", "2026-06-03T22:00");

    const { mainEntity: list, dateModified } = await structured(page());
    expect(list.itemListElement.map((e) => e.item.name)).toEqual([
      "tonight",
      ...running.slice(0, 49),
    ]);
    expect(list.itemListElement.map((e) => e.position)).toEqual(
      running.slice(0, 50).map((_, i) => i + 1),
    );
    expect(list.numberOfItems).toBe(50);
    // From the last one, which is not listed.
    expect(dateModified).toBe("2026-06-02T19:00:00.000Z");
  });
});

// #810. On 2026-12-24 all five date pages had a list that is cut, and no category page.
describe("a view with more events than the 200 that started first", () => {
  const PAGES: [string, Parameters<typeof prefetchHome>[1], () => Promise<React.ReactElement>][] = [
    ...TODAY_PAGES.map(([path, category, open]): (typeof PAGES)[number] => [
      path,
      { date: "today", category },
      open,
    ]),
    ["/events/week", { date: "week" }, () => datePage("week")],
  ];

  /** 200 courses that run for months, and a show, a session and a talk of this evening. */
  function putBusyDay(): string[] {
    for (let i = 0; i < 200; i++) put(`course ${i}`, "2026-04-01T10:00", "2026-07-01T12:00");
    put("show", "2026-06-03T20:00", "2026-06-03T22:00");
    put("series", "2026-05-01T18:00", "2026-06-30T19:00", { is_recurring: true });
    db.occurrences.push({
      id: "series tonight",
      event_id: "series",
      date: "2026-06-03",
      start_time: "20:30:00",
      end_time: "21:30:00",
    });
    put("talk", "2026-06-03T21:00", "2026-06-03T22:00");
    return ["show", "series", "talk"];
  }

  it.each(PAGES)("%s still names those that start in it, first", async (_, _view, page) => {
    const tonight = putBusyDay();

    const names = await listed(page());
    expect(names.slice(0, 3)).toEqual(tonight);
    expect(names).toHaveLength(20);
    const { mainEntity: list } = await structured(page());
    expect(list.itemListElement.slice(0, 3).map((e) => e.item.name)).toEqual(tonight);
    expect(list.numberOfItems).toBe(50);
  });

  it.each(PAGES)("%s gives the visitor the list it had", async (_, view, page) => {
    putBusyDay();
    renderToStaticMarkup(await page());
    expect(visible.props).toMatchObject(await prefetchHome(db.client, view));
    expect(visible.props).not.toHaveProperty("forCrawlers");
  });

  it.each(PAGES)("%s reads the sessions of the window once", async (_, view, page) => {
    putBusyDay();
    await prefetchHome(db.client, view);
    const before = db.sent.length;
    db.sent = [];

    await page();
    const reads = db.sent.filter((r) => r.table !== "scraper_runs");
    expect(reads.filter((r) => r.table === "event_occurrences")).toHaveLength(1);
    // The one-off events that start in the view, then the running ones for the rest of the 50.
    expect(reads).toHaveLength(before + 2);
  });

  it("one more read is enough when 50 of them start in it", async () => {
    putBusyDay();
    const day = putSixty("starts", "2026-06-03", "2026-06-03");
    await prefetchHome(db.client, { date: "today" });
    const before = db.sent.length;
    db.sent = [];

    expect(await listed(datePage("today"))).toEqual(day.slice(0, 20));
    expect(db.sent).toHaveLength(before + 1);
  });
});

describe("both lists of /exhibitions (#783)", () => {
  const open = () => ExhibitionsPage({ params: Promise.resolve({ locale: "en" }) });

  it("name what opens and what closes this week first, and leave the visible page as it is", async () => {
    const source = "natgallery";
    const long = putSixty("long", "2026-04-01", "2027-04-01", { source });
    put("closes on Saturday", "2026-05-20T10:00", "2026-06-06T19:00", { source });
    put("opens on Friday", "2026-06-05T10:00", "2026-09-01T19:00", { source });
    const rows = await fetchExhibitionWeek(db.client);
    const reads = transcript(db.sent);
    db.sent = [];

    const page = open();
    const first = ["opens on Friday", "closes on Saturday"];
    const { mainEntity: list, dateModified } = await structured(page);
    expect(list.itemListElement.map((e) => e.item.name)).toEqual([...first, ...long.slice(0, 48)]);
    expect(dateModified).toBe("2026-06-02T19:00:00.000Z");
    expect(await listed(page)).toEqual([...first, ...long.slice(0, 18)]);

    expect(visible.events).toEqual(rows);
    expect(transcript(db.sent)).toBe(reads);
  });

  it("give an exhibition its days without hours (#772)", async () => {
    put("outbound", "2025-05-26T11:33", "2030-05-26T11:34", { source: "natgallery" });
    expect(renderToStaticMarkup(await open())).toContain(
      "<h3>outbound</h3><dl><dt>When</dt><dd>26 May 2025 → 26 May 2030</dd>",
    );
  });
});
