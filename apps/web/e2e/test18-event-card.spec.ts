import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  MOCK,
  dialogLayer,
  fixtureEvent,
  mockEvents,
  openWithCard,
  recordTabs,
  sgt,
  sharedData,
  stubApi,
  stubShare,
} from "./fixtures/events";

/**
 * Event card actions and links (desktop): the report modal, Add to Calendar,
 * Share, Save, and where each card's link points. E2E-13, -15, -16 and -17 of
 * docs/test-plans/e2e-completion-plan.md.
 *
 * The card is one `<a>` and its buttons sit inside it, so every action must
 * stay on the page. Each test records the tabs the browser opens: a followed
 * card link would open the event's page in a new one.
 *
 * Sister: test18-mobile-event-card.spec.ts (the "More actions" sheet).
 */

// ─────────────────────────────────────────────────────────────────────────────
// E2E-13: the report modal.
// - Submit sends the event id and the picked issues, then the success view's
//   Done closes the dialog. Escape closes it. A 500 keeps it open with an error.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-13 report modal: submit, Done, Escape, server error", async ({ page, context }) => {
  const tabs = await recordTabs(context);
  const card = await openWithCard(page);
  const dialog = page.getByRole("dialog", { name: "Report an issue" });
  const open = async () => {
    await card.hover();
    await card.getByRole("button", { name: "Report event issue" }).click();
    await expect(dialog).toBeVisible();
  };

  await test.step("submit sends the event and both issues, Done closes", async () => {
    const sent = await stubApi(page, "/api/report-event", 200);
    await open();
    await expect(dialog).toContainText("E2E card concert");
    await dialog.getByRole("button", { name: "Wrong date" }).click();
    await dialog.getByRole("button", { name: "Wrong venue" }).click();
    await dialog.getByPlaceholder("Correct info or extra details (optional)").fill("Moved to May");
    await dialog.getByRole("button", { name: "Send report" }).click();
    await expect(dialog.getByText("Thanks — we got it.")).toBeVisible();
    expect(JSON.parse(sent[0])).toMatchObject({
      event_id: "e2e-card",
      issues: ["wrong_date", "wrong_venue"],
      details: "Moved to May",
    });
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toHaveCount(0);
  });

  await test.step("Escape closes it", async () => {
    await open();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  // #291: a middle click fires `auxclick`, not `click`, and nothing on the
  // modal stops it. Only the modal sitting outside the card's <a> does.
  await test.step("a middle click on the backdrop or the panel opens no tab", async () => {
    await open();
    await page.mouse.click(20, 400, { button: "middle" });
    await dialog.getByRole("heading", { name: "Report an issue" }).click({ button: "middle" });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(tabs).toEqual([]);
  });

  await test.step("a 500 shows the error and keeps the dialog open", async () => {
    await stubApi(page, "/api/report-event", 500);
    await open();
    await dialog.getByRole("button", { name: "Wrong price" }).click();
    await dialog.getByRole("button", { name: "Send report" }).click();
    await expect(dialog.getByText("Something went wrong. Please try again.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Send report" })).toBeEnabled();
  });

  expect(tabs).toEqual([]);
  await expect(page).toHaveURL((url) => url.pathname === "/");
});

// #290: a sold-out card carries `opacity-70 grayscale-[30%]`, and the modal
// opened from it must still cover the viewport, undimmed.
test("E2E-13 report modal on a sold-out card: covers the viewport, not dimmed", async ({
  page,
}) => {
  const card = await openWithCard(page, { is_sold_out: true, is_sold_out_known: true });
  const flag = card.getByRole("button", { name: "Report event issue" });
  const dialog = page.getByRole("dialog", { name: "Report an issue" });
  const body = page.locator("body");
  await expect(card).toHaveCSS("opacity", "0.7");

  await card.hover();
  await flag.click();
  await expect(dialog).toBeVisible();
  expect(await dialogLayer(dialog)).toEqual({
    box: { x: 0, y: 0, ...page.viewportSize()! },
    dimmedBy: [],
  });
  await expect(body).toHaveCSS("overflow", "hidden");

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(flag).toBeFocused();
  await expect(body).not.toHaveCSS("overflow", "hidden");
});

// The root's handler closes only when the click target is the root itself, but
// the backdrop is a child that covers it, so no click ever is (inferred from
// report-modal.tsx:214-226). Defect, reported with this PR. The fix removes
// `test.fail()`.
test("E2E-13 report modal: a click on the backdrop closes it", async ({ page, context }) => {
  test.fail(true, "a backdrop click lands on the backdrop child, not the root that closes");
  const tabs = await recordTabs(context);
  const card = await openWithCard(page);
  const dialog = page.getByRole("dialog", { name: "Report an issue" });
  await card.hover();
  await card.getByRole("button", { name: "Report event issue" }).click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(20, 400);
  await expect(dialog).toHaveCount(0);
  expect(tabs).toEqual([]);
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-15: Add to Calendar and Share.
// - Google opens a calendar tab for the event. The .ics download carries it.
// - Share hands navigator.share a link tagged for WhatsApp, and without
//   navigator.share opens WhatsApp with the same text.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("E2E-15 calendar and share", () => {
  test("Google Calendar, .ics download and native share", async ({ page, context }) => {
    const tabs = await recordTabs(context);
    await stubShare(page);
    const card = await openWithCard(page);
    const calendar = card.getByRole("button", { name: "Add to Calendar" });

    await test.step("Google Calendar opens a tab for the event", async () => {
      await card.hover();
      await calendar.click();
      const tab = context.waitForEvent("page");
      await page.getByRole("button", { name: "Add to Google Calendar" }).click();
      const url = new URL((await tab).url());
      expect(url.hostname).toBe("calendar.google.com");
      expect(url.searchParams.get("text")).toBe("E2E card concert");
    });

    await test.step(".ics download carries the event", async () => {
      await card.hover();
      await calendar.click();
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download .ics file" }).click();
      const file = await download;
      expect(file.suggestedFilename()).toMatch(/\.ics$/);
      const body = await readFile((await file.path()) as string, "utf8");
      expect(body).toContain("BEGIN:VCALENDAR");
      expect(body).toContain("E2E card concert");
    });

    await test.step("Share calls navigator.share with a WhatsApp-tagged link", async () => {
      await card.hover();
      await card.getByRole("button", { name: "Share event" }).click();
      const shared = await sharedData(page);
      expect(shared).toHaveLength(1);
      expect(shared[0].title).toBe("E2E card concert");
      expect(new URL(shared[0].url as string).searchParams.get("utm_source")).toBe(
        "whatsapp_share",
      );
    });

    expect(tabs.filter((u) => new URL(u).hostname === "example.com")).toEqual([]);
  });

  test("Share without navigator.share opens WhatsApp with the same text", async ({
    page,
    context,
  }) => {
    const tabs = await recordTabs(context);
    await page.addInitScript(() => {
      delete (Navigator.prototype as { share?: unknown }).share;
    });
    const card = await openWithCard(page);
    await card.hover();
    const tab = context.waitForEvent("page");
    await card.getByRole("button", { name: "Share event" }).click();
    const url = new URL((await tab).url());
    expect(url.hostname).toBe("wa.me");
    const text = url.searchParams.get("text") ?? "";
    expect(text.split("\n")[0]).toBe("E2E card concert");
    expect(new URL(text.split("\n")[1]).searchParams.get("utm_source")).toBe("whatsapp_share");
    expect(tabs.filter((u) => new URL(u).hostname === "example.com")).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-16: Save survives a reload and shows in the nav counter.
// ─────────────────────────────────────────────────────────────────────────────
test("E2E-16 save toggles, counts in the nav, survives a reload", async ({ page, context }) => {
  const tabs = await recordTabs(context);
  const card = await openWithCard(page);
  const counter = page
    .getByRole("navigation", { name: "Main navigation" })
    .getByTitle(/saved event/);

  await card.hover();
  await card.getByRole("button", { name: "Save event" }).click();
  await expect(card.getByRole("button", { name: "Remove from saved" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(counter).toHaveAttribute("aria-label", "1 saved event");

  await page.reload();
  await expect(card.getByRole("button", { name: "Remove from saved" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(counter).toHaveAttribute("aria-label", "1 saved event");

  await card.hover();
  await card.getByRole("button", { name: "Remove from saved" }).click();
  await expect(card.getByRole("button", { name: "Save event" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(counter).toHaveCount(0);
  expect(tabs).toEqual([]);
});

// ─────────────────────────────────────────────────────────────────────────────
// E2E-17: where each card links to.
// - EventCard (timeline, /concerts) links only to http(s), tagged with UTM,
//   in a new tab. A `javascript:` URL renders no link at all.
// - ConcertCard (the home rail) and ExhibitionCard link to the raw URL with no
//   scheme check (#69 D10): React swaps a `javascript:` href for a stub that
//   throws. This case pins that as it is.
// - An empty `source_url` does not fall through to `ticket_url` on EventCard
//   (`??`), and does on ConcertCard (`||`). Pinned as it is.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("E2E-17 card links", () => {
  // Music, and in 2099, so the concert rail and /concerts list them too.
  const concert = (id: string, links: { source_url: string | null; ticket_url?: string }) =>
    fixtureEvent({
      id,
      title: `E2E ${id}`,
      category: ["music"],
      start_time: sgt("2099-03-01", "20:00:00"),
      ticket_url: null,
      ...links,
    });
  const ROWS = [
    concert("safe", { source_url: "https://example.com/events/safe" }),
    concert("script", { source_url: "javascript:alert(document.domain)" }),
    concert("ticket", { source_url: null, ticket_url: "https://tickets.example.com/ticket" }),
    concert("blank", { source_url: "", ticket_url: "https://tickets.example.com/blank" }),
  ];
  const GALLERY = fixtureEvent({
    id: "gallery-script",
    title: "E2E gallery-script",
    source: "natgallery",
    start_time: sgt("2026-04-01", "00:00:00"),
    end_time: sgt("2026-06-30", "00:00:00"),
    source_url: "javascript:alert(document.domain)",
  });
  const REACT_STUB = /^javascript:throw new Error\('React has blocked a javascript: URL/;

  const utm = (href: string) => {
    const u = new URL(href);
    return [
      u.origin + u.pathname,
      u.searchParams.get("utm_source"),
      u.searchParams.get("utm_medium"),
    ];
  };

  // EventCard: the same rules on the home timeline and on /concerts.
  const expectEventCards = async (scope: ReturnType<Page["locator"]>) => {
    const link = (id: string) => scope.getByRole("link", { name: new RegExp(`E2E ${id}\\b`) });
    await expect(scope.getByRole("heading", { name: "E2E script" })).toBeVisible();
    expect(utm((await link("safe").getAttribute("href")) as string)).toEqual([
      "https://example.com/events/safe",
      "sgtoday",
      "event_card",
    ]);
    await expect(link("safe")).toHaveAttribute("target", "_blank");
    expect(utm((await link("ticket").getAttribute("href")) as string)).toEqual([
      "https://tickets.example.com/ticket",
      "sgtoday",
      "event_card",
    ]);
    await expect(link("script")).toHaveCount(0);
    await expect(link("blank")).toHaveCount(0);
  };

  test("home: timeline, concert rail and exhibition rail", async ({ page }) => {
    await mockEvents(page, { rows: [...ROWS, GALLERY] });
    await page.goto(`/?mockDate=${MOCK}`);
    const timeline = page.getByRole("region").filter({ hasNot: page.getByRole("list") });
    await expect(timeline.getByRole("heading", { name: "E2E safe" })).toBeVisible();

    await test.step("EventCard on the timeline", () => expectEventCards(timeline));

    // Today's behaviour, kept by SWC-12: these two cards do not gate their
    // links with `httpUrlOrNull`. A change that adds the gate updates both steps.
    await test.step("ConcertCard on the rail: raw URL, React's stub for javascript:", async () => {
      const rail = page.getByRole("list", { name: "Featured concerts" });
      const link = (id: string) => rail.getByRole("link", { name: new RegExp(`E2E ${id}\\b`) });
      await expect(link("safe")).toHaveAttribute("href", "https://example.com/events/safe");
      await expect(link("safe")).toHaveAttribute("target", "_blank");
      await expect(link("script")).toHaveAttribute("href", REACT_STUB);
      await expect(link("ticket")).toHaveAttribute("href", "https://tickets.example.com/ticket");
      await expect(link("blank")).toHaveAttribute("href", "https://tickets.example.com/blank");
    });

    await test.step("ExhibitionCard on the rail: React's stub for javascript:", async () => {
      const rail = page.getByRole("list", { name: "Featured exhibitions" });
      await expect(rail.getByRole("link", { name: /E2E gallery-script/ })).toHaveAttribute(
        "href",
        REACT_STUB,
      );
    });
  });

  test("/concerts: EventCard", async ({ page }) => {
    await mockEvents(page, { rows: ROWS });
    await page.goto("/concerts");
    await expect(page.getByRole("heading", { name: "E2E safe" })).toBeVisible();
    await expectEventCards(page.locator("main"));
  });
});
