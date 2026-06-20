import { describe, it, expect, vi, beforeEach } from "vitest";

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
    runScraperMock: vi.fn(async (name: string) => {
      callOrder.push(`runScraper:${name}`);
    }),
    purgePastMock: vi.fn(async () => {
      callOrder.push("purgePastEventbriteEvents");
    }),
    pruneCancelMock: vi.fn(async () => {
      callOrder.push("pruneCancelledEventbriteEvents");
      return { cancelled: 0, checked: 0 };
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
    getActiveRuleCountMock: vi.fn(async () => {
      callOrder.push("getActiveRuleCount");
      return { total: 42, sources: 7 };
    }),
  };
});

vi.mock("../../src/lib/scrape-session-dedup.js", () => ({
  clearScrapeSessionDedup: clearDedupMock,
  // dedupedDeepSeekCall is unused by orchestrator but exported by the
  // module; provide a stub so other code paths (e.g. inline-autofix)
  // don't break if they pull in the module via transitive imports.
  dedupedDeepSeekCall: vi.fn(),
}));

vi.mock("../../src/lib/category-fix-buffer.js", () => ({
  flushAll: flushAllMock,
  // The orchestrator only calls flushAll; stub the rest of the buffer's
  // surface so transitive imports work.
  enqueueSuspicious: vi.fn(),
  _resetBuffer: vi.fn(),
}));

vi.mock("../../src/runner.js", () => ({
  runScraper: runScraperMock,
}));

vi.mock("../../src/lib/cleanup-eventbrite.js", () => ({
  purgePastEventbriteEvents: purgePastMock,
  pruneCancelledEventbriteEvents: pruneCancelMock,
}));

vi.mock("../../src/lib/email.js", () => ({
  sendScrapeDigest: sendDigestMock,
}));

vi.mock("../../src/lib/deepseek-stats.js", () => ({
  getStats: getStatsMock,
  resetStats: resetStatsMock,
}));

vi.mock("../../src/lib/active-rules.js", () => ({
  getActiveRuleCount: getActiveRuleCountMock,
}));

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
vi.mock("../../src/sources/heritage.js", () => ({
  scrapeHeritageMuseum: stubScrape,
  scrapeHeritageFest: stubScrape,
}));

import { runFastScrapers, runSlowScrapers } from "../../src/lib/orchestrator.js";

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
});

describe("runFastScrapers", () => {
  it("calls clearScrapeSessionDedup BEFORE any source scraper runs (R7 closure)", async () => {
    await runFastScrapers();

    // Find first scraper invocation index in the call order.
    const clearIdx = callOrder.indexOf("clearScrapeSessionDedup");
    const firstScrapeIdx = callOrder.findIndex((s) => s.startsWith("runScraper:"));

    expect(clearIdx).toBeGreaterThanOrEqual(0);
    expect(firstScrapeIdx).toBeGreaterThanOrEqual(0);
    expect(clearIdx).toBeLessThan(firstScrapeIdx);
  });

  it("calls flushAll AFTER all source scrapers complete (category buffer drain)", async () => {
    await runFastScrapers();

    const lastScrapeIdx = lastIndexWhere(callOrder, (s) => s.startsWith("runScraper:"));
    const flushIdx = callOrder.indexOf("flushAll");

    expect(lastScrapeIdx).toBeGreaterThanOrEqual(0);
    expect(flushIdx).toBeGreaterThanOrEqual(0);
    expect(flushIdx).toBeGreaterThan(lastScrapeIdx);
  });

  it("runs the 4 fast sources via runScraper", async () => {
    await runFastScrapers();

    const scraperNames = callOrder
      .filter((s) => s.startsWith("runScraper:"))
      .map((s) => s.replace("runScraper:", ""));

    expect(scraperNames).toEqual(expect.arrayContaining(["eventbrite", "sistic", "onepa", "luma"]));
    expect(scraperNames).toHaveLength(4);
  });

  it("flushes the buffer even if an individual scraper fails (Promise.allSettled)", async () => {
    runScraperMock.mockImplementationOnce(async () => {
      callOrder.push("runScraper:eventbrite-FAILED");
      throw new Error("scraper crashed");
    });
    runScraperMock.mockImplementation(async (name: string) => {
      callOrder.push(`runScraper:${name}`);
    });

    await runFastScrapers();

    expect(callOrder).toContain("flushAll");
    expect(flushAllMock).toHaveBeenCalledTimes(1);
  });

  it("sends scrape digest with 'Fast scrape' label and resets DeepSeek stats AFTER flushAll", async () => {
    await runFastScrapers();

    expect(sendDigestMock).toHaveBeenCalledTimes(1);
    const [, label] = sendDigestMock.mock.calls[0];
    expect(label).toBe("Fast scrape");

    const flushIdx = callOrder.indexOf("flushAll");
    const digestIdx = callOrder.indexOf("sendScrapeDigest:Fast scrape");
    const resetIdx = callOrder.indexOf("resetStats");

    expect(flushIdx).toBeGreaterThanOrEqual(0);
    expect(digestIdx).toBeGreaterThan(flushIdx);
    expect(resetIdx).toBeGreaterThan(digestIdx);
  });
});

describe("runSlowScrapers", () => {
  it("calls clearScrapeSessionDedup BEFORE any source scraper runs (R7 closure)", async () => {
    await runSlowScrapers();

    const clearIdx = callOrder.indexOf("clearScrapeSessionDedup");
    const firstScrapeIdx = callOrder.findIndex((s) => s.startsWith("runScraper:"));

    expect(clearIdx).toBeGreaterThanOrEqual(0);
    expect(firstScrapeIdx).toBeGreaterThanOrEqual(0);
    expect(clearIdx).toBeLessThan(firstScrapeIdx);
  });

  it("calls flushAll AFTER all source scrapers complete", async () => {
    await runSlowScrapers();

    const lastScrapeIdx = lastIndexWhere(callOrder, (s) => s.startsWith("runScraper:"));
    const flushIdx = callOrder.indexOf("flushAll");

    expect(lastScrapeIdx).toBeGreaterThanOrEqual(0);
    expect(flushIdx).toBeGreaterThanOrEqual(0);
    expect(flushIdx).toBeGreaterThan(lastScrapeIdx);
  });

  it("runs all 13 slow sources", async () => {
    await runSlowScrapers();

    const scraperNames = callOrder
      .filter((s) => s.startsWith("runScraper:"))
      .map((s) => s.replace("runScraper:", ""));

    expect(scraperNames).toEqual(
      expect.arrayContaining([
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
        "heritage-museum",
        "heritage-fest",
      ]),
    );
  });

  it("sends scrape digest with 'Slow scrape' label and resets DeepSeek stats AFTER flushAll", async () => {
    await runSlowScrapers();

    expect(sendDigestMock).toHaveBeenCalledTimes(1);
    const [, label] = sendDigestMock.mock.calls[0];
    expect(label).toBe("Slow scrape");

    const flushIdx = callOrder.indexOf("flushAll");
    const digestIdx = callOrder.indexOf("sendScrapeDigest:Slow scrape");
    const resetIdx = callOrder.indexOf("resetStats");

    expect(flushIdx).toBeGreaterThanOrEqual(0);
    expect(digestIdx).toBeGreaterThan(flushIdx);
    expect(resetIdx).toBeGreaterThan(digestIdx);
  });
});

describe("buildPerGroupDigest — autofix-buffer drain", () => {
  beforeEach(async () => {
    callOrder.length = 0;
    sendDigestMock.mockClear();
    const { resetAutoFixBuffer } = await import("../../src/lib/autofix-buffer.js");
    resetAutoFixBuffer();
  });

  it("digest carries the buffer's autoResolved / category / price items + totalProcessed", async () => {
    const {
      recordDateAutoResolved,
      recordCategoryFix,
      recordPriceFix,
      recordTotalProcessed,
      getAutoFixSnapshot,
    } = await import("../../src/lib/autofix-buffer.js");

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

    await runFastScrapers();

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
      await import("../../src/lib/autofix-buffer.js");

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

    await runFastScrapers();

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
    const { recordDateAutoResolved } = await import("../../src/lib/autofix-buffer.js");
    recordDateAutoResolved({
      title: "Healthy Run",
      source: "sistic",
      time: "2026-05-04T20:00:00+08:00",
      ruleSaved: true,
    });

    await runFastScrapers();

    const [digest] = sendDigestMock.mock.calls[0] as [{ ruleSaveFailures: unknown[] }];
    expect(digest.ruleSaveFailures).toEqual([]);
  });

  it("populates digest.date.activeRuleCount + activeSourceCount from getActiveRuleCount() (issue #8 P2.3+P2.4 regression metric)", async () => {
    const { recordDateAutoResolved } = await import("../../src/lib/autofix-buffer.js");
    recordDateAutoResolved({
      title: "Anything",
      source: "sistic",
      time: "2026-05-04T20:00:00+08:00",
      ruleSaved: true,
    });

    await runFastScrapers();

    expect(getActiveRuleCountMock).toHaveBeenCalledTimes(1);
    const [digest] = sendDigestMock.mock.calls[0] as [
      { date: { activeRuleCount?: number; activeSourceCount?: number } },
    ];
    expect(digest.date.activeRuleCount).toBe(42);
    expect(digest.date.activeSourceCount).toBe(7);
  });
});
