import { test, expect } from "@playwright/test";

/**
 * Mobile (375×812) — /exhibitions visit-date bottom sheet.
 *
 * On <640px the popover renders as a `fixed inset-x-0 bottom-0 max-h-[85vh]`
 * sheet portalled to body, with a drag handle pill and a `bg-black/40`
 * backdrop sibling. Filter chips wrap to multiple rows and the strip stays
 * sticky under the nav.
 */

// Returns false when trigger isn't rendered (empty fixture).
async function openVisitPopover(page: import("@playwright/test").Page): Promise<boolean> {
  const trigger = page.getByRole("button", { name: /Filter by visit dates/ });
  if ((await trigger.count()) === 0) return false;
  await trigger.click();
  const dialog = page.locator("[data-date-range-popover]");
  await dialog.waitFor({ state: "visible", timeout: 3000 });
  // The picker-rise entrance animation moves the sheet — wait for it to
  // finish so geometry assertions and taps see the settled position.
  await dialog.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
  );
  return true;
}

test.describe("Test 4 mobile — /exhibitions bottom sheet", () => {
  // Group A: page-level checks (no popover).
  // Sticky strip / chip touch targets / Last chance rail scroll all share
  // the same /exhibitions baseline page.
  test("sticky strip + chip touch targets + Last chance scroll", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const trigger = page.getByRole("button", { name: /Filter by visit dates/ });
    if ((await trigger.count()) === 0) {
      test.skip(true, "No visit-date trigger rendered (probably empty fixture).");
      return;
    }

    // Sticky strip clamps under the nav after scroll.
    // Asserts strip top (not trigger top) — chips wrap, trigger may land lower.
    await test.step("sticky strip clamps under nav after scroll", async () => {
      const strip = page.locator(".sticky.top-14");
      await expect(strip).toBeVisible();
      await page.evaluate(() => window.scrollTo({ top: 800, behavior: "instant" }));
      await page.waitForFunction(() => window.scrollY > 600, undefined, { timeout: 3000 });
      const stripBox = await strip.boundingBox();
      expect(stripBox).not.toBeNull();
      // Nav h-14 = 56px; strip clamps right under it. ≤80 allows render tolerance.
      expect(stripBox!.y).toBeLessThanOrEqual(80);
      await expect(trigger).toBeVisible();
      // Reset for next steps.
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(50);
    });

    // #128: on <640px the chip strip is replaced by a compact <select> pill +
    // VisitDatePicker trigger. Both must meet the 32px touch-target floor.
    // The <select> overlay is opacity-0 so we measure its visible parent.
    await test.step("mobile filter pill + visit-date trigger ≥ 32×32", async () => {
      const strip = page.locator(".sticky.top-14");
      const filterSelect = strip.locator('select[aria-label="Filter exhibitions"]');
      await expect(filterSelect).toHaveCount(1);
      const pillBox = await filterSelect
        .evaluateHandle((el) => el.parentElement as HTMLElement)
        .then((h) => h.evaluate((el) => el.getBoundingClientRect()));
      expect(pillBox.width).toBeGreaterThanOrEqual(32);
      expect(pillBox.height).toBeGreaterThanOrEqual(32);
      const triggerBox = await trigger.boundingBox();
      expect(triggerBox).not.toBeNull();
      expect(triggerBox!.width).toBeGreaterThanOrEqual(32);
      expect(triggerBox!.height).toBeGreaterThanOrEqual(32);
    });

    // Last chance rail scrolls horizontally on touch devices.
    // No-op when fixture content doesn't overflow.
    await test.step("Last chance rail is horizontally scrollable", async () => {
      const rail = page.locator('section[aria-label*="Last chance"]');
      if ((await rail.count()) === 0) return;
      await expect(rail).toBeVisible();
      const result = await rail.evaluate((section) => {
        const scroller = section.querySelector(".overflow-x-auto") as HTMLElement | null;
        if (!scroller) return null;
        const before = scroller.scrollLeft;
        if (scroller.scrollWidth <= scroller.clientWidth + 1) {
          return { skipped: true as const, before, after: before };
        }
        scroller.scrollLeft = 200;
        return { skipped: false as const, before, after: scroller.scrollLeft };
      });
      expect(result).not.toBeNull();
      if (!result!.skipped) expect(result!.after).toBeGreaterThan(result!.before);
    });
  });

  // Group B: read-only popover layout / structure. All 4 sub-checks share one
  // open() — none of them dismiss the dialog or mutate URL.
  test("popover layout, drag handle, backdrop, z-index", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    if (!(await openVisitPopover(page))) {
      test.skip(true, "No visit-date trigger rendered.");
      return;
    }

    const dialog = page.locator("[data-date-range-popover]");

    // Popover layout shape on mobile: bottom-anchored, full-bleed, ≤ 85vh tall.
    await test.step("fixed-bottom sheet metrics", async () => {
      const m = await page.evaluate(() => {
        const el = document.querySelector("[data-date-range-popover]") as HTMLElement | null;
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          bottom: r.bottom,
          width: r.width,
          height: r.height,
          vw: window.innerWidth,
          vh: window.innerHeight,
        };
      });
      expect(m).not.toBeNull();
      expect(Math.abs(m!.bottom - m!.vh)).toBeLessThanOrEqual(2); // bottom: 0
      expect(Math.abs(m!.width - m!.vw)).toBeLessThanOrEqual(2); // inset-x-0
      expect(m!.height).toBeLessThanOrEqual(m!.vh * 0.85 + 2); // max-h-[85vh]
    });

    // The h-1 w-10 pill at the top of the sheet (inside sm:hidden wrapper).
    await test.step("drag-handle pill visible", async () => {
      const handle = page.locator("[data-date-range-popover] .h-1.w-10").first();
      await expect(handle).toBeVisible();
      const box = await handle.boundingBox();
      expect(box).not.toBeNull();
      // h-1 ≈ 4px, w-10 ≈ 40px; bounds catch a misclassed handle.
      expect(box!.height).toBeLessThanOrEqual(8);
      expect(box!.width).toBeGreaterThanOrEqual(30);
      expect(box!.width).toBeLessThanOrEqual(60);
    });

    // The bg-black/40 backdrop is a fixed full-viewport sibling of the dialog.
    await test.step("backdrop is fixed + full-viewport", async () => {
      const info = await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll('div[aria-hidden="true"]'));
        return els
          .filter((el) => /\bbg-black\b/.test((el as HTMLElement).className))
          .map((el) => {
            const r = el.getBoundingClientRect();
            const cs = window.getComputedStyle(el);
            return {
              position: cs.position,
              top: r.top,
              left: r.left,
              width: r.width,
              height: r.height,
              vw: window.innerWidth,
              vh: window.innerHeight,
            };
          });
      });
      expect(info.length).toBeGreaterThan(0);
      const b = info[0];
      expect(b.position).toBe("fixed");
      expect(Math.abs(b.width - b.vw)).toBeLessThanOrEqual(2);
      expect(Math.abs(b.height - b.vh)).toBeLessThanOrEqual(2);
      expect(Math.abs(b.top)).toBeLessThanOrEqual(2);
      expect(Math.abs(b.left)).toBeLessThanOrEqual(2);
    });

    // Sheet sits ABOVE page content. Probe bottom-center pixel and walk up
    // parents — must hit the dialog before any page content.
    await test.step("z-index: dialog covers bottom of viewport", async () => {
      const onTop = await page.evaluate(() => {
        const x = Math.floor(window.innerWidth / 2);
        const y = window.innerHeight - 20;
        let node = document.elementFromPoint(x, y) as Element | null;
        while (node) {
          if (node instanceof HTMLElement && node.hasAttribute("data-date-range-popover"))
            return true;
          node = node.parentElement;
        }
        return false;
      });
      expect(onTop).toBe(true);
    });

    // Sanity check the dialog is still present after all reads.
    await expect(dialog).toBeVisible();
  });

  // Group C: state mutations (URL or dismissal). Each step reloads to clean
  // /exhibitions because they each commit or close the dialog.
  test("backdrop dismiss, preset Apply commits, draft stays local", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const trigger = page.getByRole("button", { name: /Filter by visit dates/ });
    if ((await trigger.count()) === 0) {
      test.skip(true, "No visit-date trigger rendered.");
      return;
    }

    // Tapping backdrop dismisses without committing. URL unchanged.
    await test.step("backdrop tap dismisses (URL clean)", async () => {
      await page.goto("/exhibitions");
      await page.waitForLoadState("networkidle");
      await openVisitPopover(page);
      const dialog = page.locator("[data-date-range-popover]");
      const urlBefore = page.url();
      // (20, 20) is unambiguously inside the backdrop (sheet sits at the bottom).
      await page.mouse.click(20, 20);
      await expect(dialog).toHaveCount(0, { timeout: 3000 });
      expect(page.url()).toBe(urlBefore);
    });

    // Mobile happy path: Today preset → Apply → URL gains range, label updates.
    await test.step("Today + Apply commits to URL", async () => {
      await page.goto("/exhibitions");
      await page.waitForLoadState("networkidle");
      await openVisitPopover(page);
      const dialog = page.locator("[data-date-range-popover]");
      await dialog.getByRole("button", { name: "Today" }).click();
      // force: true — Apply sits at the bottom of a fixed sheet; on mobile
      // Chromium window.innerHeight exceeds the configured viewport height
      // (899 vs 812) so the button renders just below Playwright's actionability
      // boundary even though it is visually reachable on a real device.
      await dialog.getByRole("button", { name: "Apply" }).click({ force: true });
      await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}.*to=\d{4}-\d{2}-\d{2}/);
      await expect(dialog).toHaveCount(0);
      // Trigger label switches from placeholder "📅 Visiting on…" to a date.
      const label = (await trigger.textContent()) ?? "";
      expect(label.replace(/\s+/g, " ").trim()).not.toMatch(/^📅?\s*Visiting on/);
    });

    // Draft pattern: preset writes ONLY to local draft until Apply.
    // URL must stay clean before Apply.
    await test.step("preset draft does not leak to URL until Apply", async () => {
      await page.goto("/exhibitions");
      await page.waitForLoadState("networkidle");
      await openVisitPopover(page);
      const dialog = page.locator("[data-date-range-popover]");
      await dialog.getByRole("button", { name: "Next 7 days" }).click();
      // Pre-Apply: draft is local-only, URL stays clean.
      expect(page.url()).not.toMatch(/[?&](from|to)=/);
      // force: true — same reason as above (Apply below Playwright viewport).
      await dialog.getByRole("button", { name: "Apply" }).click({ force: true });
      await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}.*to=\d{4}-\d{2}-\d{2}/);
    });
  });
});
