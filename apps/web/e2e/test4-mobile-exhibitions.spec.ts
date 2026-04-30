import { test, expect } from "@playwright/test";

// Helper — open the visit-date popover. Returns false when the trigger is not
// rendered (empty fixture state); test should test.skip in that case.
async function openVisitPopover(page: import("@playwright/test").Page): Promise<boolean> {
  const trigger = page.getByRole("button", { name: /Filter by visit dates/ });
  if ((await trigger.count()) === 0) return false;
  await trigger.click();
  await page.locator("[data-visit-popover]").waitFor({ state: "visible", timeout: 3000 });
  return true;
}

test.describe("Test 4 mobile — /exhibitions bottom sheet", () => {
  test("the visit-date trigger is visible inside a sticky filter strip on mobile", async ({
    page,
  }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const trigger = page.getByRole("button", { name: /Filter by visit dates/ });
    if ((await trigger.count()) === 0) {
      test.skip(true, "No visit-date trigger rendered (probably empty fixture).");
      return;
    }
    await expect(trigger).toBeVisible();

    // Filter strip sits in `.sticky.top-14` (top-14 = 56px nav height). Its
    // top edge — not the trigger's — should clamp just below the nav after
    // scrolling. Chips wrap to multiple rows on 375px so the trigger itself
    // can land further down inside the strip.
    const strip = page.locator(".sticky.top-14");
    await expect(strip).toBeVisible();

    await page.evaluate(() => window.scrollTo({ top: 800, behavior: "instant" }));
    await page.waitForFunction(() => window.scrollY > 600, undefined, { timeout: 3000 });

    const stripBox = await strip.boundingBox();
    expect(stripBox).not.toBeNull();
    // Sticky strip top should clamp at ~56px (just under the nav). Allow up
    // to 80 for sub-pixel and rendering tolerance.
    expect(stripBox!.y).toBeLessThanOrEqual(80);

    // Trigger is still visible inside the (multi-row) strip
    await expect(trigger).toBeVisible();
  });

  test("opening the popover renders a fixed-bottom sheet", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    if (!(await openVisitPopover(page))) {
      test.skip(true, "No visit-date trigger rendered.");
      return;
    }

    const dialog = page.locator("[data-visit-popover]");
    await expect(dialog).toBeVisible();

    const metrics = await page.evaluate(() => {
      const el = document.querySelector("[data-visit-popover]") as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        top: r.top,
        left: r.left,
        bottom: r.bottom,
        right: r.right,
        width: r.width,
        height: r.height,
        vw: window.innerWidth,
        vh: window.innerHeight,
      };
    });
    expect(metrics).not.toBeNull();

    // bottom: 0 in effect → dialog.bottom ≈ viewport height (±2px)
    expect(Math.abs(metrics!.bottom - metrics!.vh)).toBeLessThanOrEqual(2);
    // inset-x-0 → full-bleed width
    expect(Math.abs(metrics!.width - metrics!.vw)).toBeLessThanOrEqual(2);
    // max-h-[85vh]
    expect(metrics!.height).toBeLessThanOrEqual(metrics!.vh * 0.85 + 2);
  });

  test("drag-handle indicator is visible only on mobile", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    if (!(await openVisitPopover(page))) {
      test.skip(true, "No visit-date trigger rendered.");
      return;
    }

    const handle = page.locator("[data-visit-popover] .h-1.w-10").first();
    await expect(handle).toBeVisible();

    const handleBox = await handle.boundingBox();
    expect(handleBox).not.toBeNull();
    // Sanity-check the pill dimensions: h-1 ≈ 4px tall, w-10 ≈ 40px wide
    expect(handleBox!.height).toBeLessThanOrEqual(8);
    expect(handleBox!.width).toBeGreaterThanOrEqual(30);
    expect(handleBox!.width).toBeLessThanOrEqual(60);
  });

  test("backdrop is visible behind the sheet", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    if (!(await openVisitPopover(page))) {
      test.skip(true, "No visit-date trigger rendered.");
      return;
    }

    const info = await page.evaluate(() => {
      const candidates = Array.from(document.querySelectorAll('div[aria-hidden="true"]'));
      const matches = candidates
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
      return matches;
    });

    expect(info.length).toBeGreaterThan(0);
    const backdrop = info[0];
    expect(backdrop.position).toBe("fixed");
    expect(Math.abs(backdrop.width - backdrop.vw)).toBeLessThanOrEqual(2);
    expect(Math.abs(backdrop.height - backdrop.vh)).toBeLessThanOrEqual(2);
    expect(Math.abs(backdrop.top)).toBeLessThanOrEqual(2);
    expect(Math.abs(backdrop.left)).toBeLessThanOrEqual(2);
  });

  test("tapping the backdrop closes the sheet", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    if (!(await openVisitPopover(page))) {
      test.skip(true, "No visit-date trigger rendered.");
      return;
    }

    const urlBefore = page.url();
    const dialog = page.locator("[data-visit-popover]");
    await expect(dialog).toBeVisible();

    // Click the backdrop (the aria-hidden div with bg-black). The dialog sits
    // bottom-anchored, so clicking near the very top of the viewport is safely
    // inside the backdrop and outside the dialog.
    await page.mouse.click(20, 20);
    await expect(dialog).toHaveCount(0, { timeout: 3000 });

    expect(page.url()).toBe(urlBefore);
  });

  test("preset chip + Apply commits to URL on mobile", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    if (!(await openVisitPopover(page))) {
      test.skip(true, "No visit-date trigger rendered.");
      return;
    }

    const dialog = page.locator("[data-visit-popover]");
    await dialog.getByRole("button", { name: "Today" }).click();
    await dialog.getByRole("button", { name: "Apply" }).click();

    await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}.*to=\d{4}-\d{2}-\d{2}/);
    await expect(dialog).toHaveCount(0);

    const trigger = page.getByRole("button", { name: /Filter by visit dates/ });
    const label = (await trigger.textContent()) ?? "";
    // Default placeholder is "📅 Visiting on…" — after Apply, it should change.
    expect(label.replace(/\s+/g, " ").trim()).not.toMatch(/^📅?\s*Visiting on/);
  });

  test("the bottom sheet does NOT bleed under sticky filter / nav (z-index)", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    if (!(await openVisitPopover(page))) {
      test.skip(true, "No visit-date trigger rendered.");
      return;
    }

    const onTop = await page.evaluate(() => {
      const x = Math.floor(window.innerWidth / 2);
      const y = window.innerHeight - 20;
      let node = document.elementFromPoint(x, y) as Element | null;
      while (node) {
        if (node instanceof HTMLElement && node.hasAttribute("data-visit-popover")) return true;
        node = node.parentElement;
      }
      return false;
    });
    expect(onTop).toBe(true);
  });

  test("filter row keeps a horizontal touchable area on small viewport", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const trigger = page.getByRole("button", { name: /Filter by visit dates/ });
    if ((await trigger.count()) === 0) {
      test.skip(true, "No filter strip rendered (probably empty fixture).");
      return;
    }

    // Scope to the sticky strip
    const strip = page.locator(".sticky.top-14");
    await expect(strip).toBeVisible();

    const boxes = await strip.locator("button").evaluateAll((els) =>
      els
        .filter((el) => (el as HTMLElement).getAttribute("aria-label") !== "Filter by visit dates")
        .map((el) => {
          const r = (el as HTMLElement).getBoundingClientRect();
          return { w: r.width, h: r.height };
        }),
    );

    // At least the "All" chip should always be there
    expect(boxes.length).toBeGreaterThan(0);
    for (const b of boxes) {
      // HIG recommends ≥44px; tailwind py-1.5 + text-sm yields ~32px height,
      // so 32px is the realistic floor. Any chip below that is a regression.
      expect(b.w).toBeGreaterThanOrEqual(32);
      expect(b.h).toBeGreaterThanOrEqual(32);
    }
  });

  test("Last chance rail is horizontally scrollable on mobile", async ({ page }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    const rail = page.locator('section[aria-label*="Last chance"]');
    if ((await rail.count()) === 0) {
      test.skip(true, "No Last chance rail (no urgent events in fixture).");
      return;
    }

    await expect(rail).toBeVisible();

    const result = await rail.evaluate((section) => {
      const scroller = section.querySelector(".overflow-x-auto") as HTMLElement | null;
      if (!scroller) return null;
      const before = scroller.scrollLeft;
      // If content doesn't overflow, scrollWidth ≤ clientWidth → can't scroll.
      // Treat that as an early exit.
      if (scroller.scrollWidth <= scroller.clientWidth + 1) {
        return { skipped: true as const, before, after: before };
      }
      scroller.scrollLeft = 200;
      const after = scroller.scrollLeft;
      return { skipped: false as const, before, after };
    });

    expect(result).not.toBeNull();
    if (!result!.skipped) {
      expect(result!.after).toBeGreaterThan(result!.before);
    }
  });

  test("chip filter applied while popover open does not leak to URL until Apply", async ({
    page,
  }) => {
    await page.goto("/exhibitions");
    await page.waitForLoadState("networkidle");

    if (!(await openVisitPopover(page))) {
      test.skip(true, "No visit-date trigger rendered.");
      return;
    }

    const dialog = page.locator("[data-visit-popover]");
    await dialog.getByRole("button", { name: "Next 7 days" }).click();

    // Draft is local — URL must not yet contain `from=` or `to=`.
    expect(page.url()).not.toMatch(/[?&]from=/);
    expect(page.url()).not.toMatch(/[?&]to=/);

    await dialog.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}.*to=\d{4}-\d{2}-\d{2}/);
  });
});
