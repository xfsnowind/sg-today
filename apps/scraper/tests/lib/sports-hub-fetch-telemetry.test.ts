/**
 * sportshub detail-page fetch telemetry (#61 Task 0).
 *
 * WHY THIS IS A BLOCKING PREREQUISITE, not a nice-to-have.
 *
 * Before this file, `sources/sports-hub.ts` had ZERO calls to
 * `recordFetchFailure` across the whole file, and its detail-page loop
 * discarded every failure twice over:
 *
 *   if (!res.ok) return;                    // non-OK: bare return, no telemetry
 *   } catch { }                             // network error: swallowed whole
 *
 * So "31 detail pages all CloudFront-403'd" and "31 pages parsed fine and none
 * carry a ticketing block" were byte-identical outcomes — precisely the shape
 * `fetch-failure-stats.ts` was written to end after heritage.sg's 403 read as a
 * silent zero for 41 days. An access block needs a new egress IP; a parse break
 * needs new selectors. Collapsing them into one number costs weeks.
 *
 * Today the damage is limited to date/price accuracy. Once #61 lands it becomes
 * an on-sale CORRECTNESS bug: BTS tickets go on sale → the detail page 403s →
 * `on_sale_at` stays null → no badge, no digest line, nothing anywhere shows
 * that the alert we built the feature for never fired.
 *
 * The bare `catch` is also why #61 must not wrap its DeepSeek call in the same
 * try: it would swallow extraction errors too, zeroing out the alerting design.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { loadFixture } from "../fixtures/_helpers/load.js";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/occurrences/persist-occurrences.js", () => ({
  persistPendingOccurrences: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/dates/date-handler.js", () => ({
  extractDateTime: vi.fn().mockResolvedValue(null),
  scheduleToISO: vi.fn().mockReturnValue(null),
}));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));

import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { EVENTS_URL } from "../../src/sources/sports-hub.js";

const LISTING = "listing-aem-cardlisting-2026-08-24.html";

describe("sportshub detail-page telemetry", () => {
  // The module registers into a process-wide Map; without a reset the counts
  // leak between tests here and into every other suite.
  beforeEach(() => resetFetchFailures());

  it("records a fetch failure when a detail page returns non-OK", async () => {
    const listing = loadFixture("sportshub", LISTING);
    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    // The live shape: listing serves fine, CloudFront rejects every detail page.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === EVENTS_URL
          ? { ok: true, status: 200, text: async () => listing }
          : { ok: false, status: 403, text: async () => "" },
      ),
    );

    await scrapeSportsHub();

    const failures = drainFetchFailures();
    expect(failures.some((f) => f.source === "sportshub" && f.status === 403)).toBe(true);
  });

  it("records a fetch failure when the detail request throws", async () => {
    const listing = loadFixture("sportshub", LISTING);
    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === EVENTS_URL) return { ok: true, status: 200, text: async () => listing };
        throw new Error("socket hang up");
      }),
    );

    await scrapeSportsHub();

    const failures = drainFetchFailures();
    expect(failures.some((f) => f.source === "sportshub" && f.error)).toBe(true);
  });

  it("aggregates repeat failures into one counted row so the digest stays legible", async () => {
    const listing = loadFixture("sportshub", LISTING);
    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === EVENTS_URL
          ? { ok: true, status: 200, text: async () => listing }
          : { ok: false, status: 403, text: async () => "" },
      ),
    );

    await scrapeSportsHub();

    // 6 fixture rows all 403 → ONE row with count 6, not 6 rows. Keyed
    // `source|status|error` (fetch-failure-stats.ts:27).
    const rows = drainFetchFailures().filter((f) => f.source === "sportshub");
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBeGreaterThan(1);
  });

  it("records nothing when every detail page answers 200", async () => {
    const listing = loadFixture("sportshub", LISTING);
    const detail = loadFixture("sportshub", "detail-aem-textcard-2026-08-24.html");
    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === EVENTS_URL
          ? { ok: true, status: 200, text: async () => listing }
          : { ok: true, status: 200, text: async () => detail },
      ),
    );

    await scrapeSportsHub();

    expect(drainFetchFailures().filter((f) => f.source === "sportshub")).toEqual([]);
  });
});

// #118: the LISTING requests had no telemetry at all. A 500 or a network error
// on both listings went to console and came back as `{found: 0}`, and the run
// log then blamed a markup change, so the digest could not tell an access
// block from a parse break from a quiet day.
describe("sportshub listing telemetry", () => {
  /** Every run that read no listing says that it did not look for abandoned rows. */
  const ABANDONED_CHECK = "abandonedRows check";
  const warnedSelectors = () =>
    drainStructureWarnings()
      .filter((w) => w.source === "sportshub")
      .map((w) => w.selector);

  beforeEach(() => {
    resetFetchFailures();
    resetStructureWarnings();
  });

  it("records an HTTP 500 on the AEM and legacy listings as a fetch failure, not a markup change", async () => {
    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500, text: async () => "" })),
    );

    const result = await scrapeSportsHub();

    expect(result.found).toBe(0);
    const rows = drainFetchFailures().filter((f) => f.source === "sportshub");
    expect(rows.map((f) => f.status)).toEqual([500]);
    expect(rows[0].urls).toContain(EVENTS_URL);
    expect(warnedSelectors()).toEqual([ABANDONED_CHECK]);
  });

  it("records a network error on the listing as a fetch failure", async () => {
    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("socket hang up");
      }),
    );

    const result = await scrapeSportsHub();

    expect(result.found).toBe(0);
    const rows = drainFetchFailures().filter((f) => f.source === "sportshub");
    expect(rows.some((f) => f.error?.includes("socket hang up"))).toBe(true);
    expect(warnedSelectors()).toEqual([ABANDONED_CHECK]);
  });

  it("records a structure warning when the listing answers 200 but yields no events", async () => {
    const { scrapeSportsHub } = await import("../../src/sources/sports-hub.js");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => "<html><body><p>No events available</p></body></html>",
      })),
    );

    const result = await scrapeSportsHub();

    expect(result.found).toBe(0);
    expect(drainFetchFailures().filter((f) => f.source === "sportshub")).toEqual([]);
    expect(warnedSelectors()).toEqual(["cardListing data-props cardList", ABANDONED_CHECK]);
  });
});
