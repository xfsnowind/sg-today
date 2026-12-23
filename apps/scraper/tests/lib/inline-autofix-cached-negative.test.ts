/**
 * A cached "no single date" answer must keep the event in the review queue.
 *
 * This is the regression the negative-answer cache could have caused, pinned so
 * it cannot happen quietly. `applyDateAutoFix` decided whether to queue an
 * event by testing `result.deepseekResponse !== null` — a proxy for "an answer
 * exists" that held only while a negative answer could never come from the
 * cache (the cached branch has no response object to replay, so it returns
 * null). Make negatives cacheable without fixing that test and the second run
 * onward would:
 *
 *   - leave `review_status` unset instead of "needs_review", and
 *   - drop the event from the digest's "Needs review" count,
 *
 * while /admin/review still listed it. A cost fix would have quietly shrunk the
 * operator's queue — the exact shape of thing this codebase keeps rediscovering
 * from the digest weeks later.
 *
 * The 2026-09-05 subject was "1 need review", and that one event (sportshub
 * "The Rally On Tour", raw_date_text "Multiple dates", confidence 95) is the
 * only row in the live queue. It must still be there tomorrow, for free.
 *
 * Runs two scrape days over the real modules: DeepSeek is stubbed at `fetch`
 * and `deepseek_date_cache` lives in the PostgREST fake. That an event with no
 * answer at all is not queued is pinned in inline-autofix.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: { deepseek_date_cache: { unique: [["source", "raw_text_hash"]] } },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { applyDateAutoFix } from "../../src/lib/autofix/inline-autofix.js";
import { getAutoFixSnapshot, resetAutoFixBuffer } from "../../src/lib/autofix/autofix-buffer.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";

const NO_SINGLE_DATE = {
  extracted: { start_date: null, start_time: null, end_date: null, end_time: null },
  is_reusable: false,
  rule_feasible: false,
  confidence: 95,
  rule: null,
};

const askDeepSeek = vi.fn(async () =>
  Response.json({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify(NO_SINGLE_DATE) } }],
  }),
);

/** One scrape of the event in a new process: what one run remembers is gone, the tables stay. */
async function scrapeRally(): Promise<ScraperEvent> {
  resetAutoFixBuffer();
  clearScrapeSessionDedup();
  const event: ScraperEvent = {
    title: "The Rally On Tour",
    source: "sportshub",
    source_id: "rally-on-tour",
    raw_date_text: "Multiple dates",
    start_time: "2026-10-01T00:00:00+08:00",
    category: ["sports"],
    is_free: false,
  };
  await applyDateAutoFix(event, "sportshub");
  return event;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-04T19:00:00Z"));
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubEnv("SKIP_DEEPSEEK", "");
  vi.stubGlobal("fetch", askDeepSeek);
  askDeepSeek.mockClear();
  db.reset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("applyDateAutoFix with a cached negative answer", () => {
  it("queues the event for review the next day too, off the cached answer", async () => {
    const queued = {
      autoResolved: [],
      needsReview: [
        {
          title: "The Rally On Tour",
          source: "sportshub",
          rawText: "Multiple dates",
          confidence: 95,
        },
      ],
      rulesSaved: 0,
    };

    expect((await scrapeRally()).review_status).toBe("needs_review");
    expect(getAutoFixSnapshot().date).toEqual(queued);
    expect(askDeepSeek).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date("2026-09-05T19:00:00Z"));
    expect((await scrapeRally()).review_status).toBe("needs_review");
    expect(getAutoFixSnapshot().date).toEqual(queued);
    expect(askDeepSeek).toHaveBeenCalledTimes(1); // not asked again
  });
});
