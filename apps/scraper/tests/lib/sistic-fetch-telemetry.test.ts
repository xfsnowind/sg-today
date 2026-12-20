/**
 * SISTIC fetch telemetry (#61 Task 0, the sibling gap it named in #60).
 *
 * `sources/sistic.ts` had ZERO `recordFetchFailure` calls, and `fetchDetail`
 * — the ONLY path that reads `on_sale_date`, i.e. the whole point of #60 —
 * ended in a bare `if (!res.ok) return null;`. A null there is
 * indistinguishable from "SISTIC answered fine and this event has no release
 * time yet", and `mapDetailToTicketFields` deliberately treats a missing
 * observation as "keep what we had" (sistic.ts:199). So an outage cannot
 * lower `on_sale_at` coverage, cannot raise a warning, and cannot be seen:
 * the digest reports the same numbers whether the API is up or gone.
 *
 * The listing loop had the milder version of the same defect — `console.warn`
 * / `console.error` then `break`, which reaches nobody's inbox and silently
 * truncates the page walk. `MAX_PAGES` truncation already lost 16 events per
 * round once (c590b35e); a broken page 3 loses the same way.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("../../src/lib/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/persist-occurrences.js", () => ({
  persistPendingOccurrences: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/inline-autofix.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/abandoned-rows.js", () => ({
  reportAbandonedRows: vi.fn().mockResolvedValue(undefined),
}));

import { drainFetchFailures, resetFetchFailures } from "../../src/lib/fetch-failure-stats.js";
import { fetchDetail, scrapeSistic } from "../../src/sources/sistic.js";

describe("sistic detail-API telemetry", () => {
  beforeEach(() => resetFetchFailures());

  it("records a fetch failure when the detail API returns non-OK", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })),
    );

    // The contract stays "null on non-OK" — callers depend on it. Only the
    // telemetry is new.
    expect(await fetchDetail("some-alias")).toBeNull();

    const failures = drainFetchFailures();
    expect(failures.some((f) => f.source === "sistic" && f.status === 503)).toBe(true);
  });

  it("records nothing when the detail API answers 200", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ event_date: "" }) })),
    );

    await fetchDetail("some-alias");

    expect(drainFetchFailures().filter((f) => f.source === "sistic")).toEqual([]);
  });
});

// #94: a detail request that threw (timeout, DNS, reset) was swallowed by both
// of its callers, so a dead detail API left SISTIC with midnight start times
// and nothing in the digest.
describe("sistic detail-API failures during a scrape", () => {
  // A run longer than 14 days, so the occurrence pass wants its notes too.
  const listingBody = {
    total_records: 1,
    data: [
      {
        title: "Weekend Musical",
        alias: "weekend-musical",
        event_date: "Sat, 06 Mar - Sun, 28 Mar 2027",
        start_date: "Sat, 6 Mar 2027",
        end_date: "Sun, 28 Mar 2027",
        min_price: "45",
        max_price: "120",
      },
    ],
  };

  function stubSistic(detail: () => Promise<unknown>) {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/api/event-detail")) return detail();
      if (url.includes("/api/events")) {
        return { ok: true, status: 200, json: async () => listingBody };
      }
      throw new Error(`unexpected url ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  beforeEach(() => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    resetFetchFailures();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("records a detail request that throws", async () => {
    stubSistic(async () => {
      throw new Error("The operation was aborted due to timeout");
    });

    const result = await scrapeSistic();

    expect(result.found).toBe(1);
    expect(drainFetchFailures().filter((f) => f.source === "sistic")).toEqual([
      expect.objectContaining({ error: "The operation was aborted due to timeout" }),
    ]);
  });

  it.each([
    [
      "throws",
      async () => {
        throw new Error("ECONNRESET");
      },
    ],
    ["answers 503", async () => ({ ok: false, status: 503, json: async () => ({}) })],
  ])("requests and counts a failed detail once per event when it %s", async (_, detail) => {
    const fetchMock = stubSistic(detail);

    await scrapeSistic();

    const detailRequests = fetchMock.mock.calls.filter(([url]) =>
      url.includes("/api/event-detail"),
    );
    expect(detailRequests).toHaveLength(1);
    expect(drainFetchFailures().filter((f) => f.source === "sistic")).toEqual([
      expect.objectContaining({ count: 1 }),
    ]);
  });
});

describe("sistic listing telemetry", () => {
  beforeEach(() => resetFetchFailures());

  it("records a fetch failure when a listing page returns non-OK", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 502, json: async () => ({}) })),
    );

    await scrapeSistic();

    const failures = drainFetchFailures();
    expect(failures.some((f) => f.source === "sistic" && f.status === 502)).toBe(true);
  });

  it("records a fetch failure when a listing page throws", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNRESET");
      }),
    );

    await scrapeSistic();

    const failures = drainFetchFailures();
    expect(failures.some((f) => f.source === "sistic" && f.error)).toBe(true);
  });
});
