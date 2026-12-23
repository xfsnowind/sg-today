import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Event } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeEvent } from "./helpers/event";

/**
 * The filters of /concerts and /exhibitions, in the site's own copy: the chips
 * and the phone's select with their counts, what each one keeps, the address a
 * change writes and the analytics event it sends. It records the behaviour
 * that WEB-05 and SWC-14 in #69 move out of the two pages.
 */

vi.mock("next/navigation", () => import("./helpers/next-navigation"));
vi.mock("next-intl", () => import("./helpers/intl").then((m) => m.nextIntl("en")));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/components/footer", () => ({ Footer: () => null }));
vi.mock("@/lib/supabase", () => ({ getSupabase: () => ({}) }));
vi.mock("@sg-today/supabase-client", () => ({
  getConcerts: () => new Promise(() => {}), // the /concerts refresh never lands
}));
const track = vi.hoisted(() => vi.fn());
vi.mock("@sg-today/analytics", () => ({ trackEvent: track }));

import { ConcertsClient } from "@/app/[locale]/concerts/concerts-client";
import { ExhibitionsClient } from "@/app/[locale]/exhibitions/exhibitions-client";

// Monday 15 June 2026, 12:00 SGT. The Science Centre is closed on Mondays.
const NOW = new Date("2026-06-15T12:00:00+08:00");

const venue = (name: string) => ({
  id: name,
  name,
  address: null,
  area: null,
  location: null,
  website: null,
});
const exhibition = (over: Partial<Event>): Event =>
  makeEvent({
    id: over.title,
    category: [],
    start_time: "2026-01-01T00:00:00+08:00",
    end_time: "2026-12-31T23:59:59+08:00",
    ...over,
  });

const EXHIBITIONS = [
  exhibition({
    title: "Ink Paintings",
    source: "natgallery",
    description: "Brush and paper",
    venue: venue("National Gallery Singapore"),
  }),
  exhibition({
    title: "Rocket Exhibition",
    source: "visitsg",
    category: ["family"],
    venue: venue("Science Centre Singapore"),
  }),
  exhibition({ title: "River Walk", source: "mandai", is_free: true }),
  exhibition({ title: "Island Tour", source: "sentosa", category: ["family"] }),
];

const concert = (over: Partial<Event>): Event =>
  makeEvent({ id: over.title, start_time: "2026-08-20T12:00:00Z", end_time: null, ...over });

const CONCERTS = [
  concert({ title: "Release Next Week", on_sale_at: "2026-06-22T02:00:00Z" }),
  concert({ title: "Released Saturday", on_sale_at: "2026-06-13T02:00:00Z" }),
  concert({ title: "All Gone", is_sold_out_known: true, is_sold_out: true }),
];

const here = () => window.location.pathname + window.location.search;
const select = () => screen.getByRole<HTMLSelectElement>("combobox");
// Of the filter bar: a concert's card has a save button that is pressed too.
const chips = () =>
  within(select().closest<HTMLElement>(".sticky")!)
    .getAllByRole("button")
    .filter((b) => b.hasAttribute("aria-pressed"));
const pressed = () =>
  chips()
    .filter((b) => b.getAttribute("aria-pressed") === "true")
    .map((b) => b.textContent);
const pillText = () => select().parentElement!.querySelector("span")!.textContent;
const pick = (value: string) => fireEvent.change(select(), { target: { value } });

const PAGES = {
  "/exhibitions": {
    Page: ExhibitionsClient,
    rows: EXHIBITIONS,
    selectName: "Filter exhibitions",
    event: "exhibition_filter_change",
    chips: ["All · 4", "Open now · 3", "Free · 1", "Family · 2", "Indoor · 3", "Outdoor · 2"],
    keeps: {
      open: ["Ink Paintings", "River Walk", "Island Tour"],
      free: ["River Walk"],
      family: ["Rocket Exhibition", "Island Tour"],
      indoor: ["Ink Paintings", "Rocket Exhibition", "Island Tour"],
      outdoor: ["River Walk", "Island Tour"],
    },
  },
  "/concerts": {
    Page: ConcertsClient,
    rows: CONCERTS,
    selectName: "Filter concerts",
    event: "concert_filter_change",
    chips: ["All · 3", "Opening soon · 1", "Just on sale · 1", "Tickets available · 2"],
    keeps: {
      "opening-soon": ["Release Next Week"],
      "on-sale-recent": ["Released Saturday"],
      "has-tickets": ["Release Next Week", "Released Saturday"],
    },
  },
};
type Path = keyof typeof PAGES;

function open(path: Path, query = "", rows: Event[] = PAGES[path].rows) {
  window.history.replaceState(null, "", path + query);
  const { Page } = PAGES[path];
  render(<Page events={rows} />);
}
const listed = (path: Path) =>
  PAGES[path].rows.map((e) => e.title).filter((title) => screen.queryByText(title));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  track.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe.each(Object.keys(PAGES) as Path[])("the filters of %s", (path) => {
  const { rows, chips: labels, keeps, event, selectName } = PAGES[path];
  const keys = Object.keys(keeps);
  const [firstKey] = keys;
  const [all, first] = labels;

  it("shows a chip and an option per filter, each with its count", () => {
    open(path);
    expect(chips().map((b) => b.textContent)).toEqual(labels);
    expect(pressed()).toEqual([all]);
    expect(select()).toHaveAccessibleName(selectName);
    expect([...select().options].map((o) => [o.value, o.text])).toEqual(
      ["", ...keys].map((key, i) => [key, labels[i]]),
    );
    expect(pillText()).toBe(all);
  });

  it.each(Object.entries(keeps))("?filter=%s keeps %j", (key, titles) => {
    open(path, `?filter=${key}`);
    expect(listed(path)).toEqual(titles);
    const label = labels[keys.indexOf(key) + 1];
    expect(pressed()).toEqual([label]);
    expect(select()).toHaveValue(key);
    expect(pillText()).toBe(label);
    expect(track).not.toHaveBeenCalled();
  });

  it("ignores a filter it does not have", () => {
    open(path, "?filter=bogus");
    expect(listed(path)).toHaveLength(rows.length);
    expect(pressed()).toEqual([all]);
  });

  it("a chip sets the filter, and the same chip takes it off", () => {
    open(path, "?search=release&filter=bogus");
    const total = Number(chips()[0].textContent!.split("· ")[1]);
    fireEvent.click(chips()[1]);
    expect(here()).toBe(`${path}?search=release&filter=${firstKey}`);
    fireEvent.click(chips()[1]);
    expect(here()).toBe(`${path}?search=release`);
    expect(track.mock.calls).toEqual([
      [event, { old_value: "all", new_value: firstKey, total_count: total }],
      [event, { old_value: firstKey, new_value: "all", total_count: total }],
    ]);
  });

  it("the select sets the filter, and All takes it off", () => {
    open(path);
    pick(firstKey);
    expect(here()).toBe(`${path}?filter=${firstKey}`);
    expect(pressed()).toEqual([first]);
    pick("");
    expect(here()).toBe(path);
    expect(listed(path)).toHaveLength(rows.length);
    expect(track.mock.calls.map(([, p]) => [p.old_value, p.new_value])).toEqual([
      ["all", firstKey],
      [firstKey, "all"],
    ]);
  });

  const name = first.split(" ·")[0];
  const none = rows.filter((e) => !(keeps as Record<string, string[]>)[firstKey].includes(e.title));

  it("leaves out a filter that matches nothing", () => {
    open(path, "", none);
    expect(chips().some((b) => b.textContent!.startsWith(name))).toBe(false);
    expect([...select().options].map((o) => o.value)).not.toContain(firstKey);
  });

  it("keeps the filter that is on when it matches nothing, so it can be taken off", () => {
    open(path, `?filter=${firstKey}`, none);
    expect(pressed()).toEqual([`${name} · 0`]);
    expect(screen.getByText(/^No (exhibitions|concerts) match /)).toBeInTheDocument();
    fireEvent.click(chips()[1]);
    expect(here()).toBe(path);
    expect(listed(path)).toEqual(none.map((e) => e.title));
  });
});

describe("/exhibitions", () => {
  it("reads ?filter= with spaces around it", () => {
    open("/exhibitions", "?filter=%20free%20");
    expect(listed("/exhibitions")).toEqual(["River Walk"]);
  });

  it("counts every exhibition in its chips, not the ones in view", () => {
    open("/exhibitions", "?search=ink&from=2026-06-20&to=2026-06-21");
    expect(listed("/exhibitions")).toEqual(["Ink Paintings"]);
    expect(chips().map((b) => b.textContent)).toEqual(PAGES["/exhibitions"].chips);
    expect(screen.getByText("1 matching")).toBeInTheDocument();
  });

  it.each([
    ["a title", "ROCKET", ["Rocket Exhibition"]],
    ["a venue", "national gallery", ["Ink Paintings"]],
    ["a description", "brush", ["Ink Paintings"]],
  ])("finds %s", (_what, term, titles) => {
    open("/exhibitions", `?search=${encodeURIComponent(term)}`);
    expect(listed("/exhibitions")).toEqual(titles);
  });

  it("applies the filter, the dates and the search together", () => {
    open("/exhibitions", "?filter=family&search=tour&from=2026-06-20");
    expect(listed("/exhibitions")).toEqual(["Island Tour"]);
  });

  describe("visit dates", () => {
    const run = (title: string, from: string, to: string | null) =>
      exhibition({ title, source: "natgallery", start_time: from, end_time: to });
    const runs = [
      run("Ends the day before", "2026-06-01T00:00:00+08:00", "2026-06-19T23:59:59+08:00"),
      run("Ends on the first day", "2026-06-01T00:00:00+08:00", "2026-06-20T00:00:00+08:00"),
      run("Opens on the last day", "2026-06-22T23:59:59+08:00", "2026-07-30T00:00:00+08:00"),
      run("Opens the day after", "2026-06-23T00:00:00+08:00", "2026-07-30T00:00:00+08:00"),
      run("Never ends", "2026-06-01T00:00:00+08:00", null),
    ];
    const inView = () =>
      runs.map((e) => e.title).filter((title) => screen.queryAllByText(title).length > 0);

    it.each([
      ["?from=2026-06-20&to=2026-06-22", [1, 2, 4]],
      ["?from=2026-06-20", [1, 2, 3, 4]],
      ["?to=2026-06-22", [0, 1, 2, 4]],
      ["", [0, 1, 2, 3, 4]],
    ])("%s keeps the runs that touch them", (query, kept) => {
      open("/exhibitions", query, runs);
      expect(inView()).toEqual(kept.map((i) => runs[i].title));
    });
  });

  describe("the rails that follow the visit dates", () => {
    const rows = [
      exhibition({ title: "Closing", source: "natgallery", end_time: "2026-06-18T23:59:59+08:00" }),
      exhibition({ title: "Closed", source: "natgallery", end_time: "2026-06-10T23:59:59+08:00" }),
    ];

    it.each([
      ["no dates", "", true, true],
      ["dates in the past", "?to=2026-06-14", false, true],
      ["today", "?from=2026-06-15&to=2026-06-15", true, true],
      ["a week from now", "?from=2026-06-22&to=2026-06-30", false, false],
      ["later", "?from=2026-07-10", false, false],
    ])("%s", (_when, query, lastChance, recentlyEnded) => {
      open("/exhibitions", query, rows);
      expect(!!screen.queryByRole("region", { name: /^Last chance/ })).toBe(lastChance);
      expect(!!screen.queryByText(/^Recently ended/)).toBe(recentlyEnded);
    });

    it("the last-chance rail holds what the filters keep", () => {
      open("/exhibitions", "?from=2026-06-16&to=2026-06-30", rows);
      const rail = screen.getByRole("region", { name: /^Last chance/ });
      expect(within(rail).getByText("Closing")).toBeInTheDocument();
      expect(within(rail).queryByText("Closed")).toBeNull();
    });
  });

  it("lists its sections in type order, and the sparse types at the end of Other Experiences", () => {
    const of = (source: string, n: number, over: Partial<Event> = {}) =>
      Array.from({ length: n }, (_, i) => exhibition({ source, title: `${source} ${i}`, ...over }));
    open("/exhibitions", "", [
      ...of("mandai", 2),
      ...of("sentosa", 2),
      ...of("esplanade", 3),
      ...of("natgallery", 3),
      exhibition({ source: "visitsg", title: "Garden walk" }),
    ]);
    const sections = screen.getAllByRole("region").map((section) => [
      section.getAttribute("aria-label"),
      within(section)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ]);
    expect(sections).toEqual([
      ["Art & Galleries", ["natgallery 0", "natgallery 1", "natgallery 2"]],
      ["Theatre & Performances", ["esplanade 0", "esplanade 1", "esplanade 2"]],
      ["Other Experiences", ["sentosa 0", "sentosa 1", "Garden walk", "mandai 0", "mandai 1"]],
    ]);
  });
});

describe("/concerts", () => {
  it("counts what the search leaves in its chips", () => {
    open("/concerts", "?search=release");
    expect(chips().map((b) => b.textContent)).toEqual([
      "All · 2",
      "Opening soon · 1",
      "Just on sale · 1",
      "Tickets available · 2",
    ]);
  });

  it("reads ?filter= to the letter", () => {
    open("/concerts", "?filter=%20has-tickets%20");
    expect(pressed()).toEqual(["All · 3"]);
  });
});
