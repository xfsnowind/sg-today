/**
 * The occurrence backstop must remember a doubly-truncated prompt.
 *
 * 2026-09-04 and 2026-09-05 are the same event twice, and the pair shows how a
 * fix can hand the next run a new bug:
 *
 *   09-04  gbtb "Race to Sustainability! 2026" (`raw_date_text` = "Thu, 22 Oct
 *          – Sun, 29 Nov 2026 / Various Timings") — 493 in, **10,750 out**, 36%
 *          of the day's spend, answer discarded below the 80 gate, nothing
 *          persisted. Two fixes shipped that day: 506e323b added an 800-token
 *          ceiling, and 386a8a8f made this path cache rejected answers.
 *   09-05  the same event — 493 in, **exactly 800 out**, digest row `failed`.
 *
 * The ceiling turned the answer into `null`, and the caching fix writes only
 * `if (!cached && result)`. So the two fixes cancelled: the live table held
 * ZERO rows under any `occurrence:*` key when checked on 09-05, and the event
 * was queued to re-bill 1,293 tokens every run indefinitely.
 *
 * The rule this pins: a prompt that truncates at BOTH ceilings has been shown
 * unanswerable, and that verdict is what gets stored. A transport failure is
 * not, because it says nothing about the prompt.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

const { callDeepSeekWithFailure, getCachedDeepSeekDate, putCachedDeepSeekDate } = vi.hoisted(
  () => ({
    callDeepSeekWithFailure: vi.fn(),
    getCachedDeepSeekDate: vi.fn(),
    putCachedDeepSeekDate: vi.fn(),
  }),
);

vi.mock("../../src/lib/deepseek/deepseek.js", () => ({
  callDeepSeekWithFailure,
  callDeepSeek: async (...a: unknown[]) => (await callDeepSeekWithFailure(...a)).response,
}));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate,
  putCachedDeepSeekDate,
}));
vi.mock("../../src/lib/autofix/auto-fix.js", () => ({ processAutoFix: vi.fn() }));
vi.mock("../../src/lib/price/price-auto-fix.js", () => ({
  processPriceAutoFix: vi.fn(),
  PRICE_ASK_TTL_DAYS: 30,
}));
vi.mock("../../src/lib/autofix/autofix-buffer.js", () => ({
  recordDateAutoResolved: vi.fn(),
  recordDateNeedsReview: vi.fn(),
  recordPriceFix: vi.fn(),
}));
vi.mock("../../src/lib/run/scrape-session-dedup.js", () => ({
  dedupedDeepSeekCall: (_k: string, _t: string, fn: () => unknown) => fn(),
}));
// No parent row and no existing occurrences — the backstop's live path.
vi.mock("../../src/lib/store/supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null }) }),
        }),
      }),
    }),
  },
}));

import { applyOccurrenceAutoFix } from "../../src/lib/occurrences/occurrence-backstop.js";

const RAW = "Thu, 22 Oct – Sun, 29 Nov 2026  \n  Various Timings  \n  Gardens by the Bay";

function raceEvent(): ScraperEvent {
  return {
    title: "Race to Sustainability! 2026",
    source: "gbtb",
    source_id: "race-to-sustainability-2026",
    raw_date_text: RAW,
  } as unknown as ScraperEvent;
}

beforeEach(() => {
  vi.clearAllMocks();
  getCachedDeepSeekDate.mockResolvedValue(null);
  putCachedDeepSeekDate.mockResolvedValue(undefined);
});

describe("occurrence backstop — unanswerable prompts", () => {
  it("stores the verdict when the prompt truncates at both ceilings", async () => {
    callDeepSeekWithFailure.mockResolvedValue({ response: null, failure: "truncated" });

    const event = raceEvent();
    await applyOccurrenceAutoFix(event, "gbtb");

    expect(putCachedDeepSeekDate).toHaveBeenCalledWith("occurrence:gbtb", RAW, {
      startTime: null,
      endTime: null,
      confidence: 0,
    });
    // No schedule invented from an answer we never got.
    expect(event._pendingOccurrences).toBeUndefined();
  });

  it("asks nothing on the next run once the verdict is stored", async () => {
    getCachedDeepSeekDate.mockResolvedValue({
      startTime: null,
      endTime: null,
      confidence: 0,
      isRecurring: false,
      occurrenceDates: null,
    });

    const event = raceEvent();
    await applyOccurrenceAutoFix(event, "gbtb");

    expect(callDeepSeekWithFailure).not.toHaveBeenCalled();
    expect(putCachedDeepSeekDate).not.toHaveBeenCalled();
    expect(event._pendingOccurrences).toBeUndefined();
  });

  it("does not store a transport failure", async () => {
    callDeepSeekWithFailure.mockResolvedValue({ response: null, failure: "timeout" });

    await applyOccurrenceAutoFix(raceEvent(), "gbtb");

    expect(putCachedDeepSeekDate).not.toHaveBeenCalled();
  });

  it("still stores a rejected 70-79 answer, unconditional on confidence", async () => {
    // The behaviour 386a8a8f shipped, kept intact through the refactor: this
    // path applies at 80, so the 70-79 band is pure re-bought waste here.
    callDeepSeekWithFailure.mockResolvedValue({
      response: {
        extracted: { start_date: "2026-10-22", start_time: "10:00", end_time: null },
        confidence: 72,
      },
    });

    await applyOccurrenceAutoFix(raceEvent(), "gbtb");

    // The band is what this case is about; the instant shape is pinned by the
    // round-trip cases below.
    expect(putCachedDeepSeekDate).toHaveBeenCalledWith("occurrence:gbtb", RAW, {
      startTime: "2026-10-22T10:00:00+08:00",
      endTime: null,
      confidence: 72,
      occurrenceDates: ["2026-10-22"],
    });
  });
});

/**
 * The occurrence cache must round-trip through a `timestamptz` column.
 *
 * `deepseek_date_cache.start_time` is `timestamptz`. 386a8a8f (2026-09-04) made
 * this path cache its answers and stored `extracted.start_time` verbatim — a
 * bare `"10:00"`. Postgres accepts that cast (it means "today at 10:00"), so the
 * write succeeds and the row is silently wrong: read back it is a full
 * timestamp, which then lands in `_pendingOccurrences[].start_time` where a
 * clock time belongs, and from there in `event_occurrences`.
 *
 * It has never fired: checked 2026-09-05, the live table holds ZERO rows under
 * any `occurrence:*` key, because the one call that could have written one was
 * truncated by the 800-token ceiling that shipped the same day. Fixing the
 * truncation caching is what makes these rows start existing, so the round trip
 * has to be right first.
 */
describe("occurrence cache round trip", () => {
  it("stores a real instant, not a bare clock time", async () => {
    callDeepSeekWithFailure.mockResolvedValue({
      response: {
        extracted: { start_date: "2026-10-22", start_time: "10:00", end_time: "17:00" },
        confidence: 95,
      },
    });

    await applyOccurrenceAutoFix(raceEvent(), "gbtb");

    const [, , row] = putCachedDeepSeekDate.mock.calls[0];
    // An SGT instant, parseable by the column it is going into.
    expect(row.startTime).toBe("2026-10-22T10:00:00+08:00");
    expect(row.endTime).toBe("2026-10-22T17:00:00+08:00");
    expect(row.occurrenceDates).toEqual(["2026-10-22"]);
  });

  it("replays a stored instant back as the clock time it was", async () => {
    getCachedDeepSeekDate.mockResolvedValue({
      // The shape PostgREST returns for that row: UTC, offset attached.
      startTime: "2026-10-22T02:00:00+00:00",
      endTime: "2026-10-22T09:00:00+00:00",
      confidence: 95,
      isRecurring: false,
      occurrenceDates: ["2026-10-22"],
    });

    const event = raceEvent();
    await applyOccurrenceAutoFix(event, "gbtb");

    expect(callDeepSeekWithFailure).not.toHaveBeenCalled();
    // 02:00Z is 10:00 SGT — the time originally answered, not the UTC digits.
    expect(event._pendingOccurrences).toEqual([
      { date: "2026-10-22", start_time: "10:00", end_time: "17:00" },
    ]);
  });
});
