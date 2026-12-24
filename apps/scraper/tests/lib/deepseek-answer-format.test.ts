/**
 * #285: every reader of a DeepSeek date answer joins its fields into
 * `${start_date}T${start_time}:00+08:00` with no format check, and
 * `hasExtracted` (deepseek.ts) only checked that `extracted` and `confidence`
 * exist. So a `start_time` of "7pm" became "2026-12-20T7pm:00+08:00", which no
 * parser reads: processAutoFix handed it to the date cache, and
 * applyDateAutoFix wrote it onto the event as `auto_resolved`.
 *
 * An answer whose fields are not in the format the prompt asks for is no
 * answer: no event write, no cache row, and the call log says `failed`.
 *
 * DeepSeek answers through the stubbed global fetch and the real deepseek.ts,
 * so the check runs where it lives. The key is fake; no request leaves the
 * process.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DateTime } from "luxon";
import { deepseekLedger, type DeepSeekLedger } from "../helpers/deepseek-ledger.js";
import { makeScraperEvent } from "../helpers/event.js";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/rules/rule-engine.js", async (orig) => ({
  ...((await orig()) as object),
  saveRule: vi.fn(),
  isCoveredByActiveRule: async () => false,
}));
vi.mock("../../src/lib/rules/rule-validator.js", () => ({ validateRuleBeforePersist: vi.fn() }));
vi.mock("../../src/lib/deepseek/deepseek-cache.js", () => ({
  getCachedDeepSeekDate: vi.fn(),
  putCachedDeepSeekDate: vi.fn(),
}));

import {
  callDeepSeekWithFailure,
  _resetDeepSeekThrottle,
} from "../../src/lib/deepseek/deepseek.js";
import { processAutoFix } from "../../src/lib/autofix/auto-fix.js";
import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import { getAutoFixSnapshot, resetAutoFixBuffer } from "../../src/lib/autofix/autofix-buffer.js";
import {
  getCachedDeepSeekDate,
  putCachedDeepSeekDate,
} from "../../src/lib/deepseek/deepseek-cache.js";

/** A start the rest of the pipeline can read: Luxon is what lib/dates/sgt-time.ts uses. */
const readable = (iso: string | null) => iso === null || DateTime.fromISO(iso).isValid;

const WELL_FORMED = {
  start_date: "2026-12-20",
  start_time: "19:00",
  end_date: null,
  end_time: null,
};

/** DeepSeek answers every request with these `extracted` fields at confidence 95. */
function answer(extracted: Record<string, string | null>, rule: unknown = null) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                extracted,
                is_reusable: false,
                confidence: 95,
                rule,
              }),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      }),
    })),
  );
}

let ledger: DeepSeekLedger;

beforeEach(async () => {
  vi.clearAllMocks();
  process.env.DEEPSEEK_API_KEY = "fake-deepseek-285";
  process.env.DEEPSEEK_MIN_INTERVAL_MS = "0";
  _resetDeepSeekThrottle();
  clearScrapeSessionDedup();
  resetAutoFixBuffer();
  vi.mocked(getCachedDeepSeekDate).mockResolvedValue(null);
  vi.mocked(putCachedDeepSeekDate).mockResolvedValue(undefined);
  ledger = await deepseekLedger();
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_MIN_INTERVAL_MS;
});

describe("#285 callDeepSeekWithFailure: the four fields are checked at the boundary", () => {
  it.each([
    { start_time: "7pm" },
    { start_time: "19:00:00" },
    { start_time: "7:00" },
    { start_time: "19:75" },
    { end_date: "2026-12-20", end_time: "27:60" },
    { end_date: "2026-12-20", end_time: "10pm" },
    { start_date: "20 Dec 2026" },
    { start_date: "2026-02-30" },
    { end_date: "2026-12-2" },
  ])("%j is no answer, and the call log says failed", async (field) => {
    answer({ ...WELL_FORMED, ...field });

    const out = await callDeepSeekWithFailure("nparks", "Sun 20 Dec", { title: "Guided walk" });

    expect(out).toEqual({ response: null, failure: "unparseable" });
    expect(ledger.calls().map((c) => c.outcome)).toEqual(["failed"]);
  });

  it("keeps an answer in the prompt's format, nulls included", async () => {
    answer({
      start_date: "2026-12-20",
      start_time: "19:00",
      end_date: "2026-12-20",
      end_time: null,
    });

    const out = await callDeepSeekWithFailure("nparks", "Sun 20 Dec, 7pm", {
      title: "Guided walk",
    });

    expect(out.response?.extracted.start_time).toBe("19:00");
    expect(ledger.calls().map((c) => c.outcome)).toEqual(["resolved"]);
  });

  // sistic reads an hour past 23 as the next day on purpose (normalizeOverflowTime,
  // 391dacf1: "some SISTIC/DeepSeek responses use entertainment-industry
  // midnight-rollover notation"), so its detail call asks for those hours to pass.
  it('keeps an hour past 23 ("27:00"), which sistic normalizes to the next day', async () => {
    answer({ ...WELL_FORMED, start_time: "27:00" });

    const out = await callDeepSeekWithFailure("sistic", "Late show", {
      title: "Late show",
      keepHoursPastMidnight: ["start_time"],
    });

    expect(out.response?.extracted.start_time).toBe("27:00");
  });

  // Only a learn call's `rule` is read, and a null learn response is reported
  // nowhere (scraper-workflow.md, "the null return is overloaded").
  it("does not check a rule-learning call's fields, so its rule still comes back", async () => {
    const rule = {
      pattern_name: "sgt_7pm",
      regex_pattern: "\\d+pm",
      extract_function: "return null;",
      examples: ["Sun 20 Dec, 7pm"],
    };
    answer({ ...WELL_FORMED, start_time: "7pm" }, rule);

    const out = await callDeepSeekWithFailure("nparks", "Sun 20 Dec, 7pm", { learnRule: true });

    expect(out.response?.rule).toEqual(rule);
  });
});

describe("#285 processAutoFix: a time that is not HH:MM", () => {
  it.each(["7pm", "19:00:00", "7:00"])(
    "start_time %j does not become an unreadable start or a cache row",
    async (t) => {
      answer({ ...WELL_FORMED, start_time: t });

      const result = await processAutoFix("nparks", `Sun 20 Dec, ${t}`);

      expect(result.startTime, "processAutoFix startTime").toSatisfy(readable);
      expect(result.resolved).toBe(false);
      expect(putCachedDeepSeekDate).not.toHaveBeenCalled();
    },
  );
});

// Before #285 an empty string was falsy at every reader, so `start_time: ""`
// fell to 00:00 of that day and `end_date: ""` meant no end. The check reads it
// as absent, so the answer still resolves to what it did before the fix.
describe('#285 processAutoFix: an empty-string field ("") is absent, as before the fix', () => {
  it("resolves to 00:00 of the day with no end, and caches it", async () => {
    answer({ start_date: "2026-12-20", start_time: "", end_date: "", end_time: "" });

    const result = await processAutoFix("nparks", "Sun 20 Dec");

    expect(result.resolved).toBe(true);
    expect(result.startTime).toBe("2026-12-20T00:00:00+08:00");
    expect(result.endTime).toBeNull();
    expect(putCachedDeepSeekDate).toHaveBeenCalledTimes(1);
  });
});

describe("#285 applyDateAutoFix: a time that is not HH:MM", () => {
  it("leaves the event as it was and reports no auto-resolved date", async () => {
    answer({ ...WELL_FORMED, start_time: "7pm" });
    const event = makeScraperEvent({
      title: "Guided walk",
      source: "nparks",
      source_id: "walk-1",
      start_time: "2026-12-20T00:00:00+08:00",
      raw_date_text: "Sun 20 Dec, 7pm",
    });

    await applyDateAutoFix(event, "nparks");

    expect(event.start_time, `review_status=${event.review_status}`).toBe(
      "2026-12-20T00:00:00+08:00",
    );
    expect(event.review_status).toBeUndefined();
    expect(getAutoFixSnapshot().date.autoResolved).toEqual([]);
  });
});
