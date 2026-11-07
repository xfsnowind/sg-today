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
  /** May report sources that threw; each one fails the run (see below). */
  scrape: () => Promise<void | { failedSources?: string[] }>;
  dedup: () => Promise<void>;
}

export interface DailyRunResult {
  scrapeFailed: boolean;
  dedupFailed: boolean;
  /** Sources that threw inside an otherwise-completed scrape. */
  failedSources: string[];
  /** True when either step failed or any source did — the caller exits 1. */
  failed: boolean;
  scrapeError?: unknown;
  dedupError?: unknown;
}

/** Runs scrape then dedup. Never throws: the caller owns logging and exit code. */
export async function runScrapeThenDedup({ scrape, dedup }: DailySteps): Promise<DailyRunResult> {
  const result: DailyRunResult = {
    scrapeFailed: false,
    dedupFailed: false,
    failedSources: [],
    failed: false,
  };

  try {
    const outcome = await scrape();
    result.failedSources = outcome?.failedSources ?? [];
    // The workflow greps `^SCRAPE_OK$` to gate the Pages SSG redeploy. Keyed to
    // the scrape half, not the exit code: `--mode all` also exits 1 on a
    // dedup-only failure, and by then the fresh events are already in the DB.
    console.log("SCRAPE_OK");
    // 2026-11-05/06: meetup + onepa upserts threw, were caught per source, and
    // the job went green. A failed source fails the run — but SCRAPE_OK above
    // still prints (every other source's rows are fresh and need publishing)
    // and dedup still runs. Only throws count: a KNOWN_EMPTY_SOURCES zero is a
    // success row and never lands here.
    if (result.failedSources.length > 0) {
      console.error(
        `[scheduler] ${result.failedSources.length} source(s) failed: ${result.failedSources.join(", ")}`,
      );
    }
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

  result.failed = result.scrapeFailed || result.dedupFailed || result.failedSources.length > 0;
  return result;
}
