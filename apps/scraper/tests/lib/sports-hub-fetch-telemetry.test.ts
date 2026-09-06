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

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/persist-occurrences.js", () => ({
  persistPendingOccurrences: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/date-handler.js", () => ({
  extractDateTime: vi.fn().mockResolvedValue(null),
  scheduleToISO: vi.fn().mockReturnValue(null),
}));
vi.mock("../../src/lib/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));

import { drainFetchFailures, resetFetchFailures } from "../../src/lib/fetch-failure-stats.js";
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
