/**
 * E2E never sends an image request to the production image proxy.
 *
 * Every event image on the site is an `img.sgtoday.sg` URL (`lib/image-loader.ts`),
 * and that host is a Cloudflare Worker on the Free plan: each request is one
 * Worker invocation against the account's 100k/day, and one logged event
 * against the 0.5 GB/day of Workers Logs. On 2026-12-22 local E2E runs sent
 * ~98k image requests to it in one day, blew the log allowance and pushed the
 * account past 100k Worker requests, the same cap real visitors share.
 *
 * `playwright.config.ts` resolves the host to NOTFOUND for every project, so
 * the browser fails the request before it leaves the machine. Desktop only:
 * the rule lives in the shared `use` block, so one project proves it.
 */
import { expect, test } from "@playwright/test";
import imageLoader from "../lib/image-loader";

test("an image-proxy URL fails in the browser and never reaches the network", async ({ page }) => {
  // The URL the site renders for an event image with no override. A refactor
  // worktree's .env sets NEXT_PUBLIC_IMAGE_PROXY to an address that refuses,
  // and the block on the DEFAULT host must stay proven there too.
  delete process.env.NEXT_PUBLIC_IMAGE_PROXY;
  const src = imageLoader({ src: "https://example.com/e2e.jpg", width: 256, quality: 50 });
  const proxy = new URL(src).origin;
  const fromProxy = (r: { url(): string }) => r.url().startsWith(`${proxy}/`);

  const outcome = Promise.race([
    page
      .waitForEvent("requestfailed", { predicate: fromProxy })
      .then((r) => `failed: ${r.failure()?.errorText}`),
    page.waitForEvent("response", { predicate: fromProxy }).then((r) => `response: ${r.status()}`),
  ]);
  await page.evaluate((url) => {
    const img = new Image();
    img.src = url;
    document.body.append(img);
  }, src);

  expect(await outcome).toBe("failed: net::ERR_NAME_NOT_RESOLVED");
});
