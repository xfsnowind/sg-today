/**
 * `mapWithConcurrency` — bounded-parallelism helper for the inline DeepSeek
 * autofix loops.
 *
 * Why this exists: every autofix call site was a `for await` loop, so event
 * N+1's DeepSeek call did not start until event N's returned. With
 * `DEEPSEEK_TIMEOUT_MS` at 300000 (5 min) and timeouts deliberately NOT
 * retried, nine fully-timed-out calls in one group cost 45 minutes of wall
 * clock with the log completely silent — the 2026-08-09 Actions runs show
 * exactly this. The calls are independent per event, so the serialization
 * bought nothing.
 *
 * Why bounded and not `Promise.all`: the throttle in `deepseek.ts` spaces
 * request *starts* by DEEPSEEK_MIN_INTERVAL_MS but does not cap in-flight
 * requests. Unbounded fan-out would hold dozens of 5-minute AbortControllers
 * and re-create the 429 cascade the throttle was written to stop (the
 * 2026-05-02 --with-deepseek audit stalled that way).
 *
 * Contract the autofix loops depend on:
 *   - never more than `limit` tasks in flight
 *   - one task's rejection must NOT cancel its siblings (a per-event autofix
 *     failure must never cost the rest of the batch — same reasoning as the
 *     try/catch in upsert.ts:142)
 *   - results are returned in INPUT order, not completion order
 */
import { describe, it, expect, vi } from "vitest";
import { mapWithConcurrency } from "../../src/lib/map-with-concurrency.js";

/** Resolves after `ms`, recording overlap so tests can assert real parallelism. */
function tracker() {
  let inFlight = 0;
  let peak = 0;
  const order: number[] = [];
  return {
    peak: () => peak,
    order,
    async run<T>(value: T, ms: number): Promise<T> {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, ms));
      inFlight -= 1;
      return value;
    },
  };
}

describe("mapWithConcurrency", () => {
  it("runs tasks in PARALLEL up to the limit", async () => {
    const t = tracker();
    const items = [1, 2, 3, 4, 5, 6];
    await mapWithConcurrency(items, 3, (n) => t.run(n, 20));
    // The whole point: more than one task in flight at once.
    expect(t.peak()).toBe(3);
  });

  it("never exceeds the concurrency limit", async () => {
    const t = tracker();
    const items = Array.from({ length: 20 }, (_, i) => i);
    await mapWithConcurrency(items, 4, (n) => t.run(n, 5));
    expect(t.peak()).toBeLessThanOrEqual(4);
  });

  it("is measurably faster than serial for slow independent tasks", async () => {
    // 6 tasks x 40ms. Serial = 240ms; at limit 3 = ~80ms. Assert well under
    // the serial figure so the test proves overlap, not just "it finished".
    const started = Date.now();
    await mapWithConcurrency([1, 2, 3, 4, 5, 6], 3, async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(Date.now() - started).toBeLessThan(180);
  });

  it("returns results in INPUT order regardless of completion order", async () => {
    // Reverse the durations so completion order is the opposite of input order.
    const items = [0, 1, 2, 3];
    const delays = [40, 30, 20, 10];
    const out = await mapWithConcurrency(items, 4, async (n) => {
      await new Promise((r) => setTimeout(r, delays[n]));
      return `v${n}`;
    });
    expect(out).toEqual(["v0", "v1", "v2", "v3"]);
  });

  it("does NOT let one rejection cancel its siblings", async () => {
    // A per-event autofix failure must not cost the rest of the batch.
    const done: number[] = [];
    const results = await mapWithConcurrency([1, 2, 3, 4], 2, async (n) => {
      if (n === 2) throw new Error("boom");
      await new Promise((r) => setTimeout(r, 5));
      done.push(n);
      return n;
    });
    expect(done.sort()).toEqual([1, 3, 4]);
    // The rejected slot surfaces as an error entry, not a thrown rejection.
    expect(results[1]).toBeInstanceOf(Error);
    expect(results[0]).toBe(1);
  });

  it("resolves to an empty array for no items without invoking the worker", async () => {
    const worker = vi.fn();
    expect(await mapWithConcurrency([], 4, worker)).toEqual([]);
    expect(worker).not.toHaveBeenCalled();
  });

  it("falls back to serial when limit is 1", async () => {
    const t = tracker();
    await mapWithConcurrency([1, 2, 3], 1, (n) => t.run(n, 10));
    expect(t.peak()).toBe(1);
  });

  it("treats a limit below 1 as 1 rather than deadlocking", async () => {
    // Defensive: a misconfigured env var must not hang the scrape.
    const t = tracker();
    const out = await mapWithConcurrency([1, 2], 0, (n) => t.run(n, 5));
    expect(out).toEqual([1, 2]);
    expect(t.peak()).toBe(1);
  });

  it("clamps a limit larger than the item count", async () => {
    const t = tracker();
    await mapWithConcurrency([1, 2], 99, (n) => t.run(n, 10));
    expect(t.peak()).toBe(2);
  });

  it("passes the item index to the worker", async () => {
    const seen: Array<[string, number]> = [];
    await mapWithConcurrency(["a", "b", "c"], 2, async (v, i) => {
      seen.push([v, i]);
    });
    expect(seen.sort((x, y) => x[1] - y[1])).toEqual([
      ["a", 0],
      ["b", 1],
      ["c", 2],
    ]);
  });
});
