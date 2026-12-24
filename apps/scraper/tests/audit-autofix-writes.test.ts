/**
 * What the local audit writes on a row that fails validation, for every way the
 * DeepSeek answer can go. Two of them look odd and are meant: a call that was
 * never made (`SKIP_DEEPSEEK`) still sends the row to review, and an answer from
 * the cache leaves no `deepseek_response`.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake.js");
  return fakeSupabase({
    schema: { deepseek_date_cache: { unique: [["source", "raw_text_hash"]] } },
  });
});
vi.mock("../src/lib/store/supabase.js", () => ({ supabase: db.client }));

import { runValidationAndAutoFix } from "../src/audit.js";
import { hashRawText } from "../src/lib/deepseek/deepseek-cache.js";

const START = "2027-01-01T10:00:00.000Z";
/** Before the start, so the row fails validation. */
const END = "2027-01-01T09:00:00.000Z";

const answer = (confidence: number, start_date: string | null) => ({
  extracted: { start_date, start_time: "19:30", end_date: null, end_time: null },
  is_reusable: false,
  rule_feasible: false,
  confidence,
  rule: null,
});
const DATED = answer(90, "2027-01-02");
const UNSURE = answer(60, "2027-01-02");
const NO_DATE = answer(90, null);

/** DeepSeek's answer per date text. A text without one is refused with a 403. */
const ANSWERS: Record<string, unknown> = {
  "a dated answer": DATED,
  "an unsure answer": UNSURE,
  "an answer without a date": NO_DATE,
};

const cached = (rawText: string, start_time: string | null) => ({
  source: "nparks",
  raw_text_hash: hashRawText("nparks", rawText),
  start_time,
  end_time: null,
  confidence: 90,
  created_at: new Date().toISOString(),
});

function seed(texts: string[]) {
  db.reset({
    events: texts.map((raw_date_text) => ({
      id: raw_date_text,
      title: raw_date_text,
      source: "nparks",
      status: "active",
      start_time: START,
      end_time: END,
      raw_date_text,
      review_status: null,
      created_at: "2026-12-01T19:00:00.000Z",
    })),
    deepseek_date_cache: [
      cached("a stored date", "2027-01-02T11:30:00+00:00"),
      cached("a stored answer without a date", null),
    ],
  });
}

const written = () =>
  Object.fromEntries(
    db
      .rows("events")
      .map((r) => [r.id, [r.start_time, r.end_time, r.review_status, r.deepseek_response]]),
  );

beforeEach(() => {
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubEnv("DEEPSEEK_MIN_INTERVAL_MS", "0");
  vi.stubEnv("SKIP_DEEPSEEK", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const text = /<untrusted_data>([\s\S]*?)<\/untrusted_data>/.exec(
      JSON.parse(init.body).messages[1].content,
    )![1];
    return text in ANSWERS
      ? Response.json({
          choices: [{ finish_reason: "stop", message: { content: JSON.stringify(ANSWERS[text]) } }],
        })
      : new Response("{}", { status: 403 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("writes the date it was given, and sends every other row to review", async () => {
  seed([
    "a dated answer",
    "an unsure answer",
    "an answer without a date",
    "a refused request",
    "a stored date",
    "a stored answer without a date",
  ]);

  await runValidationAndAutoFix();

  expect(written()).toEqual({
    "a dated answer": ["2027-01-02T19:30:00+08:00", null, "auto_resolved", DATED],
    "an unsure answer": [START, END, "needs_review", UNSURE],
    "an answer without a date": [START, END, "needs_review", NO_DATE],
    "a refused request": [START, END, "needs_review", null],
    "a stored date": ["2027-01-02T11:30:00+00:00", null, "auto_resolved", null],
    "a stored answer without a date": [START, END, "needs_review", null],
  });
});

it("sends a row to review when the call was skipped", async () => {
  vi.stubEnv("SKIP_DEEPSEEK", "1");
  seed(["a dated answer"]);

  await runValidationAndAutoFix();

  expect(written()).toEqual({ "a dated answer": [START, END, "needs_review", null] });
});

it("reports a row it could not write, and still writes the others", async () => {
  seed(["a dated answer", "an unsure answer", "a stored date"]);
  let updates = 0;
  db.fault = ({ table, op }) =>
    table === "events" && op === "update" && ++updates !== 2
      ? { error: { message: "canceling statement due to statement timeout" } }
      : undefined;

  expect(await runValidationAndAutoFix()).toEqual({ failedWrites: 2 });

  expect(written()).toMatchObject({
    "a dated answer": [START, END, null, undefined],
    "an unsure answer": [START, END, null, undefined],
    "a stored date": ["2027-01-02T11:30:00+00:00", null, "auto_resolved", null],
  });
  expect(vi.mocked(console.error).mock.calls).toEqual([
    [
      "[audit] date fix not written for a dated answer: canceling statement due to statement timeout",
    ],
    [
      "[audit] date fix not written for an unsure answer: canceling statement due to statement timeout",
    ],
  ]);
});
