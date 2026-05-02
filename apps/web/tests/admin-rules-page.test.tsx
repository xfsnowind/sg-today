import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import AdminRulesPage from "@/app/admin/rules/page";

const mockRules = [
  {
    id: "r1",
    source: "sistic",
    pattern_name: "iso_with_timezone",
    regex_pattern: "\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}",
    extract_logic: "return null;",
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

const mockUpdateChain = {
  eq: vi.fn().mockResolvedValue({ error: null }),
};
const mockDeleteChain = {
  eq: vi.fn().mockResolvedValue({ error: null }),
};

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({
    from: () => ({
      select: () => ({
        order: () => ({
          order: () => Promise.resolve({ data: mockRules, error: null }),
        }),
      }),
      update: () => mockUpdateChain,
      delete: () => mockDeleteChain,
    }),
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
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
});
