import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "@/app/admin/api/rule-mutation/route";

// Capture the chain calls made against the service-role client so we can assert
// the route writes with getAdminSupabase() (service_role) rather than the anon
// client — the whole point of this fix is that RLS only permits service_role
// writes on date_format_rules / category_keywords / price_patterns.
const updateEq = vi.fn().mockResolvedValue({ error: null });
const deleteEq = vi.fn().mockResolvedValue({ error: null });
const update = vi.fn(() => ({ eq: updateEq }));
const del = vi.fn(() => ({ eq: deleteEq }));
const from = vi.fn(() => ({ update, delete: del }));

vi.mock("@/lib/supabase-admin", () => ({
  getAdminSupabase: () => ({ from }),
}));

// requireAdmin is exercised in its own suite (tests/require-admin.test.ts).
// Here we mock it: default resolves (authenticated), and one test flips it to
// throw a 401 Response to assert the route gates before touching the DB.
const requireAdmin = vi.fn<(request: Request) => Promise<{ email: string }>>();
vi.mock("@/lib/require-admin", () => ({
  requireAdmin: (request: Request) => requireAdmin(request),
}));

beforeEach(() => {
  vi.clearAllMocks();
  requireAdmin.mockResolvedValue({ email: "admin@example.com" });
});

function makeRequest(body: unknown): Request {
  return new Request("https://sgtoday.sg/admin/api/rule-mutation", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /admin/api/rule-mutation", () => {
  it("returns 401 and never touches the DB when unauthenticated", async () => {
    requireAdmin.mockRejectedValueOnce(
      new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
    );
    const res = await POST(makeRequest({ table: "date_format_rules", action: "delete", id: "r1" }));
    expect(res.status).toBe(401);
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects an unknown table", async () => {
    const res = await POST(makeRequest({ table: "events", action: "delete", id: "x" }));
    expect(res.status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects an unknown action", async () => {
    const res = await POST(makeRequest({ table: "date_format_rules", action: "drop", id: "x" }));
    expect(res.status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects a missing id", async () => {
    const res = await POST(makeRequest({ table: "date_format_rules", action: "delete" }));
    expect(res.status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });

  it("activates a rule via the service-role client", async () => {
    const res = await POST(
      makeRequest({ table: "date_format_rules", action: "setActive", id: "r1", active: true }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(from).toHaveBeenCalledWith("date_format_rules");
    expect(update).toHaveBeenCalledWith({ is_active: true });
    expect(updateEq).toHaveBeenCalledWith("id", "r1");
  });

  it("deactivates a rule via the service-role client", async () => {
    await POST(
      makeRequest({ table: "price_patterns", action: "setActive", id: "p9", active: false }),
    );
    expect(from).toHaveBeenCalledWith("price_patterns");
    expect(update).toHaveBeenCalledWith({ is_active: false });
    expect(updateEq).toHaveBeenCalledWith("id", "p9");
  });

  it("deletes a rule via the service-role client", async () => {
    const res = await POST(makeRequest({ table: "category_keywords", action: "delete", id: "k3" }));
    expect(res.status).toBe(200);
    expect(from).toHaveBeenCalledWith("category_keywords");
    expect(del).toHaveBeenCalled();
    expect(deleteEq).toHaveBeenCalledWith("id", "k3");
  });

  it("surfaces a DB error as a 500", async () => {
    updateEq.mockResolvedValueOnce({ error: { message: "boom" } });
    const res = await POST(
      makeRequest({ table: "date_format_rules", action: "setActive", id: "r1", active: true }),
    );
    expect(res.status).toBe(500);
  });
});
