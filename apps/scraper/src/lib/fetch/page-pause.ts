/** Between two pages of one site, for a walk of dozens of them one after another. */
const PAGE_PAUSE_MS = 500;

/**
 * Wait before the next page of a long walk, so that it stays well under any rate limit. The tests
 * set `SCRAPER_PAGE_PAUSE_MS` to 0.
 */
export async function pauseBetweenPages(): Promise<void> {
  const ms = Number(process.env.SCRAPER_PAGE_PAUSE_MS ?? PAGE_PAUSE_MS);
  if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
}
