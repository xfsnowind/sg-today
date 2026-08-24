import { describe, it, expect, beforeEach } from "vitest";
import {
  recordFetchFailure,
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/fetch-failure-stats.js";

describe("fetch-failure-stats", () => {
  beforeEach(() => resetFetchFailures());

  it("records an HTTP rejection with its status", () => {
    recordFetchFailure({ source: "heritage-fest", url: "https://x/y", status: 403 });
    const [f] = drainFetchFailures();
    expect(f).toMatchObject({ source: "heritage-fest", status: 403, count: 1 });
  });

  it("aggregates repeats into a count instead of one row per page", () => {
    // heritage-fest paginates 17 pages; 17 identical 403 rows would bury the signal.
    for (let i = 0; i < 17; i++) {
      recordFetchFailure({ source: "heritage-fest", status: 403 });
    }
    const out = drainFetchFailures();
    expect(out).toHaveLength(1);
    expect(out[0].count).toBe(17);
  });

  it("keeps distinct statuses separate", () => {
    recordFetchFailure({ source: "mandai", status: 403 });
    recordFetchFailure({ source: "mandai", status: 429 });
    expect(drainFetchFailures()).toHaveLength(2);
  });

  it("records network errors distinctly from HTTP statuses", () => {
    recordFetchFailure({ source: "sportshub", error: "timeout" });
    const [f] = drainFetchFailures();
    expect(f.error).toBe("timeout");
    expect(f.status).toBeUndefined();
  });

  it("drains so a second scrape in the same process starts clean", () => {
    recordFetchFailure({ source: "a", status: 500 });
    expect(drainFetchFailures()).toHaveLength(1);
    expect(drainFetchFailures()).toHaveLength(0);
  });

  it("keeps a 404 distinguishable from an access block", () => {
    // Real run 2026-08-24: esplanade's sitemap lists a detail page that 404s
    // (Esplanade withdrew the show). That is upstream data rot, NOT our
    // scraper being blocked, and it must not read like heritage's 403.
    recordFetchFailure({ source: "esplanade", url: "https://x/y", status: 404 });
    recordFetchFailure({ source: "heritage-fest", url: "https://z", status: 403 });
    const out = drainFetchFailures();
    expect(out.find((f) => f.status === 404)?.source).toBe("esplanade");
    expect(out.find((f) => f.status === 403)?.source).toBe("heritage-fest");
  });

  it("never throws — telemetry must not fail a scrape", () => {
    expect(() => recordFetchFailure({ source: "x" })).not.toThrow();
  });
});
