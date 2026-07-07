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

  it("resolves with the email for a valid token (no allow-list configured)", async () => {
    getUserMock.mockResolvedValue({
      data: { user: { email: "OWNER@Example.com" } },
      error: null,
    });
    await expect(requireAdmin(req({ authorization: "Bearer good" }))).resolves.toEqual({
      email: "owner@example.com",
    });
  });
});
