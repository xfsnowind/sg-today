/**
 * Fixed data for the home page and `/concerts`, served through `page.route`.
 *
 * Both pages refetch their events from Supabase in the browser once they have
 * hydrated, so a route on the REST endpoints decides what the user ends up
 * seeing. The server HTML still comes from the live database: wait for a
 * fixture row before asserting, never for the first paint. An empty answer has
 * no row to wait for, and live data can render the same empty state: wait for
 * `readSettled` instead.
 *
 * Every read of a table gets the same rows: nothing here knows which
 * `getEvents` call sent it, because that would tie these tests to the shape of
 * the reads, which the refactor changes. Three PostgREST operators are
 * honoured on top-level columns, `eq`, `in` and `cs` (array contains), so the
 * concert reads (`category` contains music) and the headliner read (`source`)
 * get only their own rows, as they do from the database. Time windows and text
 * search are not: a test serves only the rows it means the page to show.
 *
 * `offset` and `limit` are honoured, and `content-range` is set, the way
 * PostgREST answers a paged `count: "exact"` read. `getEvents` pages on it.
 */
import { expect, type BrowserContext, type Locator, type Page, type Route } from "@playwright/test";
import type { Event } from "@sg-today/types";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
  "access-control-expose-headers": "content-range",
};

/** The UTC instant of an SGT wall-clock time, as Supabase returns timestamps. */
export function sgt(day: string, time: string): string {
  return new Date(`${day}T${time}+08:00`).toISOString();
}

export function fixtureEvent(
  row: Partial<Event> & Pick<Event, "id" | "title" | "start_time">,
): Event {
  return {
    description: null,
    language: "en",
    end_time: null,
    venue_id: `venue-${row.id}`,
    category: ["arts"],
    price_min: null,
    price_max: null,
    currency: "SGD",
    is_free: false,
    is_sold_out: false,
    on_sale_at: null,
    is_sold_out_known: false,
    ticket_url: null,
    image_url: null,
    source: "peatix",
    source_id: row.id,
    source_url: `https://example.com/events/${row.id}`,
    status: "active",
    // Old enough that no card carries the "New" badge.
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    raw_date_text: null,
    raw_price_text: null,
    review_status: null,
    deepseek_response: null,
    reviewed_at: null,
    is_recurring: false,
    recurrence_pattern: null,
    schedule_pattern: null,
    venue: {
      id: `venue-${row.id}`,
      name: `Hall ${row.id}`,
      address: null,
      area: null,
      location: null,
      website: null,
    },
    ...row,
  };
}

/** An `event_occurrences` row with its parent joined in, as the home page reads it. */
interface OccurrenceRow {
  date: string;
  start_time: string | null;
  end_time: string | null;
  event: Event;
}

/** What the mocked endpoints answer. Change a field and the next read sees it. */
interface EventsMock {
  rows: Event[];
  occurrences: OccurrenceRow[];
  /** Hold every answer this long, in milliseconds. */
  delayMs: number;
  /** Fail every read as a dropped connection does. */
  offline: boolean;
  /** Reads answered so far, set by the mock. */
  answered: number;
}

// `col=op.arg` filters this mock applies. Every other parameter (order, select,
// or, gt, lt, ilike, embedded `table.col` filters) is ignored.
function matches(row: Record<string, unknown>, params: URLSearchParams): boolean {
  for (const [key, raw] of params) {
    if (key.includes(".") || !(key in row)) continue;
    const [op, ...rest] = raw.split(".");
    const arg = rest.join(".");
    const list = (wrapped: string) =>
      wrapped
        .slice(1, -1)
        .split(",")
        .map((v) => v.replace(/^"|"$/g, ""));
    const value = row[key];
    if (op === "eq" && String(value) !== arg) return false;
    if (op === "in" && !list(arg).includes(String(value))) return false;
    if (op === "cs" && !list(arg).every((v) => (value as unknown[]).includes(v))) return false;
  }
  return true;
}

export async function mockEvents(page: Page, init: Partial<EventsMock> = {}): Promise<EventsMock> {
  const mock: EventsMock = {
    rows: [],
    occurrences: [],
    delayMs: 0,
    offline: false,
    ...init,
    answered: 0,
  };
  const answer = (rowsOf: () => object[]) => async (route: Route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (mock.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, mock.delayMs));
    mock.answered++;
    if (mock.offline) return route.abort("internetdisconnected");
    const url = new URL(request.url());
    const all = rowsOf().filter((row) => matches(row as Record<string, unknown>, url.searchParams));
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? all.length);
    const slice = all.slice(offset, offset + limit);
    const range = slice.length
      ? `${offset}-${offset + slice.length - 1}/${all.length}`
      : `*/${all.length}`;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { ...CORS, "content-range": range },
      body: request.method() === "HEAD" ? "" : JSON.stringify(slice),
    });
  };
  await page.route(
    (url) => url.pathname.endsWith("/rest/v1/events"),
    answer(() => mock.rows),
  );
  await page.route(
    (url) => url.pathname.endsWith("/rest/v1/event_occurrences"),
    answer(() => mock.occurrences),
  );
  return mock;
}

/**
 * Waits until the mock has answered a read and the home page's loading overlay
 * is gone, so what is on screen is the mock's answer. Use it before changing
 * `mock` after an empty answer: the empty state alone may be the server HTML.
 */
export async function readSettled(page: Page, mock: EventsMock) {
  await expect.poll(() => mock.answered).toBeGreaterThan(0);
  await expect(page.getByRole("status")).toHaveCount(0);
}

/** A same-origin API route answered with `status`. Returns the request bodies. */
export async function stubApi(page: Page, path: string, status: number): Promise<string[]> {
  const bodies: string[] = [];
  await page.route(
    (url) => url.pathname === path,
    (route) => {
      bodies.push(route.request().postData() ?? "");
      return route.fulfill({ status, json: status < 400 ? { ok: true } : { error: "stubbed" } });
    },
  );
  return bodies;
}

/** Cards in the time-of-day and day sections. The rails hold theirs in a list. */
export const timelineCards = (page: Page) =>
  page
    .getByRole("region")
    .filter({ hasNot: page.getByRole("list") })
    .getByRole("heading", { level: 3 });

export const railCards = (page: Page) =>
  page.getByRole("list", { name: "Featured exhibitions" }).getByRole("listitem");

/** The visitor already dismissed the cookie notice, so it covers no card. */
async function dismissCookieNotice(page: Page) {
  await page.addInitScript(() => localStorage.setItem("sg-today-cookie-notice", "dismissed"));
}

// ─────────────────────────────────────────────────────────────────────────────
// Rows shared by the desktop and mobile home specs.
// - `MOCK` is the `?mockDate=` they load: Friday 24 Apr 2026, 14:00 SGT.
// ─────────────────────────────────────────────────────────────────────────────
export const DAY = "2026-04-24"; // Friday
export const SAT = "2026-04-25";
export const MOCK = `${DAY}T14:00:00`;

// One row this evening, two on Saturday: in the today, weekend and week windows.
// The gig is music, so the concert rail shows it too.
export const ROWS = [
  fixtureEvent({ id: "e2e-fri", title: "E2E Friday talk", start_time: sgt(DAY, "19:00:00") }),
  fixtureEvent({ id: "e2e-sat-1", title: "E2E Saturday walk", start_time: sgt(SAT, "10:00:00") }),
  fixtureEvent({
    id: "e2e-sat-2",
    title: "E2E Saturday gig",
    category: ["music"],
    start_time: sgt(SAT, "21:00:00"),
  }),
];

// E2E-11: three timed rows, one card each in the time sections. Two all-day
// rows, one card each in the exhibition rail, the second read back as two
// occurrences that still make one card. The page must count 5.
const TIMED = [
  fixtureEvent({
    id: "e2e-t1",
    title: "E2E timed one",
    start_time: sgt(DAY, "15:00:00"),
    end_time: sgt(DAY, "16:00:00"),
  }),
  fixtureEvent({
    id: "e2e-t2",
    title: "E2E timed two",
    start_time: sgt(DAY, "17:00:00"),
    end_time: sgt(DAY, "18:00:00"),
  }),
  fixtureEvent({
    id: "e2e-t3",
    title: "E2E timed three",
    start_time: sgt(DAY, "20:00:00"),
    end_time: sgt(DAY, "22:00:00"),
  }),
];
const EXHIBITION = fixtureEvent({
  id: "e2e-gallery",
  title: "E2E gallery show",
  source: "natgallery",
  start_time: sgt("2026-04-01", "00:00:00"),
  end_time: sgt("2026-06-30", "00:00:00"),
});
const ATTRACTION = fixtureEvent({
  id: "e2e-zoo",
  title: "E2E zoo trail",
  source: "mandai",
  is_recurring: true,
  start_time: sgt("2026-04-01", "00:00:00"),
});
const OCCURRENCES = [DAY, SAT].map((date) => ({
  date,
  start_time: null,
  end_time: null,
  event: ATTRACTION,
}));
export const HEADLINE = { rows: [...TIMED, EXHIBITION], occurrences: OCCURRENCES };

// E2E-08: one day of rows. One free row in the morning. In the afternoon a
// paid row and a sold-out row that starts earlier, so only the sold-out rule
// puts it last. Twelve rows in the evening, two more than a section shows
// collapsed. The first of them has a free ticket and a paid one (#869).
export const at = (day: string, h: number, m = 0) =>
  sgt(day, `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00`);

export const dayRows = (day: string) => [
  fixtureEvent({
    id: `e2e-yoga-${day}`,
    title: `E2E yoga ${day}`,
    start_time: at(day, 9),
    end_time: at(day, 10),
    category: ["sports"],
    is_free: true,
    price_min: 0,
  }),
  fixtureEvent({
    id: `e2e-matinee-${day}`,
    title: `E2E sold-out matinee ${day}`,
    start_time: at(day, 13),
    end_time: at(day, 15),
    is_sold_out: true,
    price_min: 30,
  }),
  fixtureEvent({
    id: `e2e-class-${day}`,
    title: `E2E pottery class ${day}`,
    start_time: at(day, 14),
    end_time: at(day, 15),
    category: ["workshops", "arts"],
    price_min: 25,
    price_max: 40,
  }),
  ...Array.from({ length: 12 }, (_, i) =>
    fixtureEvent({
      id: `e2e-night-${day}-${i}`,
      title: `E2E night ${day} ${i}`,
      start_time: at(day, 20, i),
      end_time: at(day, 22, i),
      ...(i === 0 && { source: "eventbrite", price_min: 0, price_max: 19 }),
    }),
  ),
];

// ─────────────────────────────────────────────────────────────────────────────
// Card actions (E2E-13 to E2E-16): one card on the home page.
// ─────────────────────────────────────────────────────────────────────────────
const CARD = fixtureEvent({
  id: "e2e-card",
  title: "E2E card concert",
  start_time: sgt("2026-04-24", "19:00:00"),
  end_time: sgt("2026-04-24", "21:00:00"),
  source_url: "https://example.com/events/e2e-card",
});

// Tabs the page opens, by URL. Outside hosts answer a stub page, so nothing
// leaves the machine. A followed card link opens example.com.
export async function recordTabs(context: BrowserContext): Promise<string[]> {
  const opened: string[] = [];
  await context.route(/^https:\/\/(example\.com|calendar\.google\.com|wa\.me)\//, (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>stub</title>" }),
  );
  context.on("page", (tab) => opened.push(tab.url()));
  return opened;
}

/** The home page with one card, CARD with `overrides`, on screen. Returns the card link. */
export async function openWithCard(page: Page, overrides: Partial<Event> = {}) {
  await dismissCookieNotice(page);
  await mockEvents(page, { rows: [{ ...CARD, ...overrides }] });
  await page.goto(`/?mockDate=${MOCK}`);
  const card = page.getByRole("link", { name: /E2E card concert/ });
  await expect(card).toBeVisible();
  return card;
}

/**
 * How an open dialog is painted: the box of its `position: fixed` layer (the
 * dialog or its nearest fixed ancestor), and the tag of every ancestor that
 * fades or filters it. A fixed layer inside a filtered ancestor is laid out
 * against that ancestor instead of the viewport (#290).
 */
export function dialogLayer(dialog: Locator) {
  return dialog.evaluate((el) => {
    let layer: Element = el;
    while (getComputedStyle(layer).position !== "fixed" && layer.parentElement) {
      layer = layer.parentElement;
    }
    const { x, y, width, height } = layer.getBoundingClientRect();
    const dimmedBy: string[] = [];
    for (let a = el.parentElement; a; a = a.parentElement) {
      const style = getComputedStyle(a);
      if (style.filter !== "none" || Number(style.opacity) < 1) dimmedBy.push(a.tagName);
    }
    return { box: { x, y, width, height }, dimmedBy };
  });
}

/** navigator.share records what it is handed and resolves, as if shared. */
export async function stubShare(page: Page) {
  await page.addInitScript(() => {
    const shared: ShareData[] = [];
    (window as unknown as { __shared: ShareData[] }).__shared = shared;
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: (data: ShareData) => {
        shared.push(data);
        return Promise.resolve();
      },
    });
  });
}

export const sharedData = (page: Page) =>
  page.evaluate(() => (window as unknown as { __shared: ShareData[] }).__shared);
