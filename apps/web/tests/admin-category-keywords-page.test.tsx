import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import AdminCategoryKeywordsPage from "@/app/admin/category-keywords/page";

const mockRules = [
  {
    id: "k1",
    keyword: "world tour",
    category: "music",
    source: "sistic",
    match_scope: "both",
    priority: 5,
    is_active: true,
    auto_generated: false,
    source_event_count: 1,
    last_used_at: null,
    created_at: "2026-04-15T08:00:00Z",
  },
  {
    id: "k2",
    keyword: "toastmasters public speaking",
    category: "workshops",
    source: "meetup",
    match_scope: "both",
    priority: 5,
    is_active: true,
    auto_generated: true,
    source_event_count: 3,
    last_used_at: "2026-05-02T10:00:00Z",
    created_at: "2026-04-30T08:00:00Z",
  },
  {
    id: "k3",
    keyword: "ambiguous",
    category: "others",
    source: "eventbrite",
    match_scope: "both",
    priority: 5,
    is_active: false, // pending review
    auto_generated: true,
    source_event_count: 1,
    last_used_at: null,
    created_at: "2026-05-02T08:00:00Z",
  },
];

const mockUpdateChain = { eq: vi.fn().mockResolvedValue({ error: null }) };
const mockDeleteChain = { eq: vi.fn().mockResolvedValue({ error: null }) };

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

describe("/admin/category-keywords page", () => {
  it("renders all keyword rules grouped by source", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("world tour")).toBeInTheDocument();
    });
    expect(screen.getByText("toastmasters public speaking")).toBeInTheDocument();
    expect(screen.getByText("ambiguous")).toBeInTheDocument();
  });

  it("shows split active vs inactive counts in the header", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("world tour")).toBeInTheDocument();
    });
    const text = document.body.textContent ?? "";
    // 3 total = 2 active + 1 inactive
    expect(text).toMatch(/2\s*active/i);
    expect(text).toMatch(/1\s*(?:inactive|pending|needs review)/i);
  });

  it("status filter narrows to inactive rules only", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("world tour")).toBeInTheDocument();
    });

    const statusFilter = screen.getByLabelText(/status|show:/i);
    fireEvent.change(statusFilter, { target: { value: "inactive" } });

    await waitFor(() => {
      expect(screen.queryByText("world tour")).not.toBeInTheDocument();
      expect(screen.queryByText("toastmasters public speaking")).not.toBeInTheDocument();
      expect(screen.getByText("ambiguous")).toBeInTheDocument();
    });
  });

  it("renders 'needs review' badge for inactive auto-generated rules", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("ambiguous")).toBeInTheDocument();
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/(needs review|pending review)/i);
  });

  it("renders the source_event_count for auto-generated rules", async () => {
    render(<AdminCategoryKeywordsPage />);
    await waitFor(() => {
      expect(screen.getByText("toastmasters public speaking")).toBeInTheDocument();
    });
    // The rule has source_event_count=3 — should show somewhere visible
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/3\s*(?:events?|samples?|sources?|hits?)/i);
  });
});
