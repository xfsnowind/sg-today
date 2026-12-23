import { describe, it, expect, vi } from "vitest";
import { runScrapeThenDedup, startDailyCron } from "../src/lib/run/run-daily.js";

// dedup's separate 04:00 cron slot merged into the scrape job on 2026-08-28.
// The slot had given dedup an independent failure domain, so these tests pin
// BOTH properties the merge has to preserve — ordering AND isolation.

describe("runScrapeThenDedup", () => {
  it("runs dedup after scrape completes", async () => {
    const calls: string[] = [];
    const scrape = vi.fn(async () => {
      calls.push("scrape:start");
      await Promise.resolve();
      calls.push("scrape:end");
    });
    const dedup = vi.fn(async () => {
      calls.push("dedup");
    });

    const result = await runScrapeThenDedup({ scrape, dedup });

    // dedup collapses duplicates ACROSS sources, so every source must be in
    // the DB before it starts.
    expect(calls).toEqual(["scrape:start", "scrape:end", "dedup"]);
    expect(result.scrapeFailed).toBe(false);
  });

  it("still runs dedup when scrape throws", async () => {
    const dedup = vi.fn(async () => {});
    const scrape = vi.fn(async () => {
      throw new Error("resend exploded");
    });

    const result = await runScrapeThenDedup({ scrape, dedup });

    // The whole reason dedup had its own cron slot.
    expect(dedup).toHaveBeenCalledOnce();
    expect(result.scrapeFailed).toBe(true);
    expect(result.scrapeError).toBeInstanceOf(Error);
  });

  it("reports failure when dedup throws, after scrape succeeded", async () => {
    const scrape = vi.fn(async () => {});
    const dedup = vi.fn(async () => {
      throw new Error("dedup exploded");
    });

    const result = await runScrapeThenDedup({ scrape, dedup });

    expect(result.dedupFailed).toBe(true);
    expect(result.dedupError).toBeInstanceOf(Error);
    expect(result.scrapeFailed).toBe(false);
  });

  it("surfaces both failures when scrape and dedup both throw", async () => {
    const scrape = vi.fn(async () => {
      throw new Error("scrape exploded");
    });
    const dedup = vi.fn(async () => {
      throw new Error("dedup exploded");
    });

    const result = await runScrapeThenDedup({ scrape, dedup });

    // Neither failure may mask the other.
    expect(result.scrapeFailed).toBe(true);
    expect(result.dedupFailed).toBe(true);
    expect(result.failed).toBe(true);
  });

  it("does not throw even when both steps fail, so the caller owns exit code", async () => {
    const scrape = vi.fn(async () => {
      throw new Error("boom");
    });
    const dedup = vi.fn(async () => {
      throw new Error("boom");
    });

    // A throw here would skip the caller's own logging/exit handling.
    await expect(runScrapeThenDedup({ scrape, dedup })).resolves.toBeDefined();
  });

  // Until 2026-12-05 scraper.yml grepped a `SCRAPE_OK` line to decide whether
  // to rebuild the site. It now rebuilds after every run (the rebuild is also
  // what rolls "today" over), so nothing reads the marker and it is gone.
  it("prints no SCRAPE_OK marker — the workflow no longer gates on it", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await runScrapeThenDedup({ scrape: async () => {}, dedup: async () => {} });
      expect(log).not.toHaveBeenCalledWith("SCRAPE_OK");
    } finally {
      log.mockRestore();
    }
  });

  // 2026-11-05/06: meetup's (and onepa's) upsert threw, runScrapers caught it
  // per source via Promise.allSettled, and the Scraper job went GREEN. A source
  // that threw must fail the job — but only after dedup has run, because
  // every other source's fresh rows are in the DB and still need deduping.
  it("fails the run when a source failed, but still runs dedup", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const dedup = vi.fn(async () => {});
    try {
      const result = await runScrapeThenDedup({
        scrape: async () => ({ failedSources: ["meetup", "onepa"] }),
        dedup,
      });

      expect(dedup).toHaveBeenCalledOnce();
      expect(result.scrapeFailed).toBe(false);
      expect(result.failedSources).toEqual(["meetup", "onepa"]);
      expect(result.failed).toBe(true);
      expect(err).toHaveBeenCalledWith(expect.stringContaining("meetup, onepa"));
    } finally {
      err.mockRestore();
    }
  });

  it("does not fail the run when the scrape reports no failed sources", async () => {
    const result = await runScrapeThenDedup({
      scrape: async () => ({ failedSources: [] }),
      dedup: async () => {},
    });

    expect(result.failedSources).toEqual([]);
    expect(result.failed).toBe(false);
  });

  it("reports success only when both steps succeed", async () => {
    const result = await runScrapeThenDedup({
      scrape: async () => {},
      dedup: async () => {},
    });

    expect(result.failed).toBe(false);
  });
});

// #90: `--cron` runs once at startup and again at the 03:00 tick. Run state
// lives in module-level stores that each run resets at its own start or end,
// so two runs in one process wipe each other's DeepSeek dedup map and digest
// counters. Starting the process shortly before 03:00 overlapped them.
describe("startDailyCron", () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("does not start a second run when the tick fires while the startup run is still going", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      let finishStartup!: () => void;
      const startup = new Promise<void>((r) => (finishStartup = r));
      const run = vi.fn(() => startup);
      let tick!: () => unknown;

      startDailyCron({ schedule: (fn) => (tick = fn), run });
      expect(run).toHaveBeenCalledOnce();

      void tick();
      await flush();
      expect(run).toHaveBeenCalledOnce();
      // A skipped run is a failure signal, not a quiet day.
      expect(err).toHaveBeenCalled();

      finishStartup();
      await flush();
      void tick();
      await flush();
      expect(run).toHaveBeenCalledTimes(2);
    } finally {
      err.mockRestore();
    }
  });

  // A fetch or Supabase call with no timeout can leave a run pending forever.
  // Skipping every later tick would then stop scraping with no digest, so the
  // next day's tick exits the process instead: a supervisor or a person
  // restarts it, and the restart's startup run sends a digest again.
  it("exits the process when the next day's tick finds a run that never settled", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const exit = vi.spyOn(process, "exit").mockImplementation((() => {}) as () => never);
    try {
      vi.setSystemTime(new Date("2026-12-20T03:00:00+08:00"));
      const run = vi.fn(() => new Promise<void>(() => {}));
      let tick!: () => unknown;
      startDailyCron({ schedule: (fn) => (tick = fn), run });

      vi.setSystemTime(new Date("2026-12-20T04:00:00+08:00"));
      void tick();
      await flush();
      expect(exit).not.toHaveBeenCalled();

      vi.setSystemTime(new Date("2026-12-21T03:00:00+08:00"));
      void tick();
      await flush();
      expect(exit).toHaveBeenCalledWith(1);
      expect(run).toHaveBeenCalledOnce();
      expect(err).toHaveBeenLastCalledWith(expect.stringContaining("hung"));
    } finally {
      exit.mockRestore();
      err.mockRestore();
      vi.useRealTimers();
    }
  });
});
