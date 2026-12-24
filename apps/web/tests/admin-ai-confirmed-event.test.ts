/**
 * #124: "Run AI Fix" (ai-fix) and "Run AI Audit" (session-audit) take their events from
 * the run's extraction_report, a snapshot from the day of the run. An event that the
 * operator confirmed after that keeps its time and its status, whatever DeepSeek would
 * answer: the routes ask nothing about it and report it as skipped.
 *
 * Supabase is the shared row-storing fake and fetch is stubbed, so nothing leaves the
 * process.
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
  raw_date_text: `Sat 3 Jan 2026, 8pm (${id})`,
  start_time: null,
  review_status: "needs_review",
  issue: "needs_review",
});
const report = {
  total: 2,
  ok: 0,
  midnight_utc: 0,
  needs_review: 2,
  failed_events: [failedEvent("e1"), failedEvent("e2")],
};
const CONFIRMED = {
  id: "e1",
  start_time: "2026-01-03T19:30:00+08:00",
  end_time: "2026-01-03T21:00:00+08:00",
  review_status: "confirmed",
};

const answer = (start_date: string | null, confidence: number) =>
  new Response(
    JSON.stringify({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              extracted: { start_date, start_time: "20:00", end_date: null, end_time: null },
              confidence,
            }),
          },
        },
      ],
    }),
  );
const confident = () => answer("2026-01-03", 95);
const unsure = () => answer(null, 30);
const outage = () => new Response("busy", { status: 503 });

const deepseek = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const asked = () => deepseek.mock.calls.map(([, init]) => /\((e\d)\)/.exec(String(init.body))?.[1]);
const event = (id: string) => db.rows("events").find((row) => row.id === id);
const storedReport = () => db.rows("scraper_runs")[0].extraction_report;
const confirmNow = (id: string) =>
  db.client.from("events").update({ review_status: "confirmed" }).eq("id", id);

const post = async (fn: (r: Request) => Promise<Response>, body: unknown) => {
  const res = await fn(
    new Request("https://sgtoday.sg/admin/api/x", { method: "POST", body: JSON.stringify(body) }),
  );
  return { status: res.status, body: await res.json() };
};

/** Each route, and what it says of its events as [id, outcome]. */
const ROUTES = [
  {
    name: "ai-fix",
    run: () => post(aiFix, { run_id: "run-1" }),
    outcomes: ({ results }: { results: { id: string; status: string }[] }) =>
      results.map((r) => [r.id, r.status]),
    skipped: "skipped_confirmed",
  },
  {
    name: "session-audit",
    run: () => post(sessionAudit, { run_ids: ["run-1"] }),
    outcomes: ({ audit_rows }: { audit_rows: { title: string; ai_result: string }[] }) =>
      audit_rows.map((r) => [r.title.replace("Event ", ""), r.ai_result]),
    skipped: "ai_skipped_confirmed",
  },
];

beforeEach(() => {
  db.reset({
    scraper_runs: [{ id: "run-1", source: "sistic", events_found: 2, extraction_report: report }],
    events: [CONFIRMED, { id: "e2", start_time: null, review_status: "needs_review" }],
  });
  deepseek.mockReset();
  vi.stubGlobal("fetch", deepseek);
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key-not-real");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.each(ROUTES)("$name and an event that is confirmed now", ({ run, outcomes, skipped }) => {
  it.each([
    ["a sure answer", confident, "resolved", "auto_resolved"],
    ["an unsure answer", unsure, "failed", "needs_review"],
  ])("asks nothing about it and skips it, with %s", async (_, reply, outcome, status) => {
    deepseek.mockImplementation(async () => reply());

    const { body } = await run();

    expect(asked()).toEqual(["e2"]);
    expect(event("e1")).toEqual(CONFIRMED);
    expect(event("e2")!.review_status).toBe(status);
    expect(outcomes(body)).toEqual([
      ["e1", "skipped_confirmed"],
      ["e2", outcome],
    ]);
    expect(body[skipped]).toBe(1);
  });

  it.each([
    ["a sure answer", confident],
    ["an unsure answer", unsure],
  ])("does not write %s over an event confirmed while it was asked", async (_, reply) => {
    deepseek.mockImplementation(async () => {
      await confirmNow("e2");
      return reply();
    });

    const { body } = await run();

    expect(event("e2")).toEqual({ id: "e2", start_time: null, review_status: "confirmed" });
    expect(outcomes(body)[1]).toEqual(["e2", "skipped_confirmed"]);
    expect(body[skipped]).toBe(2);
  });

  it("asks nothing when it cannot read which events are confirmed", async () => {
    db.fault = (r) =>
      r.table === "events" ? { error: { message: "statement timeout" } } : undefined;

    expect(await run()).toEqual({
      status: 500,
      body: { error: "Couldn't read which events are confirmed: statement timeout" },
    });
    expect(deepseek).not.toHaveBeenCalled();
    expect(storedReport()).toEqual(report);
  });
});

describe("the report that session-audit stores", () => {
  const audit = ROUTES[1].run;

  it("counts the skipped events", async () => {
    deepseek.mockImplementation(async () => confident());
    await audit();
    expect(storedReport()).toMatchObject({
      ai_resolved: 1,
      ai_failed: 0,
      ai_gone: 0,
      ai_skipped_confirmed: 1,
    });
  });

  // A skipped event got no answer, so it does not make a run without answers an audited one.
  it("stays that of the last audit when every event it asked about got no answer", async () => {
    deepseek.mockImplementation(async () => outage());
    await audit();
    expect(storedReport()).toEqual(report);
  });
});
