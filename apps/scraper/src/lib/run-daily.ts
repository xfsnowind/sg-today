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
    // 2026-11-05/06: meetup + onepa upserts threw, were caught per source, and
    // the job went green. A failed source fails the run — but dedup still runs
    // over every other source's fresh rows. Only throws count: a
    // KNOWN_EMPTY_SOURCES zero is a success row and never lands here.
    // (The site rebuild no longer depends on this run's outcome: scraper.yml
    // dispatches it after every run, so there is no SCRAPE_OK marker to print.)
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

export interface DailyCron {
  /** Registers `tick` to fire at the daily slot. */
  schedule: (tick: () => Promise<void>) => void;
  /** One daily run. Must not reject: the startup call is fire-and-forget. */
  run: () => Promise<unknown>;
}

// Under the 24h gap between ticks, so the day after a run hangs its tick always
// trips this, while a startup run minutes before a tick is just skipped.
const HUNG_RUN_MS = 23 * 60 * 60 * 1000;

/**
 * `--cron` mode: run at startup, then at every tick, never two at once (#90).
 * Run state lives in module-level stores that each run resets at its own start
 * or end, so two runs in one process corrupt each other's digest and re-bill
 * DeepSeek. node-cron 3 fires a tick whether or not the last one finished.
 *
 * A run still going at the next day's tick is hung (a call with no timeout).
 * Skipping forever would stop scraping with no digest; clearing the lock would
 * start a second run beside one that can still wake up. So the process exits
 * and whoever restarts it gets a fresh startup run.
 */
export function startDailyCron({ schedule, run }: DailyCron): void {
  let runningSince: number | null = null;
  const tick = async () => {
    if (runningSince !== null) {
      const started = new Date(runningSince).toISOString();
      if (Date.now() - runningSince >= HUNG_RUN_MS) {
        console.error(
          `[scheduler] The run started at ${started} is hung; exiting so the scheduler restarts clean`,
        );
        process.exit(1);
        return;
      }
      console.error(`[scheduler] Skipped this run: the run started at ${started} is still going`);
      return;
    }
    runningSince = Date.now();
    try {
      await run();
    } finally {
      runningSince = null;
    }
  };
  schedule(tick);
  void tick();
}
