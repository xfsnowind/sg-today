import { describe, it, expect, vi, beforeEach } from "vitest";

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

vi.mock("../../src/lib/supabase.js", () => {
  function selectChain() {
    let pendingStatus: string | null = null;
    let deleting = false;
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
    chain.limit = () => Promise.resolve(selectResult);
    chain.single = () => Promise.resolve({ data: null });
    chain.delete = () => {
      deleting = true;
      return chain;
    };
    chain.update = (payload: { status: string }) => {
      pendingStatus = payload.status;
      return chain;
    };
    chain.select = () => (deleting ? Promise.resolve(deleteResult) : chain);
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
} from "../../src/lib/cleanup-eventbrite.js";
import { drainFetchFailures, resetFetchFailures } from "../../src/lib/fetch-failure-stats.js";
import { hasEscalatedHealth } from "../../src/lib/email.js";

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

/**
 * Guard: a `scattered` fetch failure stays OUT of the subject line, so it is
 * reserved for a caller that requests many pages and judges a handful of
 * failures to be network weather — today only the Eventbrite 404 sweep (500
 * HEADs a run, PR #219). Like `truncation: "upstream"`, it must never become
 * the way to quiet a real outage. A new caller needs that judgement written
 * down first; then add it here.
 */
describe("scattered fetch-failure callers", () => {
  it("only the Eventbrite 404 sweep marks failures as scattered", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join, relative } = await import("node:path");
    const root = join(import.meta.dirname, "../../src");
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
        d.isDirectory()
          ? walk(join(dir, d.name))
          : d.name.endsWith(".ts")
            ? [join(dir, d.name)]
            : [],
      );
    const callers = walk(root)
      .filter((f) => /scattered:\s*\{\s*checked/.test(readFileSync(f, "utf8")))
      .map((f) => relative(root, f));
    expect(callers).toEqual(["lib/cleanup-eventbrite.ts"]);
  });
});
