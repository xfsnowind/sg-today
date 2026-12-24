import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ScraperEvent } from "@sg-today/types";
import { deepseekLedger, type DeepSeekLedger } from "../helpers/deepseek-ledger.js";

// The date, price and occurrence backstops run on the real auto-fix, price-auto-fix,
// deepseek, cache, rule and buffer modules. DeepSeek is stubbed at `fetch`
// (what the service receives) and Supabase is the shared PostgREST fake, so a
// case asserts what a caller sees: the event's fields, the calls the digest
// bills, the buffer the digest prints and the rows left in the tables.
const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: {
      deepseek_date_cache: { unique: [["source", "raw_text_hash"]] },
      date_format_rules: { unique: [["source", "regex_pattern"]] },
    },
  });
});

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));
// The real ones, unless a case makes one throw: nothing known makes them.
vi.mock("../../src/lib/autofix/auto-fix.js", async (original) => {
  const actual = await original<typeof import("../../src/lib/autofix/auto-fix.js")>();
  return { ...actual, processAutoFix: vi.fn(actual.processAutoFix) };
});
vi.mock("../../src/lib/price/price-auto-fix.js", async (original) => {
  const actual = await original<typeof import("../../src/lib/price/price-auto-fix.js")>();
  return { ...actual, processPriceAutoFix: vi.fn(actual.processPriceAutoFix) };
});

import { processAutoFix } from "../../src/lib/autofix/auto-fix.js";
import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import { processPriceAutoFix } from "../../src/lib/price/price-auto-fix.js";
import { applyPriceAutoFix } from "../../src/lib/price/price-backstop.js";
import { applyOccurrenceAutoFix } from "../../src/lib/occurrences/occurrence-backstop.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import { getAutoFixSnapshot, resetAutoFixBuffer } from "../../src/lib/autofix/autofix-buffer.js";
import { hashRawText } from "../../src/lib/deepseek/deepseek-cache.js";
import { _resetDeepSeekThrottle } from "../../src/lib/deepseek/deepseek.js";
import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { renderHealthDigest } from "./render-digest.js";

const NOW = "2026-04-01T00:00:00.000Z";

type Ask = "date" | "learn" | "price";

/**
 * Which DeepSeek request this is, read off the prompt it sends. The price
 * prompt quotes "Raw price prose"; of the two date prompts, only the
 * rule-learning one asks for a JavaScript function body.
 */
function askOf(body: { messages: { content: string }[] }): Ask {
  const prompt = body.messages.map((m) => m.content).join("\n");
  if (prompt.includes("Raw price prose")) return "price";
  if (prompt.includes("generate a JavaScript function body")) return "learn";
  return "date";
}

/**
 * What each DeepSeek request carried as event text: the `<untrusted_data>`
 * block of its user message, in request order. Reset before every case.
 */
let sent: { ask: Ask; text: string | undefined }[] = [];

function sentText(body: { messages: { role: string; content: string }[] }): string | undefined {
  const user = body.messages.find((m) => m.role === "user")?.content ?? "";
  return /<untrusted_data>([\s\S]*?)<\/untrusted_data>/.exec(user)?.[1];
}

/**
 * Answer every DeepSeek request of a kind with that kind's answer, and record
 * the text it sent in `sent`. A request of a kind with no answer fails: the
 * call is billed as `failed`, which the case's billed-calls assertion reports.
 */
function stubDeepSeek(answers: Partial<Record<Ask, unknown>>): void {
  const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    const ask = askOf(body);
    sent.push({ ask, text: sentText(body) });
    if (!(ask in answers)) throw new Error(`no DeepSeek ${ask} answer set for this case`);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answers[ask]) } }],
      }),
    } as unknown as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
}

interface Extracted {
  start_date: string | null;
  start_time: string | null;
  end_date: string | null;
  end_time: string | null;
}

/** A date answer whose format cannot become a rule, so no phase-2 call follows. */
function dateAnswer(extracted: Partial<Extracted>, confidence: number) {
  return {
    extracted: { start_date: null, start_time: null, end_date: null, end_time: null, ...extracted },
    is_reusable: false,
    rule_feasible: false,
    confidence,
    rule: null,
  };
}

function priceAnswer(
  extracted: { min: number | null; max: number | null; isFree: boolean },
  confidence: number,
  rule: unknown = null,
) {
  return {
    extracted: { currency: "SGD", ...extracted },
    is_reusable: rule !== null,
    confidence,
    rule,
  };
}

/** One row of the digest's "Calls by event" list: a single-attempt call, no usage block. */
function billed(source: string, kind: string, title: string, outcome: string) {
  return { source, kind, title, outcome, attempts: 1 };
}

/** A reusable date rule that passes the safety gates and its own example. */
const DATE_RULE = {
  pattern_name: "weekday_d_apr_yyyy_hpm",
  regex_pattern: "^[A-Z][a-z]{2}, \\d{1,2} Apr \\d{4}, \\d{1,2}pm$",
  extract_function:
    'const m = text.match(/(\\d{1,2}) Apr (\\d{4}), (\\d{1,2})pm/); return m ? { date: m[2] + "-04-" + m[1].padStart(2, "0"), start: (Number(m[3]) + 12) + ":00" } : null;',
  examples: ["Sun, 5 Apr 2026, 2pm"],
};

/** A confident date answer for "Sun, 5 Apr 2026, 2pm" whose format is worth a rule. */
const REUSABLE_DATE_ANSWER = {
  ...dateAnswer({ start_date: "2026-04-05", start_time: "14:00" }, 90),
  is_reusable: true,
  rule_feasible: true,
};

const PRICE_RULE = {
  pattern_name: "adults_premium",
  regex_pattern: "Adults: \\$\\d+, Premium: \\$\\d+",
  extract_function:
    'const m = text.match(/Adults: \\$(\\d+), Premium: \\$(\\d+)/); return m ? { min: Number(m[1]), max: Number(m[2]), currency: "SGD" } : null;',
  examples: ["Adults: $25, Premium: $50"],
};

/** A `deepseek_date_cache` row for the occurrence backstop, written today. */
function cachedOccurrence(source: string, rawText: string, confidence: number) {
  const key = `occurrence:${source}`;
  return {
    source: key,
    raw_text_hash: hashRawText(key, rawText),
    raw_text_sample: rawText,
    start_time: null,
    end_time: null,
    confidence,
    is_recurring: false,
    occurrence_dates: null,
    created_at: NOW,
    last_hit_at: NOW,
  };
}

function makeEvent(overrides: Partial<ScraperEvent> = {}): ScraperEvent {
  return {
    title: "Test Event",
    start_time: "2026-04-10T00:00:00+08:00",
    end_time: null,
    is_free: false,
    is_sold_out: false,
    category: ["others"],
    source: "nparks",
    source_id: "test-1",
    raw_date_text: "Sun, 5 Apr 2026, 2pm",
    review_status: null,
    ...overrides,
  } as ScraperEvent;
}

let deepseek: DeepSeekLedger;

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubEnv("DEEPSEEK_RETRY_BASE_MS", "1");
  vi.stubEnv("SKIP_DEEPSEEK", "");
  vi.stubEnv("PRICE_ASKED_COLUMN", "");
  _resetDeepSeekThrottle();
  deepseek = await deepseekLedger();
  db.reset();
  clearScrapeSessionDedup();
  clearRuleCache();
  resetAutoFixBuffer();
  sent = [];
  // No answers: a case that must not reach DeepSeek fails loudly if it does.
  stubDeepSeek({});
});

afterEach(() => {
  clearScrapeSessionDedup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("applyDateAutoFix", () => {
  it("is a no-op when raw_date_text is null", async () => {
    const event = makeEvent({ raw_date_text: null });
    const before = { ...event };

    await applyDateAutoFix(event, "nparks");

    expect(deepseek.calls()).toEqual([]);
    expect(event).toEqual(before);
  });

  it("applies start_time + sets review_status='auto_resolved' on confident DeepSeek answer", async () => {
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-04-05", start_time: "14:00" }, 90) });

    const event = makeEvent();
    await applyDateAutoFix(event, "nparks");

    // Title is forwarded so the email digest's per-event DeepSeek call log can
    // label the call with the event rather than a raw-text excerpt.
    expect(deepseek.calls()).toEqual([billed("nparks", "date", "Test Event", "resolved")]);
    expect(sent).toEqual([{ ask: "date", text: "Sun, 5 Apr 2026, 2pm" }]);
    expect(event.start_time).toBe("2026-04-05T14:00:00+08:00");
    expect(event.review_status).toBe("auto_resolved");
  });

  it("applies end_time when DeepSeek provides one", async () => {
    stubDeepSeek({
      date: dateAnswer(
        {
          start_date: "2026-04-05",
          start_time: "14:00",
          end_date: "2026-04-05",
          end_time: "16:00",
        },
        75,
      ),
    });

    const event = makeEvent();
    await applyDateAutoFix(event, "nparks");

    expect(event.end_time).toBe("2026-04-05T16:00:00+08:00");
  });

  it("sets review_status='needs_review' when DeepSeek answered but resolved=false (low confidence)", async () => {
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-04-05" }, 40) });

    const event = makeEvent();
    const originalStart = event.start_time;
    await applyDateAutoFix(event, "nparks");

    expect(deepseek.calls()).toEqual([billed("nparks", "date", "Test Event", "low-confidence")]);
    expect(event.start_time).toBe(originalStart);
    expect(event.review_status).toBe("needs_review");
  });

  it("is a no-op when DeepSeek is short-circuited (deepseekResponse=null)", async () => {
    vi.stubEnv("SKIP_DEEPSEEK", "1");

    const event = makeEvent({ review_status: null });
    await applyDateAutoFix(event, "nparks");

    expect(deepseek.calls()).toEqual([]);
    expect(event.review_status).toBeNull();
  });

  it("dedups identical (source, raw_date_text) within one scrape session", async () => {
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-04-05", start_time: "14:00" }, 80) });

    const e1 = makeEvent({ source_id: "a" });
    const e2 = makeEvent({ source_id: "b" });
    const e3 = makeEvent({ source_id: "c" });

    await Promise.all([
      applyDateAutoFix(e1, "nparks"),
      applyDateAutoFix(e2, "nparks"),
      applyDateAutoFix(e3, "nparks"),
    ]);

    expect(deepseek.calls()).toEqual([billed("nparks", "date", "Test Event", "resolved")]);
    expect(e1.start_time).toBe("2026-04-05T14:00:00+08:00");
    expect(e2.start_time).toBe("2026-04-05T14:00:00+08:00");
    expect(e3.start_time).toBe("2026-04-05T14:00:00+08:00");
  });
});

describe("applyPriceAutoFix", () => {
  it("is a no-op when snippet is empty", async () => {
    const event = makeEvent({ price_min: null, price_max: null });
    const before = { ...event };

    await applyPriceAutoFix(event, "visitsg", "");

    expect(deepseek.calls()).toEqual([]);
    expect(event).toEqual(before);
  });

  it("applies price_min, price_max, currency, is_free on confident DeepSeek answer", async () => {
    stubDeepSeek({ price: priceAnswer({ min: 25, max: 50, isFree: false }, 90) });

    const event = makeEvent({
      price_min: null,
      price_max: null,
      is_free: false,
    });
    const before = { ...event };
    await applyPriceAutoFix(event, "visitsg", "Adults: $25, Premium: $50");

    // Title forwarded for the digest's per-event call log.
    expect(deepseek.calls()).toEqual([billed("visitsg", "price", "Test Event", "resolved")]);
    expect(sent).toEqual([{ ask: "price", text: "Adults: $25, Premium: $50" }]);
    expect(event).toEqual({
      ...before,
      price_min: 25,
      price_max: 50,
      currency: "SGD",
      is_free: false,
      raw_price_text: "Adults: $25, Premium: $50",
      price_asked_at: NOW,
    });
  });

  it("sets is_free=true when extracted.isFree is true (free admission)", async () => {
    stubDeepSeek({ price: priceAnswer({ min: 0, max: 0, isFree: true }, 85) });

    const event = makeEvent({ is_free: false, price_min: null });
    await applyPriceAutoFix(event, "mandai", "Free admission");

    expect(event.is_free).toBe(true);
    expect(event.price_min).toBe(0);
    expect(event.price_max).toBe(0);
  });

  it("leaves the price fields alone when DeepSeek answered with low confidence", async () => {
    stubDeepSeek({ price: priceAnswer({ min: 30, max: 30, isFree: false }, 40) });

    const event = makeEvent({
      price_min: null,
      price_max: null,
      is_free: false,
    });
    const before = { ...event };
    await applyPriceAutoFix(event, "visitsg", "Pricing TBC");

    // Only the "asked" stamp is written, so the same prose is not re-billed.
    expect(event).toEqual({ ...before, raw_price_text: "Pricing TBC", price_asked_at: NOW });
  });

  it("is a no-op when DeepSeek is short-circuited (deepseekResponse=null)", async () => {
    vi.stubEnv("SKIP_DEEPSEEK", "1");

    const event = makeEvent({
      price_min: null,
      price_max: null,
      is_free: false,
    });
    const before = { ...event };
    await applyPriceAutoFix(event, "visitsg", "$30 admission");

    expect(deepseek.calls()).toEqual([]);
    expect(event).toEqual(before);
  });

  it("dedups identical (source, snippet) within one scrape session", async () => {
    stubDeepSeek({ price: priceAnswer({ min: 15, max: 15, isFree: false }, 80) });

    const e1 = makeEvent({ source_id: "a", price_min: null });
    const e2 = makeEvent({ source_id: "b", price_min: null });
    const e3 = makeEvent({ source_id: "c", price_min: null });

    await Promise.all([
      applyPriceAutoFix(e1, "visitsg", "$15 ticket"),
      applyPriceAutoFix(e2, "visitsg", "$15 ticket"),
      applyPriceAutoFix(e3, "visitsg", "$15 ticket"),
    ]);

    expect(deepseek.calls()).toEqual([billed("visitsg", "price", "Test Event", "resolved")]);
    expect(e1.price_min).toBe(15);
    expect(e2.price_min).toBe(15);
    expect(e3.price_min).toBe(15);
  });

  it("does NOT collide with applyDateAutoFix's dedup map even for identical strings", async () => {
    // Theoretical key-collision test: same source, same string passed
    // both as raw_date_text and as price snippet. Verify both helpers
    // produce their own DeepSeek call (separate dedup namespaces).
    stubDeepSeek({
      date: dateAnswer({ start_date: "2026-04-05", start_time: "14:00" }, 80),
      price: priceAnswer({ min: 25, max: 25, isFree: false }, 80),
    });

    // Pathological: same source, same string fed to both helpers.
    const e1 = makeEvent({ raw_date_text: "$25" });
    const e2 = makeEvent({ price_min: null });

    await applyDateAutoFix(e1, "visitsg");
    await applyPriceAutoFix(e2, "visitsg", "$25");

    // Both DeepSeek call sites fired exactly once — neither cached the
    // other's promise.
    expect(deepseek.calls()).toEqual([
      billed("visitsg", "date", "Test Event", "resolved"),
      billed("visitsg", "price", "Test Event", "resolved"),
    ]);
    expect(e1.start_time).toBe("2026-04-05T14:00:00+08:00");
    expect(e2.price_min).toBe(25);
  });
});

// Their callers run them through `mapWithConcurrency`, which hands an error back as
// a result that nobody read (#713).
describe.each([
  {
    backstop: "date",
    breakIt: () => vi.mocked(processAutoFix).mockRejectedValueOnce(new Error("no such field")),
    run: (event: ScraperEvent) => applyDateAutoFix(event, "gbtb"),
    detail:
      "the date backstop threw — an event whose dates did not parse gets no date from it this run",
  },
  {
    backstop: "price",
    breakIt: () => vi.mocked(processPriceAutoFix).mockRejectedValueOnce(new Error("no such field")),
    run: (event: ScraperEvent) => applyPriceAutoFix(event, "gbtb", "From $25"),
    detail:
      "the price backstop threw — an event whose price did not parse gets none from it this run",
  },
])("a $backstop backstop that throws", ({ backstop, breakIt, run, detail }) => {
  it("leaves its events as they were, and the digest says so once", async () => {
    const logged = vi.spyOn(console, "warn").mockImplementation(() => {});
    resetStructureWarnings();
    breakIt();
    // The two share a text, so they share the call that throws.
    const events = [makeEvent({ source_id: "a", title: "Tulipmania" }), makeEvent()];
    const before = structuredClone(events);

    await Promise.all(events.map(run));

    expect(events).toEqual(before);
    const warnings = drainStructureWarnings();
    expect(warnings).toEqual([
      {
        source: "gbtb",
        selector: `${backstop} backstop`,
        detail,
        sample: "no such field",
        kind: "database",
        count: 2,
      },
    ]);
    const { text } = await renderHealthDigest({ structureWarnings: warnings });
    expect(text).toContain("database step failed: gbtb");
    expect(logged).toHaveBeenCalledWith(
      `[gbtb] ${backstop} auto-fix failed for "Tulipmania" (continuing): no such field`,
    );
    logged.mockRestore();
  });
});

describe("applyOccurrenceAutoFix", () => {
  it("is a no-op when raw_date_text is null", async () => {
    const event = makeEvent({ raw_date_text: null });

    await applyOccurrenceAutoFix(event, "esplanade");

    expect(deepseek.calls()).toEqual([]);
    expect(event._pendingOccurrences).toBeUndefined();
  });

  it("is a no-op when event already has _pendingOccurrences", async () => {
    const event = makeEvent({
      raw_date_text: "Every Saturday",
      _pendingOccurrences: [{ date: "2026-04-13", start_time: "10:00", end_time: "12:00" }],
    });

    await applyOccurrenceAutoFix(event, "esplanade");

    expect(deepseek.calls()).toEqual([]);
    expect(event._pendingOccurrences).toEqual([
      { date: "2026-04-13", start_time: "10:00", end_time: "12:00" },
    ]);
  });

  it("mutates _pendingOccurrences with single row on confident DeepSeek answer", async () => {
    stubDeepSeek({
      date: dateAnswer({ start_date: "2026-04-13", start_time: "10:00", end_time: "12:00" }, 90),
    });

    const event = makeEvent({ raw_date_text: "Every Saturday until June" });
    await applyOccurrenceAutoFix(event, "esplanade");

    // Title forwarded for the digest's per-event call log, under the
    // occurrence kind.
    expect(deepseek.calls()).toEqual([billed("esplanade", "occurrence", "Test Event", "resolved")]);
    expect(sent).toEqual([{ ask: "date", text: "Every Saturday until June" }]);
    expect(event._pendingOccurrences).toEqual([
      { date: "2026-04-13", start_time: "10:00", end_time: "12:00" },
    ]);
  });

  it("handles missing start_time / end_time in DeepSeek response (date-only single occurrence)", async () => {
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-04-13" }, 85) });

    const event = makeEvent({ raw_date_text: "Saturdays in April" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(event._pendingOccurrences).toEqual([
      { date: "2026-04-13", start_time: null, end_time: null },
    ]);
  });

  it("is a no-op when DeepSeek confidence is below 80 (stricter threshold than date autofix)", async () => {
    // ≥ 70 (date threshold) but < 80 (occurrence threshold)
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-04-13", start_time: "10:00" }, 75) });

    const event = makeEvent({ raw_date_text: "Some recurring text" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(event._pendingOccurrences).toBeUndefined();
  });

  // 🚨 The 70–79 band is the expensive one: too low to apply, and until now
  // never cached, so every scrape re-asked and re-paid forever. That is
  // exactly the shape CLAUDE.md names — "confirming answers must be cached,
  // not just corrections — caching only changes IS the bug that re-billed 89%
  // of suspicious events every run".
  //
  // Measured 2026-09-04: one gbtb event ("Various Timings" over a 39-day
  // span) cost 11,243 tokens, scored 70–79, was discarded, and left no cache
  // row — so it was billed again on the next run.
  it("caches an answer it REJECTS, so the same text is never re-billed", async () => {
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-04-13", start_time: "10:00" }, 75) });

    const event = makeEvent({ raw_date_text: "Various Timings" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(event._pendingOccurrences).toBeUndefined();
    // Namespaced so a rejected occurrence answer cannot be served to the date
    // path, which applies at a LOWER threshold (70) and would accept it.
    expect(db.rows("deepseek_date_cache")).toEqual([
      {
        source: "occurrence:esplanade",
        raw_text_hash: hashRawText("occurrence:esplanade", "Various Timings"),
        raw_text_sample: "Various Timings",
        start_time: "2026-04-13T10:00:00+08:00",
        end_time: null,
        confidence: 75,
        is_recurring: false,
        occurrence_dates: ["2026-04-13"],
        created_at: NOW,
        last_hit_at: NOW,
      },
    ]);

    // The next run asks about the same text and pays nothing.
    clearScrapeSessionDedup();
    await applyOccurrenceAutoFix(makeEvent({ raw_date_text: "Various Timings" }), "esplanade");
    expect(deepseek.calls()).toEqual([billed("esplanade", "occurrence", "Test Event", "resolved")]);
  });

  it("serves a cached answer instead of calling DeepSeek again", async () => {
    db.reset({ deepseek_date_cache: [cachedOccurrence("esplanade", "Various Timings", 75)] });

    const event = makeEvent({ raw_date_text: "Various Timings" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(deepseek.calls()).toEqual([]);
    expect(event._pendingOccurrences).toBeUndefined();
  });

  it("is a no-op when DeepSeek returns null (SKIP_DEEPSEEK / no API key)", async () => {
    vi.stubEnv("SKIP_DEEPSEEK", "1");

    const event = makeEvent({ raw_date_text: "Some recurring text" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(deepseek.calls()).toEqual([]);
    expect(event._pendingOccurrences).toBeUndefined();
  });

  it("is a no-op when DeepSeek answer has no start_date", async () => {
    // start_date missing
    stubDeepSeek({ date: dateAnswer({ start_time: "10:00" }, 95) });

    const event = makeEvent({ raw_date_text: "Time but no date prose" });
    await applyOccurrenceAutoFix(event, "esplanade");

    expect(event._pendingOccurrences).toBeUndefined();
  });

  it("dedups identical (source, raw_date_text) within one scrape session", async () => {
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-04-13", start_time: "10:00" }, 85) });

    const e1 = makeEvent({ raw_date_text: "Every Saturday", source_id: "a" });
    const e2 = makeEvent({ raw_date_text: "Every Saturday", source_id: "b" });
    const e3 = makeEvent({ raw_date_text: "Every Saturday", source_id: "c" });

    await Promise.all([
      applyOccurrenceAutoFix(e1, "esplanade"),
      applyOccurrenceAutoFix(e2, "esplanade"),
      applyOccurrenceAutoFix(e3, "esplanade"),
    ]);

    expect(deepseek.calls()).toEqual([billed("esplanade", "occurrence", "Test Event", "resolved")]);
    const occurrence = [{ date: "2026-04-13", start_time: "10:00", end_time: null }];
    expect(e1._pendingOccurrences).toEqual(occurrence);
    expect(e2._pendingOccurrences).toEqual(occurrence);
    expect(e3._pendingOccurrences).toEqual(occurrence);
  });

  it("does NOT collide with applyDateAutoFix's dedup map (separate occurrence: namespace)", async () => {
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-04-13", start_time: "10:00" }, 90) });

    // Same source, byte-identical raw_date_text fed to both helpers.
    const e1 = makeEvent({ raw_date_text: "Every Saturday" });
    const e2 = makeEvent({ raw_date_text: "Every Saturday" });

    await applyDateAutoFix(e1, "esplanade");
    await applyOccurrenceAutoFix(e2, "esplanade");

    // Both DeepSeek call sites fired exactly once — neither cached the
    // other's promise (date dedup uses bare source; occurrence dedup
    // uses 'occurrence:${source}' prefix).
    expect(deepseek.calls()).toEqual([
      billed("esplanade", "date", "Test Event", "resolved"),
      billed("esplanade", "occurrence", "Test Event", "resolved"),
    ]);
    expect(e1.start_time).toBe("2026-04-13T10:00:00+08:00");
    expect(e2._pendingOccurrences).toEqual([
      { date: "2026-04-13", start_time: "10:00", end_time: null },
    ]);
  });

  it("skips DeepSeek when DB already has occurrences for the event", async () => {
    // Regression guard: prior scrape persisted 8 occurrences via
    // parseOccurrenceText. This scrape's parseOccurrenceText fails, so
    // applyOccurrenceAutoFix is reached. Without the DB guard, DeepSeek
    // would return 1 row and the post-loop's DELETE+INSERT would shrink
    // the schedule from 8 → 1.
    db.reset({
      events: [{ id: "uuid-existing", source: "esplanade", source_id: "X1" }],
      event_occurrences: Array.from({ length: 8 }, (_, i) => ({
        id: `occ-${i}`,
        event_id: "uuid-existing",
      })),
    });

    const event = makeEvent({
      source_id: "X1",
      is_recurring: true,
      raw_date_text: "every Sat",
    });

    await applyOccurrenceAutoFix(event, "esplanade");

    expect(deepseek.calls()).toEqual([]);
    expect(event._pendingOccurrences).toBeUndefined();
  });

  it("calls DeepSeek when event is new (no DB row)", async () => {
    // Brand-new event — events lookup returns null, so the DB guard
    // doesn't short-circuit. DeepSeek runs and populates the backstop
    // single occurrence as usual.
    stubDeepSeek({
      date: dateAnswer({ start_date: "2026-04-13", start_time: "10:00", end_time: "12:00" }, 90),
    });

    const event = makeEvent({
      source_id: "NEW1",
      is_recurring: true,
      raw_date_text: "Every Saturday",
    });

    await applyOccurrenceAutoFix(event, "esplanade");

    expect(deepseek.calls()).toEqual([billed("esplanade", "occurrence", "Test Event", "resolved")]);
    expect(sent).toEqual([{ ask: "date", text: "Every Saturday" }]);
    expect(event._pendingOccurrences).toEqual([
      { date: "2026-04-13", start_time: "10:00", end_time: "12:00" },
    ]);
  });
});

// #274: the guard reads the stored row and counts its occurrences before asking
// DeepSeek. supabase-js resolves a failed read as `{ data: null, error }` or
// `{ count: null, error }`, which the guard read as "no row" / "no occurrences":
// it paid for a call and set a one-row `_pendingOccurrences`, which
// persistPendingOccurrences then wrote over the stored 12-row schedule.
describe("applyOccurrenceAutoFix when a guard read fails (#274)", () => {
  const TIMEOUT = "canceling statement due to statement timeout";
  const RAW = "Every Sat, 3 Jan - 28 Mar 2027, 2pm";

  function stored(sourceId: string, rowId: string) {
    return {
      events: [{ id: rowId, source: "esplanade", source_id: sourceId }],
      event_occurrences: Array.from({ length: 12 }, (_, i) => ({
        id: `${rowId}-occ-${i}`,
        event_id: rowId,
      })),
    };
  }

  function recurring(sourceId: string): ScraperEvent {
    return makeEvent({
      source: "esplanade",
      source_id: sourceId,
      is_recurring: true,
      raw_date_text: RAW,
    });
  }

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    resetStructureWarnings();
    db.reset(stored("X1", "uuid-existing"));
    // A confident one-row answer: what would replace the stored schedule.
    stubDeepSeek({ date: dateAnswer({ start_date: "2027-01-03", start_time: "14:00" }, 95) });
  });

  afterEach(() => {
    vi.mocked(console.warn).mockRestore();
  });

  it.each([
    ["the row read returns a PostgREST error", "events", { error: { message: TIMEOUT } }, TIMEOUT],
    [
      "the row read's fetch throws",
      "events",
      { fetchFailed: new TypeError("fetch failed") },
      "TypeError: fetch failed",
    ],
    [
      "the occurrence count returns a PostgREST error",
      "event_occurrences",
      { error: { message: TIMEOUT } },
      TIMEOUT,
    ],
    // A failed HEAD request has no body, so postgrest-js reports `message: ""`.
    [
      "the occurrence count fails with an empty body",
      "event_occurrences",
      { error: { message: "" }, status: 503 },
      "HTTP 503",
    ],
  ])(
    "asks nothing and leaves the stored schedule alone when %s",
    async (_, table, fault, message) => {
      db.fault = (req) => (req.table === table ? fault : undefined);
      const event = recurring("X1");

      await applyOccurrenceAutoFix(event, "esplanade");

      expect(deepseek.calls()).toEqual([]);
      expect(sent).toEqual([]);
      expect(event._pendingOccurrences).toBeUndefined();
      expect(db.rows("deepseek_date_cache")).toEqual([]);
      const [warning, ...rest] = drainStructureWarnings();
      expect(rest).toEqual([]);
      expect(warning).toMatchObject({
        source: "esplanade",
        kind: "database",
        sample: message,
        count: 1,
      });
      // The run log names the event.
      expect(vi.mocked(console.warn).mock.calls.flat().join("\n")).toContain("X1");
    },
  );

  it("puts one database line in the digest for every event whose read failed", async () => {
    db.reset({
      events: [...stored("X1", "uuid-1").events, ...stored("X2", "uuid-2").events],
    });
    db.fault = (req) => (req.table === "events" ? { error: { message: TIMEOUT } } : undefined);

    await applyOccurrenceAutoFix(recurring("X1"), "esplanade");
    await applyOccurrenceAutoFix(recurring("X2"), "esplanade");

    expect(deepseek.calls()).toEqual([]);
    const { subject, text } = await renderHealthDigest({
      structureWarnings: drainStructureWarnings(),
    });
    expect(subject).toContain("ACTION REQUIRED");
    expect(text).toContain("Health:   ⛔ database step failed: esplanade");
    expect(text).toMatch(/esplanade: a database step failed \([^)]*occurrence[^)]*\) ×2\./);
    expect(text).toContain(`Saw "${TIMEOUT}".`);
  });

  it("records nothing when both reads succeed and the schedule is stored", async () => {
    const event = recurring("X1");

    await applyOccurrenceAutoFix(event, "esplanade");

    expect(deepseek.calls()).toEqual([]);
    expect(event._pendingOccurrences).toBeUndefined();
    expect(drainStructureWarnings()).toEqual([]);
  });

  it("still backstops a new event, whose row read finds nothing, and records nothing", async () => {
    const event = recurring("NEW1");

    await applyOccurrenceAutoFix(event, "esplanade");

    expect(deepseek.calls()).toEqual([billed("esplanade", "occurrence", "Test Event", "resolved")]);
    expect(event._pendingOccurrences).toEqual([
      { date: "2027-01-03", start_time: "14:00", end_time: null },
    ]);
    expect(drainStructureWarnings()).toEqual([]);
  });
});

describe("autofix-buffer integration — applyDateAutoFix", () => {
  it("records auto-resolved item with ruleSaved=true into the buffer", async () => {
    stubDeepSeek({
      date: REUSABLE_DATE_ANSWER,
      learn: { ...REUSABLE_DATE_ANSWER, rule: DATE_RULE },
    });

    const event = makeEvent({ title: "Spring Workshop" });
    await applyDateAutoFix(event, "nparks");

    const s = getAutoFixSnapshot();
    expect(s.date.autoResolved).toEqual([
      {
        title: "Spring Workshop",
        source: "nparks",
        time: "2026-04-05T14:00:00+08:00",
        ruleSaved: true,
      },
    ]);
    expect(s.date.rulesSaved).toBe(1);
    expect(deepseek.calls()).toEqual([
      billed("nparks", "date", "Spring Workshop", "resolved"),
      billed("nparks", "learn", "Spring Workshop", "resolved"),
    ]);
    expect(sent).toEqual([
      { ask: "date", text: "Sun, 5 Apr 2026, 2pm" },
      { ask: "learn", text: "Sun, 5 Apr 2026, 2pm" },
    ]);
    expect(
      db.rows("date_format_rules").map(({ source, pattern_name, is_active }) => ({
        source,
        pattern_name,
        is_active,
      })),
    ).toEqual([{ source: "nparks", pattern_name: DATE_RULE.pattern_name, is_active: true }]);
  });

  it("records auto-resolved item with ruleSaved=false (low-confidence rule)", async () => {
    stubDeepSeek({
      date: dateAnswer({ start_date: "2026-04-05", start_time: "14:00" }, 75),
    });

    const event = makeEvent({ title: "Edge-case Show" });
    await applyDateAutoFix(event, "sistic");

    const s = getAutoFixSnapshot();
    expect(s.date.autoResolved).toEqual([
      {
        title: "Edge-case Show",
        source: "sistic",
        time: "2026-04-05T14:00:00+08:00",
        ruleSaved: false,
      },
    ]);
    expect(s.date.rulesSaved).toBe(0);
  });

  it("records needs-review item when DeepSeek returned low confidence (resolved=false)", async () => {
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-05-02" }, 40) });

    const event = makeEvent({ title: "Ambiguous Date Event", raw_date_text: "Sat, 2 May" });
    await applyDateAutoFix(event, "gbtb");

    const s = getAutoFixSnapshot();
    expect(s.date.needsReview).toEqual([
      {
        title: "Ambiguous Date Event",
        source: "gbtb",
        rawText: "Sat, 2 May",
        confidence: 40,
      },
    ]);
    expect(s.date.autoResolved).toEqual([]);
  });

  it("does NOT record when DeepSeek is short-circuited (deepseekResponse=null)", async () => {
    vi.stubEnv("SKIP_DEEPSEEK", "1");

    const event = makeEvent();
    await applyDateAutoFix(event, "nparks");

    const s = getAutoFixSnapshot();
    expect(s.date.autoResolved).toEqual([]);
    expect(s.date.needsReview).toEqual([]);
  });

  it("does NOT record when raw_date_text is null", async () => {
    const event = makeEvent({ raw_date_text: null });
    await applyDateAutoFix(event, "nparks");

    const s = getAutoFixSnapshot();
    expect(s.date.autoResolved).toEqual([]);
    expect(s.date.needsReview).toEqual([]);
  });

  it("applyPriceAutoFix records PriceFixItem with old/new prices on resolved=true", async () => {
    stubDeepSeek({ price: priceAnswer({ min: 25, max: 50, isFree: false }, 90, PRICE_RULE) });

    const event = makeEvent({
      title: "Adults: $25, Premium: $50 Show",
      price_min: null,
      price_max: null,
      is_free: false,
    });
    await applyPriceAutoFix(event, "visitsg", "Adults: $25, Premium: $50");

    const s = getAutoFixSnapshot();
    expect(s.price.fixed).toEqual([
      {
        title: "Adults: $25, Premium: $50 Show",
        source: "visitsg",
        oldPrice: { min: null, max: null, isFree: false },
        newPrice: { min: 25, max: 50, currency: "SGD" },
        ruleSaved: true,
      },
    ]);
    expect(s.price.rulesSaved).toBe(1);
    expect(
      db.rows("price_patterns").map(({ source, pattern_name, is_active }) => ({
        source,
        pattern_name,
        is_active,
      })),
    ).toEqual([{ source: "visitsg", pattern_name: PRICE_RULE.pattern_name, is_active: true }]);
  });

  it("applyPriceAutoFix does NOT record when DeepSeek short-circuits or returns low confidence", async () => {
    vi.stubEnv("SKIP_DEEPSEEK", "1");

    const event = makeEvent({ price_min: null, price_max: null });
    await applyPriceAutoFix(event, "mandai", "Adults: $20");

    const s = getAutoFixSnapshot();
    expect(s.price.fixed).toEqual([]);
    expect(s.price.rulesSaved).toBe(0);
  });

  it("dedup-shared inline-autofix records every patched event but counts rule save once", async () => {
    // Two events share `raw_date_text` so the dedup wrapper invokes
    // processAutoFix only once. Both events get patched. The buffer
    // should still see BOTH per-event entries (so the email lists every
    // event whose date was fixed), but the `rulesSaved` counter must
    // reflect only the actual DB write — one rule for the whole format,
    // not five "rules saved" for five events sharing it.
    stubDeepSeek({
      date: REUSABLE_DATE_ANSWER,
      learn: { ...REUSABLE_DATE_ANSWER, rule: DATE_RULE },
    });

    const e1 = makeEvent({ title: "Series A", source_id: "a" });
    const e2 = makeEvent({ title: "Series B", source_id: "b" });
    await Promise.all([applyDateAutoFix(e1, "nparks"), applyDateAutoFix(e2, "nparks")]);

    // One extraction and one rule-learning call, both labelled with the
    // event that asked.
    expect(deepseek.calls()).toEqual([
      billed("nparks", "date", "Series A", "resolved"),
      billed("nparks", "learn", "Series A", "resolved"),
    ]);
    const s = getAutoFixSnapshot();
    expect(s.date.rulesSaved).toBe(1);
    expect(db.rows("date_format_rules")).toHaveLength(1);
    // Originator carries ruleSaved=true, sibling carries ruleSaved=false
    // (the rule was saved by the first call; the sibling shared the
    // result but did not trigger a separate DB write).
    expect([...s.date.autoResolved].sort((a, b) => a.title.localeCompare(b.title))).toEqual([
      { title: "Series A", source: "nparks", time: "2026-04-05T14:00:00+08:00", ruleSaved: true },
      { title: "Series B", source: "nparks", time: "2026-04-05T14:00:00+08:00", ruleSaved: false },
    ]);
  });
});

/**
 * A recurring event whose per-day schedule is ALREADY known must not be sent to
 * DeepSeek, and must not land in the review queue (2026-08-26).
 *
 * Four sportshub rows sat in /admin/review every single day — "Fan Swap Zone at
 * Kallang Wave Mall", "OCBC-Great Eastern Pickleball Series", "National Stadium
 * Experience", "BTS World Tour 'Arirang'" — all with `raw_date_text: "Multiple
 * dates"` and `confidence 95`.
 *
 * Nothing was broken. The AEM card carries a machine `dates[]` array, so
 * cardToEvent already built 8/6/4 exact `_pendingOccurrences` before DeepSeek was
 * ever consulted. But the prose "Multiple dates" names no day, so DeepSeek
 * correctly answered "I cannot reduce this to a single date" — high confidence,
 * no `start_date`. `processAutoFix` maps that to `resolved: false`, which
 * `applyDateAutoFix` turned into `needs_review`.
 *
 * So the pipeline paid for a DeepSeek call to be told something it already knew,
 * then flagged a complete event for human review. Verified against production:
 * all three recurring rows had their full occurrence set in `event_occurrences`.
 *
 * The occurrences ARE the date answer. An event carrying them needs neither the
 * call nor the queue.
 */
describe("applyDateAutoFix — events with a known per-day schedule", () => {
  const recurringEvent = (): ScraperEvent =>
    ({
      title: "Fan Swap Zone at Kallang Wave Mall",
      source: "sportshub",
      source_id: "kwm-fan-swap-zone",
      // Date-only placeholder: first and last day, no clock time. This is what
      // makes sports-hub.ts route the event to applyDateAutoFix at all.
      start_time: "2026-10-03T00:00:00.000Z",
      end_time: "2026-12-22T00:00:00.000Z",
      raw_date_text: "Multiple dates",
      is_recurring: true,
      _pendingOccurrences: [
        { date: "2026-10-03" },
        { date: "2026-10-17" },
        { date: "2026-10-18" },
        { date: "2026-12-17" },
        { date: "2026-12-19" },
        { date: "2026-12-22" },
      ],
    }) as unknown as ScraperEvent;

  it("does not call DeepSeek when _pendingOccurrences already lists the days", async () => {
    const event = recurringEvent();
    await applyDateAutoFix(event, "sportshub");
    expect(deepseek.calls()).toEqual([]);
  });

  it("does not flag the event for review", async () => {
    const event = recurringEvent();
    await applyDateAutoFix(event, "sportshub");
    // The four rows this fixes had review_status="needs_review" set here every
    // run, so they never left the queue no matter how often an admin cleared it.
    expect(event.review_status).toBeUndefined();
    expect(getAutoFixSnapshot().date.needsReview).toEqual([]);
  });

  it("leaves the parent span untouched", async () => {
    // The placeholder span is still the right value for the parent row: the
    // occurrences carry the per-day truth, and getEvents renders recurring
    // events FROM event_occurrences.
    const event = recurringEvent();
    await applyDateAutoFix(event, "sportshub");
    expect(event.start_time).toBe("2026-10-03T00:00:00.000Z");
    expect(event.end_time).toBe("2026-12-22T00:00:00.000Z");
  });

  it("still calls DeepSeek for a single-occurrence event", async () => {
    // One occurrence is not a schedule — it is the ordinary case where the date
    // pipeline resolved one day and DeepSeek may still add a real clock time.
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-10-03" }, 40) });
    const event = recurringEvent();
    event._pendingOccurrences = [{ date: "2026-10-03" }];
    await applyDateAutoFix(event, "sportshub");
    expect(deepseek.calls()).toEqual([
      billed("sportshub", "date", "Fan Swap Zone at Kallang Wave Mall", "low-confidence"),
    ]);
  });

  it("still calls DeepSeek when there are no occurrences at all", async () => {
    // The genuinely-unresolved case must keep its backstop. "National Stadium
    // Experience" is this shape: contiguous run, no occurrence rows.
    stubDeepSeek({ date: dateAnswer({}, 95) });
    const event = recurringEvent();
    delete (event as { _pendingOccurrences?: unknown })._pendingOccurrences;
    await applyDateAutoFix(event, "sportshub");
    expect(deepseek.calls()).toEqual([
      billed("sportshub", "date", "Fan Swap Zone at Kallang Wave Mall", "resolved"),
    ]);
    expect(event.review_status).toBe("needs_review");
  });
});

describe("autofix-buffer integration — applyOccurrenceAutoFix", () => {
  // The occurrence backstop reported NOTHING to the digest. `outcomeFor` in
  // deepseek.ts labels a call `resolved` on confidence >= 70, and its comment
  // justifies that by saying a stricter call site's "accept/reject decision is
  // already visible in the auto-resolved / needs-review sections".
  //
  // That premise held for applyDateAutoFix, which calls
  // recordDateAutoResolved / recordDateNeedsReview — but applyOccurrenceAutoFix
  // called neither. So an answer in the 70–79 band printed `resolved` in the
  // email while being silently discarded, and nothing anywhere said so. That
  // is how one 11,243-token call (36% of the day's spend, gbtb "Various
  // Timings") read as a success while persisting nothing.
  //
  // Fixed as an ADD: `outcomeFor` is untouched (deliberate, tested, and
  // correct on its own terms); the backstop now feeds the same buffer the date
  // path already does, which makes the existing "Needs review" section true.
  it("reports a discarded 70–79 answer to the digest instead of staying silent", async () => {
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-04-13", start_time: "10:00" }, 75) });

    const event = makeEvent({
      title: "Race to Sustainability! 2026",
      raw_date_text: "Thu, 22 Oct – Sun, 29 Nov 2026  Various Timings",
    });
    await applyOccurrenceAutoFix(event, "gbtb");

    // Still discarded — this ADD does not lower the bar.
    expect(event._pendingOccurrences).toBeUndefined();

    // The call still reads `resolved`; the needs-review line is what says the
    // answer was thrown away.
    expect(deepseek.calls()).toEqual([
      billed("gbtb", "occurrence", "Race to Sustainability! 2026", "resolved"),
    ]);
    expect(getAutoFixSnapshot().date.needsReview).toEqual([
      {
        title: "Race to Sustainability! 2026",
        source: "gbtb",
        rawText: "Thu, 22 Oct – Sun, 29 Nov 2026  Various Timings",
        confidence: 75,
      },
    ]);
  });

  it("does not report when the answer is accepted", async () => {
    stubDeepSeek({ date: dateAnswer({ start_date: "2026-04-13", start_time: "10:00" }, 95) });

    const event = makeEvent({ raw_date_text: "Every Saturday" });
    await applyOccurrenceAutoFix(event, "gbtb");

    expect(event._pendingOccurrences).toEqual([
      { date: "2026-04-13", start_time: "10:00", end_time: null },
    ]);
    expect(getAutoFixSnapshot().date.needsReview).toEqual([]);
  });

  it("does not report a cache hit — the tokens were already paid once", async () => {
    // A cached rejection must not re-appear in the digest every day; the
    // decision was reported on the run that actually paid for it.
    db.reset({ deepseek_date_cache: [cachedOccurrence("gbtb", "Various Timings", 75)] });

    const event = makeEvent({ raw_date_text: "Various Timings" });
    await applyOccurrenceAutoFix(event, "gbtb");

    expect(deepseek.calls()).toEqual([]);
    expect(getAutoFixSnapshot().date.needsReview).toEqual([]);
  });
});
