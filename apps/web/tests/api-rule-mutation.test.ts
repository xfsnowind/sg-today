import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "@/app/admin/api/rule-mutation/route";
import type { AdminCheck } from "@/lib/admin/require-admin";

// Capture the chain calls made against the service-role client so we can assert
// the route writes with getAdminSupabase() (service_role) rather than the anon
// client — the whole point of this fix is that RLS only permits service_role
// writes on date_format_rules / category_keywords / price_patterns.
const updateEq = vi.fn().mockResolvedValue({ error: null });
const deleteEq = vi.fn().mockResolvedValue({ error: null });
const update = vi.fn(() => ({ eq: updateEq }));
const del = vi.fn(() => ({ eq: deleteEq }));
// setActive re-validation (L2/SEC-5) reads the row via select().eq().single().
// `selectedRow` is mutable per-test; default null = no stored code to check.
let selectedRow: { regex_pattern?: string | null; extract_logic?: string | null } | null = null;
const single = vi.fn(async () => ({ data: selectedRow, error: null }));
const selectEq = vi.fn(() => ({ single }));
const select = vi.fn(() => ({ eq: selectEq }));
const from = vi.fn(() => ({ update, delete: del, select }));

vi.mock("@/lib/admin/supabase-admin", () => ({
  getAdminSupabase: () => ({ from }),
}));

// requireAdmin is exercised in its own suite (tests/lib/admin/require-admin.test.ts).
// Here we mock it: by default the caller is an admin, and one test flips it to
// a refusal to assert the route gates before touching the DB.
const requireAdmin = vi.fn<(request: Request) => Promise<AdminCheck>>();
vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: (request: Request) => requireAdmin(request),
}));

beforeEach(() => {
  vi.clearAllMocks();
  selectedRow = null;
  requireAdmin.mockResolvedValue({ ok: true, email: "admin@example.com" });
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
    requireAdmin.mockResolvedValueOnce({
      ok: false,
      response: new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
    });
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

  // L2/SEC-5 (round-4): activating a rule re-validates its stored code so a
  // legacy/borderline row can't be promoted past today's safety gates.
  describe("setActive re-validation (L2/SEC-5)", () => {
    it("refuses to activate a row whose stored regex_pattern is ReDoS-prone", async () => {
      selectedRow = { regex_pattern: "((a+))+", extract_logic: null };
      const res = await POST(
        makeRequest({ table: "date_format_rules", action: "setActive", id: "r1", active: true }),
      );
      expect(res.status).toBe(400);
      expect(updateEq).not.toHaveBeenCalled();
    });

    it("refuses to activate a row whose stored extract_logic is unsafe", async () => {
      selectedRow = { regex_pattern: null, extract_logic: "return fetch('https://evil');" };
      const res = await POST(
        makeRequest({ table: "price_patterns", action: "setActive", id: "p2", active: true }),
      );
      expect(res.status).toBe(400);
      expect(updateEq).not.toHaveBeenCalled();
    });

    it("activates a row whose stored rule passes both gates", async () => {
      selectedRow = {
        regex_pattern: "(\\d{4})",
        extract_logic: "return { start: text.slice(0,4) };",
      };
      const res = await POST(
        makeRequest({ table: "date_format_rules", action: "setActive", id: "r3", active: true }),
      );
      expect(res.status).toBe(200);
      expect(updateEq).toHaveBeenCalledWith("id", "r3");
    });

    it("does NOT re-validate on deactivation (active:false)", async () => {
      const res = await POST(
        makeRequest({ table: "date_format_rules", action: "setActive", id: "r4", active: false }),
      );
      expect(res.status).toBe(200);
      expect(select).not.toHaveBeenCalled();
    });

    it("does NOT re-validate category_keywords (no executable code)", async () => {
      const res = await POST(
        makeRequest({ table: "category_keywords", action: "setActive", id: "k5", active: true }),
      );
      expect(res.status).toBe(200);
      expect(select).not.toHaveBeenCalled();
    });
  });
});
