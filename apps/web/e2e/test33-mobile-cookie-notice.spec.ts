/**
 * Cookie notice (mobile): shown on a first visit without covering the home
 * filters, and dismissed for good by "Got it". Tier-2 case E2E-34.
 *
 * Sister: test33-cookie-notice.spec.ts (desktop, and the /privacy reset).
 */
import { test, expect, type Locator } from "@playwright/test";

async function overlaps(a: Locator, b: Locator): Promise<boolean> {
  const [ra, rb] = [await a.boundingBox(), await b.boundingBox()];
  if (!ra || !rb) throw new Error("element has no box");
  return (
    ra.x < rb.x + rb.width &&
    rb.x < ra.x + ra.width &&
    ra.y < rb.y + rb.height &&
    rb.y < ra.y + ra.height
  );
}

test.describe("cookie notice (mobile)", () => {
  test("first visit shows it clear of the filters, Got it dismisses it for good", async ({
    page,
  }) => {
    await page.goto("/");
    const notice = page.getByRole("region", { name: "Cookie notice" });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole("link", { name: "Privacy" })).toBeVisible();

    await test.step("the notice does not cover the filter row", async () => {
      for (const name of ["Date filter", "Category filter"]) {
        const filter = page.getByRole("combobox", { name });
        await expect(filter).toBeVisible();
        expect(await overlaps(notice, filter), name).toBe(false);
      }
    });

    await test.step("Got it dismisses it across a reload", async () => {
      await notice.getByRole("button", { name: "Got it" }).click();
      await expect(notice).toHaveCount(0);
      // The events read fires after hydration, once the notice's mount effect
      // has had its say (see reloadHome in test33-cookie-notice.spec.ts).
      const fetched = page.waitForRequest(/\/rest\/v1\/events\?/);
      await page.reload();
      await fetched;
      await expect(page.getByRole("region", { name: "Cookie notice" })).toHaveCount(0);
    });
  });
});
