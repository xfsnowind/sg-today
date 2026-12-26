/**
 * The waits the specs share. The no-data gate (`gate.setup.ts`) proves the
 * database returns rows; these wait until the page shows them. They replace
 * `waitForLoadState("networkidle")` (README §8b).
 */
import { expect, type Page } from "@playwright/test";

/**
 * Wait until React has hydrated the page body and applied the URL to it. The
 * server's HTML is on screen well before that: a filter in the URL is not
 * applied yet, and a value typed or selected is lost when the field hydrates.
 *
 * React marks each DOM node while it is still rendering, so the mark alone is
 * too early: a filter picked two frames after it was lost 24 times out of 24.
 * React queues its next slice of work right away, so the browser is idle only
 * once the tree is committed: 24 out of 24 picks held (2026-12-23, dev server,
 * CPU at full speed and slowed 6 times).
 */
export async function hydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const h1 = document.querySelector("h1");
    return !!h1 && Object.keys(h1).some((key) => key.startsWith("__reactFiber$"));
  });
  await page.evaluate(() => new Promise<void>((done) => requestIdleCallback(() => done())));
}

/** `page.goto(path)`, then wait until the page body is on screen and hydrated. */
export async function openPage(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await hydrated(page);
}

/**
 * Run `action` (a `page.goto`, or a filter change) on the home page and wait
 * until the page has rendered the events read it starts.
 *
 * The prerendered HTML holds the server's rows for the real date. `HomeClient`
 * refetches once hydrated, with the URL's filters and `mockDate`, and again on
 * every filter change, rendering `role="status"` until the round lands. The
 * spinner alone is no signal: it is also absent before the round starts. So
 * this waits for the round's first Supabase reply, sent only after the
 * spinner went up, and then for the spinner to clear. An `action` that changes
 * no filter starts no round, and this then times out.
 */
export async function refetched(page: Page, action: () => Promise<unknown>): Promise<void> {
  const reply = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/rest/v1/events"));
  await action();
  await reply;
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // A round can page through several reads, and on a dev server busy
  // recompiling one outlasted the default 5 s (2026-12-22).
  await expect(page.getByRole("status")).toHaveCount(0, { timeout: 15_000 });
}
