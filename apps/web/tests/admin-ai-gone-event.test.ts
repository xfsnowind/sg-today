/**
 * Issue #362: "Run AI Fix" (ai-fix) and "Run AI Audit" (session-audit) take
 * their event ids from the run's extraction_report, a snapshot from the day of
 * the run. The daily Eventbrite purge deletes past rows after that, so the
 * `events` UPDATE can match no row. PostgREST answers that with no error, and
 * the routes counted the row as resolved (or sent to review) anyway; audit
 * stored that count in the run's extraction_report. A row whose event no
 * longer exists is now its own outcome, `gone`, counted apart.
 *
 * Supabase is the shared row-storing fake and fetch is stubbed, so nothing
 * leaves the process.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = await vi.hoisted(async () => {
  const { fakeSupabase } = await import("./helpers/supabase-fake");
  return fakeSupabase();
});
vi.mock("@/lib/admin/supabase-admin", () => ({ getAdminSupabase: () => db.client }));
vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: async () => ({ ok: true, email: "admin@example.com" }),
}));

import { POST as aiFix } from "@/app/admin/api/ai-fix/route";
import { POST as sessionAudit } from "@/app/admin/api/session-audit/route";

const failedEvent = (id: string) => ({
  id,
  title: `Event ${id}`,
  source_url: null,
  raw_date_text: "Sat 3 Jan 2026, 8pm",
  issue: "midnight_utc",
});
const report = {
  total: 2,
  ok: 0,
  midnight_utc: 2,
  needs_review: 0,
  failed_events: [failedEvent("gone"), failedEvent("e2")],
};

const reply = (content: string) =>
  new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }] }), {
    status: 200,
  });
const confident = () =>
  reply(
    JSON.stringify({
      extracted: { start_date: "2026-01-03", start_time: "20:00", end_date: null, end_time: null },
      confidence: 95,
    }),
  );
const unsure = () =>
  reply(
    JSON.stringify({
      extracted: { start_date: null, start_time: null, end_date: null, end_time: null },
      confidence: 30,
    }),
  );

const storedReport = () => db.rows("scraper_runs")[0].extraction_report as Record<string, unknown>;

const post = (fn: (r: Request) => Promise<Response>, path: string, body: unknown) =>
  fn(
    new Request(`https://sgtoday.sg/admin/api/${path}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  // "gone" was in the run's report, but its row has since been deleted.
  db.reset({
    scraper_runs: [{ id: "run-1", source: "eventbrite", extraction_report: report }],
    events: [{ id: "e2", start_time: null, review_status: null }],
  });
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key-not-real");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("an events update that matches no row", () => {
  it("control: the fake answers it with no error, like PostgREST", async () => {
    const res = await db.client.from("events").update({ review_status: "x" }).eq("id", "gone");
    expect(res.error).toBeNull();
    expect(db.rows("events").map((r) => r.id)).toEqual(["e2"]);
  });
});

describe("ai-fix when the event no longer exists", () => {
  it("reports the row as gone, not resolved", async () => {
    vi.stubGlobal("fetch", vi.fn(confident));

    const body = await (await post(aiFix, "ai-fix", { run_id: "run-1" })).json();

    expect(body.results).toEqual([
      { id: "gone", status: "gone" },
      { id: "e2", status: "resolved", confidence: 95 },
    ]);
    expect(body).toMatchObject({ processed: 2, resolved: 1, gone: 1, write_failed: 0 });
  });

  it("reports a needs_review write that matched no row as gone, not failed", async () => {
    vi.stubGlobal("fetch", vi.fn(unsure));

    const body = await (await post(aiFix, "ai-fix", { run_id: "run-1" })).json();

    expect(body.results).toEqual([
      { id: "gone", status: "gone" },
      { id: "e2", status: "failed", confidence: 30 },
    ]);
    expect(body).toMatchObject({ resolved: 0, gone: 1 });
  });
});

describe("session-audit when the event no longer exists", () => {
  it("counts the row as gone, not resolved, in the response and the stored report", async () => {
    vi.stubGlobal("fetch", vi.fn(confident));

    const body = await (await post(sessionAudit, "session-audit", { run_ids: ["run-1"] })).json();

    expect(body.audit_rows.map((r: Record<string, unknown>) => [r.title, r.ai_result])).toEqual([
      ["Event gone", "gone"],
      ["Event e2", "resolved"],
    ]);
    expect(body).toMatchObject({ ai_resolved: 1, ai_failed: 0, ai_gone: 1 });
    expect(storedReport()).toMatchObject({ ai_resolved: 1, ai_failed: 0, ai_gone: 1 });
  });

  it("does not count a needs_review write that matched no row as failed", async () => {
    vi.stubGlobal("fetch", vi.fn(unsure));

    const body = await (await post(sessionAudit, "session-audit", { run_ids: ["run-1"] })).json();

    expect(body).toMatchObject({ ai_resolved: 0, ai_failed: 1, still_failed: 1, ai_gone: 1 });
    expect(storedReport()).toMatchObject({ ai_resolved: 0, ai_failed: 1, ai_gone: 1 });
  });

  it("stores the audit of a run whose only answered row is gone", async () => {
    // "gone" gets an answer, e2 gets none: the run was audited, so its report
    // records what happened instead of keeping the previous audit.
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementationOnce(confident)
        .mockResolvedValueOnce(new Response("upstream down", { status: 503 })),
    );

    await post(sessionAudit, "session-audit", { run_ids: ["run-1"] });

    expect(storedReport()).toMatchObject({ ai_resolved: 0, ai_unavailable: 1, ai_gone: 1 });
  });
});
