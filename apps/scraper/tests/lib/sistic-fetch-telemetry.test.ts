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
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("../../src/lib/store/supabase.js", async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return { supabase: fakeSupabase().client };
});
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
  upsertOccurrences: vi.fn().mockResolvedValue({ created: 0 }),
}));
vi.mock("../../src/lib/occurrences/persist-occurrences.js", () => ({
  persistPendingOccurrences: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/autofix/date-backstop.js", () => ({
  applyDateAutoFix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../src/lib/store/abandoned-rows.js", () => ({
  reportAbandonedRows: vi.fn().mockResolvedValue(undefined),
}));

import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";
import { fetchDetail, scrapeSistic } from "../../src/sources/sistic.js";
import { renderHealthDigest } from "./render-digest.js";

describe("sistic detail-API telemetry", () => {
  beforeEach(() => {
    resetFetchFailures();
    resetStructureWarnings();
  });
  afterEach(() => vi.unstubAllGlobals());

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

  // politeFetch's abort timer keeps running while the body streams, so #94's
  // timeout can fire after the headers arrived.
  it("records a fetch failure when reading the body aborts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
        },
      })),
    );

    expect(await fetchDetail("some-alias")).toBeNull();

    expect(drainFetchFailures()).toEqual([
      expect.objectContaining({
        source: "sistic",
        error: "The operation was aborted due to timeout",
      }),
    ]);
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("records a structure warning when a 200 body is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => JSON.parse("<html>Just a moment...</html>"),
      })),
    );

    expect(await fetchDetail("some-alias")).toBeNull();

    expect(drainStructureWarnings()).toEqual([
      expect.objectContaining({ source: "sistic", selector: "detail API JSON" }),
    ]);
    expect(drainFetchFailures()).toEqual([]);
  });

  // An event can be withdrawn between the listing and its detail. That is no
  // parse break, so it must not raise the subject (GRAVITY, 2026-11-28).
  it("counts an event SISTIC no longer has as a withdrawn page", async () => {
    const gone = readFileSync(
      new URL(
        "../social/fixtures/availability/sistic-gravity1226-2026-11-28.json",
        import.meta.url,
      ),
    );
    vi.stubGlobal("fetch", async () => new Response(gone));

    await fetchDetail("gravity1226");

    const fetchFailures = drainFetchFailures();
    expect(fetchFailures).toMatchObject([{ source: "sistic", status: 404, count: 1 }]);
    const structureWarnings = drainStructureWarnings();
    expect(structureWarnings).toEqual([]);
    const { subject, text } = await renderHealthDigest({ fetchFailures, structureWarnings });
    expect(text).toContain("sistic: the listing names 1 page that is not live");
    expect(subject).not.toContain("ACTION REQUIRED");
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
    // The fixture's run ends 2027-03-28, and scrapeSistic drops ended events.
    vi.useFakeTimers({ now: new Date("2026-12-20T00:00:00+08:00"), toFake: ["Date"] });
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    resetFetchFailures();
    vi.mocked(upsertEvents).mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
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

  // One failed request must not write a recurring event as non-recurring:
  // upsert.ts writes `is_recurring ?? false`, and the site then shows it as a
  // plain run until the next scrape.
  it.each([
    [
      "throws",
      async () => {
        throw new Error("ECONNRESET");
      },
    ],
    ["answers 503", async () => ({ ok: false, status: 503, json: async () => ({}) })],
  ])("requests a recurring event's detail again when the first request %s", async (_, fail) => {
    let calls = 0;
    const fetchMock = stubSistic(async () =>
      ++calls === 1
        ? fail()
        : {
            ok: true,
            status: 200,
            json: async () => ({ event_date_notes: "<p>Every Saturday, 2PM - 3PM</p>" }),
          },
    );

    await scrapeSistic();

    const detailRequests = fetchMock.mock.calls.filter(([url]) =>
      url.includes("/api/event-detail"),
    );
    expect(detailRequests).toHaveLength(2);
    const [upserted] = vi.mocked(upsertEvents).mock.calls[0];
    expect(upserted.map((ev) => ev.is_recurring)).toEqual([true]);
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
