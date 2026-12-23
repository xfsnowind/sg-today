import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Per-test supabase chain stub. Tests overwrite `selectResult` and
// observe `updateCalls` to assert the prune behaviour.
let selectResult: {
  data: Array<{ id: string; source_url: string | null }> | null;
  error: unknown;
} = {
  data: [],
  error: null,
};
const updateCalls: { id: string; status: string }[] = [];
/** What the cancel update settles to; a rejection models a dropped DB connection. */
let updateResult: () => Promise<{ error: unknown }> = () => Promise.resolve({ error: null });
/** What the ToS purge's `delete().select()` settles to. */
let deleteResult: { data: Array<{ id: string }> | null; error: unknown } = {
  data: [],
  error: null,
};

vi.mock("../../src/lib/store/supabase.js", () => {
  // `selectResult.data` is the whole table of active future rows, in id order.
  // A read honours `count: "exact"`, `head`, `limit` and `range`, and settles
  // whenever it is awaited, like a PostgREST builder.
  function selectChain() {
    let pendingStatus: string | null = null;
    let deleting = false;
    let head = false;
    let counting = false;
    let ordered = false;
    let page: [number, number] | null = null;
    let ranged = false;
    const settle = () => {
      const { data, error } = selectResult;
      if (error) return { data: null, error, count: null };
      const all = data ?? [];
      const count = counting ? { count: all.length } : {};
      if (head) return { data: null, error: null, ...count };
      // Unordered, Postgres pages rows in no fixed order: `limit` gets some first
      // rows (here the table's first), `range` no stable window at all.
      if (ranged && !ordered) return { data: null, error: { message: "range without order" } };
      return { data: page ? all.slice(page[0], page[1] + 1) : all, error: null, ...count };
    };
    const chain: Record<string, unknown> = {};
    chain.eq = (col: string, val: string) => {
      if (col === "id" && pendingStatus) {
        updateCalls.push({ id: val, status: pendingStatus });
        return updateResult();
      }
      return chain;
    };
    chain.or = () => chain;
    chain.lt = () => chain;
    chain.order = () => {
      ordered = true;
      return chain;
    };
    chain.limit = (n: number) => {
      page = [0, n - 1];
      return chain;
    };
    chain.range = (from: number, to: number) => {
      page = [from, to];
      ranged = true;
      return chain;
    };
    chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(settle()).then(resolve, reject);
    chain.single = () => Promise.resolve({ data: null });
    chain.delete = () => {
      deleting = true;
      return chain;
    };
    chain.update = (payload: { status: string }) => {
      pendingStatus = payload.status;
      return chain;
    };
    chain.select = (_cols: string, opts?: { count?: string; head?: boolean }) => {
      if (deleting) return Promise.resolve(deleteResult);
      counting = opts?.count === "exact";
      head = opts?.head === true;
      return chain;
    };
    return chain;
  }
  return {
    supabase: {
      from: () => selectChain(),
    },
  };
});

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import {
  pruneCancelledEventbriteEvents,
  purgePastEventbriteEvents,
} from "../../src/lib/store/cleanup-eventbrite.js";
import {
  drainFetchFailures,
  resetFetchFailures,
} from "../../src/lib/health/fetch-failure-stats.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { hasEscalatedHealth } from "../../src/lib/digest/health-summary.js";

/** `n` active rows with distinct /e/ urls. */
const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `r${i}`,
    source_url: `https://www.eventbrite.sg/e/${1000 + i}`,
  }));

/** HEAD answers by row index: `fail(i)` returns the outcome, or null for a live 200. */
function answer(fail: (i: number) => { status: number } | Error | null) {
  mockFetch.mockImplementation(async (url: string) => {
    const out = fail(Number(url.split("/e/")[1]) - 1000);
    if (out instanceof Error) throw out;
    return out ?? { ok: true, status: 200 };
  });
}

/** Whether this run's recorded failures would make the digest subject ACTION REQUIRED. */
const escalates = (fetchFailures: ReturnType<typeof drainFetchFailures>) =>
  hasEscalatedHealth({
    failedSources: [],
    zeroFoundSources: [],
    occurrenceFallbackHits: 0,
    fetchFailures,
  });

beforeEach(() => {
  selectResult = { data: [], error: null };
  updateCalls.length = 0;
  updateResult = () => Promise.resolve({ error: null });
  deleteResult = { data: [], error: null };
  mockFetch.mockReset();
  resetFetchFailures();
  resetStructureWarnings();
});

describe("pruneCancelledEventbriteEvents", () => {
  it("returns zero when no events", async () => {
    selectResult = { data: [], error: null };
    const r = await pruneCancelledEventbriteEvents();
    expect(r).toEqual({ checked: 0, cancelled: 0, failures: [] });
  });

  it("marks 404 events as cancelled", async () => {
    selectResult = {
      data: [
        { id: "a", source_url: "https://www.eventbrite.sg/e/111?aff=sgtoday" },
        { id: "b", source_url: "https://www.eventbrite.sg/e/222?aff=sgtoday" },
      ],
      error: null,
    };
    mockFetch.mockResolvedValueOnce({ status: 404 }).mockResolvedValueOnce({ status: 200 });

    const r = await pruneCancelledEventbriteEvents();
    expect(r.checked).toBe(2);
    expect(r.cancelled).toBe(1);
    expect(updateCalls).toEqual([{ id: "a", status: "cancelled" }]);
  });

  it("strips ?aff/utm querystring before HEAD request", async () => {
    selectResult = {
      data: [
        {
          id: "a",
          source_url: "https://www.eventbrite.sg/e/111?aff=sgtoday&utm_source=x",
        },
      ],
      error: null,
    };
    mockFetch.mockResolvedValueOnce({ status: 200 });

    await pruneCancelledEventbriteEvents();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe("https://www.eventbrite.sg/e/111");
  });

  it("records a network error as a fetch failure and does not cancel", async () => {
    selectResult = {
      data: [{ id: "a", source_url: "https://www.eventbrite.sg/e/111?aff=sgtoday" }],
      error: null,
    };
    mockFetch.mockRejectedValueOnce(new Error("ETIMEDOUT"));

    const r = await pruneCancelledEventbriteEvents();
    expect(r.cancelled).toBe(0);
    expect(updateCalls).toHaveLength(0);
    expect(drainFetchFailures()).toEqual([
      expect.objectContaining({
        source: "eventbrite",
        error: "ETIMEDOUT",
        urls: ["https://www.eventbrite.sg/e/111"],
      }),
    ]);
  });

  it.each([403, 429, 503])(
    "records HTTP %i as a fetch failure (blocked, not 'still live') and does not cancel",
    async (status) => {
      selectResult = {
        data: [
          { id: "a", source_url: "https://www.eventbrite.sg/e/111" },
          { id: "b", source_url: "https://www.eventbrite.sg/e/222" },
        ],
        error: null,
      };
      mockFetch.mockResolvedValue({ ok: false, status });

      const r = await pruneCancelledEventbriteEvents();
      expect(r.cancelled).toBe(0);
      expect(updateCalls).toHaveLength(0);
      expect(drainFetchFailures()).toEqual([
        expect.objectContaining({ source: "eventbrite", status, count: 2, urlCount: 2 }),
      ]);
    },
  );

  it("records nothing for a live 200 or an authoritative 404", async () => {
    selectResult = {
      data: [
        { id: "a", source_url: "https://www.eventbrite.sg/e/111" },
        { id: "b", source_url: "https://www.eventbrite.sg/e/222" },
      ],
      error: null,
    };
    mockFetch
      .mockResolvedValueOnce({ ok: true, status: 200 })
      .mockResolvedValueOnce({ ok: false, status: 404 });

    const r = await pruneCancelledEventbriteEvents();
    expect(r.cancelled).toBe(1);
    expect(drainFetchFailures()).toEqual([]);
  });

  // PR #219 review: the sweep HEADs up to 500 pages a run, so one timeout or a
  // lone 429 is network weather, not a block. It must still reach the digest,
  // but only a block may make the subject ACTION REQUIRED.
  it.each([
    ["every page", 20, 20],
    ["more than half of them", 20, 11],
    ["the fewest that count, all of them", 5, 5],
  ])("cancels nothing and escalates when %s answers 404 (#490)", async (_, total, gone) => {
    selectResult = { data: rows(total), error: null };
    answer((i) => (i < gone ? { status: 404 } : null));
    expect(await pruneCancelledEventbriteEvents()).toEqual({
      checked: total,
      cancelled: 0,
      failures: [],
    });
    expect(updateCalls).toEqual([]);
    const failures = drainFetchFailures();
    expect(failures).toMatchObject([{ status: 404, urlCount: gone, moved: { checked: total } }]);
    expect(escalates(failures)).toBe(true);
  });

  // A page that refuses or times out does not show that the others were deleted.
  it.each([
    ["refused", { status: 403 }],
    ["timed out", new Error("timeout")],
  ])("cancels nothing when every page that answers is a 404 and the rest %s", async (_, rest) => {
    selectResult = { data: rows(20), error: null };
    answer((i) => (i < 8 ? { status: 404 } : rest));
    expect((await pruneCancelledEventbriteEvents()).cancelled).toBe(0);
    const failures = drainFetchFailures();
    expect(failures).toContainEqual(
      expect.objectContaining({ status: 404, urlCount: 8, moved: { checked: 8 } }),
    );
    expect(escalates(failures)).toBe(true);
  });

  it.each([
    ["half of them", 20, 10],
    ["four of four", 4, 4],
  ])("still cancels the deleted ones when %s answer 404", async (_, total, gone) => {
    selectResult = { data: rows(total), error: null };
    answer((i) => (i < gone ? { status: 404 } : null));
    expect((await pruneCancelledEventbriteEvents()).cancelled).toBe(gone);
    expect(updateCalls.map((u) => u.id).sort()).toEqual(
      rows(gone)
        .map((r) => r.id)
        .sort(),
    );
    expect(drainFetchFailures()).toEqual([]);
  });

  it("keeps one timeout out of 500 visible without escalating the digest", async () => {
    selectResult = { data: rows(500), error: null };
    answer((i) => (i === 7 ? new Error("The operation was aborted due to timeout") : null));

    await pruneCancelledEventbriteEvents();
    const failures = drainFetchFailures();
    expect(failures).toEqual([
      expect.objectContaining({
        source: "eventbrite",
        error: "The operation was aborted due to timeout",
        urls: ["https://www.eventbrite.sg/e/1007"],
      }),
    ]);
    expect(escalates(failures)).toBe(false);
  });

  it("does not escalate a lone 429 out of 500", async () => {
    selectResult = { data: rows(500), error: null };
    answer((i) => (i === 3 ? { status: 429 } : null));

    await pruneCancelledEventbriteEvents();
    const failures = drainFetchFailures();
    expect(failures).toEqual([expect.objectContaining({ source: "eventbrite", status: 429 })]);
    expect(escalates(failures)).toBe(false);
  });

  it("escalates a single 403: a refusal is never network weather", async () => {
    selectResult = { data: rows(500), error: null };
    answer((i) => (i === 3 ? { status: 403 } : null));

    await pruneCancelledEventbriteEvents();
    expect(escalates(drainFetchFailures())).toBe(true);
  });

  it("escalates once failures pass 10% of the pages checked", async () => {
    selectResult = { data: rows(500), error: null };
    answer((i) => (i < 50 ? new Error("ETIMEDOUT") : null));
    await pruneCancelledEventbriteEvents();
    expect(escalates(drainFetchFailures())).toBe(false);

    answer((i) => (i < 51 ? new Error("ETIMEDOUT") : i === 51 ? { status: 503 } : null));
    await pruneCancelledEventbriteEvents();
    const failures = drainFetchFailures();
    expect(failures).toEqual([
      expect.objectContaining({ error: "ETIMEDOUT", count: 51 }),
      expect.objectContaining({ status: 503, count: 1 }),
    ]);
    expect(escalates(failures)).toBe(true);
  });

  // PR #219 review: the cancel write shared the HEAD's catch, so a dropped DB
  // connection read as "Eventbrite could not be reached".
  it("does not report a failed cancel write as an Eventbrite fetch failure", async () => {
    selectResult = { data: rows(2), error: null };
    answer((i) => (i === 0 ? { status: 404 } : null));
    updateResult = () => Promise.reject(new Error("fetch failed (supabase)"));

    const r = await pruneCancelledEventbriteEvents();
    expect(updateCalls).toHaveLength(1);
    expect(r.cancelled).toBe(0);
    expect(drainFetchFailures()).toEqual([]);
    expect(r.failures).toEqual([{ step: "cancel", error: "fetch failed (supabase)", count: 1 }]);
  });

  it("does not count a cancel the database refused", async () => {
    selectResult = { data: rows(1), error: null };
    answer(() => ({ status: 404 }));
    updateResult = () => Promise.resolve({ error: { message: "permission denied" } });

    const r = await pruneCancelledEventbriteEvents();
    expect(r.cancelled).toBe(0);
    expect(drainFetchFailures()).toEqual([]);
    expect(r.failures).toEqual([{ step: "cancel", error: "permission denied", count: 1 }]);
  });

  // #116: a cancel write that failed was logged and dropped, so the digest
  // could not say that rows with a dead link stayed on the site.
  it("counts every failed cancel write under one failure, keeping the first error", async () => {
    selectResult = { data: rows(3), error: null };
    answer(() => ({ status: 404 }));
    let n = 0;
    updateResult = () =>
      Promise.resolve(n++ === 0 ? { error: null } : { error: { message: `denied ${n}` } });

    const r = await pruneCancelledEventbriteEvents();
    expect(r.cancelled).toBe(1);
    expect(r.failures).toEqual([{ step: "cancel", error: "denied 2", count: 2 }]);
  });

  it("skips rows with null source_url", async () => {
    selectResult = {
      data: [{ id: "a", source_url: null }],
      error: null,
    };
    const r = await pruneCancelledEventbriteEvents();
    expect(r.checked).toBe(1);
    expect(r.cancelled).toBe(0);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // #116: a failed read returned `{checked: 0}`, the same as "no rows", so a
  // sweep that checked nothing read as a quiet day.
  it("reports a failed read instead of passing it off as no rows", async () => {
    selectResult = { data: null, error: { message: "boom" } };
    const r = await pruneCancelledEventbriteEvents();
    expect(r).toEqual({
      checked: null,
      cancelled: 0,
      failures: [{ step: "sweep-read", error: "boom", count: 1 }],
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });
});

// #288: the sweep read at most 500 rows, unordered and uncounted, and said
// nothing when it stopped there. Past 500 active rows the database handed
// back much the same 500 every day, and the rest were never HEAD-checked.
describe("pruneCancelledEventbriteEvents: the 500-row cap (#288)", () => {
  /** URLs this run HEAD-checked. */
  const headed = () => mockFetch.mock.calls.map((c) => String(c[0]));
  const budgetTruncations = () =>
    drainStructureWarnings().filter((w) => w.source === "eventbrite" && w.truncation === "budget");
  /** Run the sweep at 03:00 SGT on 2026-12-(23 + `day`). */
  async function sweepOnDay(day: number) {
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 22 + day, 19)));
    mockFetch.mockClear();
    return pruneCancelledEventbriteEvents();
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    mockFetch.mockResolvedValue({ ok: true, status: 200 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports a budget truncation with the total when more rows are active than one run checks", async () => {
    selectResult = { data: rows(700), error: null };

    const r = await sweepOnDay(0);

    expect(headed()).toHaveLength(500);
    expect(r.checked).toBe(500);
    const warned = budgetTruncations();
    expect(warned).toHaveLength(1);
    expect(warned[0]!.detail).toMatch(/\b700\b/);
    expect(warned[0]!.detail).toMatch(/\b500\b/);
    expect(
      hasEscalatedHealth({
        failedSources: [],
        zeroFoundSources: [],
        occurrenceFallbackHits: 0,
        structureWarnings: warned,
      }),
    ).toBe(true);
  });

  it.each([
    [700, 2],
    [1201, 3],
  ])(
    "%i rows: every row is HEAD-checked within %i daily runs, at most 500 a run",
    async (n, days) => {
      selectResult = { data: rows(n), error: null };
      const seen = new Set<string>();
      for (let day = 0; day < days; day++) {
        await sweepOnDay(day);
        expect(headed().length).toBeLessThanOrEqual(500);
        for (const url of headed()) seen.add(url);
      }
      expect(seen.size).toBe(n);
    },
  );

  it("checks the same rows on a re-run the same SGT day", async () => {
    selectResult = { data: rows(700), error: null };
    await sweepOnDay(1);
    const first = headed();
    await sweepOnDay(1);
    expect(headed()).toEqual(first);
  });

  it("control: exactly 500 rows are all checked, with no truncation", async () => {
    selectResult = { data: rows(500), error: null };

    const r = await sweepOnDay(0);

    expect(r.checked).toBe(500);
    expect(new Set(headed()).size).toBe(500);
    expect(budgetTruncations()).toHaveLength(0);
  });

  /**
   * Run the sweep on days 0..`days - 1` with `tableOn(day)` rows active, and
   * return the longest wait, in days, of any of the first `tracked` rows: from
   * the day before the first run to its first check, then between checks.
   */
  async function worstWait(tableOn: (day: number) => number, days: number, tracked: number) {
    const last = new Map(rows(tracked).map((r) => [r.source_url, -1]));
    let worst = 0;
    for (let day = 0; day < days; day++) {
      selectResult = { data: rows(tableOn(day)), error: null };
      await sweepOnDay(day);
      for (const url of headed()) {
        const prev = last.get(url);
        if (prev === undefined) continue;
        worst = Math.max(worst, day - prev);
        last.set(url, day);
      }
    }
    for (const prev of last.values()) worst = Math.max(worst, days - prev);
    return worst;
  }

  it.each([
    [501, 2],
    [700, 2],
    [1000, 2],
    [1201, 3],
  ])("%i rows, unchanged: no row waits more than %i days between checks", async (n, cycle) => {
    expect(await worstWait(() => n, 4 * cycle, n)).toBeLessThanOrEqual(cycle);
  });

  // #393 review: with the total swinging between 1000 and 1001 in step with
  // the day, the window count flips between 2 and 3 and restarts the rotation.
  // A row may then wait two of the longer cycles, but every row is reached:
  // an offset of `day * 500 % total` jumps on every change of the total, and
  // here it left rows 500-999 unchecked for about 1,000 days.
  it.each([0, 1])(
    "a total flipping between 1000 and 1001 by day (phase %i) still reaches every row within 6 days",
    async (phase) => {
      const tableOn = (day: number) => ((day + phase) % 2 === 0 ? 1000 : 1001);
      expect(await worstWait(tableOn, 24, 1000)).toBeLessThanOrEqual(6);
    },
  );

  // #393 review: the last window held only what was left over, so 501 rows
  // checked one row every other day, and one timeout among them was a tenth
  // of the pages: a block, ACTION REQUIRED.
  it("checks 500 rows on every run, filling the last window from the start of the id order", async () => {
    selectResult = { data: rows(501), error: null };
    for (let day = 0; day < 2; day++) {
      const r = await sweepOnDay(day);
      expect(r.checked).toBe(500);
      expect(new Set(headed()).size).toBe(500);
    }
  });

  it("one timeout among a run's 500 pages does not escalate, whichever window the run checks", async () => {
    selectResult = { data: rows(501), error: null };
    answer((i) => (i === 500 ? new Error("The operation was aborted due to timeout") : null));
    for (let day = 0; day < 2; day++) {
      resetFetchFailures();
      await sweepOnDay(day);
      expect(escalates(drainFetchFailures())).toBe(false);
    }
  });
});

describe("purgePastEventbriteEvents", () => {
  it("returns how many ended rows it deleted", async () => {
    deleteResult = { data: [{ id: "a" }, { id: "b" }], error: null };
    expect(await purgePastEventbriteEvents()).toEqual({ deleted: 2, failures: [] });
  });

  // #116: the ToS §3.1 delete returned `{deleted: 0}` on error, so a purge
  // that deleted nothing because the database refused it read as clean.
  it("reports a failed delete instead of passing it off as nothing to delete", async () => {
    deleteResult = {
      data: null,
      error: { message: "canceling statement due to statement timeout" },
    };
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await purgePastEventbriteEvents()).toEqual({
      deleted: null,
      failures: [
        { step: "purge", error: "canceling statement due to statement timeout", count: 1 },
      ],
    });
    errorSpy.mockRestore();
  });
});
