/** Between two pages of one site, for a walk of dozens of them one after another. */
const PAGE_PAUSE_MS = 500;

/**
 * Wait before the next page of a long walk, so that it stays well under any rate limit. `pauseMs`
 * is for a site that refused the usual pace. The tests set `SCRAPER_PAGE_PAUSE_MS` to 0.
 */
export async function pauseBetweenPages(pauseMs = PAGE_PAUSE_MS): Promise<void> {
  const ms = Number(process.env.SCRAPER_PAGE_PAUSE_MS ?? pauseMs);
  if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
}
