/**
 * Event cells `/events/{date}/{category}` and `/events/{date}` (desktop):
 * navigation between cells, the crawler surfaces in the server HTML, and the
 * `/zh` cells. Tier-2 cases E2E-28 and E2E-29.
 *
 * Live data behind the no-data gate. The landing-page checks read the active
 * category filter (`aria-pressed`) and the active date pill, which is the only
 * pill carrying the `· N` count suffix. The crawler checks read the raw server
 * response, which is what a crawler gets.
 *
 * Sister: test5-ssg-routes.spec.ts (one load per cell, no navigation).
 */
import { test, expect, type Page } from "@playwright/test";

const OTHER_CATEGORIES = ["arts", "food", "sports", "family", "tech", "workshops", "others"];
const OTHER_DATES = ["tomorrow", "weekend", "week", "next-week"];

/** The date pill that carries the live count suffix, e.g. "Today · 78". */
function activePill(page: Page, label: string) {
  return page.getByRole("button", { name: new RegExp(`^${label} · \\d`) });
}

/**
 * The pressed category filter. Scoped to its bar, the only `group` on the
 * page, because the pills are plain toggle buttons since #412 — and so the
 * query works on /zh, whose bar carries the Chinese label.
 */
function activeCategory(page: Page) {
  return page.getByRole("group").getByRole("button", { pressed: true });
}

/** Paths of every link in a named navigation landmark, `/zh` prefix dropped. */
async function navPaths(page: Page, name: string): Promise<string[]> {
  const hrefs = await page
    .getByRole("navigation", { name })
    .getByRole("link")
    .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  return hrefs.map((h) => h.replace(/^\/zh(?=\/)/, "")).sort();
}

/** JSON-LD blocks in an HTML document, parsed. */
function jsonLd(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map(
    (m) => JSON.parse(m[1]) as Record<string, unknown>,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: moving between cells (E2E-28).
// - Related links name every other category for the date and every other date
//   for the category, and land on a page whose tab and pill match.
// - The Browse all hub and the home nav links reach their pages.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("event cells — navigation", () => {
  test("Related links, Browse all and the home nav links land on the matching page", async ({
    page,
  }) => {
    await page.goto("/events/today/music");
    await expect(activeCategory(page)).toContainText("Music");

    await test.step("Related links point at the sibling cells", async () => {
      const expected = [
        ...OTHER_CATEGORIES.map((c) => `/events/today/${c}`),
        ...OTHER_DATES.map((d) => `/events/${d}/music`),
      ].sort();
      expect(await navPaths(page, "Related events")).toEqual(expected);
    });

    // Same date, other category.
    await test.step("a category link lands on that cell", async () => {
      await page
        .getByRole("navigation", { name: "Related events" })
        .getByRole("link", { name: "Arts & Culture" })
        .click();
      await expect(page).toHaveURL(/\/events\/today\/arts$/);
      await expect(activeCategory(page)).toContainText("Arts");
      await expect(activePill(page, "Today")).toBeVisible();
    });

    // Same category, other date.
    await test.step("a date link lands on that cell", async () => {
      await page
        .getByRole("navigation", { name: "Related events" })
        .getByRole("link", { name: "This Weekend" })
        .click();
      await expect(page).toHaveURL(/\/events\/weekend\/arts$/);
      await expect(activeCategory(page)).toContainText("Arts");
      await expect(activePill(page, "This Weekend")).toBeVisible();
    });

    await test.step("a Browse all link lands on the date page", async () => {
      await page
        .getByRole("navigation", { name: "Browse all" })
        .getByRole("link", { name: "Tomorrow" })
        .click();
      await expect(page).toHaveURL(/\/events\/tomorrow$/);
      await expect(activeCategory(page)).toContainText("All");
      await expect(activePill(page, "Tomorrow")).toBeVisible();
    });

    await test.step("the home nav reaches /exhibitions and /concerts", async () => {
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      await page.goto("/");
      await nav.getByRole("link", { name: "Exhibitions" }).click();
      await expect(page).toHaveURL(/\/exhibitions$/);
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Exhibitions");

      await page.goto("/");
      await nav.getByRole("link", { name: "Concerts" }).click();
      await expect(page).toHaveURL(/\/concerts$/);
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Concerts");
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: what a crawler gets (E2E-28).
// - BreadcrumbList: Home > date > category on a cell, Home > date on a date page.
// - The EventList JSON-LD lists the events it counts.
// - The crawler list is in the server HTML, not added by the client.
// - Read from the raw response: the dev server streams the page body into
//   hidden boundaries that only a script reveals.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("event cells — server HTML for crawlers", () => {
  for (const cell of [
    {
      path: "/events/today/music",
      crumbs: [
        ["Home", "https://sgtoday.sg"],
        ["Today", "https://sgtoday.sg/events/today"],
        ["Music & Nightlife", "https://sgtoday.sg/events/today/music"],
      ],
      crawlerHeading: "Music &amp; Nightlife Events in Singapore Today",
    },
    {
      path: "/events/today",
      crumbs: [
        ["Home", "https://sgtoday.sg"],
        ["Today", "https://sgtoday.sg/events/today"],
      ],
      crawlerHeading: "Singapore Events Today",
    },
  ]) {
    test(`${cell.path}: breadcrumb, event list JSON-LD, crawler list`, async ({ request }) => {
      const res = await request.get(cell.path);
      expect(res.status()).toBe(200);
      const html = await res.text();
      const schemas = jsonLd(html);

      await test.step("BreadcrumbList names each level", async () => {
        const crumbs = schemas.find((s) => s["@type"] === "BreadcrumbList");
        const items = (crumbs?.itemListElement ?? []) as { name: string; item: string }[];
        expect(items.map((i) => [i.name, i.item])).toEqual(cell.crumbs);
      });

      await test.step("the EventList JSON-LD carries events", async () => {
        const collection = schemas.find((s) => s["@type"] === "CollectionPage");
        const list = collection?.mainEntity as
          | { "@type": string; numberOfItems: number; itemListElement: unknown[] }
          | undefined;
        expect(list?.["@type"]).toBe("ItemList");
        expect(list?.itemListElement.length).toBeGreaterThan(0);
        expect(list?.numberOfItems).toBe(list?.itemListElement.length);
      });

      await test.step("the crawler list is server-rendered", async () => {
        const at = html.indexOf(`<h2>${cell.crawlerHeading}</h2>`);
        expect(at, "crawler list heading").toBeGreaterThan(-1);
        const section = html.slice(at, html.indexOf("</section>", at));
        expect(section.split("<article>").length - 1).toBeGreaterThan(0);
      });
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 3: the Chinese cells (E2E-29).
// - Chinese hero, the Food tab selected, the Related links name the same cells.
// - The links keep /zh (#352).
// ─────────────────────────────────────────────────────────────────────────────
test.describe("/zh event cells", () => {
  test("/zh/events/weekend/food: Chinese hero, Food tab, Related links", async ({ page }) => {
    await page.goto("/zh/events/weekend/food");

    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toContainText("本周末");
    await expect(h1).toContainText("美食与饮品");
    await expect(activeCategory(page)).toContainText("美食与饮品");
    await expect(activePill(page, "本周末")).toBeVisible();

    const expected = [
      ...["music", "arts", "sports", "family", "tech", "workshops", "others"].map(
        (c) => `/events/weekend/${c}`,
      ),
      ...["today", "tomorrow", "week", "next-week"].map((d) => `/events/${d}/food`),
    ].sort();
    expect(await navPaths(page, "相关活动")).toEqual(expected);
  });

  // The i18n design (2026-05-06 spec §5.4) says every internal link keeps the
  // locale. Until #352 RelatedLinks and BrowseAllNav dropped it, so a click on
  // a /zh cell landed on the English cell.
  test("/zh/events/weekend/food: cell links keep /zh", async ({ page }) => {
    await page.goto("/zh/events/weekend/food");
    // evaluateAll does not wait: let the page render first, as the test above does.
    await expect(page.getByRole("heading", { level: 1 })).toContainText("美食与饮品");
    for (const name of ["相关活动", "浏览全部"]) {
      const hrefs = await page
        .getByRole("navigation", { name })
        .getByRole("link")
        .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
      expect(hrefs.length).toBeGreaterThan(0);
      for (const href of hrefs) expect(href, name).toMatch(/^\/zh\//);
    }
  });
});
