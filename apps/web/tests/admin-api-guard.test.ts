/**
 * Every /admin/api/* route behind the real `requireAdmin`, unmocked.
 *
 * The other route tests mock the guard, so they show what a route does once
 * it is past it. Here supabase-js runs for real and only the network is a
 * stub: GoTrue (`/auth/v1/user`) answers per token, PostgREST answers an
 * empty table, and every other request is recorded and refused. A refused
 * caller gets the guard's 401 and the route sends nothing on: no database
 * read or write, no DeepSeek call, no GitHub dispatch. An admin's request
 * gets through to the route's own first answer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as aiFix } from "@/app/admin/api/ai-fix/route";
import { POST as confirm } from "@/app/admin/api/confirm/route";
import { POST as ruleMutation } from "@/app/admin/api/rule-mutation/route";
import { GET as runs } from "@/app/admin/api/runs/route";
import { POST as sessionAudit } from "@/app/admin/api/session-audit/route";
import { POST as trigger } from "@/app/admin/api/trigger/route";

const SUPABASE = "https://test-project.supabase.co";

/** Bearer tokens GoTrue knows, and the account each one signs in. */
const ACCOUNTS: Record<string, string> = {
  "admin-token": "owner@example.com",
  "member-token": "someone@example.com",
};

let sent: string[];

function network(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init);
  sent.push(`${req.method} ${req.url}`);
  if (req.url === `${SUPABASE}/auth/v1/user`) {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const email = ACCOUNTS[token];
    return Promise.resolve(
      email
        ? Response.json({ id: `user-${token}`, aud: "authenticated", email })
        : Response.json({ code: 401, error_code: "bad_jwt", msg: "invalid JWT" }, { status: 401 }),
    );
  }
  if (req.url.startsWith(`${SUPABASE}/rest/v1/`)) return Promise.resolve(Response.json([]));
  return Promise.reject(new Error(`unexpected request ${req.method} ${req.url}`));
}

type Route = (request: Request) => Promise<Response>;
const ROUTES: Array<{ name: string; handler: Route; method: "GET" | "POST"; body?: unknown }> = [
  { name: "ai-fix", handler: aiFix, method: "POST", body: { run_id: "run-1" } },
  { name: "session-audit", handler: sessionAudit, method: "POST", body: { run_ids: ["run-1"] } },
  { name: "trigger", handler: trigger, method: "POST" },
  {
    name: "confirm",
    handler: confirm,
    method: "POST",
    body: { eventId: "ev-1", startTime: "2026-12-20T10:00:00.000Z" },
  },
  {
    name: "rule-mutation",
    handler: ruleMutation,
    method: "POST",
    body: { table: "category_keywords", action: "delete", id: "kw-1" },
  },
  { name: "runs", handler: runs, method: "GET" },
];

function call(route: (typeof ROUTES)[number], authorization?: string, body = route.body) {
  const headers = new Headers({ "content-type": "application/json" });
  if (authorization) headers.set("authorization", authorization);
  return route.handler(
    new Request(`https://sgtoday.sg/admin/api/${route.name}`, {
      method: route.method,
      headers,
      ...(route.method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
    }),
  );
}

beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(network));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-not-real");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key-not-real");
  vi.stubEnv("ADMIN_EMAILS", "owner@example.com");
  // Set, so that only the guard stands between a caller and the paid or
  // outward calls these routes make.
  vi.stubEnv("DEEPSEEK_API_KEY", "deepseek-key-not-real");
  vi.stubEnv("GITHUB_TOKEN", "github-token-not-real");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const GOTRUE = `GET ${SUPABASE}/auth/v1/user`;

describe.each(ROUTES)("/admin/api/$name behind the real requireAdmin", (route) => {
  it("answers 401 to a request with no bearer token, and sends nothing", async () => {
    const res = await call(route);

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(sent).toEqual([]);
  });

  it("answers 401 to a token GoTrue rejects, and sends nothing past GoTrue", async () => {
    const res = await call(route, "Bearer expired-token");

    expect(res.status).toBe(401);
    expect(sent).toEqual([GOTRUE]);
  });

  it("answers 401 to a signed-in account that is not in ADMIN_EMAILS", async () => {
    const res = await call(route, "Bearer member-token");

    expect(res.status).toBe(401);
    expect(sent).toEqual([GOTRUE]);
  });

  it("answers 401 to an admin token while ADMIN_EMAILS is unset (fail-closed)", async () => {
    vi.stubEnv("ADMIN_EMAILS", "");
    const res = await call(route, "Bearer admin-token");

    expect(res.status).toBe(401);
    expect(sent).toEqual([GOTRUE]);
  });
});

describe("an admin's request gets past requireAdmin to the route", () => {
  const admin = "Bearer admin-token";
  const route = (name: string) => ROUTES.find((r) => r.name === name)!;

  it("ai-fix and session-audit reach their DeepSeek key check", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "");
    for (const name of ["ai-fix", "session-audit"]) {
      const res = await call(route(name), admin);
      expect(res.status, name).toBe(503);
    }
    expect(sent).toEqual([GOTRUE, GOTRUE]);
  });

  it("trigger reaches its GitHub token check", async () => {
    vi.stubEnv("GITHUB_TOKEN", "");
    const res = await call(route("trigger"), admin);

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "GITHUB_TOKEN not configured" });
    expect(sent).toEqual([GOTRUE]);
  });

  it("confirm and rule-mutation reach their body checks", async () => {
    const confirmed = await call(route("confirm"), admin, {});
    expect(confirmed.status).toBe(400);
    expect(await confirmed.json()).toEqual({ error: "eventId required" });

    const mutated = await call(route("rule-mutation"), admin, {});
    expect(mutated.status).toBe(400);
    expect(await mutated.json()).toEqual({ error: "unknown table" });
    expect(sent).toEqual([GOTRUE, GOTRUE]);
  });

  it("runs reads scraper_runs", async () => {
    const res = await call(route("runs"), admin);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ runs: [], totalDays: 0 });
    expect(sent[0]).toBe(GOTRUE);
    expect(sent.slice(1).every((s) => s.startsWith(`GET ${SUPABASE}/rest/v1/scraper_runs?`))).toBe(
      true,
    );
  });
});
