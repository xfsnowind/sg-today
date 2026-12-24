/**
 * Issue #256: "Run AI Fix" and "AI Audit" answered a failed scraper_runs read
 * with 404 "Run(s) not found", so a database outage read as a missing run. A
 * failed read is a 500 naming the error; only a read that found nothing is a 404.
 *
 * Supabase is mocked and fetch is stubbed to throw, so nothing leaves the process
 * and no DeepSeek call can be made.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST as aiFix } from "@/app/admin/api/ai-fix/route";
import { POST as sessionAudit } from "@/app/admin/api/session-audit/route";

type ReadError = { message: string } | null;
let readError: ReadError = null;

const answer = (found: unknown) =>
  Promise.resolve(
    readError ? { data: null, error: readError, status: 503 } : { data: found, error: null },
  );

vi.mock("@/lib/admin/supabase-admin", () => ({
  getAdminSupabase: () => ({
    from: () => ({
      select: () => ({
        // ai-fix reads one run by id; a missing run is data null.
        eq: () => ({ maybeSingle: () => answer(null) }),
        // session-audit reads the session's runs; a missing set is [].
        in: () => answer([]),
      }),
    }),
  }),
}));
vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: async () => ({ ok: true, email: "admin@example.com" }),
}));

const TIMEOUT = { message: "canceling statement due to statement timeout" };
const EMPTY_BODY = { message: "" };

const ROUTES = [
  {
    name: "ai-fix",
    call: () =>
      aiFix(
        new Request("https://sgtoday.sg/admin/api/ai-fix", {
          method: "POST",
          body: JSON.stringify({ run_id: "run-1" }),
        }),
      ),
  },
  {
    name: "session-audit",
    call: () =>
      sessionAudit(
        new Request("https://sgtoday.sg/admin/api/session-audit", {
          method: "POST",
          body: JSON.stringify({ run_ids: ["run-1"] }),
        }),
      ),
  },
];

beforeEach(() => {
  readError = null;
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key-not-real");
  vi.stubGlobal("fetch", () => {
    throw new Error("no request may leave the test");
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe.each(ROUTES)("$name scraper_runs read (#256)", ({ call }) => {
  it("answers 404 when no run matches", async () => {
    const res = await call();
    expect(res.status).toBe(404);
  });

  it.each([
    { name: "a database error", error: TIMEOUT, shown: TIMEOUT.message },
    { name: "an empty-body 503", error: EMPTY_BODY, shown: "HTTP 503" },
  ])("answers 500 naming the error on $name, not 404", async ({ error, shown }) => {
    readError = error;
    const res = await call();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain(shown);
    expect(body.error).not.toMatch(/not found/i);
  });
});
