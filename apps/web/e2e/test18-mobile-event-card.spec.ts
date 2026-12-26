import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { dialogLayer, openWithCard, recordTabs, sharedData, stubShare } from "./fixtures/events";

/**
 * Event card actions on mobile, where share, calendar and report sit in the
 * "More actions" sheet and Save stays on the card. E2E-14, and the mobile half
 * of E2E-15 and E2E-16, of docs/test-plans/e2e-completion-plan.md.
 *
 * Sister: test18-event-card.spec.ts (desktop buttons, the report modal itself,
 * card links).
 */

// ─────────────────────────────────────────────────────────────────────────────
// E2E-14: the "More actions" sheet.
// - Report from the sheet leaves one dialog, the report modal.
// - Cancel and Escape close the sheet and give focus back to its trigger.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-14 More actions sheet: report hand-off, Cancel, Escape", async ({ page, context }) => {
  const tabs = await recordTabs(context);
  const card = await openWithCard(page);
  const trigger = card.getByRole("button", { name: "More actions" });
  const sheet = page.getByRole("dialog", { name: "Event actions" });

  await test.step("Report from the sheet leaves only the report modal", async () => {
    await trigger.tap();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Report event issue" }).tap();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page.getByRole("dialog", { name: "Report an issue" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  await test.step("Cancel closes the sheet, focus back on the trigger", async () => {
    await trigger.tap();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Cancel" }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  await test.step("Escape closes the sheet, focus back on the trigger", async () => {
    await trigger.tap();
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  expect(tabs).toEqual([]);
});

// #410: the sheet covers the screen, and the list behind it used to scroll away
// under it.
test("E2E-14 the page does not scroll behind the open sheet", async ({ page }) => {
  const card = await openWithCard(page);
  // The one-card list is shorter than the screen; make the page scrollable.
  await page.evaluate(() => {
    document.body.style.minHeight = "5000px";
  });
  const sheet = page.getByRole("dialog", { name: "Event actions" });
  const wheel = async () => {
    const before = await page.evaluate(() => window.scrollY);
    await page.mouse.move(195, 200);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(300);
    return (await page.evaluate(() => window.scrollY)) - before;
  };

  await card.getByRole("button", { name: "More actions" }).tap();
  await expect(sheet).toBeVisible();
  expect(await wheel()).toBe(0);

  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  expect(await wheel()).toBeGreaterThan(0);
});

// #290: a sold-out card carries `opacity-70 grayscale-[30%]`, and the sheet and
// the report modal opened from it must still cover the viewport, undimmed.
test("E2E-14 sold-out card: sheet and report modal cover the viewport, not dimmed", async ({
  page,
}) => {
  const card = await openWithCard(page, { is_sold_out: true, is_sold_out_known: true });
  const sheet = page.getByRole("dialog", { name: "Event actions" });
  const report = page.getByRole("dialog", { name: "Report an issue" });
  const fullViewport = { box: { x: 0, y: 0, ...page.viewportSize()! }, dimmedBy: [] };
  await expect(card).toHaveCSS("opacity", "0.7");

  await card.getByRole("button", { name: "More actions" }).tap();
  await expect(sheet).toBeVisible();
  expect(await dialogLayer(sheet)).toEqual(fullViewport);

  await sheet.getByRole("button", { name: "Report event issue" }).tap();
  await expect(report).toBeVisible();
  expect(await dialogLayer(report)).toEqual(fullViewport);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-15 (mobile): calendar and share from the sheet.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-15 sheet: Google Calendar, .ics download, share", async ({ page, context }) => {
  const tabs = await recordTabs(context);
  await stubShare(page);
  const card = await openWithCard(page);
  const sheet = page.getByRole("dialog", { name: "Event actions" });
  const fromSheet = async (name: string) => {
    await card.getByRole("button", { name: "More actions" }).tap();
    await sheet.getByRole("button", { name }).tap();
    await expect(sheet).toHaveCount(0);
  };

  await test.step("Google Calendar opens a tab for the event", async () => {
    const tab = context.waitForEvent("page");
    await fromSheet("Add to Google Calendar");
    const url = new URL((await tab).url());
    expect(url.hostname).toBe("calendar.google.com");
    expect(url.searchParams.get("text")).toBe("E2E card concert");
  });

  await test.step(".ics download carries the event", async () => {
    const download = page.waitForEvent("download");
    await fromSheet("Download .ics file");
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.ics$/);
    const body = await readFile((await file.path()) as string, "utf8");
    expect(body).toContain("BEGIN:VCALENDAR");
    expect(body).toContain("E2E card concert");
  });

  await test.step("Share calls navigator.share with a WhatsApp-tagged link", async () => {
    await fromSheet("Share event");
    const shared = await sharedData(page);
    expect(shared).toHaveLength(1);
    expect(new URL(shared[0].url as string).searchParams.get("utm_source")).toBe("whatsapp_share");
  });

  expect(tabs.filter((u) => new URL(u).hostname === "example.com")).toEqual([]);
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-16 (mobile): Save on the card.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-16 save toggles, counts in the nav, survives a reload (mobile)", async ({
  page,
  context,
}) => {
  const tabs = await recordTabs(context);
  const card = await openWithCard(page);
  const counter = page
    .getByRole("navigation", { name: "Main navigation" })
    .getByTitle(/saved event/);

  await card.getByRole("button", { name: "Save event" }).tap();
  await expect(counter).toHaveAttribute("aria-label", "1 saved event");
  await page.reload();
  await expect(card.getByRole("button", { name: "Remove from saved" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(counter).toHaveAttribute("aria-label", "1 saved event");
  await card.getByRole("button", { name: "Remove from saved" }).tap();
  await expect(counter).toHaveCount(0);
  expect(tabs).toEqual([]);
});
