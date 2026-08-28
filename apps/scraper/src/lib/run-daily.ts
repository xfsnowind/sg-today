// Sequencing for the combined daily run: scrape, then dedup, in one process.
// Split out of `src/index.ts` so tests can import it (index.ts's top level
// initialises Supabase and registers cron).
//
// 2026-08-28: dedup lost its own 04:00 SGT cron slot. That slot gave dedup an
// independent failure domain, but Actions delayed the scrape trigger 7h26m and
// then dropped the dedup trigger entirely — a cron gap cannot order two
// triggers. The failure domain lives here instead: dedup runs even when scrape
// throws, and both errors are reported so the caller can still exit 1.

export interface DailySteps {
  scrape: () => Promise<void>;
  dedup: () => Promise<void>;
}

export interface DailyRunResult {
  scrapeFailed: boolean;
  dedupFailed: boolean;
  /** True when either step failed — the caller turns this into exit 1. */
  failed: boolean;
  scrapeError?: unknown;
  dedupError?: unknown;
}

/** Runs scrape then dedup. Never throws: the caller owns logging and exit code. */
export async function runScrapeThenDedup({ scrape, dedup }: DailySteps): Promise<DailyRunResult> {
  const result: DailyRunResult = { scrapeFailed: false, dedupFailed: false, failed: false };

  try {
    await scrape();
    // The workflow greps `^SCRAPE_OK$` to gate the Pages SSG redeploy. Keyed to
    // the scrape half, not the exit code: `--mode all` also exits 1 on a
    // dedup-only failure, and by then the fresh events are already in the DB.
    console.log("SCRAPE_OK");
  } catch (err) {
    result.scrapeFailed = true;
    result.scrapeError = err;
    console.error("[scheduler] Scrape failed; running dedup anyway:", err);
  }

  try {
    await dedup();
  } catch (err) {
    result.dedupFailed = true;
    result.dedupError = err;
    console.error("[scheduler] Dedup failed:", err);
  }

  result.failed = result.scrapeFailed || result.dedupFailed;
  return result;
}
