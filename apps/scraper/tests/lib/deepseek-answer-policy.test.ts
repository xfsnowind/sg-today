/**
 * ONE place decides what may be cached, because four places deciding it
 * separately is why nothing was.
 *
 * `deepseek_date_cache` is written from four call sites — `auto-fix.ts`,
 * `sources/eventbrite.ts`, `sources/sistic.ts`, and the occurrence backstop in
 * `occurrence-backstop.ts`. Each grew its own copy of the same gate
 * (`confidence >= 80 && extracted.start_date`), and every copy therefore
 * inherited the same hole: an answer with no date was never stored. Measured
 * 2026-09-05 on the live table — 125 rows, 0 with a null `start_time`, in the
 * cache's entire history.
 *
 * Four copies also mean four chances to fix it three times. So the policy lives
 * here, as data, and the call sites carry no `if` of their own.
 */
import { describe, it, expect } from "vitest";

import {
  answerToCache,
  classifyCachedDate,
  TRUNCATED_CONFIDENCE,
} from "../../src/lib/deepseek/deepseek-answer-policy.js";

const dated = (confidence: number) => ({
  extracted: { start_date: "2026-10-22", start_time: "19:30", end_date: null, end_time: null },
  confidence,
});
const dateless = (confidence: number) => ({
  extracted: { start_date: null, start_time: null, end_date: null, end_time: null },
  confidence,
});

describe("classifyCachedDate", () => {
  it("reads a missing row as a miss", () => {
    expect(classifyCachedDate(null)).toBe("miss");
  });

  it("reads a row with a timestamp as a usable answer", () => {
    expect(
      classifyCachedDate({
        startTime: "2026-09-20T16:00:00+00:00",
        endTime: null,
        confidence: 95,
        isRecurring: false,
        occurrenceDates: null,
      }),
    ).toBe("answer");
  });

  it("reads a row with no timestamp as a known no-date", () => {
    // The row that used to be impossible. A call site seeing this must NOT ask
    // again — that is the whole saving.
    expect(
      classifyCachedDate({
        startTime: null,
        endTime: null,
        confidence: 95,
        isRecurring: false,
        occurrenceDates: null,
      }),
    ).toBe("no-date");
  });
});

describe("answerToCache", () => {
  it("stores a confident dated answer", () => {
    expect(
      answerToCache({ floor: 80, response: dated(95), startTime: "2026-10-22T19:30:00+08:00" }),
    ).toEqual({
      startTime: "2026-10-22T19:30:00+08:00",
      endTime: null,
      confidence: 95,
    });
  });

  it("stores a confident dateless answer", () => {
    expect(answerToCache({ floor: 80, response: dateless(95) })).toEqual({
      startTime: null,
      endTime: null,
      confidence: 95,
    });
  });

  it("refuses a borderline answer, dated or not", () => {
    expect(answerToCache({ floor: 80, response: dated(75), startTime: "x" })).toBeNull();
    expect(answerToCache({ floor: 80, response: dateless(75) })).toBeNull();
  });

  it("stores a doubly-truncated prompt as unanswerable", () => {
    expect(answerToCache({ floor: 80, response: null, failure: "truncated" })).toEqual({
      startTime: null,
      endTime: null,
      confidence: TRUNCATED_CONFIDENCE,
    });
    // Below every apply gate in the codebase (70 resolve / 80 activate), so no
    // consumer needs a special case for it.
    expect(TRUNCATED_CONFIDENCE).toBe(0);
  });

  it("refuses every transport failure", () => {
    for (const failure of ["http", "timeout", "network", "unparseable", "no-content"] as const) {
      expect(answerToCache({ floor: 80, response: null, failure }), failure).toBeNull();
    }
  });

  it("refuses a call that never happened", () => {
    // SKIP_DEEPSEEK / no API key: no answer, no failure, nothing to remember.
    expect(answerToCache({ floor: 80, response: null })).toBeNull();
  });

  it("keeps the occurrence backstop's unconditional write", () => {
    // The occurrence path deliberately caches the 70-79 band too: it applies at
    // 80, so that band is pure re-bought waste there (measured 11,243 tokens on
    // one gbtb event, 2026-09-04). `floor: 0` says so out loud instead of
    // hiding a second policy in that file.
    expect(answerToCache({ response: dateless(72), floor: 0 })).toEqual({
      startTime: null,
      endTime: null,
      confidence: 72,
    });
  });
});
