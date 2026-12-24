/**
 * The admin "Run Scraper" route must send a User-Agent to the GitHub API.
 *
 * GitHub answers a request without one with 403 "Request forbidden by
 * administrative rules. Please make sure your request has a User-Agent header".
 * The route runs on the edge runtime, and the Workers fetch adds no User-Agent.
 * Node's fetch adds "node", so `pnpm dev` hides the bug; only the deployed
 * button fails. workers/scraper-trigger sets one for the same reason.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST as trigger } from "@/app/admin/api/trigger/route";

vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: async () => ({ ok: true, email: "admin@example.com" }),
}));

const calls: Array<{ url: string; headers: Headers }> = [];

beforeEach(() => {
  calls.length = 0;
  vi.stubEnv("GITHUB_TOKEN", "test-token-not-real");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, headers: new Headers(init.headers) });
      return new Response(null, { status: 204 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("POST /admin/api/trigger", () => {
  it("sends a User-Agent on every GitHub API request", async () => {
    const res = await trigger(
      new Request("https://sgtoday.sg/admin/api/trigger", { method: "POST" }),
    );

    expect(res.status).toBe(200);
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.github.com/repos/xfsnowind/sg-today/actions/workflows/scraper.yml/enable",
      "https://api.github.com/repos/xfsnowind/sg-today/actions/workflows/scraper.yml/dispatches",
    ]);
    for (const c of calls) expect(c.headers.get("user-agent")).toBeTruthy();
  });
});
