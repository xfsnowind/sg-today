/**
 * One date text over two runs, for every way a DeepSeek answer can go: what the
 * event gets, what the digest says, what `deepseek_date_cache` keeps, and
 * whether the second run pays again.
 *
 * The two backstops differ in their bars. The date backstop applies an answer
 * from 70 and stores it from 80. The occurrence backstop applies from 80 and
 * stores every answer, under a key of its own. Each case sits on a bar.
 *
 * Real modules throughout: DeepSeek is stubbed at `fetch` and the tables live in
 * the PostgREST fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScraperEvent } from "@sg-today/types";
import { deepseekLedger, type DeepSeekLedger } from "../helpers/deepseek-ledger.js";
import { makeScraperEvent } from "../helpers/event.js";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("../helpers/supabase-fake.js");
  return fakeSupabase({
    schema: {
      deepseek_date_cache: {
        unique: [["source", "raw_text_hash"]],
        // The column is an integer. Postgres rounds no text into it: it refuses "85.5".
        refuses: ({ confidence }) =>
          Number.isInteger(confidence)
            ? undefined
            : `invalid input syntax for type integer: "${String(confidence)}"`,
      },
      date_format_rules: { unique: [["source", "regex_pattern"]] },
    },
  });
});
vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { getAutoFixSnapshot, resetAutoFixBuffer } from "../../src/lib/autofix/autofix-buffer.js";
import { applyDateAutoFix } from "../../src/lib/autofix/date-backstop.js";
import { hashRawText } from "../../src/lib/deepseek/deepseek-cache.js";
import {
  drainStructureWarnings,
  resetStructureWarnings,
} from "../../src/lib/health/structure-warnings.js";
import { applyOccurrenceAutoFix } from "../../src/lib/occurrences/occurrence-backstop.js";
import { clearRuleCache } from "../../src/lib/rules/rule-engine.js";
import { clearScrapeSessionDedup } from "../../src/lib/run/scrape-session-dedup.js";
import { renderHealthDigest } from "./render-digest.js";

const TEXT = "Sun 5 April, afternoon";
const STORED_START = "2026-04-01T00:00:00+08:00";

interface Answer {
  extracted: Record<"start_date" | "start_time" | "end_date" | "end_time", string | null>;
  is_reusable: boolean;
  rule_feasible: boolean;
  confidence: number;
  rule: unknown;
}
/** An answer, one cut off at the token ceiling, or a 403. */
type Reply = Answer | "cut off" | "refused";

function answer(confidence: number, extracted: Partial<Answer["extracted"]> = {}): Answer {
  return {
    extracted: { start_date: null, start_time: null, end_date: null, end_time: null, ...extracted },
    is_reusable: false,
    rule_feasible: false,
    confidence,
    rule: null,
  };
}

const AFTERNOON = {
  start_date: "2026-04-05",
  start_time: "14:00",
  end_date: "2026-04-05",
  end_time: "16:00",
};

let deepseek: DeepSeekLedger;
/** What DeepSeek says to each request, by whether it asks for a rule. */
let replies: { date: Reply; learn?: Reply };
let requests = 0;

function reply(to: Reply): Response {
  if (to === "refused") return new Response("{}", { status: 403 });
  const content = to === "cut off" ? '{"extracted": {"start_' : JSON.stringify(to);
  const finish_reason = to === "cut off" ? "length" : "stop";
  return Response.json({ choices: [{ finish_reason, message: { content } }] });
}

/** A new scrape process: what one run remembers is gone, the tables stay. */
async function newRun(): Promise<void> {
  clearScrapeSessionDedup();
  clearRuleCache();
  resetAutoFixBuffer();
  resetStructureWarnings();
  deepseek = await deepseekLedger();
  requests = 0;
}

function event(overrides: Partial<ScraperEvent> = {}): ScraperEvent {
  return makeScraperEvent({
    title: "Sunday Walk",
    source: "nparks",
    start_time: STORED_START,
    raw_date_text: TEXT,
    ...overrides,
  });
}

/** The date columns of the one row in the cache, or null when it is empty. */
function storedAnswer(key: string) {
  const rows = db.rows("deepseek_date_cache");
  expect(rows.length).toBeLessThanOrEqual(1);
  if (rows.length === 0) return null;
  expect(rows[0]).toMatchObject({ source: key, raw_text_hash: hashRawText(key, TEXT) });
  const { start_time, end_time, confidence, occurrence_dates } = rows[0];
  return [start_time, end_time, confidence, occurrence_dates];
}

const needsReview = (confidence: number) => [
  { title: "Sunday Walk", source: "nparks", rawText: TEXT, confidence },
];

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-04-01T00:00:00Z"), toFake: ["Date"] });
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubEnv("DEEPSEEK_MIN_INTERVAL_MS", "0");
  vi.stubEnv("SKIP_DEEPSEEK", "");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    requests += 1;
    const learning = init.body.includes("generate a JavaScript function body");
    const to = learning ? replies.learn : replies.date;
    if (!to) throw new Error("no reply set for this request");
    return reply(to);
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

describe("the date backstop", () => {
  const applied = {
    start_time: "2026-04-05T14:00:00+08:00",
    end_time: "2026-04-05T16:00:00+08:00",
    review_status: "auto_resolved",
  };
  const queued = { start_time: STORED_START, end_time: undefined, review_status: "needs_review" };
  const untouched = { start_time: STORED_START, end_time: undefined, review_status: undefined };

  it.each([
    {
      name: "a date at 80",
      says: answer(80, AFTERNOON),
      gets: applied,
      stored: [applied.start_time, applied.end_time, 80, null],
      requestsPerRun: [1, 0],
    },
    {
      name: "a date at 85.5",
      says: answer(85.5, AFTERNOON),
      gets: applied,
      stored: [applied.start_time, applied.end_time, 85, null],
      requestsPerRun: [1, 0],
    },
    {
      name: "a date at 79.5",
      says: answer(79.5, AFTERNOON),
      gets: applied,
      stored: null,
      requestsPerRun: [1, 1],
    },
    {
      name: "a date at 70",
      says: answer(70, AFTERNOON),
      gets: applied,
      stored: null,
      requestsPerRun: [1, 1],
    },
    {
      name: "a date at 69",
      says: answer(69, AFTERNOON),
      gets: queued,
      stored: null,
      requestsPerRun: [1, 1],
    },
    {
      name: "no date at 80",
      says: answer(80),
      gets: queued,
      stored: [null, null, 80, null],
      requestsPerRun: [1, 0],
    },
    {
      name: "no date at 79",
      says: answer(79),
      gets: queued,
      stored: null,
      requestsPerRun: [1, 1],
    },
    {
      name: "an answer cut off at both ceilings",
      says: "cut off" as const,
      gets: untouched,
      stored: [null, null, 0, null],
      requestsPerRun: [2, 0],
    },
    {
      name: "a refused request",
      says: "refused" as const,
      gets: untouched,
      stored: null,
      requestsPerRun: [1, 1],
    },
  ])("$name", async ({ says, gets, stored, requestsPerRun }) => {
    replies = { date: says };

    for (const expected of requestsPerRun) {
      await newRun();
      const ev = event();
      await applyDateAutoFix(ev, "nparks");

      const { start_time, end_time, review_status } = ev;
      expect({ start_time, end_time, review_status }).toEqual(gets);
      const { autoResolved, needsReview: review } = getAutoFixSnapshot().date;
      expect(autoResolved).toEqual(
        gets === applied
          ? [{ title: ev.title, source: "nparks", time: gets.start_time, ruleSaved: false }]
          : [],
      );
      expect(review).toEqual(gets === queued ? needsReview((says as Answer).confidence) : []);
      expect(requests).toBe(expected);
      expect(deepseek.stats().date_cache_hits_by_source).toEqual(
        expected === 0 ? { nparks: 1 } : {},
      );
      expect(storedAnswer("nparks")).toEqual(stored);
    }
  });

  it("applies a stored date whatever its confidence", async () => {
    db.reset({
      deepseek_date_cache: [
        {
          source: "nparks",
          raw_text_hash: hashRawText("nparks", TEXT),
          start_time: "2026-04-05T06:00:00+00:00",
          end_time: null,
          confidence: 40,
          created_at: "2026-03-31T00:00:00Z",
        },
      ],
    });

    const ev = event();
    await applyDateAutoFix(ev, "nparks");

    expect(requests).toBe(0);
    expect(ev.start_time).toBe("2026-04-05T06:00:00+00:00");
    expect(ev.review_status).toBe("auto_resolved");
  });
});

describe("the date backstop's rule learning", () => {
  const RULE = {
    pattern_name: "sunday_afternoon",
    regex_pattern: "^Sun \\d{1,2} April",
    extract_function: 'return { date: "2026-04-05", start: "14:00" };',
    examples: [TEXT],
  };
  /** An answer about a format that the model says a rule can read. */
  const reusable = (confidence: number, extracted: Partial<Answer["extracted"]> = AFTERNOON) => ({
    ...answer(confidence, extracted),
    is_reusable: true,
    rule_feasible: true,
  });

  it.each([
    { name: "a date at 80", says: reusable(80), learns: true },
    { name: "a date at 79", says: reusable(79), learns: false },
    { name: "no date at 95", says: reusable(95, {}), learns: false },
  ])("$name: learns $learns", async ({ says, learns }) => {
    replies = { date: says, learn: { ...says, rule: RULE } };

    await applyDateAutoFix(event(), "nparks");

    expect(requests).toBe(learns ? 2 : 1);
    expect(db.rows("date_format_rules")).toHaveLength(learns ? 1 : 0);
  });

  it.each([
    { name: "a rule that is saved", rule: RULE, ruleSaved: true },
    { name: "no rule", rule: null, ruleSaved: false },
    {
      name: "a rule with an unsafe body",
      rule: { ...RULE, extract_function: "return process.env;" },
      ruleSaved: false,
      says: "isRuleBodySafe",
    },
    {
      name: "a rule that cannot read its own example",
      rule: { ...RULE, extract_function: "return null;" },
      ruleSaved: false,
      says: "I8",
    },
    {
      name: "a rule the table does not take",
      rule: RULE,
      tableFails: true,
      ruleSaved: false,
      says: "timeout",
    },
    {
      name: "a rule whose check throws",
      rule: RULE,
      checkThrows: true,
      ruleSaved: false,
      says: "connection reset",
    },
  ])("tells the digest about $name", async ({ rule, tableFails, checkThrows, ruleSaved, says }) => {
    replies = { date: reusable(90), learn: { ...reusable(90), rule } };
    db.fault = (req) => {
      if (tableFails && req.table === "date_format_rules" && req.op === "upsert") {
        return { error: { message: "timeout" } };
      }
      // The check replays the rule on the source's stored events.
      if (checkThrows && req.table === "events") return { reject: new Error("connection reset") };
      return undefined;
    };

    await applyDateAutoFix(event(), "nparks");

    // The date is applied and stored whatever became of the rule.
    expect(getAutoFixSnapshot().date.autoResolved).toEqual([
      {
        title: "Sunday Walk",
        source: "nparks",
        time: "2026-04-05T14:00:00+08:00",
        ruleSaved,
        ruleSaveError: says && expect.stringContaining(says),
      },
    ]);
    expect(storedAnswer("nparks")).not.toBeNull();
  });
});

describe("the occurrence backstop", () => {
  const morning = { start_date: "2026-04-05", start_time: "10:00", end_time: "12:00" };
  const morningRow = ["2026-04-05T10:00:00+08:00", "2026-04-05T12:00:00+08:00"];
  const session = { date: "2026-04-05", start_time: "10:00", end_time: "12:00" };

  it.each([
    {
      name: "a session at 80",
      says: answer(80, morning),
      gets: [session],
      stored: [...morningRow, 80, ["2026-04-05"]],
      requestsPerRun: [1, 0],
    },
    {
      name: "a session at 85.5",
      says: answer(85.5, morning),
      gets: [session],
      stored: [...morningRow, 85, ["2026-04-05"]],
      requestsPerRun: [1, 0],
    },
    {
      // Stored as 80, it would be on the site from the second run on.
      name: "a session at 79.5",
      says: answer(79.5, morning),
      gets: undefined,
      reported: 79.5,
      stored: [...morningRow, 79, ["2026-04-05"]],
      requestsPerRun: [1, 0],
    },
    {
      name: "a session without a clock time",
      says: answer(80, { start_date: "2026-04-05" }),
      gets: [{ date: "2026-04-05", start_time: null, end_time: null }],
      stored: [null, null, 80, ["2026-04-05"]],
      requestsPerRun: [1, 0],
    },
    {
      name: "a session whose series ends on a later day",
      says: answer(80, { ...morning, end_date: "2026-06-28" }),
      gets: [session],
      stored: [...morningRow, 80, ["2026-04-05"]],
      requestsPerRun: [1, 0],
    },
    {
      name: "a session at 79",
      says: answer(79, morning),
      gets: undefined,
      reported: 79,
      stored: [...morningRow, 79, ["2026-04-05"]],
      requestsPerRun: [1, 0],
    },
    {
      name: "a clock time without a day",
      says: answer(80, { start_time: "10:00" }),
      gets: undefined,
      stored: [null, null, 80, null],
      requestsPerRun: [1, 0],
    },
    {
      name: "no session at 0",
      says: answer(0),
      gets: undefined,
      reported: 0,
      stored: [null, null, 0, null],
      requestsPerRun: [1, 0],
    },
    {
      name: "an answer cut off at both ceilings",
      says: "cut off" as const,
      gets: undefined,
      stored: [null, null, 0, null],
      requestsPerRun: [2, 0],
    },
    {
      name: "a refused request",
      says: "refused" as const,
      gets: undefined,
      stored: null,
      requestsPerRun: [1, 1],
    },
  ])("$name", async ({ says, gets, reported, stored, requestsPerRun }) => {
    replies = { date: says };

    for (const [run, expected] of requestsPerRun.entries()) {
      await newRun();
      const ev = event();
      await applyOccurrenceAutoFix(ev, "nparks");

      expect(ev._pendingOccurrences).toEqual(gets);
      expect(ev.start_time).toBe(STORED_START);
      expect(ev.review_status).toBeUndefined();
      // A discarded answer is reported by the run that paid for it, once.
      expect(getAutoFixSnapshot().date).toEqual({
        autoResolved: [],
        needsReview: reported !== undefined && run === 0 ? needsReview(reported) : [],
        rulesSaved: 0,
      });
      expect(requests).toBe(expected);
      expect(deepseek.stats().date_cache_hits_by_source).toEqual(
        expected === 0 ? { nparks: 1 } : {},
      );
      expect(storedAnswer("occurrence:nparks")).toEqual(stored);
    }
  });

  it("asks once for the events that share a text, and reports each that waited for the answer", async () => {
    replies = { date: answer(79, morning) };

    await Promise.all(
      ["a", "b"].map((id) => applyOccurrenceAutoFix(event({ source_id: id, title: id }), "nparks")),
    );
    await applyOccurrenceAutoFix(event({ source_id: "c", title: "c" }), "nparks");

    expect(requests).toBe(1);
    // "c" came after the answer was stored, and read it there.
    expect(getAutoFixSnapshot().date.needsReview.map((r) => r.title)).toEqual(["a", "b"]);
  });
});

describe.each([
  { backstop: applyDateAutoFix, read: (ev: ScraperEvent) => ev.start_time },
  {
    backstop: applyOccurrenceAutoFix,
    read: (ev: ScraperEvent) => ev._pendingOccurrences?.[0].date,
  },
])("$backstop.name when the cache fails", ({ backstop, read }) => {
  // The answer is paid for again, on this run or on every later one, and until this
  // warning only the run log said why.
  it.each([
    {
      op: "select",
      selector: "date answer cache read",
      detail: "stored DeepSeek date answer not read — this run may pay for it again",
    },
    {
      op: "upsert",
      selector: "date answer cache write",
      detail: "paid DeepSeek date answer not cached — a later run may pay for it again",
    },
  ])(
    "still uses the answer when its $op fails, and the digest says so once",
    async ({ op, selector, detail }) => {
      replies = { date: answer(90, AFTERNOON) };
      db.fault = (req) =>
        req.table === "deepseek_date_cache" && req.op === op
          ? { error: { message: "" }, status: 502 }
          : undefined;

      for (const raw_date_text of [TEXT, `${TEXT} and evening`]) {
        const ev = event({ raw_date_text });
        await backstop(ev, "nparks");
        expect(read(ev)).toContain("2026-04-05");
      }

      expect(requests).toBe(2);
      const warnings = drainStructureWarnings();
      expect(warnings).toEqual([
        {
          source: "nparks",
          selector,
          detail,
          sample: `deepseek_date_cache ${op} failed: HTTP 502`,
          kind: "database",
          count: 2,
        },
      ]);
      const { subject, text } = await renderHealthDigest({ structureWarnings: warnings });
      expect(subject).toContain("ACTION REQUIRED");
      expect(text).toContain("database step failed: nparks");
    },
  );

  it("says nothing in the digest when the cache answers", async () => {
    replies = { date: answer(90, AFTERNOON) };

    await backstop(event(), "nparks");
    await newRun();
    await backstop(event(), "nparks");

    expect(requests).toBe(0);
    expect(drainStructureWarnings()).toEqual([]);
  });
});
