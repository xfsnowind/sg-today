/**
 * Cookie notice and the /privacy reset (desktop). Tier-2 cases E2E-33 and
 * E2E-34.
 *
 * Every test starts in a fresh browser context, so the notice shows on the
 * first page load. It lives in the root layout and remembers a dismissal in
 * localStorage; the /privacy "Reset cookie preferences" button forgets it.
 *
 * Sister: test33-mobile-cookie-notice.spec.ts (the notice clears the filters).
 * The reload helper is in helpers/cookie-notice.ts, shared with it.
 */
import { test, expect } from "@playwright/test";
import { cookieNotice, reloadHome } from "./helpers/cookie-notice";

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: the notice (E2E-34).
// - Shown on a first visit, with a link to /privacy.
// - "Got it" dismisses it, and it stays dismissed across a reload.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("cookie notice", () => {
  test("first visit shows it, Got it dismisses it for good", async ({ page }) => {
    await page.goto("/");
    const notice = cookieNotice(page);
    await expect(notice).toBeVisible();
    await expect(notice.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");

    await notice.getByRole("button", { name: "Got it" }).click();
    await expect(notice).toHaveCount(0);

    await reloadHome(page);
    await expect(cookieNotice(page)).toHaveCount(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: resetting the choice on /privacy (E2E-33).
// - The reset confirms in a status line.
// - The notice comes back on the next load.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("/privacy reset cookie preferences", () => {
  test("reset confirms and brings the notice back after a reload", async ({ page }) => {
    await page.goto("/privacy");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy");
    await cookieNotice(page).getByRole("button", { name: "Got it" }).click();
    await expect(cookieNotice(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Reset cookie preferences" }).click();
    await expect(page.getByRole("status")).toContainText("analytics consent set to denied");

    await page.reload();
    await expect(cookieNotice(page)).toBeVisible();
  });
});
