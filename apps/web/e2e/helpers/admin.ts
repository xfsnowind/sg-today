/**
 * Mocked Supabase backend and form sign-in for the admin E2E specs.
 *
 * Moved out of test15-admin-rule-sandbox.spec.ts unchanged, so the admin page
 * smoke (test37) can reuse them: Playwright refuses to let one spec file import
 * another.
 *
 * Supabase is mocked with page.route and no request reaches the database. The
 * mocked login hands out a session whose access token is SECRET.
 */
import { expect, type Page, type Route } from "@playwright/test";

export const SECRET = "e2e-admin-access-token-74";

export const SAFE_BODY = "var m = text.match(/\\d{4}/); return { year: m[0] };";
// Reads the supabase-js session the way an injected body would.
export const STEAL_BODY =
  "var key = Object.keys(localStorage).filter(function (k) { return /auth-token/.test(k); })[0];" +
  " return { stolen: localStorage.getItem(key) };";

const USER = {
  id: "e2e-admin",
  aud: "authenticated",
  role: "authenticated",
  email: "admin@e2e.test",
  app_metadata: {},
  user_metadata: {},
  created_at: "2026-01-01T00:00:00Z",
};

const EVENT = {
  id: "e2e-74",
  title: "Rule sandbox event",
  source: "sistic",
  source_url: null,
  raw_date_text: "Sat 3 Jan 2026, 8pm",
  start_time: "2026-01-03T12:00:00+00:00",
  end_time: null,
  review_status: "needs_review",
  is_recurring: false,
  deepseek_response: {
    extracted: { start_date: "2026-01-03", start_time: "20:00", end_date: null, end_time: null },
    is_reusable: true,
    confidence: 90,
    rule: { pattern_name: "e2e", regex_pattern: "\\d{4}", extract_function: SAFE_BODY },
  },
};

const RULE = {
  id: "e2e-rule",
  source: "sistic",
  pattern_name: "e2e_steal",
  regex_pattern: "\\d{4}",
  extract_logic: STEAL_BODY,
  example_input: "Sat 3 Jan 2026",
  priority: 5,
  is_active: true,
  auto_generated: true,
  created_at: "2026-01-01T00:00:00Z",
};

export const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "access-control-expose-headers": "content-range",
};

/** Fulfils a cross-origin Supabase request with JSON, answering its CORS preflight. */
export function reply(route: Route, json: unknown, headers: Record<string, string> = {}) {
  if (route.request().method() === "OPTIONS") {
    return route.fulfill({ status: 204, headers: CORS });
  }
  return route.fulfill({ json, headers: { ...CORS, ...headers } });
}

/** Mocks every Supabase call the admin pages make, and records any request to
 *  the exfil host. Later routes take precedence, so the catch-alls go first. */
export async function mockBackend(page: Page): Promise<string[]> {
  const exfil: string[] = [];
  await page.route("https://exfil.test/**", (route) => {
    exfil.push(`${route.request().url()} ${route.request().postData() ?? ""}`);
    return route.fulfill({ status: 204 });
  });
  await page.route(/\/auth\/v1\//, (route) => {
    const url = route.request().url();
    if (url.includes("/token")) {
      return reply(route, {
        access_token: SECRET,
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: "e2e-refresh",
        user: USER,
      });
    }
    return reply(route, USER);
  });
  await page.route(/\/rest\/v1\//, (route) => reply(route, []));
  await page.route(/\/rest\/v1\/events\?/, (route) => {
    const single = (route.request().headers()["accept"] ?? "").includes("vnd.pgrst.object");
    return reply(route, single ? EVENT : [EVENT], { "content-range": "0-0/1" });
  });
  await page.route(/\/rest\/v1\/date_format_rules\?/, (route) =>
    reply(route, [RULE], { "content-range": "0-0/1" }),
  );
  return exfil;
}

export async function signIn(page: Page) {
  await page.goto("/admin/login");
  await page.locator('input[type="email"]').fill("admin@e2e.test");
  await page.locator('input[type="password"]').fill("e2e-password");
  await page.getByRole("button", { name: "Sign In" }).click();
  await page.waitForURL(/\/admin\/review/);
  // The session now sits in localStorage, where an injected body would look.
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).toContain(SECRET);
}
