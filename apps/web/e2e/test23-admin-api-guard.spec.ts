import { test, expect } from "@playwright/test";

/**
 * Every `/admin/api/*` route refuses a request with no bearer token (desktop,
 * requests only). E2E-24 of docs/test-plans/e2e-completion-plan.md.
 *
 * `requireAdmin` rejects an empty token before it calls Supabase, so these
 * requests reach no database, no GitHub and no DeepSeek. Its token and
 * allow-list branches stay at unit level (require-admin.test.ts).
 */

const ROUTES = [
  { method: "POST", path: "/admin/api/ai-fix" },
  { method: "POST", path: "/admin/api/confirm" },
  { method: "POST", path: "/admin/api/rule-mutation" },
  { method: "GET", path: "/admin/api/runs" },
  { method: "POST", path: "/admin/api/session-audit" },
  { method: "POST", path: "/admin/api/trigger" },
] as const;

const NO_TOKEN: Array<{ name: string; headers: Record<string, string> }> = [
  { name: "no Authorization header", headers: {} },
  { name: "an empty bearer token", headers: { Authorization: "bearer " } },
];

test("E2E-24 admin API routes answer 401 with a JSON error and no token", async ({ request }) => {
  for (const { method, path } of ROUTES) {
    for (const { name, headers } of NO_TOKEN) {
      const response = await request.fetch(path, {
        method,
        headers: { "content-type": "application/json", ...headers },
        data: method === "POST" ? {} : undefined,
      });
      expect(response.status(), `${method} ${path}, ${name}`).toBe(401);
      expect(response.headers()["content-type"], `${method} ${path}, ${name}`).toMatch(
        /^application\/json/,
      );
      expect(await response.json(), `${method} ${path}, ${name}`).toEqual({
        error: "unauthorized",
      });
    }
  }
});
