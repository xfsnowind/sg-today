/**
 * Issue #124: a DeepSeek call that brings back no answer says nothing about the
 * event's date, so "Run AI Fix" must leave the event alone.
 *
 * ai-fix used to fold every such call (no key, an HTTP error, a network error,
 * an answer cut off at `max_tokens`, an unparsable answer) into one `null` and
 * wrote `review_status: "needs_review"` for each row, as if DeepSeek had judged
 * the date unreadable. The run's `failed_events` is a scrape-time snapshot, so
 * that also sent back rows an operator had confirmed since.
 *
 * fetch is stubbed, so no request leaves the process.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST as aiFix } from "@/app/admin/api/ai-fix/route";

const run = {
  id: "run-1",
  source: "sistic",
  extraction_report: {
    failed_events: [
      { id: "e1", raw_date_text: "Sat 3 Jan 2026, 8pm", issue: "midnight_utc" },
      { id: "e2", raw_date_text: "Every Sun 10am", issue: "needs_review" },
    ],
  },
};

// The route's two queries: select the run `.eq()` id `.maybeSingle()`, update an event `.eq()` id
// `.select()`, which brings back the row it matched (#362).
const updates: { table: string; patch: Record<string, unknown> }[] = [];
function chain(table: string) {
  return {
    select: () => ({
      eq: () => ({ maybeSingle: () => Promise.resolve({ data: run, error: null }) }),
    }),
    update: (patch: Record<string, unknown>) => {
      updates.push({ table, patch });
      return {
        eq: (_col: string, id: string) => ({
          select: () => Promise.resolve({ data: [{ id }], error: null }),
        }),
      };
    },
  };
}
vi.mock("@/lib/admin/supabase-admin", () => ({
  getAdminSupabase: () => ({ from: (t: string) => chain(t) }),
}));
vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: async () => ({ ok: true, email: "admin@example.com" }),
}));

const reply = (content: string, finish_reason = "stop") =>
  new Response(JSON.stringify({ choices: [{ finish_reason, message: { content } }] }), {
    status: 200,
  });

const lowConfidence = JSON.stringify({
  extracted: { start_date: null, start_time: null, end_date: null, end_time: null },
  confidence: 30,
});

interface FixBody {
  error?: string;
  processed: number;
  resolved: number;
  unavailable: number;
  results: { id: string; status: string; reason?: string }[];
}

async function fix() {
  const res = await aiFix(
    new Request("https://sgtoday.sg/admin/api/ai-fix", {
      method: "POST",
      body: JSON.stringify({ run_id: "run-1" }),
    }),
  );
  return { status: res.status, body: (await res.json()) as FixBody };
}

beforeEach(() => {
  updates.length = 0;
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key-not-real");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("ai-fix when DeepSeek brings back no answer", () => {
  it.each([
    { reason: "http_503", answer: async () => new Response("upstream down", { status: 503 }) },
    {
      reason: "http_402",
      answer: async () => new Response("Insufficient Balance", { status: 402 }),
    },
    {
      reason: "network",
      answer: async (): Promise<Response> => {
        throw new TypeError("fetch failed");
      },
    },
    {
      reason: "truncated",
      answer: async () => reply('{"extracted":{"start_date":"2026-', "length"),
    },
    { reason: "parse", answer: async () => reply("I could not find a date.") },
    // Valid JSON in the wrong shape is no answer either: the wrapper is gone, or the
    // reply is empty, a bare number, or carries a confidence that is not a number.
    {
      reason: "parse",
      answer: async () => reply('{"start_date":"2026-05-03","confidence":95}'),
    },
    { reason: "parse", answer: async () => reply("{}") },
    { reason: "parse", answer: async () => reply("42") },
    {
      reason: "parse",
      answer: async () =>
        reply(
          '{"extracted":{"start_date":"2026-05-03","start_time":null,"end_date":null,"end_time":null}}',
        ),
    },
    // A field outside the prompt's format (#285): "8pm" was joined into
    // "2026-05-03T8pm:00+08:00" and written to the event as auto_resolved.
    {
      reason: "parse",
      answer: async () =>
        reply(
          '{"extracted":{"start_date":"2026-05-03","start_time":"8pm","end_date":null,"end_time":null},"confidence":95}',
        ),
    },
    // A time that Postgres refuses: the write failed, after the answer was paid for.
    {
      reason: "parse",
      answer: async () =>
        reply(
          '{"extracted":{"start_date":"2026-05-03","start_time":"27:00","end_date":null,"end_time":null},"confidence":95}',
        ),
    },
  ])("reports $reason as unavailable and writes no event", async ({ reason, answer }) => {
    vi.stubGlobal("fetch", vi.fn(answer));

    const { status, body } = await fix();

    expect(status).toBe(200);
    expect(body.results).toEqual([
      { id: "e1", status: "unavailable", reason },
      { id: "e2", status: "unavailable", reason },
    ]);
    expect(body).toMatchObject({ processed: 2, resolved: 0, unavailable: 2 });
    expect(updates).toEqual([]);
  });

  it("still sends a low-confidence answer to review beside a row that got no answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response("upstream down", { status: 503 }))
        .mockResolvedValueOnce(reply(lowConfidence)),
    );

    const { body } = await fix();

    expect(body.results).toEqual([
      { id: "e1", status: "unavailable", reason: "http_503" },
      { id: "e2", status: "failed", confidence: 30 },
    ]);
    expect(body.unavailable).toBe(1);
    expect(updates).toEqual([{ table: "events", patch: { review_status: "needs_review" } }]);
  });

  it("refuses to run without a key, before asking DeepSeek or writing anything", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const { status, body } = await fix();

    expect(status).toBe(503);
    expect(body.error).toMatch(/DEEPSEEK_API_KEY/);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });
});
