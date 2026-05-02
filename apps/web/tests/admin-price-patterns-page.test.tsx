import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import AdminPricePatternsPage from "@/app/admin/price-patterns/page";

const mockRules = [
  {
    id: "p1",
    source: "visitsg",
    pattern_name: "stb_tickets_from",
    regex_pattern: "tickets?\\s+from\\s+\\$\\d+",
    extract_logic: "return null;",
    example_input: "Tickets from $25",
    example_output: { min: 25, max: 25, currency: "SGD" },
    priority: 5,
    is_active: true,
    auto_generated: false,
    match_count: 12,
    last_matched_at: "2026-05-02T10:00:00Z",
    created_at: "2026-04-15T08:00:00Z",
  },
  {
    id: "p2",
    source: "mandai",
    pattern_name: "per_pax",
    regex_pattern: "\\$\\d+ per pax",
    extract_logic: "return null;",
    example_input: "$25 per pax",
    example_output: null,
    priority: 5,
    is_active: false, // pending review
    auto_generated: true,
    match_count: 0,
    last_matched_at: null,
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

describe("/admin/price-patterns page", () => {
  it("renders all patterns grouped by source", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("stb_tickets_from")).toBeInTheDocument();
    });
    expect(screen.getByText("per_pax")).toBeInTheDocument();
  });

  it("shows split active vs inactive counts in the header", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("stb_tickets_from")).toBeInTheDocument();
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/1\s*active/i);
    expect(text).toMatch(/1\s*(?:inactive|pending|needs review)/i);
  });

  it("status filter narrows to inactive rules", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("stb_tickets_from")).toBeInTheDocument();
    });

    const statusFilter = screen.getByLabelText(/status|show:/i);
    fireEvent.change(statusFilter, { target: { value: "inactive" } });

    await waitFor(() => {
      expect(screen.queryByText("stb_tickets_from")).not.toBeInTheDocument();
      expect(screen.getByText("per_pax")).toBeInTheDocument();
    });
  });

  it("shows 'needs review' badge on auto-generated inactive rules", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("per_pax")).toBeInTheDocument();
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/(needs review|pending review)/i);
  });

  it("displays match_count and example_input", async () => {
    render(<AdminPricePatternsPage />);
    await waitFor(() => {
      expect(screen.getByText("stb_tickets_from")).toBeInTheDocument();
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/12\s*(?:hits?|matches?|fired)/i);
    expect(text).toContain("Tickets from $25");
  });
});
