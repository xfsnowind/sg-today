import { test, expect } from "@playwright/test";

/**
 * Markdown for Agents — content negotiation.
 *
 * When a request advertises `Accept: text/markdown`, the middleware rewrites
 * onto /api/md/{path} which serves an agent-friendly markdown twin of the
 * HTML page. HTML stays the default for browsers (no Accept header for
 * markdown) so the visitor experience is unchanged.
 *
 * Cloudflare's "Markdown for Agents" zone setting requires Pro/Business; SG
 * Today is on the free plan, so we implement the negotiation in-app.
 */

test.describe("Test 11: Markdown content negotiation", () => {
  test("homepage returns markdown when Accept: text/markdown is set", async ({ request }) => {
    const response = await request.get("/", {
      headers: { Accept: "text/markdown" },
    });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("text/markdown; charset=utf-8");
    const tokens = Number(response.headers()["x-markdown-tokens"]);
    expect(tokens).toBeGreaterThan(0);
    expect(response.headers()["vary"]?.toLowerCase()).toContain("accept");

    const body = await response.text();
    expect(body).toMatch(/^# /);
    expect(body).toContain("https://sgtoday.sg");
  });

  test("homepage returns HTML when Accept: text/markdown is absent", async ({ request }) => {
    const response = await request.get("/", {
      headers: { Accept: "text/html" },
    });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toMatch(/text\/html/);
    expect(response.headers()["vary"]?.toLowerCase()).toContain("accept");

    const body = await response.text();
    expect(body).toMatch(/^<!DOCTYPE html>/i);
  });

  test("/about, /faq, /contact, /privacy each have a markdown twin", async ({ request }) => {
    const cases = [
      { path: "/about", expect: /^# About SG Today/m },
      { path: "/faq", expect: /^# Frequently asked questions/m },
      { path: "/contact", expect: /^# Contact/m },
      { path: "/privacy", expect: /^# Privacy/m },
    ];

    for (const { path, expect: heading } of cases) {
      const response = await request.get(path, {
        headers: { Accept: "text/markdown" },
      });
      expect(response.status(), `${path} should return 200`).toBe(200);
      expect(response.headers()["content-type"]).toBe("text/markdown; charset=utf-8");
      const body = await response.text();
      expect(body, `${path} body should match heading`).toMatch(heading);
    }
  });

  test("/exhibitions returns markdown listing", async ({ request }) => {
    const response = await request.get("/exhibitions", {
      headers: { Accept: "text/markdown" },
    });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("text/markdown; charset=utf-8");
    const body = await response.text();
    expect(body).toMatch(/^# Exhibitions/m);
  });

  test("/events/today/music returns category-filtered markdown", async ({ request }) => {
    const response = await request.get("/events/today/music", {
      headers: { Accept: "text/markdown" },
    });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("text/markdown; charset=utf-8");
    const body = await response.text();
    expect(body).toMatch(/^# Singapore .*Music/m);
  });

  test("Accept: text/markdown on an unsupported path falls through to HTML", async ({
    request,
  }) => {
    const response = await request.get("/feedback", {
      headers: { Accept: "text/markdown" },
    });
    // /feedback has no markdown twin — middleware should not rewrite, so the
    // HTML page (or its 404) is what the agent sees, not a markdown 404.
    expect(response.headers()["content-type"]).toMatch(/text\/html/);
  });

  test("multi-value Accept header still triggers markdown when text/markdown is listed", async ({
    request,
  }) => {
    const response = await request.get("/", {
      headers: { Accept: "text/markdown, text/html;q=0.9" },
    });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("text/markdown; charset=utf-8");
  });
});
