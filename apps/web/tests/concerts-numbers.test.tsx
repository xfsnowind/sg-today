import React from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { act, render, waitFor, within } from "@testing-library/react";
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

/** The chips, the choices of the phone's select, and the sections with their cards. */
function shownIn(root: HTMLElement) {
  const texts = (elements: Iterable<Element>) => Array.from(elements, (e) => e.textContent);
  const sections = within(root).queryAllByRole("region");
  return {
    chips: texts(within(root).queryAllByRole("button", { name: / · \d+$/ })),
    choices: texts(root.querySelectorAll("option")),
    headings: sections.map((s) => within(s).getByRole("heading", { level: 2 }).textContent),
    cards: sections.map((s) => texts(within(s).queryAllByRole("heading", { level: 3 }))),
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
