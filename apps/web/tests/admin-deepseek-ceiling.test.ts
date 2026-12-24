/**
 * Issue #73: the admin DeepSeek routes (`/admin/api/ai-fix`,
 * `/admin/api/session-audit`) must bound every answer. CLAUDE.md ("DeepSeek
 * output ceilings") requires `max_tokens` on every call: uncapped, one gbtb date
 * call produced 10,750 output tokens on 2026-09-04.
 *
 * The bound comes from the scraper's measured date answers. With thinking on,
 * the worst legitimate one needed 2,172 completion tokens
 * (`apps/scraper/tests/lib/deepseek-truncation-escalation.test.ts`). These
 * routes never re-ask on a truncation, so the ceiling keeps the 1.55x margin a
 * one-shot thinking call keeps (issue #72), and must stay below the runaway.
 *
 * fetch is stubbed, so no request leaves the process.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST as aiFix } from "@/app/admin/api/ai-fix/route";
import { POST as sessionAudit } from "@/app/admin/api/session-audit/route";

const WORST_MEASURED_DATE_ANSWER = 2_172;
const ONE_SHOT_MARGIN = 1.55;
const UNCAPPED_RUNAWAY = 10_750;

const run = {
  id: "run-1",
  source: "sistic",
  extraction_report: {
    total: 1,
    ok: 0,
    midnight_utc: 1,
    needs_review: 0,
    failed_events: [
      {
        id: "e1",
        title: "Show",
        source_url: null,
        // A multi-date list: the shape thinking-off answered wrong (8/12) at
        // confidence 90-95, so these routes must keep reasoning on it.
        raw_date_text: "3, 9, 23 May • 04:00pm •",
        issue: "midnight_utc",
      },
    ],
  },
};

// Minimal PostgREST chain. A filter (`.eq()`, `.in()`) ends the query: awaiting
// it yields a list, `.maybeSingle()` on it yields one run, and `.select()` on
// it (an event update returning the row it matched, #362) yields the list.
function chain() {
  const filtered = () =>
    Object.assign(Promise.resolve({ data: [run], error: null }), {
      maybeSingle: () => Promise.resolve({ data: run, error: null }),
      select: () => Promise.resolve({ data: [run], error: null }),
    });
  const builder = { select: () => builder, update: () => builder, eq: filtered, in: filtered };
  return builder;
}
vi.mock("@/lib/admin/supabase-admin", () => ({
  getAdminSupabase: () => ({ from: () => chain() }),
}));
vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: async () => ({ ok: true, email: "admin@example.com" }),
}));

const bodies: Record<string, unknown>[] = [];

beforeEach(() => {
  bodies.length = 0;
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key-not-real");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      const content = JSON.stringify({
        extracted: {
          start_date: "2026-05-03",
          start_time: "16:00",
          end_date: null,
          end_time: null,
        },
        confidence: 95,
      });
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
      });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const req = (body: unknown) =>
  new Request("https://sgtoday.sg/admin/api/x", { method: "POST", body: JSON.stringify(body) });

describe.each([
  { route: "ai-fix", call: () => aiFix(req({ run_id: "run-1" })) },
  { route: "session-audit", call: () => sessionAudit(req({ run_ids: ["run-1"] })) },
])("$route DeepSeek request", ({ call }) => {
  it("caps the answer above the worst measured date answer and below the runaway", async () => {
    await call();
    expect(bodies).toHaveLength(1);
    const maxTokens = bodies[0].max_tokens;
    expect(maxTokens).toEqual(expect.any(Number));
    expect(maxTokens).toBeGreaterThanOrEqual(WORST_MEASURED_DATE_ANSWER * ONE_SHOT_MARGIN);
    expect(maxTokens).toBeLessThan(UNCAPPED_RUNAWAY);
  });

  it("leaves thinking on, since these routes have no per-shape thinking policy", async () => {
    await call();
    expect(bodies).toHaveLength(1);
    expect(bodies[0].thinking).toBeUndefined();
  });
});
