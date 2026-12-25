#!/usr/bin/env node
/**
 * Manual check: does GA4 count each page view once?
 *
 * `AnalyticsInit` sends the page view of every client-side navigation. GA4's
 * own "Page changes based on browser history events" would send a second one,
 * and one more for every filter written to the URL (#398). That switch lives in
 * the GA4 admin, so no unit test can see it. Run this after a change there:
 *
 *   node scripts/check-ga4-page-views.mjs <measurement id> [saved gtag.js]
 *
 * It downloads the public container (or reads the saved one) and drives it in
 * an offline browser. Every request of the page is answered here, so GA4
 * receives nothing. Exit code 1 means the counts are wrong, or that the check
 * could not run.
 */
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const [id, saved] = process.argv.slice(2);
if (!id) {
  console.error("usage: node scripts/check-ga4-page-views.mjs <measurement id> [saved gtag.js]");
  process.exit(2);
}

const GTAG_URL = `https://www.googletagmanager.com/gtag/js?id=${id}`;
const SITE = "https://sgtoday.test";
/** Time for the container to notice a change of the URL. */
const STEP_MS = 1500;
/** gtag sends its hits in batches, about five seconds after the event. */
const BATCH_MS = 6500;

async function readContainer() {
  if (saved) return readFileSync(saved, "utf8");
  const res = await fetch(GTAG_URL);
  if (!res.ok) throw new Error(`${GTAG_URL} answered ${res.status}`);
  return res.text();
}

const container = await readContainer();
const html = `<!doctype html><title>SG Today</title>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }
  gtag("consent", "default", { analytics_storage: "granted" });
  gtag("js", new Date());
  gtag("config", ${JSON.stringify(id)});
</script>
<script async src="${GTAG_URL}"></script>`;

/** The URL of each page view that GA4 would have counted. */
const views = [];

function record(request) {
  const url = new URL(request.url());
  if (!url.pathname.endsWith("/g/collect")) return;
  const lines = (request.postData() ?? "").split("\n").filter(Boolean);
  for (const line of lines.length > 0 ? lines : [""]) {
    const hit = new URLSearchParams(line);
    const value = (key) => hit.get(key) ?? url.searchParams.get(key);
    if (value("en") === "page_view") views.push(value("dl"));
  }
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith(`${SITE}/`)) return route.fulfill({ contentType: "text/html", body: html });
    if (url.startsWith("https://www.googletagmanager.com/gtag/js"))
      return route.fulfill({ contentType: "text/javascript", body: container });
    record(route.request());
    // What GA4 answers. gtag sends a hit again when it gets no answer.
    return route.fulfill({ status: 204 });
  });

  /** What Next's router does on a navigation, then what `AnalyticsInit` does. */
  const navigate = (path) =>
    page.evaluate((to) => {
      history.pushState(null, "", to);
      window.gtag("event", "page_view", { page_location: location.href });
    }, path);

  await page.goto(`${SITE}/`);
  await page.waitForTimeout(STEP_MS);
  await navigate("/exhibitions");
  await page.waitForTimeout(STEP_MS);
  await navigate("/zh/exhibitions");
  await page.waitForTimeout(STEP_MS);
  // A filter is written to the URL without a navigation (`lib/url-state.ts`).
  await page.evaluate(() => history.replaceState(null, "", "/zh/exhibitions?from=2026-12-24"));
  await page.waitForTimeout(BATCH_MS);
} finally {
  await browser.close();
}

const expected = [`${SITE}/`, `${SITE}/exhibitions`, `${SITE}/zh/exhibitions`];
console.log(views.map((url) => `page_view ${url}`).join("\n") || "no page_view was sent");
if (JSON.stringify(views) !== JSON.stringify(expected)) {
  const why =
    views.length > expected.length
      ? 'In the GA4 admin open Data streams → Enhanced measurement → Page views → Show advanced settings, and check that "Page changes based on browser history events" is off.'
      : "Is the measurement id right, and is the saved container the one of this id?";
  console.error(`FAIL: expected ${expected.length} page views, got ${views.length}. ${why}`);
  process.exit(1);
}
console.log("OK: one page view per page, none for a filter");
