import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import AdminRulesPage from "@/app/admin/rules/page";

const mockRules = [
  {
    id: "r1",
    source: "sistic",
    pattern_name: "iso_with_timezone",
    regex_pattern: "\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}",
    // Real rules store extract_logic as a full anonymous function — the shape
    // naive `new Function("text", body)` chokes on. The preview must run it.
    extract_logic:
      "function(text) {\n  const m = text.match(/^(\\d{4}-\\d{2}-\\d{2})T(\\d{2}:\\d{2})/);\n  if (!m) return null;\n  return { date: m[1], start: m[2], end: null, endDate: null };\n}",
    example_input: "2026-04-15T19:00:00+08:00",
    priority: 10,
    is_active: true,
    auto_generated: false,
    created_at: "2026-01-15T08:00:00Z",
  },
  {
    id: "r2",
    source: "sistic",
    pattern_name: "weekly_with_until",
    regex_pattern: "every (mon|tue|wed)",
    extract_logic: "return null;",
    example_input: "Every Wednesday until 30 Jun 2026",
    priority: 5,
    is_active: true,
    auto_generated: true,
    created_at: "2026-04-30T08:00:00Z",
  },
  {
    id: "r3",
    source: "gbtb",
    pattern_name: "until_x_format",
    regex_pattern: "until \\d+",
    extract_logic: "return null;",
    example_input: "Until 30 Jun 2026",
    priority: 5,
    is_active: false, // pending review (issue #8 inactive bypass)
    auto_generated: true,
    created_at: "2026-05-02T03:00:00Z",
  },
];

// Reads still go through the anon client (RLS allows public SELECT). Writes
// must NOT touch this client — they go through the /admin/api/rule-mutation
// server route (service role). We expose update/delete spies so a test can
// prove the page never calls them.
const mockUpdate = vi.fn();
const mockDelete = vi.fn();

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    // adminFetch() reads the session to attach the Bearer token.
    auth: { getSession: async () => ({ data: { session: { access_token: "test-token" } } }) },
    // The page walks pages via .range() (PostgREST clamps every response at
    // db-max-rows), so the chain must terminate on range(), not order().
    from: () => {
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      builder.select = chain;
      builder.order = chain;
      builder.range = () =>
        Promise.resolve({ data: mockRules, count: mockRules.length, error: null });
      builder.update = mockUpdate;
      builder.delete = mockDelete;
      return builder;
    },
  }),
}));

const originalFetch = global.fetch;

beforeEach(() => {
  vi.clearAllMocks();
  // Only rule-mutation uses fetch now; result preview evaluates in-browser.
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe("/admin/rules page — issue #8 inactive distinction", () => {
  it("renders all rules grouped by source", async () => {
    render(<AdminRulesPage />);
    await waitFor(() => {
      expect(screen.getByText("iso_with_timezone")).toBeInTheDocument();
    });
    expect(screen.getByText("weekly_with_until")).toBeInTheDocument();
    expect(screen.getByText("until_x_format")).toBeInTheDocument();
  });

  it("shows separate counts for active and pending-review rules", async () => {
    render(<AdminRulesPage />);
    await waitFor(() => {
      expect(screen.getByText("iso_with_timezone")).toBeInTheDocument();
    });
    // 3 total = 2 active + 1 pending review
    const countText = document.body.textContent ?? "";
    expect(countText).toMatch(/2\s*active/i);
    expect(countText).toMatch(/1\s*(?:pending|inactive|needs review)/i);
  });

  it("renders a status filter that lets the admin show only inactive rules", async () => {
    render(<AdminRulesPage />);
    await waitFor(() => {
      expect(screen.getByText("iso_with_timezone")).toBeInTheDocument();
    });

    // Find a status filter <select> (or an inactive-only chip/button)
    const statusFilter = screen.getByLabelText(/status|show:/i);
    expect(statusFilter).toBeInTheDocument();

    fireEvent.change(statusFilter, { target: { value: "inactive" } });

    await waitFor(() => {
      // Active rules should be hidden when filter = inactive
      expect(screen.queryByText("iso_with_timezone")).not.toBeInTheDocument();
      expect(screen.queryByText("weekly_with_until")).not.toBeInTheDocument();
      // Inactive rule should still show
      expect(screen.getByText("until_x_format")).toBeInTheDocument();
    });
  });

  it("highlights inactive auto-generated rules with a 'pending review' badge", async () => {
    render(<AdminRulesPage />);
    await waitFor(() => {
      expect(screen.getByText("until_x_format")).toBeInTheDocument();
    });

    // Find the row containing the inactive auto-generated rule and check that
    // it has a visible "needs review" / "pending" / "inactive" callout.
    const ruleText = document.body.textContent ?? "";
    expect(ruleText).toMatch(/(pending review|needs review|inactive)/i);
  });

  it("shows the rule's evaluated result against its example_input", async () => {
    render(<AdminRulesPage />);
    await waitFor(() => {
      expect(screen.getByText("iso_with_timezone")).toBeInTheDocument();
    });

    // M2 (round-4): the preview no longer auto-runs the untrusted extract_logic;
    // an admin clicks "Run preview" per rule. Click it, then r1's anonymous-fn
    // extract_logic runs in-browser and surfaces the produced date on the card.
    const runButtons = await screen.findAllByRole("button", { name: /run preview/i });
    fireEvent.click(runButtons[0]);
    await waitFor(() => {
      expect(document.body.textContent ?? "").toMatch(/2026-04-15/);
    });
  });

  it("offers an explicit Approve action on a pending-review rule", async () => {
    render(<AdminRulesPage />);
    await waitFor(() => {
      expect(screen.getByText("until_x_format")).toBeInTheDocument();
    });
    // The pending-review row (r3) must surface a clear approve affordance —
    // the bug was that its only control was a "Disabled" status pill.
    expect(screen.getByRole("button", { name: /approve/i })).toBeInTheDocument();
  });

  it("writes through the server route, never the anon client", async () => {
    render(<AdminRulesPage />);
    await waitFor(() => {
      expect(screen.getByText("until_x_format")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /approve/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        "/admin/api/rule-mutation",
        expect.objectContaining({ method: "POST" }),
      );
    });
    // The anon supabase client must NOT be used for the write.
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();

    // Body carries the right table/action/id/active.
    const call = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0] === "/admin/api/rule-mutation",
    )!;
    const sent = JSON.parse((call[1] as RequestInit).body as string);
    expect(sent).toMatchObject({
      table: "date_format_rules",
      action: "setActive",
      id: "r3",
      active: true,
    });
  });

  it("does NOT flip local state when the server write fails", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({ error: "x" }) });
    render(<AdminRulesPage />);
    await waitFor(() => {
      expect(screen.getByText("until_x_format")).toBeInTheDocument();
    });

    // r3 is pending review → Approve present. After a failed write, it stays.
    fireEvent.click(screen.getByRole("button", { name: /approve/i }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());

    // Still pending — Approve button still there (state did not optimistically flip).
    expect(screen.getByRole("button", { name: /approve/i })).toBeInTheDocument();
  });
});
