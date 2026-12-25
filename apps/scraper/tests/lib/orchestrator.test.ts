import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { RuleCount } from "../../src/lib/rules/active-rules.js";
import type { ScraperRunSummary } from "../../src/runner.js";

// Track call ordering across the lifecycle so we can assert
// "clear before scrape" and "flush after scrape" without depending on
// real scraper bodies. Each spy push()es onto callOrder when invoked.
const {
  callOrder,
  clearDedupMock,
  flushAllMock,
  runScraperMock,
  purgePastMock,
  pruneCancelMock,
  stubScrape,
  sendDigestMock,
  getStatsMock,
  resetStatsMock,
  getActiveRuleCountMock,
  trackHistoryMock,
} = vi.hoisted(() => {
  const callOrder: string[] = [];
  return {
    callOrder,
    clearDedupMock: vi.fn(() => {
      callOrder.push("clearScrapeSessionDedup");
    }),
    flushAllMock: vi.fn(async () => {
      callOrder.push("flushAll");
    }),
    runScraperMock: vi.fn(async (name: string): Promise<ScraperRunSummary | void> => {
      callOrder.push(`runScraper:${name}`);
    }),
    purgePastMock: vi.fn(async () => {
      callOrder.push("purgePastEventbriteEvents");
      return { deleted: 0, failures: [] as object[] };
    }),
    pruneCancelMock: vi.fn(async () => {
      callOrder.push("pruneCancelledEventbriteEvents");
      return { checked: 0 as number | null, cancelled: 0, failures: [] as object[] };
    }),
    stubScrape: vi.fn(),
    sendDigestMock: vi.fn(async (_digest: unknown, label?: string) => {
      callOrder.push(`sendScrapeDigest:${label ?? ""}`);
    }),
    getStatsMock: vi.fn(() => {
      callOrder.push("getStats");
      return {
        date_calls_by_source: {},
        category_batches: 0,
        category_events: 0,
        price_calls_by_source: {},
        total_api_calls: 0,
      };
    }),
    resetStatsMock: vi.fn(() => {
      callOrder.push("resetStats");
    }),
    getActiveRuleCountMock: vi.fn(async (): Promise<RuleCount> => {
      callOrder.push("getActiveRuleCount");
      return { total: 42, sources: 7 };
    }),
    // Echoes the drained warnings back, each tagged, so a test can see the
    // digest carries trackHealthHistory's output and not the raw drain.
    trackHistoryMock: vi.fn(
      async (input: {
        fetchFailures: object[];
        structureWarnings: object[];
        ruleFailures?: object[];
        ruleReadFailures?: object[];
        cleanupFailures?: object[];
        skippedCleanupSteps?: string[];
        zeroStreaksReadError?: string;
        failedSources: string[];
      }) => {
        callOrder.push("trackHealthHistory");
        return {
          fetchFailures: input.fetchFailures.map((f) => ({ ...f, history: { days: 2 } })),
          structureWarnings: input.structureWarnings.map((w) => ({ ...w, history: { days: 3 } })),
          ruleFailures: (input.ruleFailures ?? []).map((r) => ({ ...r, history: { days: 4 } })),
          ruleReadFailures: (input.ruleReadFailures ?? []).map((r) => ({
            ...r,
            history: { days: 5 },
          })),
          cleanupFailures: (input.cleanupFailures ?? []).map((f) => ({
            ...f,
            history: { days: 6 },
          })),
          zeroStreaksReadFailure:
            input.zeroStreaksReadError === undefined
              ? undefined
              : { error: input.zeroStreaksReadError, history: { days: 7 } },
          warningHistory: { firstRun: false, cleared: ["x: HTTP 404"] },
        };
      },
    ),
  };
});

vi.mock("../../src/lib/run/scrape-session-dedup.js", () => ({
  clearScrapeSessionDedup: clearDedupMock,
  // dedupedDeepSeekCall is unused by orchestrator but exported by the
  // module; provide a stub so other code paths (e.g. inline-autofix)
  // don't break if they pull in the module via transitive imports.
  dedupedDeepSeekCall: vi.fn(),
}));

vi.mock("../../src/lib/category/category-fix-buffer.js", () => ({
  flushAll: flushAllMock,
  // The orchestrator only calls flushAll; stub the rest of the buffer's
  // surface so transitive imports work.
  enqueueSuspicious: vi.fn(),
  _resetBuffer: vi.fn(),
}));

vi.mock("../../src/runner.js", () => ({
  runScraper: runScraperMock,
}));

vi.mock("../../src/lib/store/cleanup-eventbrite.js", () => ({
  purgePastEventbriteEvents: purgePastMock,
  pruneCancelledEventbriteEvents: pruneCancelMock,
}));

vi.mock("../../src/lib/digest/send.js", () => ({
  sendScrapeDigest: sendDigestMock,
}));

vi.mock("../../src/lib/deepseek/deepseek-stats.js", () => ({
  getStats: getStatsMock,
  resetStats: resetStatsMock,
}));

// #61 — the digest's upcoming-releases read. Mocked like every other
// dependency here rather than mocking `supabase` wholesale: `supabase.ts`
// throws at IMPORT time without service-role env vars, so an unmocked import
// fails the whole suite before any test runs.
vi.mock("../../src/lib/digest/upcoming-releases-query.js", () => ({
  fetchUpcomingReleases: vi.fn().mockResolvedValue([]),
}));
vi.mock("../../src/lib/rules/active-rules.js", () => ({
  getActiveRuleCount: getActiveRuleCountMock,
}));
vi.mock("../../src/lib/health/health-history.js", async (original) => ({
  ...(await original<typeof import("../../src/lib/health/health-history.js")>()),
  trackHealthHistory: trackHistoryMock,
}));
// rule-engine and rule-validator import the service-role client, which throws
// at import without its env. The rule tests below never reach the DB.
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: { from: vi.fn() } }));

// Source modules — the orchestrator imports each `scrapeXxx` function for
// the runScraper(name, fn) call. We don't actually run them (runScraper
// is mocked), so a stub fn per source is enough.
vi.mock("../../src/sources/eventbrite.js", () => ({ scrapeEventbrite: stubScrape }));
vi.mock("../../src/sources/stb.js", () => ({ scrapeVisitSG: stubScrape }));
vi.mock("../../src/sources/meetup.js", () => ({ scrapeMeetup: stubScrape }));
vi.mock("../../src/sources/gardens-by-the-bay.js", () => ({ scrapeGBTB: stubScrape }));
vi.mock("../../src/sources/national-gallery.js", () => ({ scrapeNatGallery: stubScrape }));
vi.mock("../../src/sources/onepa.js", () => ({ scrapeOnePA: stubScrape }));
vi.mock("../../src/sources/sentosa.js", () => ({ scrapeSentosa: stubScrape }));
vi.mock("../../src/sources/nparks.js", () => ({ scrapeNParks: stubScrape }));
vi.mock("../../src/sources/sports-hub.js", () => ({ scrapeSportsHub: stubScrape }));
vi.mock("../../src/sources/esplanade.js", () => ({ scrapeEsplanade: stubScrape }));
vi.mock("../../src/sources/sistic.js", () => ({ scrapeSistic: stubScrape }));
vi.mock("../../src/sources/nlb.js", () => ({ scrapeNLB: stubScrape }));
vi.mock("../../src/sources/mandai.js", () => ({ scrapeMandai: stubScrape }));
vi.mock("../../src/sources/activesg.js", () => ({ scrapeActiveSG: stubScrape }));
vi.mock("../../src/sources/luma.js", () => ({ scrapeLuma: stubScrape }));

import { runScrapers, ALL_SOURCES } from "../../src/lib/run/orchestrator.js";
import { getScraperSchedules } from "../../src/lib/run/scraper-schedule.js";
import { classifyHealth, type ScrapeHealth } from "../../src/lib/digest/health-summary.js";
import { structureWarningSignal } from "../../src/lib/health/health-history.js";
import {
  recordFetchFailure,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  recordStructureWarning,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { MAX_RULE_READS } from "../../src/lib/rules/learned-rules.js";
import { clearRuleCache, tryRules } from "../../src/lib/rules/rule-engine.js";
import { extractDateTime } from "../../src/lib/dates/date-handler.js";
import { tryPricePatterns, clearPricePatternCache } from "../../src/lib/price/price-runner.js";
import {
  clearCategoryKeywordCache,
  loadCategoryKeywords,
} from "../../src/lib/category/category-keyword-cache.js";
import { supabase } from "../../src/lib/store/supabase.js";
import { validateRuleBeforePersist } from "../../src/lib/rules/rule-validator.js";
import type { DateFormatRule } from "@sg-today/types";

/**
 * ES2022-compatible `findLastIndex`. The scraper's tsconfig targets ES2022
 * (with `include: ["src"]` excluding tests from `tsc`), and `findLastIndex`
 * is ES2023. Avoid the lib-bump or future-proof footgun by walking the
 * array in reverse.
 */
function lastIndexWhere<T>(arr: readonly T[], pred: (el: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (pred(arr[i])) return i;
  }
  return -1;
}

beforeEach(() => {
  callOrder.length = 0;
  clearDedupMock.mockClear();
  flushAllMock.mockClear();
  runScraperMock.mockClear();
  purgePastMock.mockClear();
  pruneCancelMock.mockClear();
  sendDigestMock.mockClear();
  getStatsMock.mockClear();
  resetStatsMock.mockClear();
  getActiveRuleCountMock.mockClear();
  trackHistoryMock.mockClear();
  resetFetchFailures();
  resetStructureWarnings();
});

// 2026-08-15: `runFastScrapers` + `runSlowScrapers` merged into one
// `runScrapers`. The split's only live justification had been a cadence
// difference (fast ran twice daily) that was already gone, so the two
// functions had become byte-for-byte the same lifecycle over two disjoint
// source lists — and the names had inverted against reality (the 4-source
// "fast" group measured 5-7 min vs the 13-source "slow" group's 2-3.5 min).
describe("runScrapers", () => {
  it("calls clearScrapeSessionDedup BEFORE any source scraper runs (R7 closure)", async () => {
    await runScrapers();

    // Find first scraper invocation index in the call order.
    const clearIdx = callOrder.indexOf("clearScrapeSessionDedup");
    const firstScrapeIdx = callOrder.findIndex((s) => s.startsWith("runScraper:"));

    expect(clearIdx).toBeGreaterThanOrEqual(0);
    expect(firstScrapeIdx).toBeGreaterThanOrEqual(0);
    expect(clearIdx).toBeLessThan(firstScrapeIdx);
  });

  it("calls flushAll AFTER all source scrapers complete (category buffer drain)", async () => {
    await runScrapers();

    const lastScrapeIdx = lastIndexWhere(callOrder, (s) => s.startsWith("runScraper:"));
    const flushIdx = callOrder.indexOf("flushAll");

    expect(lastScrapeIdx).toBeGreaterThanOrEqual(0);
    expect(flushIdx).toBeGreaterThanOrEqual(0);
    expect(flushIdx).toBeGreaterThan(lastScrapeIdx);
  });

  it("runs all 15 sources — the former fast and slow lists, in one pass", async () => {
    await runScrapers();

    const scraperNames = callOrder
      .filter((s) => s.startsWith("runScraper:"))
      .map((s) => s.replace("runScraper:", ""));

    expect(scraperNames.sort()).toEqual(
      [
        // formerly "fast"
        "eventbrite",
        "sistic",
        "onepa",
        "luma",
        // formerly "slow"
        "visitsg",
        "gbtb",
        "natgallery",
        "sentosa",
        "nparks",
        "sportshub",
        "esplanade",
        "nlb",
        "mandai",
        "activesg",
        "meetup",
      ].sort(),
    );
  });

  it("exports ALL_SOURCES matching what it actually runs (single inventory)", async () => {
    await runScrapers();

    const scraperNames = callOrder
      .filter((s) => s.startsWith("runScraper:"))
      .map((s) => s.replace("runScraper:", ""));

    expect(ALL_SOURCES.map((s) => s.source).sort()).toEqual(scraperNames.sort());
    // The site's number of sources is counted from the schedule (#884).
    const scheduled = getScraperSchedules().filter((s) => s.group !== "disabled");
    expect(scheduled.map((s) => s.source).sort()).toEqual(scraperNames);
  });

  // The exit code is decided in run-daily, which can only see what
  // runScrapers returns — so the failed sources must come back out, not just
  // go into the digest.
  it("returns the sources that failed, and still lists them in the digest", async () => {
    runScraperMock.mockImplementation(async (name: string) => {
      callOrder.push(`runScraper:${name}`);
      return name === "meetup"
        ? { source: name, status: "failed", found: 0 }
        : { source: name, status: "success", found: name === "activesg" ? 0 : 5 };
    });

    const result = await runScrapers();

    expect(result.failedSources).toEqual(["meetup"]);
    const [digest] = sendDigestMock.mock.calls[0] as [
      { health: { failedSources: string[]; expectedEmptySources: string[] } },
    ];
    expect(digest.health.failedSources).toEqual(["meetup"]);
    // A KNOWN_EMPTY zero is still reported as expected-empty, never as a failure.
    expect(digest.health.expectedEmptySources).toContain("activesg");
    expect(result.failedSources).not.toContain("activesg");

    runScraperMock.mockImplementation(async (name: string) => {
      callOrder.push(`runScraper:${name}`);
    });
  });

  // 2026-12-08: the digest's warning lines carry how long they have run and
  // what changed since the last run. The history is only as good as its input:
  // it must see THIS run's drained warnings and failed sources, and the digest
  // must carry its annotated output.
  it("passes the drained warnings and failed sources through the warning history", async () => {
    runScraperMock.mockImplementation(async (name: string) => {
      callOrder.push(`runScraper:${name}`);
      if (name === "esplanade") {
        recordFetchFailure({ source: "esplanade", url: "https://e/a", status: 404 });
      }
      if (name === "luma") {
        recordStructureWarning({
          source: "luma",
          selector: "s",
          detail: "d",
          truncation: "upstream",
        });
      }
      return name === "meetup"
        ? { source: name, status: "failed", found: 0 }
        : { source: name, status: "success", found: 5 };
    });

    await runScrapers();

    expect(trackHistoryMock).toHaveBeenCalledOnce();
    const [input] = trackHistoryMock.mock.calls[0];
    expect(input.failedSources).toEqual(["meetup"]);
    expect(input.fetchFailures).toMatchObject([{ source: "esplanade", status: 404 }]);
    expect(input.structureWarnings).toMatchObject([{ source: "luma", truncation: "upstream" }]);
    // Read and saved before the email goes out, so a failure reaches it.
    expect(callOrder.indexOf("trackHealthHistory")).toBeLessThan(
      lastIndexWhere(callOrder, (c) => c.startsWith("sendScrapeDigest")),
    );
    const [digest] = sendDigestMock.mock.calls[0] as [
      {
        health: {
          fetchFailures: { history?: unknown }[];
          structureWarnings: { history?: unknown }[];
          warningHistory: unknown;
        };
      },
    ];
    expect(digest.health.fetchFailures[0].history).toEqual({ days: 2 });
    expect(digest.health.structureWarnings[0].history).toEqual({ days: 3 });
    expect(digest.health.warningHistory).toEqual({ firstRun: false, cleared: ["x: HTTP 404"] });

    runScraperMock.mockImplementation(async (name: string) => {
      callOrder.push(`runScraper:${name}`);
    });
  });

  // SRUN-12 (#156): `scraper_runs` is what the dry-day counts are read from.
  it("names the sources whose run was not recorded on one Watch line, which does not escalate", async () => {
    const healthAfter = async (sources: string[]) => {
      runScraperMock.mockImplementation(async (name: string) => ({
        source: name,
        status: "success",
        found: name === "activesg" ? 0 : 5,
        ...(sources.includes(name) && { notRecorded: "update failed: permission denied" }),
      }));
      await runScrapers();
      const [digest] = sendDigestMock.mock.lastCall as unknown as [{ health: ScrapeHealth }];
      // The database of this file answers no read, which has a line of its own.
      return { ...digest.health, zeroStreaksReadFailure: undefined };
    };

    try {
      const report = classifyHealth(await healthAfter(["nlb", "mandai"]))!;
      expect(report.watch.map((item) => item.line)).toEqual([
        "scraper_runs: the end of this run was not recorded for some sources, so the count of " +
          "their days with 0 events leaves it out, and /admin/runs does not show how it went: " +
          "nlb, mandai (update failed: permission denied). 3 days running.",
      ]);
      expect(report).toMatchObject({ act: [], escalated: false, headline: null });

      // The next day other sources can be hit: the same warning, or it would read NEW again.
      const warning = async (sources: string[]) =>
        structureWarningSignal((await healthAfter(sources)).structureWarnings![0]);
      expect(await warning(["luma"])).toEqual(await warning(["nlb", "mandai"]));

      expect((await healthAfter([])).structureWarnings).toEqual([]);
    } finally {
      runScraperMock.mockImplementation(async (name: string) => {
        callOrder.push(`runScraper:${name}`);
      });
    }
  });

  it("clips the error of a run that was not recorded: a gateway answers with a whole page", async () => {
    runScraperMock.mockImplementationOnce(async (name: string) => ({
      source: name,
      status: "success",
      found: 5,
      notRecorded: `insert failed: ${"<p>".repeat(1000)}`,
    }));

    await runScrapers();

    const [input] = trackHistoryMock.mock.lastCall!;
    const [{ sample }] = input.structureWarnings as { sample: string }[];
    expect(sample).toMatch(/^eventbrite \(insert failed: <p>/);
    expect(sample.length).toBeLessThan(400);
  });

  it("flushes the buffer even if an individual scraper fails (Promise.allSettled)", async () => {
    runScraperMock.mockImplementationOnce(async () => {
      callOrder.push("runScraper:eventbrite-FAILED");
      throw new Error("scraper crashed");
    });
    runScraperMock.mockImplementation(async (name: string) => {
      callOrder.push(`runScraper:${name}`);
    });

    await runScrapers();

    expect(callOrder).toContain("flushAll");
    expect(flushAllMock).toHaveBeenCalledTimes(1);
  });

  // Eventbrite ToS §3.1 requires purging past-event data on each refresh. That
  // ran only in the fast group; with one group it must still run exactly once
  // per scrape, and BEFORE the digest so its counts land in the email.
  it("runs the Eventbrite ToS cleanup once, after scraping and before the digest", async () => {
    await runScrapers();

    expect(purgePastMock).toHaveBeenCalledTimes(1);
    expect(pruneCancelMock).toHaveBeenCalledTimes(1);

    const lastScrapeIdx = lastIndexWhere(callOrder, (s) => s.startsWith("runScraper:"));
    const purgeIdx = callOrder.indexOf("purgePastEventbriteEvents");
    const digestIdx = callOrder.findIndex((s) => s.startsWith("sendScrapeDigest:"));

    expect(purgeIdx).toBeGreaterThan(lastScrapeIdx);
    expect(digestIdx).toBeGreaterThan(purgeIdx);
  });

  // #116: the comment above said the counts reach the email; nothing carried
  // them there, and a failed delete or cancel write only reached the log.
  it("carries the Eventbrite cleanup counts and its database failures into the digest", async () => {
    const purgeFailure = { step: "purge", error: "statement timeout", count: 1 };
    const cancelFailure = { step: "cancel", error: "permission denied", count: 2 };
    purgePastMock.mockResolvedValueOnce({ deleted: null, failures: [purgeFailure] } as never);
    pruneCancelMock.mockResolvedValueOnce({
      checked: 40,
      cancelled: 3,
      failures: [cancelFailure],
    } as never);

    await runScrapers();

    expect(trackHistoryMock.mock.calls[0][0].cleanupFailures).toEqual([
      purgeFailure,
      cancelFailure,
    ]);
    const [digest] = sendDigestMock.mock.calls[0] as [{ health: { eventbriteCleanup?: unknown } }];
    expect(digest.health.eventbriteCleanup).toEqual({
      deleted: null,
      checked: 40,
      cancelled: 3,
      failures: [
        { ...purgeFailure, history: { days: 6 } },
        { ...cancelFailure, history: { days: 6 } },
      ],
    });
  });

  // PR #223 review: a sweep that saw no 404 (or could not read its rows) made
  // no cancel write, so it learned nothing about yesterday's cancel failure.
  it("marks the cancel step skipped only when the sweep attempted no cancel", async () => {
    pruneCancelMock.mockResolvedValueOnce({
      checked: null,
      cancelled: 0,
      failures: [{ step: "sweep-read", error: "statement timeout", count: 1 }],
    } as never);
    await runScrapers();
    expect(trackHistoryMock.mock.calls[0][0].skippedCleanupSteps).toEqual(["cancel"]);
    // Not 0: the digest would say that the sweep checked 0 rows.
    const [digest] = sendDigestMock.mock.calls[0] as [
      { health: { eventbriteCleanup?: { checked: number | null } } },
    ];
    expect(digest.health.eventbriteCleanup?.checked).toBeNull();

    pruneCancelMock.mockResolvedValueOnce({ checked: 40, cancelled: 3, failures: [] } as never);
    await runScrapers();
    expect(trackHistoryMock.mock.calls[1][0].skippedCleanupSteps).toEqual([]);

    pruneCancelMock.mockResolvedValueOnce({
      checked: 40,
      cancelled: 0,
      failures: [{ step: "cancel", error: "permission denied", count: 1 }],
    } as never);
    await runScrapers();
    expect(trackHistoryMock.mock.calls[2][0].skippedCleanupSteps).toEqual([]);
  });

  // Swallowed, the job would end green on a day without the ToS purge.
  it.each([
    ["purge", purgePastMock],
    ["sweep", pruneCancelMock],
  ])("fails the run when the %s throws", async (_step, cleanup) => {
    cleanup.mockRejectedValueOnce(new Error("no database client"));

    await expect(runScrapers()).rejects.toThrow("no database client");
  });

  it("purges, then sweeps, then drains the category buffer", async () => {
    await runScrapers();

    const steps = ["purgePastEventbriteEvents", "pruneCancelledEventbriteEvents", "flushAll"];
    expect(callOrder.filter((step) => steps.includes(step))).toEqual(steps);
  });

  it("logs how many rows the sweep cancelled, and nothing when it cancelled none", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const cleanupLines = () =>
      log.mock.calls.map(([line]) => line).filter((line) => /eventbrite-cleanup/.test(line));
    try {
      await runScrapers();
      expect(cleanupLines()).toEqual([]);

      pruneCancelMock.mockResolvedValueOnce({ checked: 40, cancelled: 3, failures: [] });
      await runScrapers();
      expect(cleanupLines()).toEqual(["[eventbrite-cleanup] Cancelled 3/40 stale URLs"]);
    } finally {
      log.mockRestore();
    }
  });

  it("sends ONE scrape digest labelled 'Scrape' and resets DeepSeek stats AFTER flushAll", async () => {
    await runScrapers();

    expect(sendDigestMock).toHaveBeenCalledTimes(1);
    const [, label] = sendDigestMock.mock.calls[0];
    expect(label).toBe("Scrape");

    const flushIdx = callOrder.indexOf("flushAll");
    const digestIdx = callOrder.indexOf("sendScrapeDigest:Scrape");
    const resetIdx = callOrder.indexOf("resetStats");

    expect(flushIdx).toBeGreaterThanOrEqual(0);
    expect(digestIdx).toBeGreaterThan(flushIdx);
    expect(resetIdx).toBeGreaterThan(digestIdx);
  });
});

describe("buildScrapeDigest — autofix-buffer drain", () => {
  beforeEach(async () => {
    callOrder.length = 0;
    sendDigestMock.mockClear();
    const { resetAutoFixBuffer } = await import("../../src/lib/autofix/autofix-buffer.js");
    resetAutoFixBuffer();
  });

  it("digest carries the buffer's autoResolved / category / price items + totalProcessed", async () => {
    const {
      recordDateAutoResolved,
      recordCategoryFix,
      recordPriceFix,
      recordTotalProcessed,
      getAutoFixSnapshot,
    } = await import("../../src/lib/autofix/autofix-buffer.js");

    // Simulate inline-autofix work happening during the scrape — runScraper
    // is mocked so it doesn't push totalProcessed itself; push directly.
    recordTotalProcessed(155);
    recordDateAutoResolved({
      title: "Series A",
      source: "sistic",
      time: "2026-05-04T20:00:00+08:00",
      ruleSaved: true,
    });
    recordCategoryFix({
      title: "Comedy Show",
      source: "eventbrite",
      oldCategory: ["others"],
      newCategory: ["arts"],
      ruleSaved: true,
    });
    recordPriceFix({
      title: "Tickets from S$25",
      source: "visitsg",
      oldPrice: { min: null, max: null, isFree: false },
      newPrice: { min: 25, max: 25, currency: "SGD" },
      ruleSaved: true,
    });

    await runScrapers();

    expect(sendDigestMock).toHaveBeenCalledTimes(1);
    const [digest] = sendDigestMock.mock.calls[0] as [
      {
        totalProcessed: number;
        date: { autoResolved: unknown[]; rulesSaved: number };
        category: { fixed: unknown[]; rulesSaved: number };
        price: { fixed: unknown[]; rulesSaved: number };
      },
    ];
    expect(digest.totalProcessed).toBe(155);
    expect(digest.date.autoResolved).toHaveLength(1);
    expect(digest.date.rulesSaved).toBe(1);
    expect(digest.category.fixed).toHaveLength(1);
    expect(digest.category.rulesSaved).toBe(1);
    expect(digest.price.fixed).toHaveLength(1);
    expect(digest.price.rulesSaved).toBe(1);

    // Buffer must be drained for the next group.
    const after = getAutoFixSnapshot();
    expect(after.totalProcessed).toBe(0);
    expect(after.date.autoResolved).toEqual([]);
    expect(after.category.fixed).toEqual([]);
    expect(after.price.fixed).toEqual([]);
  });

  it("collects per-item ruleSaveError from buffered date / category / price items into digest.ruleSaveFailures", async () => {
    const { recordDateAutoResolved, recordCategoryFix, recordPriceFix } =
      await import("../../src/lib/autofix/autofix-buffer.js");

    recordDateAutoResolved({
      title: "Quirky Date Show",
      source: "sistic",
      time: "2026-05-04T20:00:00+08:00",
      ruleSaved: false,
      ruleSaveError: "duplicate key value violates unique constraint",
    });
    recordCategoryFix({
      title: "Mystery Genre Event",
      source: "eventbrite",
      oldCategory: ["others"],
      newCategory: ["arts"],
      ruleSaved: false,
      ruleSaveError: "category_keywords table missing",
    });
    recordPriceFix({
      title: "Strange Price Tag",
      source: "visitsg",
      oldPrice: { min: null, max: null, isFree: false },
      newPrice: { min: 25, max: 25, currency: "SGD" },
      ruleSaved: false,
      ruleSaveError: "price_patterns insert failed",
    });

    await runScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [
      { ruleSaveFailures: Array<{ source: string; field: string; errorMessage: string }> },
    ];
    expect(digest.ruleSaveFailures).toHaveLength(3);

    const dateFailure = digest.ruleSaveFailures.find((f) => f.field === "date");
    expect(dateFailure).toMatchObject({
      source: "sistic",
      field: "date",
      errorMessage: "duplicate key value violates unique constraint",
    });

    const categoryFailure = digest.ruleSaveFailures.find((f) => f.field === "category");
    expect(categoryFailure).toMatchObject({
      source: "eventbrite",
      field: "category",
      errorMessage: "category_keywords table missing",
    });

    const priceFailure = digest.ruleSaveFailures.find((f) => f.field === "price");
    expect(priceFailure).toMatchObject({
      source: "visitsg",
      field: "price",
      errorMessage: "price_patterns insert failed",
    });
  });

  it("digest.ruleSaveFailures is empty when buffered items only carry successful ruleSaved=true", async () => {
    const { recordDateAutoResolved } = await import("../../src/lib/autofix/autofix-buffer.js");
    recordDateAutoResolved({
      title: "Healthy Run",
      source: "sistic",
      time: "2026-05-04T20:00:00+08:00",
      ruleSaved: true,
    });

    await runScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [{ ruleSaveFailures: unknown[] }];
    expect(digest.ruleSaveFailures).toEqual([]);
  });

  it("populates digest.date.activeRuleCount + activeSourceCount from getActiveRuleCount() (issue #8 P2.3+P2.4 regression metric)", async () => {
    const { recordDateAutoResolved } = await import("../../src/lib/autofix/autofix-buffer.js");
    recordDateAutoResolved({
      title: "Anything",
      source: "sistic",
      time: "2026-05-04T20:00:00+08:00",
      ruleSaved: true,
    });

    await runScrapers();

    expect(getActiveRuleCountMock).toHaveBeenCalledTimes(1);
    const [digest] = sendDigestMock.mock.calls[0] as [
      { date: { activeRuleCount?: number; activeSourceCount?: number } },
    ];
    expect(digest.date.activeRuleCount).toBe(42);
    expect(digest.date.activeSourceCount).toBe(7);
  });

  // #275: a failed count read reached the digest as 0 rules across 0 sources.
  it("hands a failed active-rule count read to the digest as its error, with no count", async () => {
    getActiveRuleCountMock.mockImplementationOnce(async () => ({ readError: "JWT expired" }));

    await runScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [
      {
        date: {
          activeRuleCount?: number;
          activeSourceCount?: number;
          activeRuleReadError?: string;
        };
      },
    ];
    expect(digest.date.activeRuleReadError).toBe("JWT expired");
    expect(digest.date.activeRuleCount).toBeUndefined();
    expect(digest.date.activeSourceCount).toBeUndefined();
  });
});

// #91: rule-engine counted every learned date rule that threw, but nothing
// read the count, so the digest never said so. That is how all 244 rules
// failing went unseen for months before 2026-08-10, every scrape paying
// DeepSeek for formats the rules were meant to parse.
describe("learned date and price rules that threw reach the digest", () => {
  const brokenRule = {
    id: "r1",
    source: "esplanade",
    pattern_name: "broken_rule",
    regex_pattern: "\\d{1,2}/\\d{1,2}/\\d{4}",
    extract_logic: "return { unclosed:",
    example_input: null,
    example_output: null,
    priority: 5,
    is_active: true,
    auto_generated: true,
    created_at: "2026-05-02T00:00:00Z",
  } as DateFormatRule;

  type Digest = {
    health: {
      ruleFailures?: Array<{ source: string; patternName: string; count: number; error: string }>;
    };
  };

  let warnSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warnSpy.mockRestore();
  });

  it("names the source and the rule, and counts every throw", async () => {
    runScraperMock.mockImplementationOnce(async () => {
      // What extractDateTime does mid-scrape, once per event text.
      tryRules([brokenRule], "6/27/2026");
      tryRules([brokenRule], "7/28/2026");
    });

    await runScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [Digest];
    expect(digest.health.ruleFailures).toEqual([
      {
        kind: "date",
        source: "esplanade",
        patternName: "broken_rule",
        count: 2,
        error: expect.any(String),
        // Through health-history, like fetch failures, so the line says how long.
        history: { days: 4 },
      },
    ]);
  });

  it("reports each run's throws once, not again in the next run", async () => {
    runScraperMock.mockImplementationOnce(async () => {
      tryRules([brokenRule], "6/27/2026");
    });
    await runScrapers();
    await runScrapers();

    const [second] = sendDigestMock.mock.calls[1] as [Digest];
    expect(second.health.ruleFailures).toEqual([]);
  });

  // A rule DeepSeek proposes runs through tryRules too, inside the validator.
  // Its throw rejects it (reported as a failed-validation learn outcome) and it
  // is never saved, so it is not a rule anyone can deactivate in /admin/rules.
  it("leaves out a proposed rule the validator rejected for throwing", async () => {
    runScraperMock.mockImplementationOnce(async () => {
      tryRules([brokenRule], "6/27/2026");
      const saved = await validateRuleBeforePersist("esplanade", {
        pattern_name: "proposed_rule",
        regex_pattern: "\\d{1,2}/\\d{1,2}/\\d{4}",
        extract_function: "throw new Error('boom');",
        examples: ["6/27/2026"],
      });
      expect(saved).toBe(false);
    });

    await runScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [Digest];
    expect(digest.health.ruleFailures?.map((f) => f.patternName)).toEqual(["broken_rule"]);
  });

  // #130: a learned price rule's throw was swallowed in price-runner, so a
  // dead price rule layer never reached the digest. It shares the date path.
  it("carries a learned price rule that threw, marked as a price rule", async () => {
    clearPricePatternCache();
    const brokenPrice = {
      id: "p1",
      source: "visitsg",
      pattern_name: "tiered_sgd",
      regex_pattern: "\\$\\d+",
      extract_logic: "throw new Error('boom');",
      priority: 5,
      is_active: true,
    };
    const order = vi.fn().mockResolvedValue({ data: [brokenPrice] });
    vi.mocked(supabase.from).mockReturnValue({
      select: () => ({ eq: () => ({ eq: () => ({ order }) }) }),
    } as never);
    runScraperMock.mockImplementationOnce(async () => {
      // What stb.ts does per card before it falls back to DeepSeek.
      expect(await tryPricePatterns("visitsg", "Tickets from $12")).toBeNull();
    });

    await runScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [Digest];
    expect(digest.health.ruleFailures).toEqual([
      {
        kind: "price",
        source: "visitsg",
        patternName: "tiered_sgd",
        count: 1,
        error: "Error: boom",
        history: { days: 4 },
      },
    ]);
  });
});

// #134: a failed date_format_rules read came back as `{ data: null, error }`,
// was read as "no rules" and cached for the run, and nothing said so. The
// scrape still goes on without the rules; the digest has to say it did.
describe("a date_format_rules read that failed reaches the digest", () => {
  type Digest = {
    health: { ruleReadFailures?: Array<{ source: string; error: string; count: number }> };
  };

  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const chain = {
      select: () => chain,
      eq: () => chain,
      order: async () => ({ data: null, error: { message: "upstream timeout" } }),
    };
    vi.mocked(supabase.from).mockReturnValue(chain as never);
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.mocked(supabase.from).mockReset();
  });

  it("names the source and counts every extraction that ran without its rules", async () => {
    runScraperMock.mockImplementationOnce(async () => {
      await extractDateTime("some unparseable text", "luma");
      await extractDateTime("other unparseable text", "luma");
    });

    await runScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [Digest];
    expect(digest.health.ruleReadFailures).toEqual([
      { kind: "date", source: "luma", error: "upstream timeout", count: 2, history: { days: 5 } },
    ]);
  });

  it("reports each run's failed reads once, not again in the next run", async () => {
    runScraperMock.mockImplementationOnce(async () => {
      await extractDateTime("some unparseable text", "luma");
    });
    await runScrapers();
    await runScrapers();

    const [second] = sendDigestMock.mock.calls[1] as [Digest];
    expect(second.health.ruleReadFailures).toEqual([]);
  });
});

// #243: the price_patterns read had the same shape as #134's. A failed read was
// cached as "no learned price rules" for the run, so every visitsg / mandai
// price a rule would have read went to DeepSeek, and the digest said nothing.
describe("a price_patterns read that failed reaches the digest", () => {
  type Digest = {
    health: {
      ruleReadFailures?: Array<{ kind: string; source: string; error: string; count: number }>;
    };
  };

  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const chain = {
      select: () => chain,
      eq: () => chain,
      order: async () => ({ data: null, error: { message: "upstream timeout" } }),
    };
    vi.mocked(supabase.from).mockReturnValue(chain as never);
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.mocked(supabase.from).mockReset();
  });

  it("names the source, marked as a price read, and counts every event that ran without its rules", async () => {
    runScraperMock.mockImplementationOnce(async () => {
      // What stb.ts does per card before it falls back to DeepSeek.
      expect(await tryPricePatterns("visitsg", "Tickets from $25")).toBeNull();
      expect(await tryPricePatterns("visitsg", "Tickets from $40")).toBeNull();
    });

    await runScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [Digest];
    expect(digest.health.ruleReadFailures).toEqual([
      {
        kind: "price",
        source: "visitsg",
        error: "upstream timeout",
        count: 2,
        history: { days: 5 },
      },
    ]);
  });

  it("keeps a source's failed date read and failed price read apart", async () => {
    runScraperMock.mockImplementationOnce(async () => {
      await extractDateTime("some unparseable text", "visitsg");
      await tryPricePatterns("visitsg", "Tickets from $25");
    });

    await runScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [Digest];
    expect(digest.health.ruleReadFailures?.map((r) => [r.kind, r.source, r.count])).toEqual([
      ["date", "visitsg", 1],
      ["price", "visitsg", 1],
    ]);
  });
});

// #238: a failed scraper_runs read answered `{}`, the same as "no source is
// dry", so the digest had nothing to say the day counts were missing.
describe("a scraper_runs read that failed reaches the digest", () => {
  type Digest = {
    health: {
      zeroFoundSources: string[];
      zeroStreaks?: Record<string, number>;
      zeroStreaksReadFailure?: { error: string; history?: { days: number } };
    };
  };

  let warnSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const chain = {
      select: () => chain,
      gte: () => chain,
      order: () => chain,
      range: async () => ({
        data: null,
        error: { message: "canceling statement due to statement timeout" },
        count: null,
      }),
    };
    vi.mocked(supabase.from).mockReturnValue(chain as never);
  });
  afterEach(() => {
    warnSpy.mockRestore();
    vi.mocked(supabase.from).mockReset();
  });

  it("carries the read error, and no day counts, to the digest", async () => {
    runScraperMock.mockImplementation(async (name: string) => ({
      source: name,
      status: "success",
      found: name === "sportshub" ? 0 : 5,
    }));

    await runScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [Digest];
    expect(digest.health.zeroFoundSources).toEqual(["sportshub"]);
    expect(digest.health.zeroStreaks).toEqual({});
    // Through health-history, so the line says how many days the read has failed.
    expect(digest.health.zeroStreaksReadFailure).toEqual({
      error: "canceling statement due to statement timeout",
      history: { days: 7 },
    });
  });
});

// #239: `--cron` runs runScrapers once a day in one long-lived process. The
// date_format_rules and price_patterns caches outlived the run, so from the
// second day a rule learned or switched on since went unused, and a source
// whose rule read kept failing dropped out of the digest.
describe("each run in one process reads the rule tables afresh", () => {
  type Digest = {
    health: { ruleReadFailures?: Array<{ source: string; error: string; count: number }> };
  };

  const learnedDateRule = {
    id: "r239",
    source: "nlb",
    pattern_name: "code",
    regex_pattern: "XYZ-CODE",
    extract_logic: 'return { start: null, end: null, date: "2026-12-25", endDate: null };',
    example_input: null,
    example_output: null,
    priority: 5,
    is_active: true,
    auto_generated: true,
    created_at: "2026-01-01",
  } as DateFormatRule;

  const learnedPriceRule = {
    id: "p239",
    source: "visitsg",
    pattern_name: "tickets_from_x",
    regex_pattern: "tickets?\\s+from\\s+\\$(\\d+)",
    extract_logic:
      "const m = text.match(/tickets?\\s+from\\s+\\$(\\d+)/i); if (!m) return null; return { min: parseInt(m[1], 10), max: parseInt(m[1], 10), currency: 'SGD' };",
    priority: 5,
    is_active: true,
  };

  function serveRows(result: { data: unknown[] | null; error: { message: string } | null }) {
    const chain = { select: () => chain, eq: () => chain, order: async () => result };
    vi.mocked(supabase.from).mockReturnValue(chain as never);
  }

  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    // A fresh process: nothing cached by the tests above.
    clearRuleCache();
    clearPricePatternCache();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.mocked(supabase.from).mockReset();
  });

  it("reports a source whose date rule read still fails on the next run", async () => {
    serveRows({ data: null, error: { message: "upstream timeout" } });
    runScraperMock.mockImplementationOnce(async () => {
      for (let i = 0; i < MAX_RULE_READS; i++) await extractDateTime("unparseable", "meetup");
    });
    await runScrapers();
    runScraperMock.mockImplementationOnce(async () => {
      await extractDateTime("unparseable", "meetup");
    });
    await runScrapers();

    const [first, second] = sendDigestMock.mock.calls.map(([d]) => d as Digest);
    expect(first.health.ruleReadFailures?.map((r) => r.count)).toEqual([MAX_RULE_READS]);
    expect(second.health.ruleReadFailures).toEqual([
      { kind: "date", source: "meetup", error: "upstream timeout", count: 1, history: { days: 5 } },
    ]);
  });

  it("applies a date rule learned or switched on after the previous run", async () => {
    serveRows({ data: [], error: null });
    let before: unknown = "unset";
    runScraperMock.mockImplementationOnce(async () => {
      before = await extractDateTime("XYZ-CODE-77", "nlb");
    });
    await runScrapers();
    expect(before).toBeNull();

    serveRows({ data: [learnedDateRule], error: null });
    let after: unknown = "unset";
    runScraperMock.mockImplementationOnce(async () => {
      after = (await extractDateTime("XYZ-CODE-77", "nlb"))?.date;
    });
    await runScrapers();
    expect(after).toBe("2026-12-25");
  });

  it("applies a price rule learned or switched on after the previous run", async () => {
    serveRows({ data: [], error: null });
    let before: unknown = "unset";
    runScraperMock.mockImplementationOnce(async () => {
      before = await tryPricePatterns("visitsg", "Tickets from $25");
    });
    await runScrapers();
    expect(before).toBeNull();

    serveRows({ data: [learnedPriceRule], error: null });
    let after: unknown = "unset";
    runScraperMock.mockImplementationOnce(async () => {
      after = await tryPricePatterns("visitsg", "Tickets from $25");
    });
    await runScrapers();
    expect(after).toEqual({ min: 25, max: 25, currency: "SGD" });
  });
});

// #253: category_keywords had #134's fault. A failed read was cached as "no
// learned keywords" for the run, so every upsert categorised its events
// without the anchors and the digest said nothing. Its cache also outlived the
// run in `--cron` mode, as #239's did.
describe("the category_keywords read", () => {
  type Digest = {
    health: {
      ruleReadFailures?: Array<{ kind: string; source: string; error: string; count: number }>;
    };
  };

  const learnedKeyword = {
    keyword: "morning exercise",
    category: "sports",
    source: "onepa",
    match_scope: "both",
    priority: 5,
  };

  function serveKeywords(result: {
    data: unknown[] | null;
    error: { message: string } | null;
    count: number | null;
  }) {
    const chain = {
      select: () => chain,
      eq: () => chain,
      order: () => chain,
      range: async () => result,
    };
    vi.mocked(supabase.from).mockReturnValue(chain as never);
  }

  let errorSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    // A fresh process: nothing cached by the tests above.
    clearCategoryKeywordCache();
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
    vi.mocked(supabase.from).mockReset();
  });

  it("reaches the digest when it fails, marked as a category read, once per failed read", async () => {
    serveKeywords({ data: null, error: { message: "upstream timeout" }, count: null });
    runScraperMock.mockImplementationOnce(async () => {
      // What two upsertEvents batches do: each reads the keywords first.
      await expect(loadCategoryKeywords()).rejects.toThrow("upstream timeout");
      await expect(loadCategoryKeywords()).rejects.toThrow("upstream timeout");
    });

    await runScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [Digest];
    expect(digest.health.ruleReadFailures).toEqual([
      {
        kind: "category",
        source: "all sources",
        error: "upstream timeout",
        count: 2,
        history: { days: 5 },
      },
    ]);
  });

  it("applies a keyword learned or switched on after the previous run", async () => {
    serveKeywords({ data: [], error: null, count: 0 });
    let before: unknown = "unset";
    runScraperMock.mockImplementationOnce(async () => {
      before = await loadCategoryKeywords();
    });
    await runScrapers();
    expect(before).toEqual([]);

    serveKeywords({ data: [learnedKeyword], error: null, count: 1 });
    let after: unknown = "unset";
    runScraperMock.mockImplementationOnce(async () => {
      after = await loadCategoryKeywords();
    });
    await runScrapers();
    expect(after).toEqual([learnedKeyword]);
  });
});
