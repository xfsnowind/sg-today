/**
 * One malformed DeepSeek answer costs at most its own event, and the digest's
 * call log says `failed`.
 *
 * The answers here are valid JSON with a field that is not in the prompt's
 * format. Postgres refuses such a value together with every other row of the
 * request, so one of them used to fail the upsert of a whole source.
 *
 * Real modules throughout: DeepSeek is stubbed at `fetch`, and the tables live
 * in the PostgREST fake, which refuses what Postgres refuses.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";
import { deepseekLedger, type DeepSeekLedger } from "../helpers/deepseek-ledger.js";
import { makeScraperEvent } from "../helpers/event.js";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  // JS and Postgres agree on the hours: both read 24:00 as the next midnight and
  // refuse 24:30 and 27:00. Only Postgres refuses the year 0000.
  const isTime = (v: unknown) =>
    v == null || (!Number.isNaN(Date.parse(String(v))) && !String(v).startsWith("0000"));
  const isNumber = (v: unknown) => v == null || (v !== "" && Number.isFinite(Number(v)));
  const refuses = (times: string[], numbers: string[]) => (row: Record<string, unknown>) => {
    const bad =
      times.find((column) => !isTime(row[column])) ??
      numbers.find((column) => !isNumber(row[column]));
    return bad && `invalid input syntax for ${bad}: "${String(row[bad])}"`;
  };
  return fakeSupabase({
    schema: {
      events: {
        unique: [["source", "source_id"]],
        defaults: (n) => ({ id: `row-${n}` }),
        refuses: (row) =>
          row.is_free == null
            ? 'null value in column "is_free"'
            : refuses(["start_time", "end_time"], ["price_min", "price_max"])(row),
      },
      deepseek_date_cache: {
        unique: [["source", "raw_text_hash"]],
        refuses: refuses(["start_time", "end_time"], ["confidence"]),
      },
      date_format_rules: { unique: [["source", "regex_pattern"]] },
      price_patterns: { unique: [["source", "regex_pattern"]] },
      deepseek_category_cache: { unique: [["source", "source_id"]] },
    },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { getAutoFixSnapshot, resetAutoFixBuffer } from "../../src/lib/autofix/autofix-buffer.js";
import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import { processBatch } from "../../src/lib/category/category-batch.js";
import { callDeepSeekWithFailure } from "../../src/lib/deepseek/deepseek.js";
import { applyOccurrenceAutoFix } from "../../src/lib/occurrences/occurrence-backstop.js";
import { hydratePriceAskState } from "../../src/lib/price/price-ask-state.js";
import { applyPriceAutoFix } from "../../src/lib/price/price-backstop.js";
import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import { upsertEvents } from "../../src/lib/store/upsert.js";

/** What DeepSeek answers about a text, and what it answers when asked for a rule. */
let answers: Record<string, unknown>;
let learned: unknown;
let requests: number;
let ledger: DeepSeekLedger;

async function newRun(): Promise<void> {
  clearScrapeSessionDedup();
  clearRuleCache();
  resetAutoFixBuffer();
  ledger = await deepseekLedger();
  requests = 0;
}

const outcomes = () => ledger.calls().map((c) => [c.kind, c.outcome]);

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-04-01T00:00:00Z"), toFake: ["Date"] });
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubEnv("SKIP_DEEPSEEK", "");
  vi.stubEnv("DEEPSEEK_MIN_INTERVAL_MS", "0");
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    requests += 1;
    const prompt: string = JSON.parse(init.body).messages[1].content;
    const text = /<untrusted_data>([\s\S]*?)<\/untrusted_data>/.exec(prompt)![1];
    const asksForDateRule = prompt.includes('"HH:MM" and date/endDate are');
    const content = JSON.stringify(asksForDateRule ? learned : answers[text]);
    return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
  });
  db.reset();
  await newRun();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const EVENING = {
  start_date: "2026-04-05",
  start_time: "19:00",
  end_date: "2026-04-05",
  end_time: "22:00",
};
const dateAnswer = (
  extracted: Record<string, unknown> = {},
  rest: Record<string, unknown> = {},
) => ({
  extracted: { ...EVENING, ...extracted },
  is_reusable: false,
  rule_feasible: false,
  confidence: 90,
  rule: null,
  ...rest,
});

const LISTED_START = "2026-04-05T00:00:00+08:00";
function event(id: string, overrides: Partial<ScraperEvent> = {}): ScraperEvent {
  return makeScraperEvent({
    title: `Piano recital ${id}`,
    source: "nparks",
    source_id: id,
    start_time: LISTED_START,
    raw_date_text: id,
    ...overrides,
  });
}

/** Date answers that no reader can use, by what is wrong. */
const MALFORMED_DATES = [
  ["a start past 24:00", dateAnswer({ start_time: "27:00" })],
  ["a start at 24:30", dateAnswer({ start_time: "24:30" })],
  ["an end past 24:00", dateAnswer({ end_time: "26:00" })],
  ["a day in the year 0000", dateAnswer({ start_date: "0000-01-01" })],
  ["a confidence in words", dateAnswer({}, { confidence: "high" })],
  ["no confidence", dateAnswer({}, { confidence: null })],
] as const;

describe("a malformed date answer", () => {
  it.each(MALFORMED_DATES)("%s: the source's other events are written", async (_, malformed) => {
    answers = { bad: malformed, good: dateAnswer() };
    const batch = [event("bad"), event("good")];

    for (const ev of batch) await applyDateAutoFix(ev, "nparks");
    await upsertEvents(batch);

    expect(db.rows("events").map((r) => [r.source_id, r.start_time, r.review_status])).toEqual([
      ["bad", LISTED_START, undefined],
      ["good", "2026-04-05T19:00:00+08:00", "auto_resolved"],
    ]);
    expect(outcomes()).toEqual([
      ["date", "failed"],
      ["date", "resolved"],
    ]);
    // The digest has no verdict on the date, because there is none.
    const { autoResolved, needsReview } = getAutoFixSnapshot().date;
    expect(autoResolved.map((e) => e.title)).toEqual(["Piano recital good"]);
    expect(needsReview).toEqual([]);
    expect(db.rows("deepseek_date_cache")).toHaveLength(1);
  });

  it.each(MALFORMED_DATES)(
    "%s: gives a recurring event no session, and is asked for once",
    async (_, malformed) => {
      answers = { bad: malformed };
      const session = async () => {
        const ev = event("bad", { is_recurring: true });
        await applyOccurrenceAutoFix(ev, "nparks");
        return ev._pendingOccurrences;
      };

      expect(await session()).toBeUndefined();
      expect(outcomes()).toEqual([["occurrence", "failed"]]);

      await newRun();
      expect(await session()).toBeUndefined();
      expect(requests).toBe(0);
    },
  );

  it("reads a confidence as text as the number it is", async () => {
    answers = { day: dateAnswer({}, { confidence: "95" }) };
    const listed = event("day");
    const recurring = event("day", { is_recurring: true });

    await applyDateAutoFix(listed, "nparks");
    await applyOccurrenceAutoFix(recurring, "nparks");

    expect(listed.start_time).toBe("2026-04-05T19:00:00+08:00");
    expect(recurring._pendingOccurrences).toEqual([
      { date: "2026-04-05", start_time: "19:00", end_time: "22:00" },
    ]);
    expect(db.rows("deepseek_date_cache").map((r) => r.confidence)).toEqual([95, 95]);
  });

  // No reader takes an end without its day, or anything without a start day, so
  // these were answers like any other: applied or not, and stored.
  it.each([
    ["an end past 24:00 without a day", { end_date: null, end_time: "26:00" }, "19:00"],
    ["a start past 24:00 without a day", { start_date: null, start_time: "27:00" }, "00:00"],
    ["an end past 24:00 without a start day", { start_date: null, end_time: "26:00" }, "00:00"],
  ])("does not refuse %s", async (_, extracted, start) => {
    answers = { day: dateAnswer(extracted) };
    const ev = event("day");

    await applyDateAutoFix(ev, "nparks");
    await upsertEvents([ev]);

    expect(db.rows("events").map((r) => [r.start_time, r.end_time ?? null])).toEqual([
      [`2026-04-05T${start}:00+08:00`, null],
    ]);
    expect(outcomes()).toEqual([["date", "resolved"]]);
    expect(db.rows("deepseek_date_cache")).toHaveLength(1);
  });

  it("does not refuse a session for its end day, which it does not read", async () => {
    answers = { day: dateAnswer({ end_date: "0000-01-01" }) };
    const ev = event("day", { is_recurring: true });

    await applyOccurrenceAutoFix(ev, "nparks");

    expect(ev._pendingOccurrences).toEqual([
      { date: "2026-04-05", start_time: "19:00", end_time: "22:00" },
    ]);
  });

  it("reads 24:00 as the midnight that ends the day, as Postgres does", async () => {
    answers = { late: dateAnswer({ end_time: "24:00" }) };
    const ev = event("late");

    await applyDateAutoFix(ev, "nparks");
    await upsertEvents([ev]);

    expect(db.rows("events")[0].end_time).toBe("2026-04-05T24:00:00+08:00");
    expect(outcomes()).toEqual([["date", "resolved"]]);
  });

  // `time` takes no "", so the session was refused and the event had no date.
  it('gives a session with a time of "" no time, not one that Postgres refuses', async () => {
    answers = { day: dateAnswer({ start_time: "", end_time: "" }) };
    const ev = event("day", { is_recurring: true });

    await applyOccurrenceAutoFix(ev, "nparks");

    expect(ev._pendingOccurrences).toEqual([
      { date: "2026-04-05", start_time: null, end_time: null },
    ]);
  });

  it("keeps an hour past 24:00 for the call site that reads it as the next day", async () => {
    answers = { late: dateAnswer({ start_time: "27:00" }) };

    const kept = await callDeepSeekWithFailure("sistic", "late", {
      keepHoursPastMidnight: ["start_time"],
    });
    const refused = await callDeepSeekWithFailure("sistic", "late");

    expect(kept.response?.extracted.start_time).toBe("27:00");
    expect(refused).toEqual({ response: null, failure: "malformed" });
  });
});

describe("a learning call whose rule is malformed", () => {
  const RULE = {
    pattern_name: "sunday_evening",
    regex_pattern: "^Sun",
    extract_function: 'return { date: "2026-04-05", start: "19:00" };',
    examples: ["Sun 5 April, evening"],
  };

  it.each([
    ["no examples", { ...RULE, examples: undefined }],
    ["examples that are one text", { ...RULE, examples: "Sun 5 April, evening" }],
    ["no pattern name", { ...RULE, pattern_name: null }],
    ["no function", { ...RULE, extract_function: undefined }],
    ["a rule that is a text", "none"],
  ])("%s: the event keeps its date, and the next run does not pay again", async (_, rule) => {
    const sure = dateAnswer({}, { is_reusable: true, rule_feasible: true });
    answers = { "Sun 5 April": sure };
    learned = { ...sure, rule };

    const first = event("a", { raw_date_text: "Sun 5 April" });
    await applyDateAutoFix(first, "nparks");

    expect(first.start_time).toBe("2026-04-05T19:00:00+08:00");
    expect(outcomes()).toEqual([
      ["date", "resolved"],
      ["learn", "failed"],
    ]);
    expect(db.rows("date_format_rules")).toEqual([]);

    await newRun();
    const second = event("a", { raw_date_text: "Sun 5 April" });
    await applyDateAutoFix(second, "nparks");

    expect(second.start_time).toBe(first.start_time);
    expect(requests).toBe(0);
  });
});

describe("a malformed price answer", () => {
  const priceAnswer = (
    extracted: Record<string, unknown> = {},
    rest: Record<string, unknown> = {},
  ) => ({
    extracted: { min: 20, max: 50, currency: "SGD", isFree: false, ...extracted },
    is_reusable: false,
    confidence: 90,
    rule: null,
    ...rest,
  });

  it.each([
    ["a lowest price in words", priceAnswer({ min: "from 20" })],
    ["an empty highest price", priceAnswer({ max: "" })],
    ["a free flag as text", priceAnswer({ min: null, max: null, isFree: "false" })],
    ["a confidence in words", priceAnswer({}, { confidence: "high" })],
  ])("%s: the source's other events are written", async (_, malformed) => {
    answers = { bad: malformed, good: priceAnswer() };
    const batch = [event("bad"), event("good")];

    for (const ev of batch) await applyPriceAutoFix(ev, "nparks", ev.source_id);
    await upsertEvents(batch);

    expect(
      db.rows("events").map((r) => [r.source_id, r.price_min, r.price_max, r.is_free]),
    ).toEqual([
      ["bad", undefined, undefined, false],
      ["good", 20, 50, false],
    ]);
    expect(outcomes()).toEqual([
      ["price", "failed"],
      ["price", "resolved"],
    ]);
  });

  it.each([
    ["a lowest price in words", priceAnswer({ min: "from 20" })],
    ["a free flag as text", priceAnswer({ isFree: "false" })],
    ["a confidence in words", priceAnswer({}, { confidence: "high" })],
    ["no prices at all", { confidence: 90 }],
  ])("%s: the next run does not pay again", async (_, malformed) => {
    answers = { "from $20": malformed };
    const run = async () => {
      const ev = event("bad");
      await hydratePriceAskState("nparks", [ev]);
      await applyPriceAutoFix(ev, "nparks", "from $20");
      await upsertEvents([ev]);
    };

    await run();
    expect(requests).toBe(1);

    await newRun();
    await run();
    expect(requests).toBe(0);
  });

  it("reads numbers as text as the numbers they are", async () => {
    answers = { bad: priceAnswer({ min: "20", max: "50.5" }, { confidence: "95" }) };
    const ev = event("bad");

    await applyPriceAutoFix(ev, "nparks", "bad");

    expect([ev.price_min, ev.price_max]).toEqual([20, 50.5]);
    expect(outcomes()).toEqual([["price", "resolved"]]);
  });

  it("reads an answer without a free flag as not free", async () => {
    answers = {
      bad: priceAnswer({ min: 0, max: 0, isFree: undefined }),
      good: priceAnswer({ min: null, max: null, isFree: true }),
    };
    const batch = [event("bad"), event("good")];

    for (const ev of batch) await applyPriceAutoFix(ev, "nparks", ev.source_id);
    await upsertEvents(batch);

    expect(db.rows("events").map((r) => [r.source_id, r.is_free])).toEqual([
      ["bad", false],
      ["good", true],
    ]);
  });

  // An active pattern prices every later event of the source it matches.
  it("saves a pattern inactive when the answer does not say that it is reusable", async () => {
    const rule = {
      pattern_name: "from_to",
      regex_pattern: "from \\$\\d+",
      extract_function: "return null;",
      examples: ["from $20 to $50"],
    };
    answers = { "from $20 to $50": priceAnswer({}, { is_reusable: undefined, rule }) };

    await applyPriceAutoFix(event("a"), "nparks", "from $20 to $50");

    expect(db.rows("price_patterns").map((r) => r.is_active)).toEqual([false]);
  });
});

describe("a malformed category answer", () => {
  const suspicious = (id: string) => ({
    id,
    source_id: id,
    title: `Piano recital ${id}`,
    description: null,
    source: "nparks",
    category: ["others"],
    is_free: false,
  });
  /** The prompt of a batch starts with its first event's title. */
  const answered = (reply: unknown) => (answers = { '"Piano recital a"': reply });

  beforeEach(() => {
    db.reset({ events: ["a", "b"].map(suspicious) });
  });

  it("loses only the event whose entry is malformed", async () => {
    answered({ results: [null, { id: "b", category: ["music"] }] });

    await processBatch(["a", "b"].map(suspicious));

    expect(db.rows("events").map((r) => r.category)).toEqual([["others"], ["music"]]);
  });

  it.each([
    ["a text", { results: "none" }],
    ["no results", { answer: [] }],
    ["a number", 7],
  ])("%s for the list of results is a failed call", async (_, reply) => {
    answered(reply);

    await processBatch(["a", "b"].map(suspicious));

    expect(outcomes()).toEqual([["category", "failed"]]);
  });
});
