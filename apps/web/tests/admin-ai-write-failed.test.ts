/**
 * Issue #287: "Run AI Fix" (ai-fix) and "Run AI Audit" (session-audit) dropped
 * the `error` of their `events` UPDATE and counted the row as resolved anyway.
 * The runs page showed that count, and session-audit stored it in the run's
 * extraction_report as `ai_resolved`, where it stayed after a reload. The
 * operator read "N resolved" for events that never changed.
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

const failedEvent = (id: string, title: string) => ({
  id,
  title,
  source_url: null,
  raw_date_text: "Sat 3 Jan 2026, 8pm",
  issue: "midnight_utc",
});
const report = {
  total: 2,
  ok: 0,
  midnight_utc: 2,
  needs_review: 0,
  failed_events: [failedEvent("e1", "Show"), failedEvent("e2", "Gig")],
};
const untouched = { start_time: null, review_status: null };

const denied = { message: "permission denied for table events", code: "42501" };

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

/** Fail the first `n` writes to `table`; later ones go through. */
function failWrites(table: string, n: number, error: { message: string }, status = 403) {
  let failed = 0;
  db.fault = (req) => {
    if (req.table !== table || req.op !== "update" || failed >= n) return undefined;
    failed++;
    return { error, status };
  };
}

const event = (id: string) => db.rows("events").find((r) => r.id === id);
const storedReport = () => db.rows("scraper_runs")[0].extraction_report as Record<string, unknown>;

const post = (fn: (r: Request) => Promise<Response>, path: string, body: unknown) =>
  fn(
    new Request(`https://sgtoday.sg/admin/api/${path}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  db.reset({
    scraper_runs: [{ id: "run-1", source: "sistic", extraction_report: report }],
    events: [
      { id: "e1", ...untouched },
      { id: "e2", ...untouched },
    ],
  });
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key-not-real");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("ai-fix when an event write fails", () => {
  it("does not count the row as resolved, and names the error", async () => {
    vi.stubGlobal("fetch", vi.fn(confident));
    failWrites("events", 1, denied);

    const body = await (await post(aiFix, "ai-fix", { run_id: "run-1" })).json();

    expect(body.results).toEqual([
      { id: "e1", status: "write_failed", error: "permission denied for table events" },
      { id: "e2", status: "resolved", confidence: 95 },
    ]);
    expect(body).toMatchObject({ processed: 2, resolved: 1, write_failed: 1 });
    expect(event("e1")).toMatchObject(untouched);
    expect(event("e2")).toMatchObject({
      start_time: "2026-01-03T20:00:00+08:00",
      review_status: "auto_resolved",
    });
  });

  it("reports a failed needs_review write the same way, naming the status when the message is empty", async () => {
    vi.stubGlobal("fetch", vi.fn(unsure));
    failWrites("events", 1, { message: "" }, 503);

    const body = await (await post(aiFix, "ai-fix", { run_id: "run-1" })).json();

    expect(body.results).toEqual([
      { id: "e1", status: "write_failed", error: "HTTP 503" },
      { id: "e2", status: "failed", confidence: 30 },
    ]);
    expect(body).toMatchObject({ resolved: 0, write_failed: 1 });
    expect(event("e1")).toMatchObject(untouched);
    expect(event("e2")).toMatchObject({ review_status: "needs_review" });
  });
});

describe("session-audit when an event write fails", () => {
  it("counts the row as write_failed, not resolved, in the response and the stored report", async () => {
    // e1 gets no answer; e2 gets one, but its write fails. The run was still
    // audited, so its report is overwritten with what happened.
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response("upstream down", { status: 503 }))
        .mockImplementationOnce(confident),
    );
    failWrites("events", 1, denied);

    const body = await (await post(sessionAudit, "session-audit", { run_ids: ["run-1"] })).json();

    expect(
      body.audit_rows.map((r: Record<string, unknown>) => [r.ai_result, r.write_error]),
    ).toEqual([
      ["unavailable", undefined],
      ["write_failed", "permission denied for table events"],
    ]);
    expect(body).toMatchObject({
      ai_resolved: 0,
      ai_failed: 0,
      ai_unavailable: 1,
      ai_write_failed: 1,
    });
    expect(storedReport()).toMatchObject({
      ai_resolved: 0,
      ai_failed: 0,
      ai_unavailable: 1,
      ai_write_failed: 1,
    });
    expect(event("e2")).toMatchObject(untouched);
  });

  it("says in the response when the run's report could not be stored", async () => {
    vi.stubGlobal("fetch", vi.fn(confident));
    failWrites("scraper_runs", 1, { message: "permission denied for table scraper_runs" });

    const res = await post(sessionAudit, "session-audit", { run_ids: ["run-1"] });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ai_resolved).toBe(2);
    expect(body.report_write_errors).toEqual([
      { source: "sistic", error: "permission denied for table scraper_runs" },
    ]);
    expect(storedReport()).toEqual(report);
    expect(event("e1")).toMatchObject({ review_status: "auto_resolved" });
  });
});
