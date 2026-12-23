/**
 * "Calls by source" must not file every kind under `date`, and must add up.
 *
 * The 2026-09-05 digest printed:
 *
 *   Kind  Source      Calls
 *   date  eventbrite      2
 *   date  gbtb            1     <-- an OCCURRENCE call
 *   date  sportshub       1
 *   date  sistic          1
 *                     ─────
 *                         5     against a reported "Total API calls: 7"
 *
 * Two separate defects in one small table. `recordDateCall` is called
 * unconditionally inside `callDeepSeek`, so occurrence-backstop and
 * rule-learning calls land in the date bucket — gbtb's row says its date
 * extraction cost a call when the cost belongs to the occurrence backstop. And
 * the table reads only the date and price buckets, so the two category
 * batches — 24,342 tokens, 80% of the day's spend — appear nowhere in it.
 *
 * `token_usage_by_source` already splits by kind correctly (the digest's token
 * table shows `gbtb / occurrence`), which is what makes the mismatch a
 * reporting bug rather than a missing measurement. The `DeepSeekCallKind`
 * doc-comment records the same misfiling happening once before, for `learn`,
 * on 2026-08-14 — filed as `date`, it blamed extraction for 88% of sistic's
 * bill.
 *
 * The sum invariant is pinned deliberately: a table of per-source counts that
 * silently omits a whole kind is exactly what happened here, twice.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  getStats,
  recordCategoryCall,
  recordDateCall,
  recordPriceCall,
  resetStats,
} from "../../src/lib/deepseek/deepseek-stats.js";

beforeEach(() => resetStats());

describe("per-kind call buckets", () => {
  it("files an occurrence call under occurrence, not date", () => {
    recordDateCall("gbtb", "occurrence");
    recordDateCall("sportshub", "date");

    const s = getStats();
    expect(s.occurrence_calls_by_source).toEqual({ gbtb: 1 });
    expect(s.date_calls_by_source).toEqual({ sportshub: 1 });
  });

  it("files a rule-learning call under learn", () => {
    recordDateCall("sistic", "learn");

    const s = getStats();
    expect(s.learn_calls_by_source).toEqual({ sistic: 1 });
    expect(s.date_calls_by_source).toEqual({});
  });

  it("defaults to date when no kind is given", () => {
    recordDateCall("nparks");
    expect(getStats().date_calls_by_source).toEqual({ nparks: 1 });
  });

  it("keeps total_api_calls counting every kind exactly once", () => {
    recordDateCall("sportshub", "date");
    recordDateCall("eventbrite", "date");
    recordDateCall("gbtb", "occurrence");
    recordDateCall("sistic", "learn");
    recordPriceCall("nparks");
    recordCategoryCall(9);
    recordCategoryCall(15);

    // 2 date + 1 occurrence + 1 learn + 1 price + 2 category batches.
    // Splitting the buckets must not change the headline number the audit
    // report reads.
    expect(getStats().total_api_calls).toBe(7);
  });

  it("reproduces the 2026-09-05 shape and adds up to 7", () => {
    recordDateCall("eventbrite", "date");
    recordDateCall("eventbrite", "date");
    recordDateCall("sportshub", "date");
    recordDateCall("sistic", "date");
    recordDateCall("gbtb", "occurrence");
    recordCategoryCall(9);
    recordCategoryCall(15);

    const s = getStats();
    const perSource =
      Object.values(s.date_calls_by_source).reduce((a, b) => a + b, 0) +
      Object.values(s.occurrence_calls_by_source).reduce((a, b) => a + b, 0) +
      Object.values(s.learn_calls_by_source).reduce((a, b) => a + b, 0) +
      Object.values(s.price_calls_by_source).reduce((a, b) => a + b, 0) +
      s.category_batches;

    expect(perSource).toBe(s.total_api_calls);
    expect(s.total_api_calls).toBe(7);
    expect(s.date_calls_by_source.gbtb).toBeUndefined();
  });
});
