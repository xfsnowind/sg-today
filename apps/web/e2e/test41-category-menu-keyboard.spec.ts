/**
 * Home category "More" menu by keyboard (desktop, narrow window). Tier-3 case
 * E2E-47.
 *
 * At 700px the category tabs overflow into "More ▾". The list opens on Enter,
 * its items are reachable with Tab, and Enter on one selects it. The list holds
 * plain filter buttons, so More is a disclosure, not an ARIA menu (#357): it
 * announces no aria-haspopup, names the list with aria-controls, and Escape
 * closes the list and puts focus back on More. The date pills overflow into a
 * More of the same shape at this width, covered by the last case.
 *
 * Sister: test3-filters-search-modal.spec.ts (category clicks and URL sync).
 */
import { test, expect, type Page } from "@playwright/test";

const CATEGORY_IDS: Record<string, string> = {
  "Music & Nightlife": "music",
  "Arts & Culture": "arts",
  "Food & Drink": "food",
  "Sports & Fitness": "sports",
  "Family & Kids": "family",
  Tech: "tech",
  "Workshops & Classes": "workshops",
  Others: "others",
};

test.use({ viewport: { width: 700, height: 800 } });

async function openMoreByKeyboard(page: Page, strip: "categories" | "dates" = "categories") {
  // The button does nothing before hydration. The events read fires from an
  // effect of the render after it.
  const hydrated = page.waitForRequest(/\/rest\/v1\/events\?/);
  await page.goto("/");
  await hydrated;
  const more =
    strip === "categories"
      ? page.getByRole("group", { name: "Event categories" }).getByRole("button", { name: /^More/ })
      : // The date pills' More: the one outside the category group.
        page.locator('button:not([role="group"] button)', { hasText: /^More/ });
  await expect(more).toBeVisible();
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  return more;
}

test.describe("category More menu by keyboard", () => {
  test("Enter opens it, Tab reaches an item, Enter selects it", async ({ page }) => {
    const more = await openMoreByKeyboard(page);

    await page.keyboard.press("Tab");
    const label = (await page.evaluate(() => document.activeElement?.textContent ?? "")).replace(
      /^\P{L}+/u,
      "",
    );
    const id = CATEGORY_IDS[label];
    expect(id, `focused item "${label}" is a category`).toBeDefined();

    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`[?&]category=${id}(&|$)`));
    await expect(
      page.getByRole("group", { name: "Event categories" }).getByRole("button", { pressed: true }),
    ).toContainText(label);
    await expect(more).toHaveAttribute("aria-expanded", "false");
  });

  test("More is a disclosure of the list it controls, not a menu", async ({ page }) => {
    const more = await openMoreByKeyboard(page);
    await expect(more).not.toHaveAttribute("aria-haspopup", /.*/);
    const id = await more.getAttribute("aria-controls");
    expect(id).toBeTruthy();
    const list = page.locator(`[id="${id}"]`);
    await expect(list).toBeVisible();
    await expect(list.getByRole("button").first()).toBeVisible();
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  test("Escape on an item closes the list and returns focus to More", async ({ page }) => {
    const more = await openMoreByKeyboard(page);
    await page.keyboard.press("Tab");
    await expect(more).not.toBeFocused();
    await page.keyboard.press("Escape");
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await expect(more).toBeFocused();
  });

  test("Escape on More closes the list", async ({ page }) => {
    const more = await openMoreByKeyboard(page);
    await page.keyboard.press("Escape");
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await expect(more).toBeFocused();
  });
});

test("date pills More: a disclosure, and Escape on an item returns focus to it", async ({
  page,
}) => {
  const more = await openMoreByKeyboard(page, "dates");
  await expect(more).not.toHaveAttribute("aria-haspopup", /.*/);
  const id = await more.getAttribute("aria-controls");
  await expect(page.locator(`[id="${id}"]`).getByRole("button").first()).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(more).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();
});
