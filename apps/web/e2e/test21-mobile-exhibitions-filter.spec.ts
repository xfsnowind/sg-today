import { test, expect } from "@playwright/test";
import { openPage } from "./gate";

/**
 * The `/exhibitions` filter `<select>` on mobile. E2E-21 of
 * docs/test-plans/e2e-completion-plan.md.
 *
 * Live data: the select lists only filters that match something today, so the
 * test picks the first one it offers. test4-mobile-exhibitions measures the
 * select's size, this one uses it.
 *
 * Sister: test8-exhibitions.spec.ts (the desktop chips).
 */

const TYPE_SECTIONS =
  /^(Art & Galleries|Theatre & Performances|Gardens, Trails & Outdoors|Wildlife & Nature|Heritage & Culture|Light, Sound & Immersive|Family & Theme Parks|Other Experiences)$/;

test("E2E-21 the filter select writes ?filter=, counts matches, All clears it", async ({
  page,
}) => {
  await openPage(page, "/exhibitions");
  const select = page.getByRole("combobox", { name: "Filter exhibitions" });
  await expect(select).toBeVisible();
  const values = await select
    .locator("option")
    .evaluateAll((options) => options.map((o) => (o as HTMLOptionElement).value));
  const key = values.find((v) => v !== "");
  test.skip(!key, "no exhibition matches any filter today");
  const matching = page.getByText(/^\d+ matching$/);
  const sections = page.getByRole("region", { name: TYPE_SECTIONS });

  await test.step(`select ${key}`, async () => {
    await select.selectOption(key!);
    await expect(page).toHaveURL((url) => url.searchParams.get("filter") === key);
    await expect(matching).toBeVisible();
    await expect(sections.first()).toBeVisible();
  });

  await test.step("select All", async () => {
    await select.selectOption("");
    await expect(page).toHaveURL((url) => !url.searchParams.has("filter"));
    await expect(matching).toHaveCount(0);
    await expect(sections.first()).toBeVisible();
  });
});
