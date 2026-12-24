import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the Supabase client so getUser() is deterministic and no network call
// is made. getUserMock is reconfigured per test.
const getUserMock = vi.fn();
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser: getUserMock } }),
}));

import { requireAdmin } from "@/lib/admin/require-admin";

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  delete process.env.ADMIN_EMAILS;
  // requireEnv (M12) now throws if these are unset; the createClient call is
  // mocked, but the guard still runs, so give it satisfiable values.
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-test-key";
});

function req(headers: Record<string, string> = {}): Request {
  return new Request("https://sgtoday.sg/admin/api/x", { method: "POST", headers });
}

/** The answer to a caller who is refused. Fails the test when the caller is let in. */
async function refusal(headers?: Record<string, string>): Promise<Response> {
  const admin = await requireAdmin(req(headers));
  if (admin.ok) throw new Error(`let ${admin.email} in`);
  return admin.response;
}

describe("requireAdmin", () => {
  it("rejects a request with no Authorization header (401, no token verified)", async () => {
    expect((await refusal()).status).toBe(401);
    // getUser must not even be attempted without a bearer token
    expect(getUserMock).not.toHaveBeenCalled();
  });

  it("rejects a malformed Authorization header (not Bearer)", async () => {
    expect((await refusal({ authorization: "Basic abc" })).status).toBe(401);
    expect(getUserMock).not.toHaveBeenCalled();
  });

  it("rejects when getUser reports an invalid/expired token", async () => {
    getUserMock.mockResolvedValue({ data: { user: null }, error: { message: "bad jwt" } });
    expect((await refusal({ authorization: "Bearer deadbeef" })).status).toBe(401);
    expect(getUserMock).toHaveBeenCalledWith("deadbeef");
  });

  it("fail-closed: rejects a valid token when ADMIN_EMAILS is unset (H1 — no longer grants admin to any authenticated user)", async () => {
    // Deliberate spec change: previously an unset allow-list granted admin to
    // ANY authenticated Supabase user (fail-open). With public signup enabled,
    // that let an anonymous attacker self-register and reach the service-role
    // endpoints. The allow-list is now mandatory.
    getUserMock.mockResolvedValue({
      data: { user: { email: "someone@example.com" } },
      error: null,
    });
    expect((await refusal({ authorization: "Bearer good" })).status).toBe(401);
  });

  it("resolves for a valid token whose email is in ADMIN_EMAILS", async () => {
    process.env.ADMIN_EMAILS = "owner@example.com, second@example.com";
    getUserMock.mockResolvedValue({
      data: { user: { email: "OWNER@Example.com" } },
      error: null,
    });
    await expect(requireAdmin(req({ authorization: "Bearer good" }))).resolves.toEqual({
      ok: true,
      email: "owner@example.com",
    });
  });

  it("rejects a valid token whose email is NOT in ADMIN_EMAILS", async () => {
    process.env.ADMIN_EMAILS = "owner@example.com";
    getUserMock.mockResolvedValue({
      data: { user: { email: "attacker@example.com" } },
      error: null,
    });
    expect((await refusal({ authorization: "Bearer good" })).status).toBe(401);
  });
});

/** A deploy without its Supabase variables is broken, which is no verdict on the caller. */
describe("requireAdmin on a deploy that is not configured", () => {
  it.each(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"])(
    "throws an error that names the unset %s",
    async (name) => {
      delete process.env[name];
      await expect(requireAdmin(req({ authorization: "Bearer good" }))).rejects.toThrow(name);
    },
  );
});

/**
 * Server-side diagnosability.
 *
 * All three rejection paths return the SAME opaque `{"error":"unauthorized"}` —
 * correctly, since the client must not learn whether a token was invalid or
 * merely not allow-listed. But nothing was logged server-side either, so a real
 * 401 was undiagnosable: on 2026-08-11 an admin hitting `/admin/rules` and
 * `/admin/price-patterns` got 401 and the only way to find the cause (the
 * deployed ADMIN_EMAILS did not contain the signed-in account) was to enumerate
 * Supabase auth users by hand and simulate the allow-list.
 *
 * The response body stays byte-identical; only the server log distinguishes the
 * paths. The allow-list CONTENTS are never logged — just its size — and the
 * email is logged because the operator already has it in Supabase and it is the
 * one fact that resolves the ambiguity.
 */
describe("requireAdmin server-side logging", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  function logged(): string {
    return warnSpy.mock.calls.map((c) => c.map(String).join(" ")).join("\n");
  }

  it("logs a distinguishable reason when the bearer token is missing", async () => {
    await refusal();
    expect(logged()).toMatch(/no bearer token/i);
  });

  it("logs a distinguishable reason when the token is rejected by GoTrue", async () => {
    getUserMock.mockResolvedValue({ data: { user: null }, error: { message: "bad jwt" } });
    await refusal({ authorization: "Bearer deadbeef" });
    const out = logged();
    expect(out).toMatch(/token/i);
    expect(out).toMatch(/bad jwt/);
  });

  it("logs the signed-in email AND the allow-list size when the email is not allow-listed", async () => {
    // This is the case that actually happened and took manual DB archaeology:
    // a valid session for an account nobody had added to ADMIN_EMAILS.
    process.env.ADMIN_EMAILS = "someone@else.com,third@party.com";
    getUserMock.mockResolvedValue({
      data: { user: { email: "xfsnowind@gmail.com" } },
      error: null,
    });

    await refusal({ authorization: "Bearer good" });

    const out = logged();
    expect(out).toMatch(/xfsnowind@gmail\.com/);
    expect(out).toMatch(/2/); // allow-list size, so "is it even set?" is answerable
  });

  it("says the allow-list is EMPTY rather than blaming the email when unset", async () => {
    // Fail-closed is intentional, but "ADMIN_EMAILS is unset" and "your email is
    // not in it" need different fixes, so they must read differently.
    delete process.env.ADMIN_EMAILS;
    getUserMock.mockResolvedValue({
      data: { user: { email: "someone@example.com" } },
      error: null,
    });

    await refusal({ authorization: "Bearer good" });
    expect(logged()).toMatch(/ADMIN_EMAILS/);
    expect(logged()).toMatch(/unset|empty|not set/i);
  });

  it("never logs the allow-list contents", async () => {
    // Logging the roster into build logs would be a needless disclosure; the
    // size alone answers "is it configured?".
    process.env.ADMIN_EMAILS = "secret-admin@internal.example";
    getUserMock.mockResolvedValue({
      data: { user: { email: "other@example.com" } },
      error: null,
    });

    await refusal({ authorization: "Bearer good" });
    expect(logged()).not.toMatch(/secret-admin@internal\.example/);
  });

  it("logs nothing on success", async () => {
    process.env.ADMIN_EMAILS = "ok@example.com";
    getUserMock.mockResolvedValue({ data: { user: { email: "ok@example.com" } }, error: null });

    await expect(requireAdmin(req({ authorization: "Bearer good" }))).resolves.toEqual({
      ok: true,
      email: "ok@example.com",
    });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("keeps the response body opaque and identical across all three paths", async () => {
    const bodies = [await (await refusal()).text()];

    getUserMock.mockResolvedValue({ data: { user: null }, error: { message: "bad jwt" } });
    bodies.push(await (await refusal({ authorization: "Bearer x" })).text());

    process.env.ADMIN_EMAILS = "someone@else.com";
    getUserMock.mockResolvedValue({ data: { user: { email: "nope@example.com" } }, error: null });
    bodies.push(await (await refusal({ authorization: "Bearer y" })).text());

    expect(bodies).toHaveLength(3);
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toBe(JSON.stringify({ error: "unauthorized" }));
  });
});
