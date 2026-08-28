import { describe, it, expect, vi } from "vitest";
import { runScrapeThenDedup } from "../src/lib/run-daily.js";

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

  // The workflow greps this marker to gate the SSG redeploy.
  it("prints the SCRAPE_OK marker when the scrape half succeeded", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await runScrapeThenDedup({ scrape: async () => {}, dedup: async () => {} });
      expect(log).toHaveBeenCalledWith("SCRAPE_OK");
    } finally {
      log.mockRestore();
    }
  });

  it("prints SCRAPE_OK even when dedup fails afterwards", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await runScrapeThenDedup({
        scrape: async () => {},
        dedup: async () => {
          throw new Error("dedup exploded");
        },
      });
      expect(log).toHaveBeenCalledWith("SCRAPE_OK");
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
  });

  it("does not print SCRAPE_OK when the scrape itself failed", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await runScrapeThenDedup({
        scrape: async () => {
          throw new Error("scrape exploded");
        },
        dedup: async () => {},
      });
      // The scrape wrote nothing, so there is nothing fresh to publish.
      expect(log).not.toHaveBeenCalledWith("SCRAPE_OK");
    } finally {
      log.mockRestore();
      err.mockRestore();
    }
  });

  it("reports success only when both steps succeed", async () => {
    const result = await runScrapeThenDedup({
      scrape: async () => {},
      dedup: async () => {},
    });

    expect(result.failed).toBe(false);
  });
});
