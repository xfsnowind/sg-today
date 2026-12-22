import { test, expect } from "@playwright/test";

/**
 * Markdown twins the middleware serves for `Accept: text/markdown`: the route
 * table and the home page's `?from=`/`?to=` parsing (desktop, requests only).
 * E2E-23 of docs/test-plans/e2e-completion-plan.md.
 *
 * test11 covers `/`, the content pages, `/exhibitions` and one cell. This adds
 * `/concerts`, a date-only cell, the two invalid cells and the range rules:
 * real calendar days only, and an inverted pair is dropped whole.
 */

const MARKDOWN = { Accept: "text/markdown" };

test("E2E-23 /concerts and /events/today have markdown twins", async ({ request }) => {
  const CASES = [
    { path: "/concerts", heading: /^# Concerts & Live Music in Singapore$/m },
    { path: "/events/today", heading: /^# Singapore Events Today$/m },
  ];
  for (const { path, heading } of CASES) {
    const response = await request.get(path, { headers: MARKDOWN });
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"], path).toBe("text/markdown; charset=utf-8");
    expect(await response.text(), path).toMatch(heading);
  }
});

test("E2E-23 invalid cells fall through to the HTML page, not a markdown 404", async ({
  request,
}) => {
  for (const path of ["/events/today/bogus", "/events/bogus"]) {
    const response = await request.get(path, { headers: MARKDOWN });
    expect(response.headers()["content-type"], path).toMatch(/^text\/html/);
    expect(await response.text(), path).not.toContain("doesn't have a markdown view");
  }
});

test("E2E-23 the home twin prints a valid range and drops an invalid one", async ({ request }) => {
  const CASES = [
    { query: "?from=2026-07-11&to=2026-07-12", title: "2026-07-11 → 2026-07-12" },
    { query: "?from=2026-07-12&to=2026-07-11", title: "Today" },
    { query: "?from=2026-13-01", title: "Today" },
  ];
  for (const { query, title } of CASES) {
    const response = await request.get(`/${query}`, { headers: MARKDOWN });
    expect(response.status(), query).toBe(200);
    expect(await response.text(), query).toMatch(
      new RegExp(`^# Things to Do in Singapore — ${title}$`, "m"),
    );
  }
});
