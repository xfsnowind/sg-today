/**
 * `parseISODateTime` must accept MILLISECONDS, because that is the shape three
 * sources actually emit — and rejecting it sent 453 events to DeepSeek to be
 * told the date that was already sitting in the string.
 *
 * Measured 2026-09-06 by running the real `extractDateTime` chain over all
 * 11,998 rows carrying `raw_date_text`: 548 (4.6%) fall through every layer to
 * the DeepSeek backstop, and **453 of those 548 (82.7%)** are a complete ISO
 * timestamp:
 *
 *   luma:262  esplanade:102  natgallery:89
 *   "2026-10-25T11:00:00.000Z"   "2026-04-16T10:00:00.000+08:00"
 *
 * The regex made seconds optional (`(?::\d{2})?`) but never allowed the
 * fractional part, so `...:00.000Z` failed to match, `parseISODateTime`
 * returned null, and Layer 0 — the cheapest, most reliable layer in the whole
 * chain — handed the work to a paid LLM call. DeepSeek answered these
 * correctly (12/12 in a live probe, confidence 100), which is exactly why the
 * defect was invisible: the dates were right, only the bill and the latency
 * were wrong.
 *
 * A local parser is strictly better here than a correct LLM answer: no cost, no
 * network, no confidence gate, and no dependence on a provider's reasoning
 * budget. This is also the fix that makes the "should date calls disable
 * thinking?" question mostly moot — it removes 83% of the calls rather than
 * making each one cheaper.
 */
import { describe, expect, it } from "vitest";

import { parseISODateTime } from "../../src/lib/dates/date-utils.js";

describe("parseISODateTime — fractional seconds", () => {
  it("parses the UTC millisecond form luma and esplanade emit", () => {
    // 11:00 UTC = 19:00 SGT, same calendar day.
    expect(parseISODateTime("2026-10-25T11:00:00.000Z")).toEqual({
      date: "2026-10-25",
      start: "19:00",
      endDate: null,
      end: null,
    });
  });

  it("parses the +08:00 millisecond form natgallery emits", () => {
    // Already SGT — the offset branch must not shift it.
    expect(parseISODateTime("2026-04-16T10:00:00.000+08:00")).toEqual({
      date: "2026-04-16",
      start: "10:00",
      endDate: null,
      end: null,
    });
  });

  it("crosses the date boundary correctly when UTC and SGT differ", () => {
    // 2026-08-21 17:00 UTC = 2026-08-22 01:00 SGT. Getting this wrong would
    // file the event on the previous day, which is the failure mode the
    // sgt-time wrapper exists to prevent.
    expect(parseISODateTime("2026-08-21T17:00:00.000Z")).toEqual({
      date: "2026-08-22",
      start: "01:00",
      endDate: null,
      end: null,
    });
  });

  it("accepts any fractional precision, not just three digits", () => {
    // Nothing guarantees millisecond precision specifically; a source could
    // emit 1, 6, or 9 digits and the parser must not care.
    for (const frac of [".0", ".00", ".000", ".123456", ".123456789"]) {
      expect(parseISODateTime(`2026-10-25T11:00:00${frac}Z`)).toEqual({
        date: "2026-10-25",
        start: "19:00",
        endDate: null,
        end: null,
      });
    }
  });

  it("still handles every form that already worked", () => {
    // Regression guard: the shapes below reached Layer 0 successfully before
    // this change and must keep doing so.
    expect(parseISODateTime("2026-04-18T13:00:00+08:00")).toEqual({
      date: "2026-04-18",
      start: "13:00",
      endDate: null,
      end: null,
    });
    expect(parseISODateTime("2026-09-06 14:30")).toEqual({
      date: "2026-09-06",
      start: "14:30",
      endDate: null,
      end: null,
    });
    expect(parseISODateTime("2026-04-18")).toEqual({
      date: "2026-04-18",
      start: null,
      endDate: null,
      end: null,
    });
  });

  it("still rejects text that is not an ISO timestamp", () => {
    // The parser must stay a NARROW Layer 0. Anything it accepts skips the DB
    // rules, the shared parsers and the source handler entirely, so a
    // permissive match here silently overrides logic that exists because a real
    // event tripped over it.
    for (const bad of [
      "2 May • 10:00am •",
      "11 May – 7 Jun 2026",
      "3, 9, 23 May • 04:00pm •",
      "Multiple dates",
    ]) {
      expect(parseISODateTime(bad)).toBeNull();
    }
  });

  it("does NOT range-check the numbers — documented, pre-existing", () => {
    // `2026-13-45` (month 13, day 45) is accepted, and was accepted before the
    // fractional-seconds fix too — the pattern has never validated ranges, it
    // only matches shape. Pinned as the current contract rather than silently
    // changed: tightening it would be a MODIFY of Layer 0, which short-circuits
    // the DB rules, the shared parsers and the source handler, so a stricter
    // match changes which layer owns a string. Downstream, `clampHHMM` in
    // date-handler.ts bounds the hour and Postgres rejects an impossible date,
    // so the blast radius today is a failed row rather than a wrong one.
    expect(parseISODateTime("2026-13-45T99:99:99.000Z")).not.toBeNull();
  });

  it("gives no four-digit year for the 0001-01-01 of an unset date", () => {
    expect(parseISODateTime("0001-01-01T00:00:00Z")?.date).not.toMatch(/^\d{4}-/);
  });
});
