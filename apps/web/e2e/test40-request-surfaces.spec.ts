/**
 * Request-only surfaces (desktop): the consent-default cookie the middleware
 * sets from the visitor's country, and the share image, icons and web
 * manifest. Tier-3 cases E2E-45 and E2E-46.
 *
 * No page is opened. The image checks read the PNG header, so a route that
 * answers 200 with the wrong picture size still fails.
 *
 * Sister: test35-machine-endpoints.spec.ts (sitemap, feeds, head links).
 */
import { test, expect, type APIRequestContext } from "@playwright/test";

/** Width and height from a PNG's IHDR chunk. */
function pngSize(body: Buffer): { width: number; height: number } {
  expect(body.subarray(1, 4).toString("ascii"), "PNG signature").toBe("PNG");
  return { width: body.readUInt32BE(16), height: body.readUInt32BE(20) };
}

async function consentCookie(request: APIRequestContext, country?: string) {
  const res = await request.get("/", {
    headers: country ? { "cf-ipcountry": country } : {},
    maxRedirects: 0,
  });
  const cookies = res
    .headersArray()
    .filter((h) => h.name.toLowerCase() === "set-cookie")
    .map((h) => h.value)
    .filter((v) => v.startsWith("sg-consent-default="));
  expect(cookies, `one sg-consent-default cookie for ${country}`).toHaveLength(1);
  return cookies[0];
}

// ─────────────────────────────────────────────────────────────────────────────
// Group 1: consent default by country (E2E-45).
// - EU/EEA/UK/CH visitors start with analytics denied, everyone else granted.
// - The cookie is site-wide and lasts a week.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("consent-default cookie", () => {
  test("SG is granted, DE and GB are denied, no country is granted", async ({ request }) => {
    expect(await consentCookie(request, "SG")).toMatch(/^sg-consent-default=granted;/);
    expect(await consentCookie(request, "DE")).toMatch(/^sg-consent-default=denied;/);
    expect(await consentCookie(request, "GB")).toMatch(/^sg-consent-default=denied;/);
    const none = await consentCookie(request);
    expect(none).toMatch(/^sg-consent-default=granted;/);
    expect(none).toMatch(/Path=\//i);
    expect(none).toMatch(/Max-Age=604800/i);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Group 2: share image, icons, manifest (E2E-46).
// - The picture a page names for a shared link is a PNG of the size it states.
// - The manifest lists its icons, and each one is a PNG of the size it states.
// ─────────────────────────────────────────────────────────────────────────────
test.describe("share image, icons and manifest", () => {
  test("the picture of a shared page is a 1200x630 PNG", async ({ request }) => {
    const html = await (await request.get("/about")).text();
    const og = (name: string) =>
      html.match(new RegExp(`<meta property="og:${name}" content="([^"]*)"`))?.[1];
    expect(og("image")).toMatch(/^https:\/\/sgtoday\.sg\//);
    expect([og("image:width"), og("image:height")]).toEqual(["1200", "630"]);

    // The address is production's. The same path is read from this server.
    const { pathname, search } = new URL(og("image")!);
    const res = await request.get(`${pathname}${search}`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("image/png");
    expect(pngSize(await res.body())).toEqual({ width: 1200, height: 630 });
  });

  test("the manifest lists icons that serve at their stated sizes", async ({ request }) => {
    const res = await request.get("/manifest.webmanifest");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toMatch(/^application\/manifest\+json/);
    const manifest = (await res.json()) as {
      name: string;
      start_url: string;
      icons: { src: string; sizes: string; type: string }[];
    };
    expect(manifest.start_url).toBe("/");
    expect(manifest.icons.map((i) => i.src).sort()).toEqual(
      ["/apple-icon", "/icon", "/icon1", "/icon2"].sort(),
    );

    for (const icon of manifest.icons) {
      await test.step(icon.src, async () => {
        const img = await request.get(icon.src);
        expect(img.status()).toBe(200);
        expect(img.headers()["content-type"]).toBe(icon.type);
        const [width, height] = icon.sizes.split("x").map(Number);
        expect(pngSize(await img.body())).toEqual({ width, height });
      });
    }
  });
});
