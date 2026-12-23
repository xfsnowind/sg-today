import { test, expect, type Page } from "@playwright/test";
import {
  DAY,
  HEADLINE,
  MOCK,
  ROWS,
  SAT,
  fixtureEvent,
  mockEvents,
  railCards,
  readSettled,
  sgt,
  timelineCards,
} from "./fixtures/events";

/**
 * Home result states (desktop): the empty state and its recovery chips, the
 * fetch error and Retry, the loading overlay, search, the headline count and
 * Load More. E2E-02, -03, -04, -05, -11, -12 of
 * docs/test-plans/e2e-completion-plan.md.
 *
 * Every `events` read is answered from fixtures/events.ts, so each state is
 * set by the test, not by what the database holds today. `?mockDate=` pins the
 * client clock to Friday 24 Apr 2026, 14:00 SGT.
 *
 * Sister: test16-mobile-home-states.spec.ts.
 */

const filterBar = (page: Page) =>
  page.locator("div", { has: page.getByRole("group", { name: "Event categories" }) }).last();

// The active pill is the one that carries the result count.
const activePill = (page: Page) => filterBar(page).getByRole("button", { name: /· \d+$/ });

// ─────────────────────────────────────────────────────────────────────────────
// E2E-02: browse empty state and its recovery chips.
// - Each chip changes date and category in one click.
// - The URL, the selected pill and tab, and the sections on screen must agree,
//   and a reload must show the same view.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("E2E-02 browse empty state", () => {
  // The sections tell the views apart: on a Friday the weekend view starts
  // tomorrow, the week view today, and the today view groups by time of day.
  const CHIPS = [
    {
      chip: "This weekend",
      query: "date=weekend",
      pill: "This Weekend",
      shown: "Tomorrow",
      absent: ["Today", "After Dark"],
    },
    {
      chip: "Today, all categories",
      query: "",
      pill: "Today",
      shown: "After Dark",
      absent: ["Today", "Tomorrow"],
    },
    {
      chip: "This week",
      query: "date=week",
      pill: "This Week",
      shown: "Today",
      absent: ["After Dark"],
    },
  ];

  for (const { chip, query, pill, shown, absent } of CHIPS) {
    test(`"${chip}" chip commits its view`, async ({ page }) => {
      const mock = await mockEvents(page);
      await page.goto(`/?date=tomorrow&category=music&mockDate=${MOCK}`);

      await test.step("empty state with three chips", async () => {
        await expect(page.getByText("Nothing here yet")).toBeVisible();
        for (const name of CHIPS.map((c) => c.chip)) {
          await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
        }
      });

      // The next read has rows, so the view the chip opens is visible.
      await readSettled(page, mock);
      mock.rows = ROWS;
      await page.getByRole("button", { name: chip, exact: true }).click();

      const expectView = async () => {
        await expect(page).toHaveURL(
          (url) =>
            url.search === `?${query ? `${query}&` : ""}mockDate=${encodeURIComponent(MOCK)}`,
        );
        await expect(activePill(page)).toHaveText(new RegExp(`^${pill} · \\d+$`));
        await expect(filterBar(page).getByRole("button", { name: /All$/ })).toHaveAttribute(
          "aria-pressed",
          "true",
        );
        await expect(page.getByRole("region", { name: shown, exact: true })).toBeVisible();
        for (const name of absent) {
          await expect(page.getByRole("region", { name, exact: true })).toHaveCount(0);
        }
        await expect(page.getByText("Nothing here yet")).toHaveCount(0);
      };
      await test.step("URL, pill, tab and sections agree", expectView);
      await test.step("a reload shows the same view", async () => {
        await page.reload();
        await expectView();
      });
    });
  }

  test(`"This week" from a date range drops from/to`, async ({ page }) => {
    const mock = await mockEvents(page);
    await page.goto(`/?from=2026-04-27&to=2026-04-28&category=music&mockDate=${MOCK}`);
    await expect(page.getByText("Nothing here yet")).toBeVisible();
    await readSettled(page, mock);

    mock.rows = ROWS;
    await page.getByRole("button", { name: "This week", exact: true }).click();
    await expect(page).toHaveURL(
      (url) => url.search === `?date=week&mockDate=${encodeURIComponent(MOCK)}`,
    );
    await expect(activePill(page)).toHaveText(/^This Week · \d+$/);
    await expect(page.getByRole("button", { name: "Filter by dates" })).toHaveText(/Pick dates/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-03: a failed read shows the error line, and Retry recovers.
// - The error only replaces an empty list: with cards on screen a failed
//   refetch keeps them. So the page first settles on an empty answer, then a
//   filter change fails.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-03 a failed read shows the error with Retry, which recovers", async ({ page }) => {
  const mock = await mockEvents(page);
  await page.goto(`/?mockDate=${MOCK}`);
  await expect(page.getByText("Nothing here yet")).toBeVisible();
  await readSettled(page, mock);

  mock.offline = true;
  await filterBar(page).getByRole("button", { name: "Tomorrow", exact: true }).click();

  const retry = page.getByRole("button", { name: "Retry" });
  await test.step("error line, contact link and Retry", async () => {
    await expect(page.getByText(/Couldn’t load events/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Tell us" })).toHaveAttribute("href", "/contact");
    await expect(retry).toBeVisible();
  });

  await test.step("Retry renders the cards and clears the error", async () => {
    mock.offline = false;
    mock.rows = ROWS;
    await retry.click();
    await expect(page.getByRole("heading", { level: 3, name: "E2E Saturday walk" })).toBeVisible();
    await expect(page.getByText(/Couldn’t load events/)).toHaveCount(0);
    await expect(retry).toHaveCount(0);
  });
});

// The contact link in the error line keeps the locale: until #352 it was a
// plain <a href="/contact">, so a Chinese visitor landed on the English form.
test("E2E-03 on /zh the error line links to the Chinese contact form", async ({ page }) => {
  const mock = await mockEvents(page);
  await page.goto(`/zh?mockDate=${MOCK}`);
  await expect(page.getByText("这里暂时空空的")).toBeVisible();
  await readSettled(page, mock);

  mock.offline = true;
  await page.getByRole("button", { name: "明天", exact: true }).click();
  await expect(page.getByText(/无法加载活动/)).toBeVisible();
  await expect(page.getByRole("link", { name: "告诉我们" })).toHaveAttribute("href", "/zh/contact");
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-04: the loading overlay while a read is in flight.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-04 loading overlay shows during a slow read, naming the search term", async ({
  page,
}) => {
  const mock = await mockEvents(page, { rows: ROWS });
  await page.goto(`/?mockDate=${MOCK}`);
  await expect(page.getByRole("heading", { level: 3, name: "E2E Friday talk" })).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0);

  mock.delayMs = 1_500;
  await test.step("a filter change", async () => {
    await filterBar(page).getByRole("button", { name: "Tomorrow", exact: true }).click();
    await expect(page.getByRole("status")).toHaveText("Loading events…");
    await expect(page.getByRole("status")).toHaveCount(0);
  });

  await test.step("a search", async () => {
    await page.getByRole("searchbox", { name: "Search events" }).fill("walk");
    await expect(page.getByRole("status")).toHaveText("Searching for “walk”…");
    await expect(page.getByRole("status")).toHaveCount(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-05: search on the home page.
// - `/` focuses the box. The debounced value lands in ?search= and keeps the
//   category.
// - A search with no result shows "No matches", whose two buttons widen the
//   date or clear the search.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-05 search: shortcut, URL, category kept, no-match recovery", async ({ page }) => {
  const mock = await mockEvents(page, { rows: ROWS });
  await page.goto(`/?mockDate=${MOCK}`);
  await expect(page.getByRole("heading", { level: 3, name: "E2E Friday talk" })).toBeVisible();
  const box = page.getByRole("searchbox", { name: "Search events" });
  const param = (name: string) => new URL(page.url()).searchParams.get(name);

  await test.step("/ focuses the search box, typing writes ?search=", async () => {
    await page.keyboard.press("/");
    await expect(box).toBeFocused();
    await page.keyboard.type("walk");
    await expect.poll(() => param("search")).toBe("walk");
  });

  await test.step("a new search keeps the category", async () => {
    await filterBar(page)
      .getByRole("button", { name: /Music & Nightlife/ })
      .click();
    await expect.poll(() => param("category")).toBe("music");
    await box.fill("gig");
    await expect.poll(() => [param("search"), param("category")]).toEqual(["gig", "music"]);
  });

  const term = "zzqx no such event";
  await test.step("no match shows the copy and both buttons", async () => {
    mock.rows = [];
    await box.fill(term);
    await expect(page.getByText(`No matches for “${term}”`)).toBeVisible();
  });

  await test.step("Search all dates widens to the week and keeps the search", async () => {
    await page.getByRole("button", { name: "Search all dates" }).click();
    await expect
      .poll(() => [param("date"), param("search"), param("category")])
      .toEqual(["week", term, "music"]);
    await expect(page.getByText(`No matches for “${term}”`)).toBeVisible();
  });

  // Still on Music for the week, so the gig is the card that returns.
  await test.step("Clear search drops ?search= and the cards return", async () => {
    mock.rows = ROWS;
    // Not the box's own clear button, which has the same accessible name.
    await page
      .getByRole("button", { name: "Clear search" })
      .filter({ hasText: "Clear search" })
      .click();
    await expect.poll(() => param("search")).toBeNull();
    await expect(box).toHaveValue("");
    await expect(
      page.getByRole("region", { name: "Tomorrow", exact: true }).getByRole("heading", {
        name: "E2E Saturday gig",
      }),
    ).toBeVisible();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-11: the headline number is the number of cards on screen.
// - Timed rows are one card each in the time sections. All-day rows are one
//   card each in the exhibition rail, and a row that comes back as two
//   occurrences is still one card and counts once.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("E2E-11 headline count", () => {
  test("hero, active pill and cards agree on today", async ({ page }) => {
    await mockEvents(page, HEADLINE);
    await page.goto(`/?mockDate=${MOCK}`);
    await expect(railCards(page)).toHaveCount(2);
    await expect(timelineCards(page)).toHaveCount(3);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/\D5 events$/);
    await expect(activePill(page)).toHaveText("Today · 5");
  });

  test("hero, range trigger and cards agree on a range", async ({ page }) => {
    await mockEvents(page, HEADLINE);
    await page.goto(`/?from=${DAY}&to=${SAT}&mockDate=${MOCK}`);
    await expect(railCards(page)).toHaveCount(2);
    await expect(timelineCards(page)).toHaveCount(3);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(/\D5 events$/);
    await expect(page.getByRole("button", { name: "Filter by dates" })).toHaveText(/→ .+ · 5\D*$/);
    await expect(activePill(page)).toHaveCount(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-12: Load More on the past archive.
// - The archive pages 200 rows at a time. A full first page shows the button,
//   a short second page removes it.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-12 Load More appends the next page, then goes away", async ({ page }) => {
  // 205 rows, ten a day, newest first as the archive orders them.
  const rows = Array.from({ length: 205 }, (_, i) => {
    const day = new Date(Date.UTC(2026, 3, 23 - Math.floor(i / 10))).toISOString().slice(0, 10);
    return fixtureEvent({
      id: `e2e-past-${i}`,
      title: `E2E past ${i}`,
      start_time: sgt(day, "10:00:00"),
      end_time: sgt(day, "11:00:00"),
    });
  });
  await mockEvents(page, { rows });
  await page.goto(`/?date=past&mockDate=${MOCK}`);
  const cards = page.getByRole("heading", { level: 3, name: /^E2E past / });
  const loadMore = page.getByRole("button", { name: /Show more events/ });

  await expect(cards).toHaveCount(200);
  await expect(loadMore).toBeVisible();
  await loadMore.click();
  await expect(cards).toHaveCount(205);
  await expect(loadMore).toHaveCount(0);
});
