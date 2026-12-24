/**
 * Issue #102: a DeepSeek call that brings back no answer says nothing about the
 * event's date, so it is not an AI failure.
 *
 * session-audit used to fold every such call (no key, an HTTP error, a network
 * error, an answer cut off at `max_tokens`, an unparsable answer) into one
 * `null`. It labelled the row "no_api_key", counted it in `ai_failed`, and
 * stored that count in the run's `extraction_report`, where the runs page shows
 * it after a reload.
 *
 * fetch is stubbed, so no request leaves the process.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST as sessionAudit } from "@/app/admin/api/session-audit/route";

const run = {
  id: "run-1",
  source: "sistic",
  extraction_report: {
    total: 2,
    ok: 0,
    midnight_utc: 2,
    needs_review: 0,
    failed_events: [
      {
        id: "e1",
        title: "Show",
        source_url: null,
        raw_date_text: "Sat 3 Jan 2026, 8pm",
        issue: "midnight_utc",
      },
      {
        id: "e2",
        title: "Gig",
        source_url: null,
        raw_date_text: "Sun 4 Jan 2026",
        issue: "midnight_utc",
      },
    ],
  },
};

// The route's three queries: select runs `.in()` ids, update an event or a run `.eq()` id. The
// event update ends in `.select()`, which brings back the row it matched (#362).
const updates: { table: string; patch: Record<string, unknown> }[] = [];
function chain(table: string) {
  const done = () => Promise.resolve({ data: [run], error: null });
  return {
    select: () => ({ in: done }),
    update: (patch: Record<string, unknown>) => {
      updates.push({ table, patch });
      return { eq: () => Object.assign(done(), { select: done }) };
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

interface AuditBody {
  error?: string;
  ai_failed: number;
  ai_unavailable: number;
  audit_rows: { ai_result: string; unavailable_reason?: string }[];
}

async function audit() {
  const res = await sessionAudit(
    new Request("https://sgtoday.sg/admin/api/session-audit", {
      method: "POST",
      body: JSON.stringify({ run_ids: ["run-1"] }),
    }),
  );
  return { status: res.status, body: (await res.json()) as AuditBody };
}

const storedReport = () =>
  updates.find((u) => u.table === "scraper_runs")?.patch.extraction_report as
    | Record<string, unknown>
    | undefined;
const eventWrites = () => updates.filter((u) => u.table === "events");

beforeEach(() => {
  updates.length = 0;
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key-not-real");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("session-audit when DeepSeek brings back no answer", () => {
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
  ])("reports $reason as unavailable, not as an AI failure", async ({ reason, answer }) => {
    vi.stubGlobal("fetch", vi.fn(answer));

    const { body } = await audit();

    expect(body.audit_rows.map((r) => [r.ai_result, r.unavailable_reason])).toEqual([
      ["unavailable", reason],
      ["unavailable", reason],
    ]);
    expect(body.ai_failed).toBe(0);
    expect(body.ai_unavailable).toBe(2);
    expect(eventWrites()).toEqual([]);
    // Not one row was audited, so the run keeps the report of its last real audit.
    expect(storedReport()).toBeUndefined();
  });

  it("stores the rows that got no answer beside the ones that did when one call fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response("upstream down", { status: 503 }))
        .mockResolvedValueOnce(reply(lowConfidence)),
    );

    const { body } = await audit();

    expect(body.audit_rows.map((r) => r.ai_result)).toEqual(["unavailable", "failed"]);
    expect(body.ai_failed).toBe(1);
    expect(body.ai_unavailable).toBe(1);
    // The stored report must not read as a complete audit: the unanswered row is counted too.
    expect(storedReport()).toMatchObject({ ai_resolved: 0, ai_failed: 1, ai_unavailable: 1 });
  });

  it("refuses to run without a key, before asking DeepSeek or writing anything", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const { status, body } = await audit();

    expect(status).toBe(503);
    expect(body.error).toMatch(/DEEPSEEK_API_KEY/);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });
});
