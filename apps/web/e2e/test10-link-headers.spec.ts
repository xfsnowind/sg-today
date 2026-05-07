import { test, expect } from "@playwright/test";

/**
 * Link response headers (RFC 8288) for agent discovery.
 *
 * Header-only AI agents (Cloudflare Agent Readiness, MCP-style fetchers,
 * RFC 9727 catalog readers) read response headers without parsing HTML —
 * so we surface the sitemap + llms.txt via Link headers in addition to
 * the <link rel="..."> tags already emitted in <head>.
 */

test.describe("Test 10: Link response headers", () => {
  test("homepage advertises sitemap + llms.txt via Link headers", async ({ request }) => {
    const response = await request.get("/");
    expect(response.status()).toBe(200);

    const linkValues = response
      .headersArray()
      .filter((h) => h.name.toLowerCase() === "link")
      .map((h) => h.value);
    const joined = linkValues.join(", ");

    // RFC 8288 + IANA "sitemap" relation — every crawler/agent recognises this.
    expect(joined).toMatch(/<\/sitemap\.xml>;\s*rel="sitemap"/);

    // llms.txt — agent-friendly markdown summary; "describedby" is the IANA
    // relation for "what this resource is about" (RFC 8288).
    expect(joined).toMatch(/<\/llms\.txt>;\s*rel="describedby";\s*type="text\/markdown"/);
  });
});
