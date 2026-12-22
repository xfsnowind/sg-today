/**
 * The waits the specs share. The no-data gate (`gate.setup.ts`) proves the
 * database returns rows; these wait until the page shows them. They replace
 * `waitForLoadState("networkidle")` (README §8b).
 */
import { expect, type Page } from "@playwright/test";

/**
 * `page.goto(path)`, then wait until the page body is on screen. `goto`
 * returns at the load event, and on `/`, `/exhibitions` and `/concerts` the
 * body (H1 included) is not in the DOM yet: it renders 150-400 ms later
 * (measured on the dev server, 2026-12-22). A one-shot read right after
 * `goto` (a `count()`, an `isVisible()`) therefore sees an empty page.
 */
export async function openPage(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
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
