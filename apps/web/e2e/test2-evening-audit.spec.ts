import { test, expect } from "@playwright/test";
import { refetched } from "./gate";

/**
 * Friday evening full-page audit (desktop, Fri 8pm SGT).
 *
 * Mirrors test1-morning-audit but exercises end-of-day states: "Ended"
 * badges on past sections, exhibitions mostly closed (some venues with
 * extended hours stay open), no "Ended" on tomorrow's page.
 *
 * Sister: test1-morning-audit.spec.ts (8am variant).
 */

const MOCK = "2026-04-24T20:00:00"; // Fri 8pm SGT

test.describe("Test 2: Desktop — Friday evening full audit", () => {
  test("evening audit — ended sections, closed exhibitions", async ({ page }) => {
    await refetched(page, () => page.goto(`/?mockDate=${MOCK}`));

    // H1 is SSR'd by HeroSummary; no mockDate-derived suffix.
    await test.step("hero header + weekday pill set", async () => {
      const h1 = page.locator("h1");
      await expect(h1).toContainText("Things to do in Singapore");
      await expect(h1).toContainText("today");
      await expect(h1).toContainText(/\d+ events?/);

      // Friday → "This Week" pill present, "Next Week" absent.
      await expect(page.getByRole("button", { name: "This Week", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: /^Next Week/ })).toHaveCount(0);
    });

    // Rail header shows "{N} ongoing" (open/closed status moved onto
    // individual cards as pills). At 8pm most venues have closed (Esplanade
    // 10pm and GBTB 9pm are exceptions) → at least one "Closed" pill present.
    await test.step("exhibitions evening status", async () => {
      const exhibitionsSection = page.getByRole("region", { name: "Exhibitions and Attractions" });
      await expect(exhibitionsSection.getByText(/\d+ ongoing/)).toBeVisible();
      expect(await page.getByText("Closed", { exact: true }).count()).toBeGreaterThan(0);
    });

    // Switching to /?date=tomorrow at 8pm: tomorrow hasn't started yet,
    // so no "Ended" badges anywhere — on a page whose time sections do list
    // events (the concert and exhibition rails render either way).
    await test.step("Tomorrow page has no Ended badges", async () => {
      await refetched(page, () => page.goto(`/?date=tomorrow&mockDate=${MOCK}`));
      await expect(
        page
          .getByRole("heading", { level: 2, name: /Early Birds|Afternoon Plans|After Dark/ })
          .first(),
      ).toBeVisible();
      await expect(page.getByText("Ended", { exact: true })).toHaveCount(0);
    });

    // Sticky bar still works at 8pm; scroll-to-top appears after sufficient scroll.
    await test.step("sticky filter + scroll-to-top still work in the evening", async () => {
      // Wait for the app's OWN fetch to settle before touching the scroll
      // position, so the page height has stopped moving.
      //
      // Flaked at ~1 full-suite run in 6 (measured 2026-09-05) with the
      // scroll-to-top button stuck at `opacity-0`: the old shape read
      // `window.scrollY` ONCE as a premise and asserted afterwards, so a
      // re-render landing between those two lines could change the document
      // height, clamp the scroll back under the button's threshold, and
      // invalidate the premise the assertion was still trusting. Harmless
      // while the page rendered nothing; a real race once it had rows.
      await refetched(page, () => page.goto(`/?mockDate=${MOCK}`));

      // The filter strip clamps under the nav (56px) once scrolled, and the
      // button shows past 500px. Driven by an absolute scroll so the premise
      // holds while the assertions poll.
      await page.evaluate(() => window.scrollTo(0, 800));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
      const pillBox = await page.getByRole("button", { name: /^Today · / }).boundingBox();
      expect(pillBox).toBeTruthy();
      expect(pillBox!.y).toBeGreaterThanOrEqual(56);
      expect(pillBox!.y).toBeLessThan(100);
      await expect(page.getByRole("button", { name: "Scroll to top" })).toHaveCSS("opacity", "1");
    });
  });
});
