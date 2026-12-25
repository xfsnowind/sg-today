import React from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { act, render, waitFor } from "@testing-library/react";
import type { Event } from "@sg-today/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeEvent } from "./helpers/event";

/**
 * The numbers a visitor reads on /concerts: in the HTML of the build, in the browser
 * before its own read, and after it. They run through the real page and the real
 * `getConcerts`, over an in-memory database.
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
// An async server component, which a client render cannot wait for.
vi.mock("@/components/browse-all-nav", () => ({ BrowseAllNav: () => null }));

import ConcertsPage from "@/app/[locale]/concerts/page";
import { RenderClockProvider } from "@/lib/render-clock";

const sgt = (time: string) => new Date(`${time}:00+08:00`);

/** A concert on `night`. Its tickets go on sale at `release`. Both in SGT, like `2027-03-01T20:00`. */
function put(
  title: string,
  night: string,
  release: string | null,
  more: Partial<Event> = {},
): void {
  db.events.push({
    ...makeEvent({ id: title, title, end_time: null, ...more }),
    start_time: sgt(night).toISOString(),
    on_sale_at: release && sgt(release).toISOString(),
  });
}

/** The page, built now, inside the clock of the layout. */
async function build(): Promise<React.ReactElement> {
  const page = await ConcertsPage({ params: Promise.resolve({ locale: "en" }) });
  return <RenderClockProvider renderedAt={Date.now()}>{page}</RenderClockProvider>;
}

/**
 * The chips, the choices of the phone's select, the line under them, and the sections
 * with their cards. By selector: a query by role takes seconds on this many cards.
 */
function shownIn(root: HTMLElement) {
  const texts = (within: Element, selector: string) =>
    Array.from(within.querySelectorAll(selector), (e) => e.textContent ?? "");
  const sections = [...root.querySelectorAll("section[aria-labelledby]")];
  return {
    chips: texts(root, "button[aria-pressed]").filter((text) => / · \d+$/.test(text)),
    choices: texts(root, "option"),
    matching: texts(root, "main > p").find((text) => text.endsWith(" matching")),
    headings: sections.flatMap((section) => texts(section, "h2")),
    cards: sections.map((section) => texts(section, "h3")),
  };
}

/** The page without JavaScript. */
function inHtml(page: React.ReactElement) {
  const root = document.createElement("div");
  root.innerHTML = renderToString(page);
  return shownIn(root);
}

/** Waits for the browser's read, since `db.sent` was last emptied, to be on the screen. */
async function browserRead() {
  await waitFor(() => expect(db.sent.length).toBeGreaterThan(0));
  await act(() => new Promise((resolve) => setTimeout(resolve)));
}

/** The page in the browser, before its own read and after it. */
async function inBrowser(page: React.ReactElement) {
  db.sent = [];
  const { container, unmount } = render(page);
  const before = shownIn(container);
  await browserRead();
  const after = shownIn(container);
  unmount();
  return { before, after };
}

beforeEach(() => {
  db.events = [];
  db.sent = [];
  window.history.replaceState(null, "", "/concerts");
  vi.useFakeTimers({ toFake: ["Date"], now: sgt("2026-12-25T03:10") });
});
afterEach(() => {
  vi.useRealTimers();
});

// The HTML looked at every release from 1970, so all of them were still to come.
describe("the releases are counted by the clock of the build", () => {
  it("in the HTML as in the browser", async () => {
    put("arena opener", "2027-04-12T20:00", "2026-12-28T12:00", { source: "sportshub" });
    put("arena show", "2027-02-01T20:00", "2026-12-05T12:00", { source: "sportshub" });
    put("recital", "2027-01-20T19:30", "2026-12-01T10:00");
    put("choir", "2027-01-10T19:30", "2026-05-01T10:00");
    put("gig", "2027-01-05T21:00", null);
    const page = await build();

    const html = inHtml(page);
    const chips = ["All · 5", "Opening soon · 1", "Just on sale · 2", "Tickets available · 5"];
    expect(html).toEqual({
      chips,
      choices: chips,
      headings: ["🏟️National Stadium2", "Everywhere else3"],
      cards: [
        ["arena opener", "arena show"],
        ["recital", "choir", "gig"],
      ],
    });
    expect(await inBrowser(page)).toEqual({ before: html, after: html });
  });

  it("and by the visitor's clock once the page is live, without a hydration error", async () => {
    put("opens at noon", "2027-03-01T20:00", "2026-12-25T12:00");
    put("matinee today", "2026-12-25T14:00", "2026-12-10T12:00");
    const page = await build();
    const root = document.body.appendChild(document.createElement("div"));
    root.innerHTML = renderToString(page);
    expect(shownIn(root).chips).toEqual([
      "All · 2",
      "Opening soon · 1",
      "Just on sale · 1",
      "Tickets available · 2",
    ]);

    vi.setSystemTime(sgt("2026-12-25T15:00"));
    db.sent = [];
    const onRecoverableError = vi.fn();
    const live = await act(async () => hydrateRoot(root, page, { onRecoverableError }));
    await browserRead();
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(shownIn(root).chips).toEqual(["All · 1", "Just on sale · 1", "Tickets available · 1"]);
    await act(async () => live.unmount());
    root.remove();
  });
});

// The HTML holds the first 100 releases and 40 Sports Hub shows, and its numbers were those of the 140.
describe("the HTML counts the concerts it does not hold (#881)", () => {
  beforeEach(() => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const soldOut = { is_sold_out: true, is_sold_out_known: true };
    for (const i of [1, 2]) put(`opens ${i}`, "2027-02-01T20:00", `2026-12-28T1${i}:00`);
    for (let i = 0; i < 110; i++)
      put(
        `recent ${i}`,
        "2027-02-10T20:00",
        `2026-12-${20 - Math.floor(i / 10)}T${19 - (i % 10)}:00`,
        i < 3 ? soldOut : {},
      );
    for (let i = 0; i < 30; i++)
      put(`spring ${i}`, "2027-03-01T20:00", `2026-04-${pad(1 + i)}T10:00`, i < 10 ? soldOut : {});
    for (let i = 0; i < 43; i++)
      put(`arena ${i}`, `2027-04-${pad(1 + (i % 28))}T20:00`, null, { source: "sportshub" });
  });

  const chips = ["All · 185", "Opening soon · 2", "Just on sale · 110", "Tickets available · 172"];
  const cardCounts = ({ cards }: { cards: unknown[][] }) => cards.map((section) => section.length);

  it("in every number of the page", async () => {
    const page = await build();
    const html = inHtml(page);
    const numbers = {
      chips,
      choices: chips,
      headings: ["🏟️National Stadium43", "Everywhere else142"],
    };
    expect(html).toMatchObject(numbers);
    expect(cardCounts(html)).toEqual([40, 100]);

    const { before, after } = await inBrowser(page);
    expect(before).toEqual(html);
    expect(after).toMatchObject(numbers);
    expect(cardCounts(after)).toEqual([43, 142]);
  });

  it.each([
    ["has-tickets", "172 concerts matching", ["🏟️National Stadium43", "Everywhere else129"]],
    ["on-sale-recent", "110 concerts matching", []],
    ["opening-soon", "2 concerts matching", []],
  ])("with the filter %s chosen", async (filter, matching, headings) => {
    window.history.replaceState(null, "", `/concerts?filter=${filter}`);
    const { before, after } = await inBrowser(await build());
    const numbers = { chips, choices: chips, matching, headings };
    expect(before).toMatchObject(numbers);
    expect(after).toMatchObject(numbers);
  });

  // Nothing on the page says whether a concert it does not hold matches.
  it.each([
    ["search=recent 10", "1 concert matching", "11 concerts matching"],
    ["from=2027-04-01&to=2027-04-30", "40 concerts matching", "43 concerts matching"],
  ])("but not with %s, which looks at the concerts themselves", async (query, held, all) => {
    window.history.replaceState(null, "", `/concerts?${query}`);
    const { before, after } = await inBrowser(await build());
    expect(before.matching).toBe(held);
    expect(after.matching).toBe(all);
  });

  // It said "All · 0", "No concerts matching" and "No concerts match these filters", then "All · 1".
  it("says that it loads, and not that nothing matches, when only a concert it does not hold can match", async () => {
    window.history.replaceState(null, "", "/concerts?search=spring 29");
    const page = await build();
    db.sent = [];
    const { container } = render(page);
    expect(shownIn(container)).toMatchObject({ chips, choices: chips, matching: undefined });
    expect(container.querySelector("main")!.textContent).toBe("Loading…");
    expect(container.querySelector("main [role=status]")!.textContent).toBe("Loading…");

    await browserRead();
    expect(shownIn(container)).toMatchObject({
      matching: "1 concert matching",
      choices: ["All · 1", "Tickets available · 1"],
    });
    expect(container.textContent).not.toContain("Loading…");
  });

  it("puts no number on the dates before it knows how many match", async () => {
    window.history.replaceState(null, "", "/concerts?from=2027-03-01&to=2027-03-02");
    const page = await build();
    db.sent = [];
    const { container } = render(page);
    const dates = () =>
      Array.from(container.querySelectorAll("button"), (b) => b.textContent ?? "").find((text) =>
        text.includes("→"),
      );
    expect(dates()).toBe("📅1 Mar → 2 Mar▾");
    await browserRead();
    expect(dates()).toBe("📅1 Mar → 2 Mar · 30▾");
  });

  it("says that nothing matches once it has read them all, or could not", async () => {
    window.history.replaceState(null, "", "/concerts?search=nobody");
    const page = await build();
    db.sent = [];
    const { container, unmount } = render(page);
    await browserRead();
    expect(container.querySelector("main")!.textContent).toContain(
      "No concerts match these filters",
    );
    unmount();

    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    db.events = null as never;
    const second = render(page);
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(second.container.querySelector("main")!.textContent).toContain(
      "No concerts match these filters",
    );
  });
});
