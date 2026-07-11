import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the Supabase client so getUser() is deterministic and no network call
// is made. getUserMock is reconfigured per test.
const getUserMock = vi.fn();
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser: getUserMock } }),
}));

import { requireAdmin } from "@/lib/require-admin";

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

describe("requireAdmin", () => {
  it("rejects a request with no Authorization header (401, no token verified)", async () => {
    await expect(requireAdmin(req())).rejects.toBeInstanceOf(Response);
    // getUser must not even be attempted without a bearer token
    expect(getUserMock).not.toHaveBeenCalled();
    try {
      await requireAdmin(req());
    } catch (r) {
      expect((r as Response).status).toBe(401);
    }
  });

  it("rejects a malformed Authorization header (not Bearer)", async () => {
    await expect(requireAdmin(req({ authorization: "Basic abc" }))).rejects.toBeInstanceOf(
      Response,
    );
    expect(getUserMock).not.toHaveBeenCalled();
  });

  it("rejects when getUser reports an invalid/expired token", async () => {
    getUserMock.mockResolvedValue({ data: { user: null }, error: { message: "bad jwt" } });
    await expect(requireAdmin(req({ authorization: "Bearer deadbeef" }))).rejects.toBeInstanceOf(
      Response,
    );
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
    await expect(requireAdmin(req({ authorization: "Bearer good" }))).rejects.toBeInstanceOf(
      Response,
    );
  });

  it("resolves for a valid token whose email is in ADMIN_EMAILS", async () => {
    process.env.ADMIN_EMAILS = "owner@example.com, second@example.com";
    getUserMock.mockResolvedValue({
      data: { user: { email: "OWNER@Example.com" } },
      error: null,
    });
    await expect(requireAdmin(req({ authorization: "Bearer good" }))).resolves.toEqual({
      email: "owner@example.com",
    });
  });

  it("rejects a valid token whose email is NOT in ADMIN_EMAILS", async () => {
    process.env.ADMIN_EMAILS = "owner@example.com";
    getUserMock.mockResolvedValue({
      data: { user: { email: "attacker@example.com" } },
      error: null,
    });
    await expect(requireAdmin(req({ authorization: "Bearer good" }))).rejects.toBeInstanceOf(
      Response,
    );
  });
});
