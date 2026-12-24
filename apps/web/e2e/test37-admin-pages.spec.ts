/**
 * Admin panel pages (desktop): the signed-out redirect, a failed login, and a
 * smoke of review, rules, runs, scrapers and logout. Tier-2 cases E2E-40,
 * E2E-41 and E2E-42.
 *
 * No real account and no real backend. Supabase is mocked in the browser by
 * test15's `mockBackend` (helpers/admin.ts), with page-specific fixtures
 * registered after it (a later page.route wins). Every same-origin
 * `/admin/api/*` call is fulfilled here too, so no route handler runs and
 * nothing reaches the service-role client, GitHub or DeepSeek. No DeepSeek or
 * "Run Scraper" button is clicked.
 *
 * Sister: test15-admin-rule-sandbox.spec.ts (the rule sandbox).
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { CORS, SECRET, mockBackend, reply, signIn } from "./helpers/admin";

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: getting in (E2E-40, E2E-41).
// - A signed-out visit is sent to the login form.
// - A rejected login shows GoTrue's message and stays on the form.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("admin sign-in", () => {
  test("signed-out /admin/review redirects to the login form", async ({ page }) => {
    // No session exists, so supabase-js has nothing to send; fail anything
    // that would leave the browser anyway.
    await page.route(/\/(auth|rest)\/v1\//, (route) => route.abort());
    await page.goto("/admin/review");
    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Event Review" })).toHaveCount(0);
  });

  test("a rejected login shows the error and stays on /admin/login", async ({ page }) => {
    await page.route(/\/auth\/v1\//, (route) => {
      if (route.request().method() === "OPTIONS") {
        return route.fulfill({ status: 204, headers: CORS });
      }
      return route.fulfill({
        status: 400,
        headers: CORS,
        json: { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" },
      });
    });
    await page.goto("/admin/login");
    await page.locator('input[type="email"]').fill("admin@e2e.test");
    await page.locator('input[type="password"]').fill("wrong-password");
    await page.getByRole("button", { name: "Sign In" }).click();

    await expect(page.getByText("Invalid login credentials")).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect(page.getByRole("button", { name: "Sign In" })).toBeEnabled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: page smoke behind a mocked session (E2E-42).
// - review: a save answered late leaves the next editor as it is (#672).
// - review: a save that costs sessions asks first, with the focus on the way back (#401).
// - review: a save that fails after its editor was closed is said in view, and
//   an emptied last page shows the one before it (#682).
// - review: rows render, the pager moves the offset.
// - rules: the toggle and Confirm post the row id to rule-mutation; Cancel
//   posts nothing.
// - runs: the day pager moves the page; a 500 shows the alert, not "No runs".
// - scrapers: the schedule table renders. Logout returns to the login form.
// ─────────────────────────────────────────────────────────────────────────────
const REVIEW_TOTAL = 60;

function reviewRows(offset: number, limit: number) {
  const n = Math.max(0, Math.min(limit, REVIEW_TOTAL - offset));
  return Array.from({ length: n }, (_, i) => ({
    id: `review-${offset + i + 1}`,
    title: `Review row ${offset + i + 1}`,
    source: "eventbrite",
    source_url: null,
    raw_date_text: "Sat 3 Jan 2026",
    start_time: "2026-01-03T12:00:00+00:00",
    end_time: null,
    review_status: "needs_review",
    deepseek_response: null,
    is_recurring: false,
  }));
}

const RULES = ["rule_alpha", "rule_beta"].map((name) => ({
  id: `id-${name}`,
  source: "sistic",
  pattern_name: name,
  regex_pattern: "\\d{4}",
  extract_logic: "return {};",
  example_input: "Sat 3 Jan 2026",
  priority: 5,
  is_active: true,
  auto_generated: false,
  created_at: "2026-01-01T00:00:00Z",
}));

function run(id: string, startedAt: string) {
  return {
    id,
    source: id,
    started_at: startedAt,
    finished_at: startedAt,
    status: "success",
    events_found: 3,
    events_created: 1,
    events_updated: 2,
    error_message: null,
    extraction_report: null,
  };
}

const RUN_PAGES = [
  [run("eventbrite", "2026-04-22T19:00:00Z"), run("sistic", "2026-04-22T19:05:00Z")],
  [
    run("nparks", "2026-04-13T19:00:00Z"),
    run("onepa", "2026-04-13T19:02:00Z"),
    run("nlb", "2026-04-13T19:04:00Z"),
  ],
];

interface AdminMock {
  reviewOffsets: number[];
  mutations: { body: unknown; auth: string | undefined }[];
  runPages: number[];
  runsStatus: number;
  unexpected: string[];
}

async function mockAdminPages(page: Page): Promise<AdminMock> {
  const mock: AdminMock = {
    reviewOffsets: [],
    mutations: [],
    runPages: [],
    runsStatus: 200,
    unexpected: [],
  };
  await mockBackend(page);

  await page.route(/\/rest\/v1\/events\?/, (route: Route) => {
    const url = new URL(route.request().url());
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 50);
    if (route.request().method() !== "OPTIONS") mock.reviewOffsets.push(offset);
    const rows = reviewRows(offset, limit);
    return reply(route, rows, {
      "content-range": `${offset}-${offset + rows.length - 1}/${REVIEW_TOTAL}`,
    });
  });
  await page.route(/\/rest\/v1\/date_format_rules\?/, (route) =>
    reply(route, RULES, { "content-range": `0-${RULES.length - 1}/${RULES.length}` }),
  );

  // Catch-all first: any admin API this test did not plan for is recorded
  // and refused, so a stray DeepSeek or trigger call cannot pass unseen.
  await page.route("**/admin/api/**", (route) => {
    mock.unexpected.push(route.request().url());
    return route.fulfill({ status: 500, json: { error: "unexpected in E2E" } });
  });
  await page.route("**/admin/api/rule-mutation", (route) => {
    mock.mutations.push({
      body: route.request().postDataJSON(),
      auth: route.request().headers()["authorization"],
    });
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/admin/api/runs?*", (route) => {
    const p = Number(new URL(route.request().url()).searchParams.get("page") ?? 0);
    mock.runPages.push(p);
    if (mock.runsStatus !== 200) {
      return route.fulfill({ status: mock.runsStatus, json: { error: "boom" } });
    }
    return route.fulfill({
      json: { runs: RUN_PAGES[p] ?? [], totalDays: 10, page: p, pageSize: 7, pageCount: 2 },
    });
  });
  return mock;
}

test.describe("admin pages behind a mocked session", () => {
  // Its own list, because the smoke below counts on 60 rows.
  // jsdom moves no focus, so only a browser shows that typing can go on.
  test("review: a save answered late leaves the next editor as it is", async ({ page }) => {
    const mock = await mockAdminPages(page);
    let rows = reviewRows(0, 3);
    await page.route(/\/rest\/v1\/events\?/, (route) => {
      const id = new URL(route.request().url()).searchParams.get("id")?.replace("eq.", "");
      return reply(route, id ? rows.find((row) => row.id === id) : rows, {
        "content-range": `0-${rows.length - 1}/${rows.length}`,
      });
    });
    let answerSave = () => {};
    const answered = new Promise<void>((resolve) => (answerSave = resolve));
    const saved: unknown[] = [];
    await page.route("**/admin/api/confirm", async (route) => {
      saved.push(route.request().postDataJSON().eventId);
      await answered;
      rows = rows.slice(1);
      return route.fulfill({ json: { ok: true } });
    });
    await signIn(page);
    const row = (n: number) => page.getByText(`Review row ${n}`, { exact: true });

    await row(1).click();
    await page.getByRole("button", { name: "Save Event Only" }).click();
    await expect.poll(() => saved).toEqual(["review-1"]);
    await row(2).click();
    await page.getByLabel("Save rule to rule list").check();
    const ruleName = page.locator("div:has(> label:text-is('Rule Name')) > input");
    await ruleName.pressSequentially("day");

    answerSave();
    await expect(page.getByText("2 total")).toBeVisible();
    await expect(row(1)).toHaveCount(0);
    await expect(ruleName).toBeFocused();
    await page.keyboard.type("-month");
    await expect(ruleName).toHaveValue("day-month");
    expect(mock.unexpected).toEqual([]);
  });

  test("review: a save that costs sessions asks first", async ({ page }) => {
    const mock = await mockAdminPages(page);
    let rows = reviewRows(0, 1).map((row) => ({ ...row, is_recurring: true }));
    await page.route(/\/rest\/v1\/events\?/, (route) => {
      const id = new URL(route.request().url()).searchParams.get("id");
      return reply(route, id ? rows[0] : rows, { "content-range": `0-0/${rows.length}` });
    });
    await page.route(/\/rest\/v1\/event_occurrences\?/, (route) => reply(route, []));
    const saved: { startTime: string; removeSessions?: number }[] = [];
    await page.route("**/admin/api/confirm", (route) => {
      const { startTime, removeSessions } = route.request().postDataJSON();
      saved.push({ startTime, removeSessions });
      if (removeSessions !== 2) {
        const json = { error: "event not updated", sessionsToRemove: 2, sessions: 5 };
        return route.fulfill({ status: 409, json });
      }
      rows = [];
      return route.fulfill({ json: { ok: true } });
    });
    await signIn(page);

    await page.getByText("Review row 1", { exact: true }).click();
    const startDate = page.locator("div:has(> label:text-is('Start Date')) > input");
    await expect(startDate).toHaveValue("2026-01-03");
    await startDate.fill("2026-01-10");
    const save = page.getByRole("button", { name: "Save Event Only" });
    await save.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Remove 2 of 5 sessions?" });
    await expect(dialog).toBeInViewport();
    await expect(dialog.getByRole("button", { name: "Keep editing" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(startDate).toHaveValue("2026-01-10");
    await expect(save).toBeFocused();

    await page.keyboard.press("Enter");
    await dialog.getByRole("button", { name: "Remove and save" }).click();
    await expect(page.getByText("No events to review")).toBeVisible();
    const startTime = "2026-01-10T20:00:00+08:00";
    expect(saved).toEqual([{ startTime }, { startTime }, { startTime, removeSessions: 2 }]);
    expect(mock.unexpected).toEqual([]);
  });

  // jsdom has no viewport, and only the real client turns a 416 into the error
  // the page looks for.
  test("review: a failed save is said in view, and an emptied page shows the one before", async ({
    page,
  }) => {
    const mock = await mockAdminPages(page);
    let rows = reviewRows(0, 51);
    await page.route(/\/rest\/v1\/events\?/, (route) => {
      const query = new URL(route.request().url()).searchParams;
      const id = query.get("id")?.replace("eq.", "");
      const offset = Number(query.get("offset") ?? 0);
      if (offset > rows.length && route.request().method() !== "OPTIONS") {
        return route.fulfill({
          status: 416,
          headers: { ...CORS, "content-range": `*/${rows.length}` },
          json: { code: "PGRST103", message: "Requested range not satisfiable" },
        });
      }
      const window = rows.slice(offset, offset + 50);
      return reply(route, id ? rows.find((row) => row.id === id) : window, {
        "content-range": `${offset}-${offset + window.length - 1}/${rows.length}`,
      });
    });
    let refuseSave = () => {};
    const refused = new Promise<void>((resolve) => (refuseSave = resolve));
    const saved: unknown[] = [];
    await page.route("**/admin/api/confirm", async (route) => {
      saved.push(route.request().postDataJSON().eventId);
      if (saved.length === 1) {
        await refused;
        return route.fulfill({ status: 500, json: { error: "event not updated: timeout" } });
      }
      rows = rows.slice(0, 48);
      return route.fulfill({ json: { ok: true } });
    });
    await signIn(page);
    const row = (n: number) => page.getByText(`Review row ${n}`, { exact: true });
    const save = page.getByRole("button", { name: "Save Event Only" });

    await row(1).click();
    await save.click();
    await expect.poll(() => saved).toEqual(["review-1"]);
    await row(50).click();
    await save.scrollIntoViewIfNeeded();
    refuseSave();
    const notice = page.getByRole("alert").filter({ hasText: "Save failed" });
    await expect(notice).toContainText(
      'Save failed for "Review row 1": event not updated: timeout',
    );
    await expect(notice).toBeInViewport();
    await notice.getByRole("button", { name: "Dismiss" }).click();
    await expect(notice).toHaveCount(0);

    await page.getByRole("button", { name: "Next page" }).first().click();
    await row(51).click();
    await save.click();
    await expect(page.getByText("48 total")).toBeVisible();
    await expect(row(48)).toBeVisible();
    await expect(page.getByText("No events to review")).toHaveCount(0);
    expect(saved).toEqual(["review-1", "review-51"]);
    expect(mock.unexpected).toEqual([]);
  });

  test("review, rules, runs, scrapers, logout", async ({ page }) => {
    test.setTimeout(90_000);
    const mock = await mockAdminPages(page);
    await signIn(page);

    await test.step("review: rows render, Next page moves the offset", async () => {
      await expect(page.getByRole("heading", { name: "Event Review" })).toBeVisible();
      await expect(page.getByText("Review row 1", { exact: true })).toBeVisible();
      await expect(page.getByText("60 total")).toBeVisible();
      const pager = page.getByRole("navigation", { name: "Pagination" }).first();
      await expect(pager).toContainText("Showing 1–50 of 60");

      await pager.getByRole("button", { name: "Next page" }).click();
      await expect(page.getByText("Review row 51", { exact: true })).toBeVisible();
      await expect(pager).toContainText("Showing 51–60 of 60");
      expect(mock.reviewOffsets).toContain(50);
    });

    await test.step("rules: toggle, Cancel, Confirm", async () => {
      await page.goto("/admin/rules");
      const card = (name: string) =>
        page
          .locator("div")
          .filter({ has: page.getByText(name, { exact: true }) })
          .filter({ has: page.getByRole("button", { name: "Delete" }) })
          .last();
      await expect(card("rule_alpha")).toBeVisible();

      await card("rule_alpha").getByRole("button", { name: "Active" }).click();
      await expect(card("rule_alpha").getByRole("button", { name: "Disabled" })).toBeVisible();

      await card("rule_beta").getByRole("button", { name: "Delete" }).click();
      const dialog = page.getByRole("dialog", { name: "Delete this rule?" });
      await expect(dialog).toContainText("rule_beta");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toHaveCount(0);
      expect(mock.mutations).toHaveLength(1);

      await card("rule_beta").getByRole("button", { name: "Delete" }).click();
      await dialog.getByRole("button", { name: "Delete" }).click();
      await expect(page.getByText("rule_beta", { exact: true })).toHaveCount(0);

      expect(mock.mutations.map((m) => m.body)).toEqual([
        { table: "date_format_rules", action: "setActive", id: "id-rule_alpha", active: false },
        { table: "date_format_rules", action: "delete", id: "id-rule_beta" },
      ]);
      for (const m of mock.mutations) expect(m.auth).toBe(`Bearer ${SECRET}`);
    });

    await test.step("runs: the day pager moves the page", async () => {
      await page.goto("/admin/runs");
      await expect(page.getByRole("heading", { name: "Scraper Runs" })).toBeVisible();
      await expect(page.getByText("2 sources")).toBeVisible();
      const pager = page.getByRole("navigation", { name: "Pagination" }).first();
      await expect(pager).toContainText("Showing 1–7 of 10 days");

      await pager.getByRole("button", { name: "Next page" }).click();
      await expect(page.getByText("3 sources")).toBeVisible();
      await expect(pager).toContainText("Showing 8–10 of 10 days");
      expect(mock.runPages).toContain(1);
    });

    await test.step("runs: a 500 shows the load-error alert", async () => {
      mock.runsStatus = 500;
      await page.reload();
      // Next's route announcer is a second, empty role="alert".
      await expect(page.getByRole("alert").filter({ hasText: "Couldn't load runs" })).toHaveText(
        "Couldn't load runs: HTTP 500: boom",
      );
      await expect(page.getByText("No runs found.")).toHaveCount(0);
    });

    await test.step("scrapers: the schedule table lists every source", async () => {
      await page.goto("/admin/scrapers");
      await expect(page.getByRole("heading", { name: "Scraper Schedules" })).toBeVisible();
      const active = page.locator("section", {
        has: page.getByRole("heading", { name: "Scrapers", exact: true }),
      });
      const subtitle = await active.getByText(/^All \d+ sources run together/).textContent();
      const count = Number(/All (\d+) sources/.exec(subtitle ?? "")?.[1]);
      expect(count).toBeGreaterThan(0);
      await expect(active.getByRole("row")).toHaveCount(count + 1);
      await expect(page.getByRole("textbox", { name: "Frequency for eventbrite" })).toBeVisible();
    });

    await test.step("logout returns to the login form", async () => {
      await page.getByRole("button", { name: "Logout" }).click();
      await expect(page).toHaveURL(/\/admin\/login$/);
      await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();
    });

    expect(mock.unexpected).toEqual([]);
  });
});
